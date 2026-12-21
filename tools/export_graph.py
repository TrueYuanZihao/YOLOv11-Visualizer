r"""从导出的 ONNX 图里提取 YOLO 的真实计算拓扑，供前端画结构图。

不是手画的：按 `/model.<N>/` 前缀把算子节点归到各模块，再求出每个模块的
「外部输入张量」来自哪个模块，neck 的跨层跳连会自动浮现出来。

用法:
    .venv312\Scripts\python.exe tools\export_graph.py
    .venv312\Scripts\python.exe tools\export_graph.py --model all
"""
import argparse
import json
import re
import sys
from collections import defaultdict
from pathlib import Path

import onnx

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.append(str(TOOLS_DIR))

from model_registry import DEFAULT_MODEL, MODEL_ORDER, MODEL_SPECS, resolve_model_ids

MODULE_RE = re.compile(r"^/model\.(\d+)/")


def shape_label(dims, imgsz, stride, nc=None):
    """张量形状 -> "C×H×W"。动态维用 stride 反推：H = imgsz / stride。"""
    if not dims:
        return None
    if len(dims) == 4:
        c = dims[1] if isinstance(dims[1], int) else None
        if c is None:
            return None
        h = dims[2] if isinstance(dims[2], int) else None
        if h is None and stride:
            h = imgsz // stride
        if h is None:
            return "%d×?×?" % c
        return "%d×%d×%d" % (c, h, h)
    if len(dims) == 3:
        if nc:
            anchors = sum((imgsz // s) ** 2 for s in (8, 16, 32))
            return "%d×%d" % (4 + nc, anchors)
        return None
    return None


def node_shape(nid, layer, imgsz, nc, arch):
    """每个展示节点的 "C×H×W" 标签。"""
    if nid in ("input", "pre"):
        return "3×%d×%d" % (imgsz, imgsz)
    head_id = arch.get("headId")
    end2end = bool(arch.get("end2end"))
    if end2end:
        max_det = int(arch.get("maxDet", 300))
        if nid in ("output", head_id):
            return "%d×6" % max_det
    elif nid == "output":
        return "%d×%d" % (4 + nc, sum((imgsz // s) ** 2 for s in (8, 16, 32)))
    return shape_label(layer.get("shape"), imgsz, layer.get("stride", 0), nc)


def export_one(model_id):
    spec = MODEL_SPECS[model_id]
    onnx_path = spec["onnx"]
    layers_path = spec["layers"]
    out_path = spec["graph"]
    if not onnx_path.exists():
        raise SystemExit("ONNX not found: %s" % onnx_path)
    if not layers_path.exists():
        raise SystemExit("layers.json not found: %s" % layers_path)

    model = onnx.load(str(onnx_path))
    layers_doc = json.loads(layers_path.read_text(encoding="utf-8"))
    meta = layers_doc["meta"]
    arch = dict(meta.get("arch") or {})
    imgsz = meta["imgsz"]
    nc = meta["nc"]

    by_id = {layer["id"]: layer for layer in layers_doc["layers"]}
    stride_of = {layer["id"]: layer.get("stride", 0) for layer in layers_doc["layers"]}
    detect_layer = next(
        (layer for layer in layers_doc["layers"] if layer.get("block") == "Detect"), None
    )
    head_id = arch.get("headId") or (detect_layer["id"] if detect_layer else None)
    if not head_id:
        raise SystemExit("Detect/headId not found in %s" % layers_path)
    arch["headId"] = head_id

    producer = {}
    for node in model.graph.node:
        for tensor in node.output:
            producer[tensor] = node.name

    group_nodes = defaultdict(list)
    for node in model.graph.node:
        match = MODULE_RE.match(node.name)
        if match:
            group_nodes[int(match.group(1))].append(node)

    group_produced = {
        key: {tensor for node in nodes for tensor in node.output}
        for key, nodes in group_nodes.items()
    }
    module_ids = sorted(group_nodes.keys())

    tensor_owner = {}
    for key, tensors in group_produced.items():
        for tensor in tensors:
            tensor_owner.setdefault(tensor, key)

    dims_of = {}
    for collection in (model.graph.value_info, model.graph.input, model.graph.output):
        for value in collection:
            tensor_type = value.type.tensor_type
            if not tensor_type.HasField("shape"):
                continue
            dims = []
            for dim in tensor_type.shape.dim:
                if dim.HasField("dim_value"):
                    dims.append(dim.dim_value)
                else:
                    dims.append(dim.dim_param or "?")
            dims_of[value.name] = dims

    edges = []
    seen = set()

    ext_inputs = {}
    for index in module_ids:
        nodes_i = group_nodes[index]
        node_names_i = {node.name for node in nodes_i}
        inputs_i = []
        for node in nodes_i:
            for tensor in node.input:
                if not tensor:
                    continue
                if tensor in group_produced[index]:
                    continue
                if tensor in producer and producer[tensor] in node_names_i:
                    continue
                inputs_i.append(tensor)
        unique_inputs = []
        for tensor in inputs_i:
            if tensor not in unique_inputs:
                unique_inputs.append(tensor)
        ext_inputs[index] = unique_inputs

    for index in module_ids:
        mid = "m%d" % index
        for tensor in ext_inputs[index]:
            src = None
            if tensor in tensor_owner:
                src = "m%d" % tensor_owner[tensor]
            elif tensor == "images":
                src = "pre"
            elif tensor in model.graph.input[0].name:
                src = "input"
            if src is None or src == mid:
                continue
            key = (src, mid)
            if key in seen:
                continue
            seen.add(key)
            stride = stride_of.get(src, 0)
            edges.append(
                {
                    "from": src,
                    "to": mid,
                    "tensor": tensor,
                    "shape": shape_label(dims_of.get(tensor), imgsz, stride, nc),
                }
            )

    edges.append({"from": "input", "to": "pre", "tensor": None, "shape": None, "synthetic": True})
    edges.append(
        {"from": head_id, "to": "output", "tensor": "output0", "shape": None, "synthetic": True}
    )

    all_nodes = ["input", "pre"] + ["m%d" % i for i in module_ids] + ["output"]

    succ = defaultdict(list)
    pred = defaultdict(list)
    for edge in edges:
        succ[edge["from"]].append(edge["to"])
        pred[edge["to"]].append(edge["from"])

    rank = {node_id: 0 for node_id in all_nodes}
    for _ in range(len(all_nodes) + 2):
        changed = False
        for edge in edges:
            if rank[edge["to"]] < rank[edge["from"]] + 1:
                rank[edge["to"]] = rank[edge["from"]] + 1
                changed = True
        if not changed:
            break

    for edge in edges:
        edge["span"] = rank[edge["to"]] - rank[edge["from"]]
        edge["kind"] = "skip" if edge["span"] > 1 else "main"

    row_of_group = {"input": 0, "backbone": 0, "neck": 1, "head": 2, "output": 2}
    out_nodes = []
    for node_id in all_nodes:
        layer = by_id.get(node_id, {})
        group = layer.get("group") or ("input" if node_id in ("input", "pre") else "output")
        out_nodes.append(
            {
                "id": node_id,
                "label": node_id,
                "name": layer.get("name", node_id),
                "block": layer.get("block", node_id),
                "group": group,
                "stride": layer.get("stride", 0),
                "shape": node_shape(node_id, layer, imgsz, nc, arch),
                "desc": layer.get("desc", ""),
                "rank": rank.get(node_id, 0),
                "row": row_of_group.get(group, 3),
            }
        )

    doc = {
        "meta": {
            "imgsz": imgsz,
            "source": spec["graphSource"],
            "onnxNodes": len(model.graph.node),
            "modules": len(module_ids),
            "generatedBy": "tools/export_graph.py",
        },
        "nodes": out_nodes,
        "edges": edges,
    }
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(doc, ensure_ascii=False, indent=1), encoding="utf-8", newline="\n")

    skip_count = sum(1 for edge in edges if edge["kind"] == "skip")
    print("saved ->", out_path)
    print(
        "  model=%s nodes=%d edges=%d skip=%d onnxNodes=%d"
        % (model_id, len(out_nodes), len(edges), skip_count, len(model.graph.node))
    )
    print("\n%-8s %-14s %-8s %-6s %-4s %-4s" % ("id", "block", "group", "shape", "rank", "row"))
    for node in out_nodes:
        print(
            "%-8s %-14s %-8s %-10s %-4d %-4d"
            % (node["id"], node["block"], node["group"], node["shape"] or "-", node["rank"], node["row"])
        )
    print("\n=== edges (%d) ===" % len(edges))
    for edge in edges:
        flag = "  <== 跳连" if edge["kind"] == "skip" else ""
        print(
            "  %-6s -> %-6s  span=%-2d  %-12s%s"
            % (edge["from"], edge["to"], edge["span"], edge["shape"] or "-", flag)
        )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", choices=MODEL_ORDER + ["all"], default=DEFAULT_MODEL)
    args = parser.parse_args()
    for index, model_id in enumerate(resolve_model_ids(args.model)):
        if index:
            print()
        print("========== %s ==========" % model_id)
        export_one(model_id)


if __name__ == "__main__":
    main()
