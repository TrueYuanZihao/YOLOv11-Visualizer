"""三代 YOLO 可视化模型的共享路径契约与注册表生成。"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODELS_DIR = ROOT / "public" / "models"
REGISTRY_PATH = MODELS_DIR / "models.json"

DEFAULT_MODEL = "yolo11n"
MODEL_ORDER = ["yolov8n", "yolo11n", "yolo26n"]


def _make_spec(
    *,
    model_id,
    name,
    short_name,
    family,
    year,
    summary,
    highlights,
    weights_name,
    model_path,
    layers_path,
    graph_path,
    fallback_capabilities,
):
    weights = ROOT / "ultralytics-main" / "ultralytics" / weights_name
    return {
        "id": model_id,
        "name": name,
        "shortName": short_name,
        "family": family,
        "year": year,
        "summary": summary,
        "highlights": list(highlights),
        "weights": weights,
        "onnx": ROOT / "public" / model_path,
        "layers": ROOT / "public" / layers_path,
        "graph": ROOT / "public" / graph_path,
        "modelPath": model_path,
        "layersPath": layers_path,
        "graphPath": graph_path,
        "graphSource": "public/" + model_path,
        "fallbackCapabilities": dict(fallback_capabilities),
    }


MODEL_SPECS = {
    "yolov8n": _make_spec(
        model_id="yolov8n",
        name="YOLOv8n",
        short_name="v8n",
        family="YOLOv8",
        year=2023,
        summary="以 C2f 主干与解耦检测头建立经典 Anchor-Free 基线，采用 DFL 回归与 NMS 后处理。",
        highlights=["C2f 主干", "无 C2PSA 注意力", "DFL + NMS", "23 个可视化模块"],
        weights_name="yolov8n.pt",
        model_path="models/yolov8n/model.onnx",
        layers_path="models/yolov8n/layers.json",
        graph_path="models/yolov8n/graph.json",
        fallback_capabilities={
            "backboneBlock": "C2f",
            "hasAttention": False,
            "end2end": False,
            "dfl": True,
            "regMax": 16,
            "moduleCount": 23,
        },
    ),
    "yolo11n": _make_spec(
        model_id="yolo11n",
        name="YOLO11n",
        short_name="11n",
        family="YOLO11",
        year=2024,
        summary="C3k2 主干搭配 SPPF 与 C2PSA 自注意力，兼顾多尺度特征融合与位置敏感建模。",
        highlights=["C3k2 主干", "m10 C2PSA 双头注意力", "DFL + NMS", "24 个可视化模块"],
        weights_name="yolo11n.pt",
        model_path="models/yolo11n_vis.onnx",
        layers_path="models/layers.json",
        graph_path="models/graph.json",
        fallback_capabilities={
            "backboneBlock": "C3k2",
            "hasAttention": True,
            "end2end": False,
            "dfl": True,
            "regMax": 16,
            "moduleCount": 24,
        },
    ),
    "yolo26n": _make_spec(
        model_id="yolo26n",
        name="YOLO26n",
        short_name="26n",
        family="YOLO26",
        year=2026,
        summary="C3k2 与 C2PSA 主干配合端到端 One-to-One 检测头，直接输出 300 个框，无 DFL、无 NMS。",
        highlights=["C3k2 主干", "m10 C2PSA 双头注意力", "端到端无 NMS", "无 DFL · regMax=1", "24 个可视化模块"],
        weights_name="yolo26n.pt",
        model_path="models/yolo26n/model.onnx",
        layers_path="models/yolo26n/layers.json",
        graph_path="models/yolo26n/graph.json",
        fallback_capabilities={
            "backboneBlock": "C3k2",
            "hasAttention": True,
            "end2end": True,
            "dfl": False,
            "regMax": 1,
            "moduleCount": 24,
        },
    ),
}


def resolve_model_ids(value):
    """把 --model 参数解析为按演进顺序排列的模型 id 列表。"""
    value = value or DEFAULT_MODEL
    if value == "all":
        return list(MODEL_ORDER)
    if value not in MODEL_SPECS:
        raise SystemExit("unknown model %r (expected: %s, all)" % (value, ", ".join(MODEL_ORDER)))
    return [value]


def _read_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def build_registry_entry(model_id, layers_doc=None):
    """按真实 ONNX 文件大小与 layers.json 元信息生成注册表条目。"""
    spec = MODEL_SPECS[model_id]
    if not spec["onnx"].exists():
        return None
    fallback = spec["fallbackCapabilities"]
    layers_doc = layers_doc if layers_doc is not None else _read_json(spec["layers"])
    meta = (layers_doc or {}).get("meta") or {}
    arch = meta.get("arch") or {}
    layers = (layers_doc or {}).get("layers") or []
    module_ids = [L["module"] for L in layers if isinstance(L.get("module"), int)]
    module_count = (max(module_ids) + 1) if module_ids else fallback["moduleCount"]
    capabilities = {
        "backboneBlock": arch.get("backboneBlock") or fallback["backboneBlock"],
        "hasAttention": bool(arch.get("attentionTensor") or arch.get("attentionLayerId")) if arch else fallback["hasAttention"],
        "end2end": bool(arch.get("end2end")) if "end2end" in arch else fallback["end2end"],
        "dfl": bool(arch.get("dfl")) if "dfl" in arch else fallback["dfl"],
        "regMax": int(arch.get("regMax", fallback["regMax"])),
        "moduleCount": int(module_count),
    }
    return {
        "id": spec["id"],
        "name": spec["name"],
        "shortName": spec["shortName"],
        "family": spec["family"],
        "year": spec["year"],
        "summary": spec["summary"],
        "highlights": list(spec["highlights"]),
        "weightsSizeMB": round(spec["onnx"].stat().st_size / 1e6, 2),
        "modelPath": spec["modelPath"],
        "layersPath": spec["layersPath"],
        "graphPath": spec["graphPath"],
        "capabilities": capabilities,
    }


def write_models_registry():
    """生成 public/models/models.json，只收录当前磁盘上真实存在的模型。"""
    entries = []
    for model_id in MODEL_ORDER:
        entry = build_registry_entry(model_id)
        if entry is not None:
            entries.append(entry)
    doc = {"defaultModel": DEFAULT_MODEL, "models": entries}
    REGISTRY_PATH.parent.mkdir(parents=True, exist_ok=True)
    REGISTRY_PATH.write_text(
        json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n"
    )
    return doc
