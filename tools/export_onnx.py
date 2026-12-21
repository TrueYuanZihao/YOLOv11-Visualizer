r"""导出 YOLOv8n / YOLO11n / YOLO26n 为可视化 ONNX，并暴露中间层张量。

用法:
    .venv312\Scripts\python.exe tools\export_onnx.py --imgsz 320
    .venv312\Scripts\python.exe tools\export_onnx.py --model all --imgsz 320
"""
import argparse
import json
import math
import os
import shutil
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ultralytics-main"))

# 离线 / 受限环境避免 Ultralytics 在用户目录或仓库根目录写入配置。
if not os.environ.get("YOLO_CONFIG_DIR"):
    _cfg_dir = Path(tempfile.gettempdir()) / "yolo11-visualizer-config"
    _cfg_dir.mkdir(parents=True, exist_ok=True)
    os.environ["YOLO_CONFIG_DIR"] = str(_cfg_dir)

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.append(str(TOOLS_DIR))

import numpy as np
import onnx
from model_registry import (
    DEFAULT_MODEL,
    MODEL_ORDER,
    MODEL_SPECS,
    REGISTRY_PATH,
    resolve_model_ids,
    write_models_registry,
)

GROUP_LABEL = {
    "input": "输入",
    "backbone": "主干 Backbone",
    "neck": "颈部 Neck",
    "head": "检测头 Head",
    "output": "输出",
}


def normalize_names(names):
    if isinstance(names, dict):
        return [names[i] for i in sorted(names)]
    return list(names)


def first_tensor(value):
    import torch

    if isinstance(value, torch.Tensor):
        return value
    if isinstance(value, dict):
        for item in value.values():
            found = first_tensor(item)
            if found is not None:
                return found
    if isinstance(value, (list, tuple)):
        for item in value:
            found = first_tensor(item)
            if found is not None:
                return found
    return None


def collect_module_shapes(torch_model, imgsz):
    import torch

    seq = torch_model.model
    shapes = {}
    handles = []

    def make_hook(index):
        def hook(_module, _inputs, output):
            tensor = first_tensor(output)
            if tensor is not None:
                shapes[index] = tuple(int(d) for d in tensor.shape)

        return hook

    for index, module in enumerate(seq):
        handles.append(module.register_forward_hook(make_hook(index)))
    try:
        with torch.no_grad():
            torch_model(torch.zeros(1, 3, imgsz, imgsz, dtype=torch.float32))
    finally:
        for handle in handles:
            handle.remove()
    return shapes


def scale_name(stride):
    if not stride or stride <= 0:
        return "P?"
    return "P%d" % int(round(math.log2(float(stride))))


def stride_from_shape(shape, imgsz):
    if shape and len(shape) == 4 and shape[2] > 0:
        return max(1, int(round(float(imgsz) / float(shape[2]))))
    return 0


def resolve_sources(module, index):
    sources = getattr(module, "f", [])
    if not isinstance(sources, (list, tuple)):
        sources = [sources]
    resolved = []
    for source in sources:
        value = int(source)
        resolved.append(index + value if value < 0 else value)
    return resolved


