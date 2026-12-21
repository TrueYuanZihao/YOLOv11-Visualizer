"""验证三代 YOLO 导出结果：PyTorch vs ORT 数值一致性与中间张量完整性。"""
import argparse
import json
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "ultralytics-main"))

if not os.environ.get("YOLO_CONFIG_DIR"):
    _cfg_dir = Path(tempfile.gettempdir()) / "yolo11-visualizer-config"
    _cfg_dir.mkdir(parents=True, exist_ok=True)
    os.environ["YOLO_CONFIG_DIR"] = str(_cfg_dir)

TOOLS_DIR = Path(__file__).resolve().parent
if str(TOOLS_DIR) not in sys.path:
    sys.path.append(str(TOOLS_DIR))

import numpy as np
import onnxruntime as ort
import torch

from model_registry import DEFAULT_MODEL, MODEL_ORDER, MODEL_SPECS, resolve_model_ids


def first_output(value):
    if isinstance(value, torch.Tensor):
        return value
    if isinstance(value, (list, tuple)):
        for item in value:
            found = first_output(item)
            if found is not None:
                return found
    if isinstance(value, dict):
        for item in value.values():
            found = first_output(item)
            if found is not None:
                return found
    return None


def verify_end2end(arch, res, output0, imgsz, nc):
    raw_name = arch.get("headRawTensor")
    anchor_name = arch.get("headAnchorIndexTensor")
    if not raw_name or not anchor_name:
        raise AssertionError("end2end arch 缺少 headRawTensor / headAnchorIndexTensor")
    if raw_name not in res or anchor_name not in res:
        raise AssertionError("end2end 张量未在 ORT 输出中暴露")

    raw = res[raw_name]
    anchor = res[anchor_name]
    max_det = int(arch.get("maxDet", 300))
    head_anchors = sum((imgsz // int(item["stride"])) ** 2 for item in arch["headInputs"])
    if tuple(raw.shape) != (1, 4 + nc, head_anchors):
        raise AssertionError(
            "headRaw shape %s != %s" % (tuple(raw.shape), (1, 4 + nc, head_anchors))
        )
    if tuple(anchor.shape) != (1, max_det, 1) or anchor.dtype != np.int64:
        raise AssertionError(
            "headAnchorIndex shape/dtype %s %s != (1, %d, 1) int64"
            % (tuple(anchor.shape), anchor.dtype, max_det)
        )
    if int(anchor.min()) < 0 or int(anchor.max()) >= head_anchors:
        raise AssertionError(
            "headAnchorIndex 越界: [%d, %d]，允许 [0, %d]"
            % (int(anchor.min()), int(anchor.max()), head_anchors - 1)
        )

    indices = anchor.reshape(-1)
    boxes = np.take(raw[:, :4, :], indices, axis=2).transpose(0, 2, 1)
    box_diff = float(np.abs(boxes - output0[:, :, :4]).max())
    class_ids = output0[:, :, 5].astype(np.int64)
    selected_scores = np.take(raw[:, 4:, :], indices, axis=2).transpose(0, 2, 1)
    scores = np.take_along_axis(selected_scores, class_ids[..., None], axis=2)[..., 0]
    score_diff = float(np.abs(scores - output0[:, :, 4]).max())
    max_diff = max(box_diff, score_diff)
    if max_diff >= 1e-4:
        raise AssertionError("headRaw/Index 与 output0 不一致: maxDiff=%.3e" % max_diff)
    print("headRawTensor      :", raw_name, list(raw.shape), raw.dtype)
    print("headAnchorIndex    :", anchor_name, list(anchor.shape), anchor.dtype,
          "range=[%d, %d]" % (int(anchor.min()), int(anchor.max())))
    print("end2end gather diff: %.3e (box %.3e / score %.3e)" % (max_diff, box_diff, score_diff))
    return max_diff


def compare_output0(ort_output, torch_output, end2end, atol=1e-3):
    """对比 output0；YOLO26 端到端 TopK 对近等分候选做顺序无关的严格对齐。"""
    if ort_output.shape != torch_output.shape:
        return False, {"mode": "shape_mismatch"}
    diff = np.abs(ort_output - torch_output)
    direct = {
        "mode": "direct",
        "max_abs": float(diff.max()),
        "mean_abs": float(diff.mean()),
        "direct_ok": bool(np.allclose(ort_output, torch_output, atol=atol, rtol=0.0)),
    }
    if direct["direct_ok"] or not end2end:
        return direct["direct_ok"], direct

    # TopK 在数值近等分时可能交换行顺序，甚至在 TopK 截断边界替换极低分候选；
    # 因此对端到端输出做一一对应匹配，只允许截断边界附近的低分候选存在差异。
    reference = torch_output[0].astype(np.float64)
    candidate = ort_output[0].astype(np.float64)
    count = reference.shape[0]
    if candidate.shape[0] != count:
        return False, direct
    distances = np.abs(candidate[:, None, :] - reference[None, :, :]).max(axis=2)
    order = np.argsort(distances, axis=None)
    matched_ort = set()
    matched_torch = set()
    matched_diffs = []
    for flat_index in order:
        row, col = divmod(int(flat_index), count)
        distance = float(distances[row, col])
        if distance > atol:
            break
        if row in matched_ort or col in matched_torch:
            continue
        matched_ort.add(row)
        matched_torch.add(col)
        matched_diffs.append(distance)
        if len(matched_ort) == count:
            break

    unmatched_ort = [i for i in range(count) if i not in matched_ort]
    unmatched_torch = [i for i in range(count) if i not in matched_torch]
    score_sorted_diff = float(
        np.abs(np.sort(ort_output[0, :, 4]) - np.sort(torch_output[0, :, 4])).max()
    )
    min_score = float(min(ort_output[0, :, 4].min(), torch_output[0, :, 4].min()))
    unmatched_scores = [float(ort_output[0, i, 4]) for i in unmatched_ort] + [
        float(torch_output[0, j, 4]) for j in unmatched_torch
    ]
    max_unmatched_score = max(unmatched_scores) if unmatched_scores else 0.0
    allowed_unmatched = max(1, int(np.ceil(0.01 * count)))
    tie_ok = bool(
        len(unmatched_ort) <= allowed_unmatched
        and len(unmatched_torch) <= allowed_unmatched
        and len(matched_ort) >= count - allowed_unmatched
        and score_sorted_diff <= atol
        and all(score <= min_score + atol for score in unmatched_scores)
    )
    info = dict(direct)
    info.update(
        {
            "mode": "topk_tie_aware",
            "matched": len(matched_ort),
            "total": count,
            "max_matched": max(matched_diffs) if matched_diffs else 0.0,
            "score_sorted_diff": score_sorted_diff,
            "unmatched_ort": len(unmatched_ort),
            "unmatched_torch": len(unmatched_torch),
            "max_unmatched_score": max_unmatched_score,
            "min_score": min_score,
        }
    )
    return tie_ok, info


def verify_one(model_id):
    spec = MODEL_SPECS[model_id]
    if not spec["weights"].exists():
        raise AssertionError("weights not found: %s" % spec["weights"])
    if not spec["onnx"].exists():
        raise AssertionError("ONNX not found: %s" % spec["onnx"])
    if not spec["layers"].exists():
        raise AssertionError("layers.json not found: %s" % spec["layers"])

    layers_doc = json.loads(spec["layers"].read_text(encoding="utf-8"))
    meta = layers_doc["meta"]
    arch = meta.get("arch") or {}
    layers = layers_doc["layers"]
    imgsz = int(meta.get("imgsz", 320))
    nc = int(meta["nc"])
    x = np.random.RandomState(7).rand(1, 3, imgsz, imgsz).astype(np.float32)

    checkpoint = torch.load(str(spec["weights"]), map_location="cpu", weights_only=False)
    torch_model = checkpoint["model"] if isinstance(checkpoint, dict) and "model" in checkpoint else checkpoint
    torch_model = torch_model.float().eval()
    with torch.no_grad():
        torch_value = first_output(torch_model(torch.from_numpy(x)))
    if torch_value is None:
        raise AssertionError("PyTorch forward returned no tensor")
    torch_output = torch_value.detach().cpu().numpy()

    session = ort.InferenceSession(str(spec["onnx"]), providers=["CPUExecutionProvider"])
    names = [output.name for output in session.get_outputs()]
    outputs = session.run(None, {session.get_inputs()[0].name: x})
    res = dict(zip(names, outputs))
    if "output0" not in res:
        raise AssertionError("ORT 输出缺少 output0")
    ort_output = res["output0"]
    if ort_output.shape != torch_output.shape:
        raise AssertionError(
            "output0 shape mismatch: torch=%s ort=%s" % (torch_output.shape, ort_output.shape)
        )

    end2end = bool(arch.get("end2end"))
    numeric_ok, numeric_info = compare_output0(ort_output, torch_output, end2end, atol=1e-3)

    print("\n========== VERIFY %s ==========" % model_id)
    print("torch output0     :", list(torch_output.shape), torch_output.dtype)
    print("ort   output0     :", list(ort_output.shape), ort_output.dtype)
    print("ORT outputs       :", len(names))
    print("direct max diff   : %.3e" % numeric_info["max_abs"])
    print("direct mean diff  : %.3e" % numeric_info["mean_abs"])
    if numeric_info["mode"] == "direct":
        print("allclose(1e-3)    :", numeric_ok)
    else:
        print("direct row-wise   :", numeric_info["direct_ok"], "(TopK near-tie order)")
        print("allclose(1e-3)    :", numeric_ok, "(candidate-aligned)")
        print(
            "aligned match     : %d / %d within 1e-3 (max matched diff %.3e)"
            % (numeric_info["matched"], numeric_info["total"], numeric_info["max_matched"])
        )
        print("score-sorted diff : %.3e" % numeric_info["score_sorted_diff"])
        print(
            "TopK cutoff tie   : unmatched %d/%d, max score %.3e (min score %.3e)"
            % (
                numeric_info["unmatched_ort"],
                numeric_info["unmatched_torch"],
                numeric_info["max_unmatched_score"],
                numeric_info["min_score"],
            )
        )
    print("numeric check     :", "PASS (atol=1e-3)" if numeric_ok else "FAIL")
    if not numeric_ok:
        raise AssertionError(
            "output0 numeric check failed (mode=%s, max diff %.3e)"
            % (numeric_info["mode"], numeric_info["max_abs"])
        )

    checked = 0
    for layer in layers:
        tensor = layer.get("tensor")
        if tensor:
            if tensor not in res:
                raise AssertionError("layer %s tensor missing in ORT outputs: %s" % (layer["id"], tensor))
            value = res[tensor]
            if not isinstance(value, np.ndarray) or value.size == 0:
                raise AssertionError("layer %s tensor empty/unreadable: %s" % (layer["id"], tensor))
            checked += 1
        attention = layer.get("attentionTensor")
        if attention and attention not in res:
            raise AssertionError("layer %s attentionTensor missing: %s" % (layer["id"], attention))

    attention_tensor = meta.get("attentionTensor") or arch.get("attentionTensor")
    if attention_tensor:
        attention_value = res.get(attention_tensor)
        if attention_value is None:
            raise AssertionError("attentionTensor missing in ORT outputs: %s" % attention_tensor)
        side = max(1, imgsz // 32)
        expected_attention = (1, 2, side * side, side * side)
        if tuple(attention_value.shape) != expected_attention:
            raise AssertionError(
                "attention shape %s != %s" % (tuple(attention_value.shape), expected_attention)
            )
        print("attentionTensor   :", attention_tensor, list(attention_value.shape))
    else:
        if arch and (arch.get("attentionLayerId") or arch.get("attentionTensor")):
            raise AssertionError("arch 声明了注意力层但 meta.attentionTensor 为空")
        if model_id == "yolov8n":
            print("attentionTensor   : null (该模型无 C2PSA)")

    if end2end:
        verify_end2end(arch, res, ort_output, imgsz, nc)
    else:
        head_anchors = sum((imgsz // int(item["stride"])) ** 2 for item in arch.get("headInputs", [])) \
            if arch.get("headInputs") else sum((imgsz // s) ** 2 for s in (8, 16, 32))
        expected_output = (1, 4 + nc, head_anchors)
        if tuple(ort_output.shape) != expected_output:
            raise AssertionError(
                "output0 shape %s != %s" % (tuple(ort_output.shape), expected_output)
            )

    if model_id == "yolo11n" and len(names) != 26:
        raise AssertionError("yolo11n output count %d != 26" % len(names))
    print("layer tensors     : %d / %d readable" % (checked, checked))
    print("VERIFY %s: PASS" % model_id)
    return True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", choices=MODEL_ORDER + ["all"], default=DEFAULT_MODEL)
    args = parser.parse_args()
    model_ids = resolve_model_ids(args.model)

    ok_all = True
    for model_id in model_ids:
        try:
            verify_one(model_id)
        except Exception as exc:
            ok_all = False
            print("\nVERIFY %s: FAIL - %s" % (model_id, exc))

    if len(model_ids) > 1:
        print("\nVERIFY ALL: %s" % ("PASS" if ok_all else "FAIL"))
    else:
        print("\nVERIFY: %s" % ("PASS" if ok_all else "FAIL"))
    sys.exit(0 if ok_all else 1)


if __name__ == "__main__":
    main()
