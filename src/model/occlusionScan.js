/* 自动遮挡敏感度扫描引擎（纯算法，不耦合 React）。
   每个网格格点都用真实 ONNX 前向只取 output0，按同类别 + IoU >= 0.30
   匹配基线目标框并取连续最高类别分数，计算 delta = baseScore - pertScore。 */
import { PAD } from './preprocess.js';

export const OCCLUSION_IOU_THRESHOLD = 0.3;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function createAbortError() {
  if (typeof DOMException === 'function') return new DOMException('遮挡扫描已中止', 'AbortError');
  const err = new Error('遮挡扫描已中止');
  err.name = 'AbortError';
  return err;
}

function throwIfAborted(signal) {
  if (signal && signal.aborted) throw createAbortError();
}

function boxIoU(a, b) {
  const ix1 = Math.max(a.x1, b.x1);
  const iy1 = Math.max(a.y1, b.y1);
  const ix2 = Math.min(a.x2, b.x2);
  const iy2 = Math.min(a.y2, b.y2);
  const iw = ix2 - ix1;
  const ih = iy2 - iy1;
  if (iw <= 0 || ih <= 0) return 0;
  const inter = iw * ih;
  const ua = (a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - inter;
  return ua > 0 ? inter / ua : 0;
}

function rectsIntersect(a, b) {
  if (!a || !b) return false;
  const ix1 = Math.max(a.x1, b.x1);
  const iy1 = Math.max(a.y1, b.y1);
  const ix2 = Math.min(a.x2, b.x2);
  const iy2 = Math.min(a.y2, b.y2);
  return ix2 - ix1 > 0 && iy2 - iy1 > 0;
}

/** 生成 gridSize × gridSize 个遮挡格，patchSize 为以格点中心为中心的方块边长。 */
export function buildOcclusionGrid(imgsz = 320, gridSize = 6, patchSize = 64) {
  const S = Math.max(1, Math.round(imgsz));
  const N = Math.max(1, Math.round(gridSize));
  const P = Math.max(1, Math.round(patchSize));
  const step = S / N;
  const cells = [];

  for (let r = 0; r < N; r++) {
    for (let c = 0; c < N; c++) {
      const cx = (c + 0.5) * step;
      const cy = (r + 0.5) * step;
      const x1 = clamp(Math.round(cx - P / 2), 0, S);
      const y1 = clamp(Math.round(cy - P / 2), 0, S);
      const x2 = clamp(Math.round(cx + P / 2), 0, S);
      const y2 = clamp(Math.round(cy + P / 2), 0, S);
      cells.push({
        index: r * N + c,
        r,
        c,
        cx,
        cy,
        rect: { x1, y1, x2, y2 },
      });
    }
  }
  return cells;
}

/** 从检测头原始张量 [1, 84, 2100] 中直接扫描：同类别且与目标框 IoU >= iouThr 的最高类别分数。
    boxFormat 决定前 4 个通道是 xywh（YOLOv8/11）还是 xyxy（YOLO26 headRawTensor）。 */
export function targetScoreFromOutput(
  output,
  targetDet,
  iouThr = OCCLUSION_IOU_THRESHOLD,
  boxFormat = 'xywh',
) {
  if (!output || !output.data || !output.dims || !targetDet) {
    return { score: 0, matched: false, bestIou: 0, scoreIou: 0 };
  }
  const dims = output.dims;
  if (dims.length < 3) return { score: 0, matched: false, bestIou: 0, scoreIou: 0 };

  const n = dims[2];
  const nc = dims[1] - 4;
  const classId = targetDet.classId;
  if (!Number.isFinite(classId) || classId < 0 || classId >= nc) {
    return { score: 0, matched: false, bestIou: 0, scoreIou: 0 };
  }

  const data = output.data;
  const classOffset = (4 + classId) * n;
  let matched = false;
  let bestScore = 0;
  let bestIou = 0;
  let scoreIou = 0;
  const xyxy = boxFormat === 'xyxy';

  for (let i = 0; i < n; i++) {
    let box;
    if (xyxy) {
      box = {
        x1: data[i],
        y1: data[n + i],
        x2: data[2 * n + i],
        y2: data[3 * n + i],
      };
    } else {
      const cx = data[i];
      const cy = data[n + i];
      const w = data[2 * n + i];
      const h = data[3 * n + i];
      box = {
        x1: cx - w / 2,
        y1: cy - h / 2,
        x2: cx + w / 2,
        y2: cy + h / 2,
      };
    }
    const iou = boxIoU(box, targetDet);
    if (iou < iouThr) continue;
    const score = data[classOffset + i];
    if (!matched || score > bestScore) {
      bestScore = score;
      scoreIou = iou;
      matched = true;
    }
    if (iou > bestIou) bestIou = iou;
  }

  return {
    score: matched ? bestScore : 0,
    matched,
    bestIou: matched ? bestIou : 0,
    scoreIou: matched ? scoreIou : 0,
  };
}

/**
 * 串行扫描全部网格：每格在复用的离屏画布上复制底图、填充遮挡块、调用 runOutput(canvas, signal)。
 * runOutput 负责只请求 output0；遇到 AbortSignal 立即停止并抛出 AbortError。
 */
export async function runOcclusionScan({
  baseCanvas,
  targetDet,
  imgsz = 320,
  gridSize = 6,
  patchSize = 64,
  tool = 'gray',
  runOutput,
  signal,
  onProgress,
  onCellStart,
  outputTensorName = 'output0',
  boxFormat = 'xywh',
}) {
  if (!baseCanvas) throw new Error('缺少基线输入画布');
  if (!targetDet) throw new Error('缺少遮挡观察目标');
  if (typeof runOutput !== 'function') throw new Error('缺少 output0 推理回调');
  throwIfAborted(signal);

  const S = Math.max(1, Math.round(imgsz));
  const cells = buildOcclusionGrid(S, gridSize, patchSize);
  const total = cells.length;
  const workCanvas = document.createElement('canvas');
  workCanvas.width = S;
  workCanvas.height = S;
  const ctx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('无法创建离屏遮挡画布');

  const fill = tool === 'black' ? '#000000' : 'rgb(' + PAD + ',' + PAD + ',' + PAD + ')';
  const baseScore = targetDet.score;
  const results = [];
  let maxPos = -Infinity;
  let minNeg = Infinity;
  const started = performance.now();

  for (const cell of cells) {
    throwIfAborted(signal);
    ctx.drawImage(baseCanvas, 0, 0, S, S);
    ctx.fillStyle = fill;
    ctx.fillRect(cell.rect.x1, cell.rect.y1, cell.rect.x2 - cell.rect.x1, cell.rect.y2 - cell.rect.y1);

    if (onCellStart) onCellStart(cell);
    const outputMap = await runOutput(workCanvas, signal);
    throwIfAborted(signal);
    const output = pickOutput(outputMap, outputTensorName);
    const scored = targetScoreFromOutput(output, targetDet, OCCLUSION_IOU_THRESHOLD, boxFormat);
    const pertScore = scored.score;
    const delta = baseScore - pertScore;
    const cellResult = {
      ...cell,
      pertScore,
      delta,
      matched: scored.matched,
      bestIou: scored.bestIou,
    };
    results.push(cellResult);
    if (delta > maxPos) maxPos = delta;
    if (delta < minNeg) minNeg = delta;

    if (onProgress) {
      onProgress({
        done: results.length,
        total,
        r: cell.r,
        c: cell.c,
        index: cell.index,
        pertScore,
        delta,
        grid: results.slice(),
        maxPos,
        minNeg,
        elapsedMs: performance.now() - started,
        cell: cellResult,
      });
    }
  }

  return {
    cells: results,
    grid: results,
    total,
    gridSize,
    patchSize,
    tool,
    outputTensorName,
    boxFormat,
    baseScore,
    maxPos: results.length ? maxPos : 0,
    minNeg: results.length ? minNeg : 0,
    elapsedMs: performance.now() - started,
    targetDet,
  };
}

function pickOutput(outputMap, tensorName) {
  if (!outputMap) return null;
  if (outputMap.data && outputMap.dims) return outputMap;
  if (tensorName && outputMap[tensorName]) return outputMap[tensorName];
  if (outputMap.output0) return outputMap.output0;
  return null;
}

/** 汇总 Top-3 最敏感格点、最负贡献格点与 Top-1 是否与目标框相交。 */
export function summarizeOcclusion(cells = [], targetDet = null) {
  const valid = (cells || []).filter((cell) => cell && Number.isFinite(cell.delta));
  if (!valid.length) {
    return {
      scanned: 0,
      top3: [],
      mostSensitive: null,
      mostNegative: null,
      topIntersectsTarget: false,
      maxPos: 0,
      minNeg: 0,
      meanDelta: 0,
    };
  }

  const sorted = valid.slice().sort((a, b) => b.delta - a.delta || a.index - b.index);
  const top3 = sorted.slice(0, 3).map((cell) => ({
    ...cell,
    intersectsTarget: rectsIntersect(cell.rect, targetDet),
  }));
  const minCell = valid.reduce((min, cell) => (cell.delta < min.delta ? cell : min), valid[0]);
  const mostNegative = minCell.delta < -0.01
    ? { ...minCell, intersectsTarget: rectsIntersect(minCell.rect, targetDet) }
    : null;
  const meanDelta = valid.reduce((sum, cell) => sum + cell.delta, 0) / valid.length;

  return {
    scanned: valid.length,
    top3,
    mostSensitive: top3[0],
    mostNegative,
    topIntersectsTarget: !!(top3[0] && top3[0].intersectsTarget),
    maxPos: sorted[0].delta,
    minNeg: minCell.delta,
    meanDelta,
  };
}