def describe_module(index, module, block, group, stride, ctx):
    if block == "Conv":
        conv = getattr(module, "conv", None)
        kernel = int(getattr(conv, "kernel_size", (3,))[0]) if conv is not None else 3
        step = int(getattr(conv, "stride", (stride or 2,))[0]) if conv is not None else 2
        if group == "backbone":
            name = "Conv k%d s%d" % (kernel, step)
            desc = {
                2: "第一次卷积并把分辨率降一半。学到的多是边缘、色块等低级特征。",
                4: "第二次下采样。感受野变大，开始出现纹理与局部结构。",
                8: "进入 P3/8 尺度，检测小目标的主力尺度。",
                16: "进入 P4/16 尺度，中等目标的主要尺度。",
                32: "进入 P5/32 尺度，特征图很小但感受野覆盖整幅图。",
            }.get(stride, "卷积提取特征并调整通道数，输出步幅为 %d。" % stride)
        else:
            suffix = " 下采样" if index in ctx["neck_downsample_indices"] else ""
            name = "Conv k%d s%d%s" % (kernel, step, suffix)
            if index == ctx["first_neck_downsample"]:
                desc = "自顶向下之后再自底向上，把定位信息带回中层。"
            elif index in ctx["neck_downsample_indices"]:
                desc = "把信息继续带到最深尺度。"
            else:
                desc = "卷积调整通道与空间尺度，参与多尺度特征融合。"
        return name, desc

    if block in ("C2f", "C3k2"):
        if group == "backbone":
            name = "%s 特征提取块" % block
            desc = {
                4: "通道先分裂再走不同数量的瓶颈分支，最后拼接融合。",
                8: "通道数翻倍，语义信息增强，空间细节开始丢失。",
                16: "深层特征，一个像素已对应原图 16x16 的区域。",
                32: "主干最深处，表征的是“那里有什么”而不是“长什么样”。",
            }.get(stride, "多分支瓶颈块，在保持分辨率的同时增强特征表达和梯度流动。")
            return name, desc
        if index in ctx["head_indices"]:
            scale = ctx["scale_by_index"].get(index, scale_name(stride))
            name = "%s -> %s 输出" % (block, scale)
            desc = {
                "P3": "小目标检测头使用的特征：分辨率最高、细节最丰富。",
                "P4": "中目标检测头使用的特征。",
                "P5": "大目标检测头使用的特征。",
            }.get(scale, "%s 检测头使用的特征。" % scale)
            return name, desc
        name = "%s 融合" % block
        if stride == 16:
            desc = "拼接后融合，得到中等尺度特征。"
        else:
            desc = "拼接后融合，得到 %s/%d 尺度的多尺度特征。" % (scale_name(stride), stride)
        return name, desc

    if block == "Upsample":
        if stride == 16:
            desc = "把深层特征放大一倍，准备与 P4 的特征拼接。"
        elif stride == 8:
            desc = "再放大一次，准备与 P3 特征拼接。"
        else:
            desc = "把特征图放大一倍，准备与同尺度特征拼接。"
        return "Upsample x2", desc

    if block == "Concat":
        sources = resolve_sources(module, index)
        skip_sources = [src for src in sources if src >= 0 and src != index - 1]
        source = skip_sources[0] if skip_sources else (sources[0] if sources else -1)
        scale = ctx["scale_by_index"].get(source) or scale_name(ctx["strides"].get(source, stride))
        top_down = ctx["first_neck_downsample"] is None or index < ctx["first_neck_downsample"]
        if top_down:
            name = "Concat (主干 %s)" % scale
            if scale == "P3":
                desc = "与主干第 %d 层输出拼接，小目标检测的关键路径。" % source
            else:
                desc = "与主干第 %d 层输出在通道维拼接，把浅层定位信息带进深层。" % source
        else:
            name = "Concat (颈部 %s)" % scale
            desc = "与颈部第 %d 层输出拼接。" % source
        return name, desc

    if block == "SPPF":
        return (
            "SPPF 空间金字塔池化",
            "三次最大池化串行堆叠（感受野 5/9/13）后并联，一次拿到多尺度上下文。",
        )

    if block == "C2PSA":
        if ctx["family"] == "YOLO11":
            desc = "YOLO11 新增的位置敏感注意力：按通道算注意力权重再回乘特征。"
        else:
            desc = "%s 的位置敏感通道自注意力：在 %s/%d 粗网格上计算双头注意力并回乘特征。" % (
                ctx["family"],
                scale_name(stride),
                stride,
            )
        return "C2PSA 自注意力", desc

    if block == "Detect":
        if ctx["end2end"]:
            desc = (
                "端到端 One-to-One 检测头：三路特征经 TopK 直接输出 %d 个 "
                "[x1,y1,x2,y2,score,class_id]，无 DFL、无需 NMS。" % ctx["max_det"]
            )
        else:
            desc = "三条尺度分支各自输出 %d 通道边框回归(DFL) + %d 通道类别分数。" % (
                4 * ctx["reg_max"],
                ctx["nc"],
            )
        return "Detect 解耦检测头", desc

    return block, "%s 模块，输出步幅 %d。" % (block, stride)


def derive_model_info(torch_model, model_id, imgsz, class_names):
    spec = MODEL_SPECS[model_id]
    seq = torch_model.model
    module_count = len(seq)
    shapes = collect_module_shapes(torch_model, imgsz)

    detect_indices = [i for i, module in enumerate(seq) if module.__class__.__name__ == "Detect"]
    if not detect_indices:
        raise SystemExit("Detect module not found in %s" % model_id)
    detect_index = detect_indices[-1]
    detect = seq[detect_index]

    end2end = bool(getattr(detect, "end2end", False))
    reg_max = int(getattr(detect, "reg_max", 16) or 16)
    nc = int(getattr(detect, "nc", len(class_names)) or len(class_names))
    max_det = int(getattr(detect, "max_det", 300) or 300)
    dfl = bool((not end2end) and reg_max > 1)

    strides = {}
    for index in range(module_count):
        strides[index] = 0 if index == detect_index else stride_from_shape(shapes.get(index), imgsz)

    upsample_indices = [i for i, module in enumerate(seq) if module.__class__.__name__ == "Upsample"]
    first_upsample = upsample_indices[0] if upsample_indices else detect_index
    groups = {}
    for index in range(module_count):
        if index == detect_index:
            groups[index] = "head"
        elif index < first_upsample:
            groups[index] = "backbone"
        else:
            groups[index] = "neck"

    neck_downsample_indices = []
    for index in range(first_upsample, detect_index):
        if seq[index].__class__.__name__ == "Conv" and strides[index] > strides.get(index - 1, 0):
            neck_downsample_indices.append(index)
    first_neck_downsample = neck_downsample_indices[0] if neck_downsample_indices else None

    head_indices = [int(v) for v in (getattr(detect, "f", []) or [])]
    raw_strides = getattr(detect, "stride", None)
    if raw_strides is not None and hasattr(raw_strides, "detach"):
        raw_strides = raw_strides.detach().cpu().tolist()
    if raw_strides is None:
        head_strides = [strides.get(i, 0) for i in head_indices]
    else:
        if not isinstance(raw_strides, (list, tuple)):
            raw_strides = [raw_strides]
        head_strides = [int(round(float(v))) for v in raw_strides]
    if len(head_strides) != len(head_indices):
        head_strides = [strides.get(i, 0) for i in head_indices]

    head_inputs = [
        {"id": "m%d" % index, "scale": scale_name(stride), "stride": int(stride)}
        for index, stride in zip(head_indices, head_strides)
    ]
    scale_by_index = {index: scale_name(stride) for index, stride in zip(head_indices, head_strides)}
    ctx = {
        "family": spec["family"],
        "strides": strides,
        "neck_downsample_indices": set(neck_downsample_indices),
        "first_neck_downsample": first_neck_downsample,
        "head_indices": set(head_indices),
        "scale_by_index": scale_by_index,
        "end2end": end2end,
        "reg_max": reg_max,
        "nc": nc,
        "max_det": max_det,
    }

    modules = []
    for index, module in enumerate(seq):
        block = module.__class__.__name__
        group = groups[index]
        stride = strides[index]
        name, desc = describe_module(index, module, block, group, stride, ctx)
        modules.append(
            {
                "index": index,
                "id": "m%d" % index,
                "name": name,
                "block": block,
                "group": group,
                "stride": stride,
                "desc": desc,
            }
        )

    backbone_indices = [i for i in range(module_count) if groups[i] == "backbone"]
    backbone_blocks = [
        i for i in backbone_indices if seq[i].__class__.__name__ in ("C2f", "C3k2")
    ]
    backbone_block = seq[backbone_blocks[0]].__class__.__name__ if backbone_blocks else "C2f"
    attention_index = next(
        (i for i, module in enumerate(seq) if module.__class__.__name__ == "C2PSA"), None
    )
    default_index = next(
        (
            i
            for i in backbone_indices
            if seq[i].__class__.__name__ == "Conv" and strides[i] == 8
        ),
        None,
    )
    if default_index is None:
        default_index = next(
            (i for i in backbone_indices if seq[i].__class__.__name__ == "Conv"), 0
        )
    concat_indices = [i for i, module in enumerate(seq) if module.__class__.__name__ == "Concat"]
    default_concat_index = concat_indices[0] if concat_indices else None

    p3_detail = next((i for i in backbone_blocks if strides[i] == 8), None)
    p4_detail = next((i for i in backbone_blocks if strides[i] == 16), None)
    last_backbone = backbone_indices[-1] if backbone_indices else None
    milestones = ["input"]
    for index in (p3_detail, p4_detail, last_backbone, *head_indices):
        if index is not None:
            layer_id = "m%d" % index
            if layer_id not in milestones:
                milestones.append(layer_id)

    arch = {
        "id": spec["id"],
        "name": spec["name"],
        "family": spec["family"],
        "year": spec["year"],
        "backboneBlock": backbone_block,
        "end2end": end2end,
        "dfl": dfl,
        "regMax": reg_max,
        "boxFormat": "xyxy" if end2end else "xywh",
        "headId": "m%d" % detect_index,
        "headInputs": head_inputs,
        "headRawTensor": None,
        "headAnchorIndexTensor": None,
        "attentionLayerId": ("m%d" % attention_index) if attention_index is not None else None,
        "attentionTensor": None,
        "defaultLayerId": "m%d" % default_index,
        "defaultConcatId": ("m%d" % default_concat_index) if default_concat_index is not None else None,
        "milestoneIds": milestones,
        "maxDet": max_det,
    }
    return {
        "modules": modules,
        "arch": arch,
        "detectIndex": detect_index,
        "nc": nc,
    }


def module_output(model, index):
    prefix = "/model.%d/" % index
    order = {}
    for order_index, node in enumerate(model.graph.node):
        for tensor in node.output:
            order[tensor] = order_index
    nodes = [node for node in model.graph.node if node.name.startswith(prefix)]
    if not nodes:
        return None
    produced, consumed = [], set()
    for node in nodes:
        produced.extend(node.output)
        consumed.update(node.input)
    candidates = [tensor for tensor in produced if tensor not in consumed]
    candidates.sort(key=lambda tensor: order.get(tensor, -1))
    return candidates[-1] if candidates else None


def attention_output(model, layer_index):
    if layer_index is None:
        return None
    prefix = "/model.%d/" % layer_index
    candidates = []
    for node in model.graph.node:
        if not node.name.startswith(prefix) or node.op_type != "Softmax" or not node.output:
            continue
        tensor = node.output[0]
        if not tensor:
            continue
        lowered = node.name.lower()
        if "dfl" in lowered:
            continue
        score = 2 if "attn" in lowered else 1
        candidates.append((score, node.name, tensor))
    if not candidates:
        raise SystemExit("attention Softmax tensor under %s not found" % prefix)
    candidates.sort(key=lambda item: item[0], reverse=True)
    return candidates[0][2]


def find_end2end_tensors(model, head_index):
    """从 output0 拓扑自动定位 TopK 前的原始头和输出行对齐的锚点下标。"""
    prefix = "/model.%d/" % head_index
    producer = {tensor: node for node in model.graph.node for tensor in node.output}
    out_node = producer.get("output0")
    if out_node is None:
        raise SystemExit("output0 producer not found")

    gather = None
    for tensor in out_node.input:
        node = producer.get(tensor)
        for _ in range(4):
            if node is None:
                break
            if node.op_type == "GatherElements" and len(node.input) >= 2 and node.name.startswith(prefix):
                gather = node
                break
            data_inputs = [name for name in node.input if name]
            if len(data_inputs) != 1:
                break
            node = producer.get(data_inputs[0])
        if gather is not None:
            break
    if gather is None:
        raise SystemExit("GatherElements branch under %s not found" % prefix)

    raw_tensor = None
    current = gather.input[0]
    seen = set()
    while current and current not in seen:
        seen.add(current)
        node = producer.get(current)
        if node is None:
            break
        if node.op_type == "Concat" and node.name.startswith(prefix):
            raw_tensor = node.output[0]
            break
        if node.op_type not in {"Split", "Transpose", "Reshape", "Squeeze", "Unsqueeze", "Identity", "Cast", "Slice"}:
            break
        if not node.input or not node.input[0]:
            break
        current = node.input[0]

    anchor_tensor = None
    current = gather.input[1]
    seen = set()
    while current and current not in seen:
        seen.add(current)
        node = producer.get(current)
        if node is None:
            break
        if node.op_type == "Gather" and node.name.startswith(prefix):
            anchor_tensor = node.output[0]
            break
        if node.op_type not in {"Tile", "Expand", "Reshape", "Squeeze", "Unsqueeze", "Identity", "Cast", "Slice"}:
            break
        if not node.input or not node.input[0]:
            break
        current = node.input[0]

    if not raw_tensor or not anchor_tensor:
        raise SystemExit(
            "end2end tensors not found under %s (raw=%r, anchor=%r)" % (prefix, raw_tensor, anchor_tensor)
        )
    return raw_tensor, anchor_tensor


def build_vi_map(model):
    value_info = {}
    for collection in (model.graph.value_info, model.graph.input, model.graph.output):
        for value in collection:
            value_info[value.name] = value
    return value_info


def shape_of(value_info, name):
    value = value_info.get(name)
    if value is None or not value.type.HasField("tensor_type"):
        return None
    dims = []
    for dim in value.type.tensor_type.shape.dim:
        if dim.HasField("dim_value"):
            dims.append(dim.dim_value)
        elif dim.HasField("dim_param"):
            dims.append(dim.dim_param)
        else:
            dims.append(None)
    return dims


def build_layers(model, value_info, info, attention_tensor):
    arch = info["arch"]
    layers = [
        {
            "id": "input",
            "name": "输入图像",
            "block": "Input",
            "group": "input",
            "stride": 1,
            "tensor": None,
            "shape": None,
            "desc": "原始 RGB 图像，进入网络前会被缩放并 letterbox 到统一尺寸。",
        },
        {
            "id": "pre",
            "name": "预处理 · Letterbox",
            "block": "Preprocess",
            "group": "input",
            "stride": 1,
            "tensor": model.graph.input[0].name,
            "shape": shape_of(value_info, model.graph.input[0].name),
            "desc": "等比缩放 + 灰边填充到正方形，像素归一化到 0~1；这就是网络真正看到的张量。",
        },
    ]
    for module in info["modules"]:
        index = module["index"]
        tensor = module_output(model, index)
        if tensor is None:
            continue
        entry = {
            "id": module["id"],
            "name": module["name"],
            "block": module["block"],
            "group": module["group"],
            "stride": module["stride"],
            "tensor": tensor,
            "shape": shape_of(value_info, tensor),
            "desc": module["desc"],
            "module": index,
        }
        if attention_tensor and module["id"] == arch.get("attentionLayerId"):
            entry["attentionTensor"] = attention_tensor
        layers.append(entry)

    if arch["end2end"]:
        output_name = "输出层 · 端到端 TopK"
        output_desc = (
            "端到端 One-to-One 检测头经 TopK 直接输出最多 %d 个最终检测框"
            "（[x1,y1,x2,y2,score,class_id]），无需 NMS。" % arch.get("maxDet", 300)
        )
    else:
        output_name = "输出层 · NMS 之后"
        output_desc = "三个尺度汇总的候选，经置信度筛选与非极大值抑制后得到最终检测框。"
    layers.append(
        {
            "id": "output",
            "name": output_name,
            "block": "Output",
            "group": "output",
            "stride": 1,
            "tensor": "output0",
            "shape": shape_of(value_info, "output0"),
            "desc": output_desc,
        }
    )
    return layers


def patch_outputs(model, layers, extra_tensors=None):
    extra_tensors = extra_tensors or {}
    value_info = build_vi_map(model)
    existing = {output.name for output in model.graph.output}
    added = []

    def add_output(tensor, fallback_type=onnx.TensorProto.FLOAT):
        if not tensor or tensor in existing:
            return
        value = value_info.get(tensor)
        elem_type = None
        has_rank = False
        if value is not None and value.type.HasField("tensor_type"):
            tensor_type = value.type.tensor_type
            elem_type = tensor_type.elem_type or None
            has_rank = tensor_type.HasField("shape") and len(tensor_type.shape.dim) > 0
        if value is not None and has_rank:
            output_value = value
        else:
            output_value = onnx.helper.make_tensor_value_info(
                tensor, elem_type or fallback_type, None
            )
        model.graph.output.append(output_value)
        existing.add(tensor)
        added.append(tensor)

    for layer in layers:
        add_output(layer.get("tensor"))
        add_output(layer.get("attentionTensor"))
    for tensor, fallback_type in extra_tensors.items():
        add_output(tensor, fallback_type)
    return added


def validate_runtime(model_id, onnx_path, imgsz, meta, layers):
    import onnxruntime as ort

    arch = meta["arch"]
    session = ort.InferenceSession(str(onnx_path), providers=["CPUExecutionProvider"])
    input_name = session.get_inputs()[0].name
    x = np.random.RandomState(7).rand(1, 3, imgsz, imgsz).astype(np.float32)
    outs = session.run(None, {input_name: x})
    results = {output.name: value for output, value in zip(session.get_outputs(), outs)}
    print("\n=== onnxruntime smoke test: %d outputs ===" % len(outs))
    for output, value in zip(session.get_outputs(), outs):
        print("  %-62s %s %s" % (output.name, list(value.shape), value.dtype))

    expected = set()
    for layer in layers:
        if layer.get("tensor"):
            expected.add(layer["tensor"])
        if layer.get("attentionTensor"):
            expected.add(layer["attentionTensor"])
    for key in ("headRawTensor", "headAnchorIndexTensor"):
        if arch.get(key):
            expected.add(arch[key])
    missing = sorted(expected - set(results))
    if missing:
        raise AssertionError("missing outputs: %s" % missing)

    nc = int(meta["nc"])
    head_anchors = sum((imgsz // int(item["stride"])) ** 2 for item in arch["headInputs"])
    output0 = results["output0"]

    if arch.get("attentionTensor"):
        attention = results[arch["attentionTensor"]]
        side = max(1, imgsz // 32)
        expected_attention = (1, 2, side * side, side * side)
        if tuple(attention.shape) != expected_attention:
            raise AssertionError(
                "attention shape %s != %s" % (tuple(attention.shape), expected_attention)
            )
        print("  attentionTensor %s shape=%s" % (arch["attentionTensor"], list(attention.shape)))

    if arch["end2end"]:
        max_det = int(arch.get("maxDet", 300))
        raw = results[arch["headRawTensor"]]
        anchor = results[arch["headAnchorIndexTensor"]]
        if tuple(output0.shape) != (1, max_det, 6):
            raise AssertionError("output0 shape %s != %s" % (tuple(output0.shape), (1, max_det, 6)))
        if tuple(raw.shape) != (1, 4 + nc, head_anchors):
            raise AssertionError("headRaw shape %s != %s" % (tuple(raw.shape), (1, 4 + nc, head_anchors)))
        if tuple(anchor.shape) != (1, max_det, 1) or anchor.dtype != np.int64:
            raise AssertionError(
                "headAnchorIndex shape/dtype %s %s != (1, %d, 1) int64"
                % (tuple(anchor.shape), anchor.dtype, max_det)
            )
        if int(anchor.min()) < 0 or int(anchor.max()) >= head_anchors:
            raise AssertionError(
                "headAnchorIndex out of range: [%d, %d]" % (int(anchor.min()), int(anchor.max()))
            )

        indices = anchor.reshape(-1)
        boxes = np.take(raw[:, :4, :], indices, axis=2).transpose(0, 2, 1)
        box_diff = float(np.abs(boxes - output0[:, :, :4]).max())
        class_ids = output0[:, :, 5].astype(np.int64)
        if int(class_ids.min()) < 0 or int(class_ids.max()) >= nc:
            raise AssertionError("output0 class ids out of range")
        selected_scores = np.take(raw[:, 4:, :], indices, axis=2).transpose(0, 2, 1)
        scores = np.take_along_axis(selected_scores, class_ids[..., None], axis=2)[..., 0]
        score_diff = float(np.abs(scores - output0[:, :, 4]).max())
        max_diff = max(box_diff, score_diff)
        if max_diff >= 1e-4:
            raise AssertionError("end2end gather mismatch: maxDiff=%.3e" % max_diff)
        print(
            "  end2end headRaw=%s %s, headAnchorIndex=%s %s, gather maxDiff=%.3e"
            % (
                arch["headRawTensor"],
                list(raw.shape),
                arch["headAnchorIndexTensor"],
                list(anchor.shape),
                max_diff,
            )
        )
    else:
        expected_output = (1, 4 + nc, head_anchors)
        if tuple(output0.shape) != expected_output:
            raise AssertionError("output0 shape %s != %s" % (tuple(output0.shape), expected_output))

    if model_id == "yolo11n" and len(outs) != 26:
        raise AssertionError("yolo11n output count %d != 26" % len(outs))
    print("  smoke test PASS: output0=%s, tensors=%d" % (list(output0.shape), len(outs)))


def export_one(model_id, args):
    from ultralytics import YOLO

    spec = MODEL_SPECS[model_id]
    if not spec["weights"].exists():
        raise SystemExit("weights not found: %s" % spec["weights"])

    destination = spec["onnx"]
    if args.name:
        destination = destination.parent / args.name
    destination.parent.mkdir(parents=True, exist_ok=True)

    print("\n========== %s ==========" % model_id)
    print(
        "exporting from %s imgsz=%d dynamic=%s opset=%d"
        % (spec["weights"].name, args.imgsz, not args.static, args.opset)
    )

    with tempfile.TemporaryDirectory(prefix="yolo_vis_export_%s_" % model_id) as tmp_dir:
        tmp_weight = Path(tmp_dir) / spec["weights"].name
        shutil.copy2(spec["weights"], tmp_weight)
        yolo = YOLO(str(tmp_weight))
        class_names = normalize_names(yolo.names)
        info = derive_model_info(yolo.model.float().eval(), model_id, args.imgsz, class_names)
        exported = Path(
            yolo.export(
                format="onnx",
                imgsz=args.imgsz,
                dynamic=not args.static,
                opset=args.opset,
                simplify=False,
                half=False,
                device="cpu",
                verbose=False,
            )
        )
        model = onnx.load(str(exported))

    print("exported ->", exported)
    try:
        model = onnx.shape_inference.infer_shapes(model, strict_mode=False)
    except Exception as exc:
        print("WARN shape inference failed:", exc)
    value_info = build_vi_map(model)

    arch = info["arch"]
    attention_layer_index = None
    if arch["attentionLayerId"]:
        attention_layer_index = int(arch["attentionLayerId"][1:])
    attention_tensor = attention_output(model, attention_layer_index)
    arch["attentionTensor"] = attention_tensor

    if arch["end2end"]:
        raw_tensor, anchor_tensor = find_end2end_tensors(model, info["detectIndex"])
        arch["headRawTensor"] = raw_tensor
        arch["headAnchorIndexTensor"] = anchor_tensor

    layers = build_layers(model, value_info, info, attention_tensor)
    extra_outputs = {}
    if arch.get("headRawTensor"):
        extra_outputs[arch["headRawTensor"]] = onnx.TensorProto.FLOAT
    if arch.get("headAnchorIndexTensor"):
        extra_outputs[arch["headAnchorIndexTensor"]] = onnx.TensorProto.INT64
    added = patch_outputs(model, layers, extra_outputs)
    print("added %d intermediate outputs" % len(added))

    onnx.save(model, str(destination))
    print("saved -> %s (%.2f MB)" % (destination, destination.stat().st_size / 1e6))

    meta = {
        "imgsz": args.imgsz,
        "dynamic": not args.static,
        "opset": args.opset,
        "nc": info["nc"],
        "classNames": class_names,
        "weights": spec["weights"].name,
        "groups": GROUP_LABEL,
        "attentionTensor": attention_tensor,
        "arch": arch,
    }
    spec["layers"].parent.mkdir(parents=True, exist_ok=True)
    spec["layers"].write_text(
        json.dumps({"meta": meta, "layers": layers}, ensure_ascii=False, indent=1),
        encoding="utf-8",
        newline="\n",
    )
    print("saved ->", spec["layers"])

    print("\n=== layers ===")
    for index, layer in enumerate(layers):
        print(
            "%2d  %-24s %-9s %-12s %s"
            % (index, layer["name"], layer["block"], layer["group"], layer["shape"])
        )

    validate_runtime(model_id, destination, args.imgsz, meta, layers)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", choices=MODEL_ORDER + ["all"], default=DEFAULT_MODEL)
    parser.add_argument("--imgsz", type=int, default=320)
    parser.add_argument("--opset", type=int, default=17)
    parser.add_argument("--static", action="store_true")
    parser.add_argument("--name", default=None, help="单模型导出时的 ONNX 文件名")
    args = parser.parse_args()

    model_ids = resolve_model_ids(args.model)
    if args.name and len(model_ids) > 1:
        parser.error("--name 只能用于单个 --model")
    for model_id in model_ids:
        export_one(model_id, args)

    registry = write_models_registry()
    print("\nsaved -> %s (default=%s, models=%s)" % (
        REGISTRY_PATH,
        registry["defaultModel"],
        ", ".join(item["id"] for item in registry["models"]),
    ))


if __name__ == "__main__":
    main()
