/* 反事实沙盒算法层（纯函数，不依赖 React）。
   输入干预直接在 320×320 letterbox 画布上修改像素；
   检测配对、同层差值、全网 23 层扰动全部来自真实 ONNX 前向返回的张量。 */
import { PAD } from './preprocess.js';

export const PERTURB_TOOLS = ['gray', 'black', 'mosaic', 'noise'];
export const DROP_DELTA_THRESHOLD = -0.2;
export const MATCH_IOU_THRESHOLD = 0.3;

const MOSAIC_BLOCK = 12;
const NOISE_SIGMA = 72;
const noiseFields = new Map();

function clampByte(v) {
  return v <= 0 ? 0 : v >= 255 ? 255 : v | 0;
}

function readRect(rect) {
  if (Array.isArray(rect)) return { x1: rect[0], y1: rect[1], x2: rect[2], y2: rect[3] };
  return rect || { x1: 0, y1: 0, x2: 0, y2: 0 };
}

function clampRect(rect, W, H) {
  const r = readRect(rect);
  const xa = Math.max(0, Math.min(W, Math.min(r.x1, r.x2)));
  const ya = Math.max(0, Math.min(H, Math.min(r.y1, r.y2)));
  const xb = Math.max(0, Math.min(W, Math.max(r.x1, r.x2)));
  const yb = Math.max(0, Math.min(H, Math.max(r.y1, r.y2)));
  return { x1: xa, y1: ya, x2: xb, y2: yb };
}

/* 按像素坐标哈希的确定性高斯噪声（Box-Muller 之外的 4 项求和近似标准正态）。 */
function hash01(x, y, salt) {
  let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263) ^ Math.imul(salt + 1, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function gaussianAt(x, y, c) {
  const base = c * 4;
  const sum = hash01(x, y, base) + hash01(x, y, base + 1) + hash01(x, y, base + 2) + hash01(x, y, base + 3);
  return (sum - 2) * 1.7320508075688772;
}

function noiseFieldFor(W, H) {
  const key = W + 'x' + H;
  const cached = noiseFields.get(key);
  if (cached) return cached;
  const field = new Float32Array(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const off = (y * W + x) * 3;
      field[off] = gaussianAt(x, y, 0);
      field[off + 1] = gaussianAt(x, y, 1);
      field[off + 2] = gaussianAt(x, y, 2);
    }
  }
  noiseFields.set(key, field);
  return field;
}

function strokeMask(op, W, H) {
  const raw = Array.isArray(op.points) ? op.points : [];
  const points = raw.map((p) => (Array.isArray(p) ? { x: p[0], y: p[1] } : { x: p.x, y: p.y }))
    .filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (!points.length) return null;
  const radius = Math.max(1, op.radius || 16);
  const r2 = radius * radius;
  const mask = new Uint8Array(W * H);
  let minX = W;
  let minY = H;
  let maxX = -1;
  let maxY = -1;

  const stamp = (cx, cy) => {
    const x0 = Math.max(0, Math.floor(cx - radius));
    const x1 = Math.min(W - 1, Math.ceil(cx + radius));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const y1 = Math.min(H - 1, Math.ceil(cy + radius));
    if (x0 > x1 || y0 > y1) return;
    if (x0 < minX) minX = x0;
    if (x1 > maxX) maxX = x1;
    if (y0 < minY) minY = y0;
    if (y1 > maxY) maxY = y1;
    for (let y = y0; y <= y1; y++) {
      const dy = y + 0.5 - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x + 0.5 - cx;
        if (dx * dx + dy * dy <= r2) mask[y * W + x] = 1;
      }
    }
  };

  if (points.length === 1) {
    stamp(points[0].x, points[0].y);
  } else {
    const step = Math.max(1, radius * 0.3);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      const n = Math.max(1, Math.ceil(dist / step));
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        stamp(a.x + dx * t, a.y + dy * t);
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return { mask, minX, minY, maxX, maxY };
}

function rectMask(op, W, H) {
  const r = clampRect(op.rect, W, H);
  const mask = new Uint8Array(W * H);
  const x0 = Math.floor(r.x1);
  const x1 = Math.min(W - 1, Math.ceil(r.x2) - 1);
  const y0 = Math.floor(r.y1);
  const y1 = Math.min(H - 1, Math.ceil(r.y2) - 1);
  if (op.invert) {
    mask.fill(1);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) mask[y * W + x] = 0;
    }
    return { mask, minX: 0, minY: 0, maxX: W - 1, maxY: H - 1 };
  }
  if (x0 > x1 || y0 > y1) return null;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) mask[y * W + x] = 1;
  }
  return { mask, minX: x0, minY: y0, maxX: x1, maxY: y1 };
}

/** 把一组干预操作产生的像素掩码做并集，返回去重后的真实遮盖面积。 */
export function computeMaskCoverage(ops = [], width = 320, height = 320) {
  const W = Math.max(1, Math.floor(Number(width) || 320));
  const H = Math.max(1, Math.floor(Number(height) || 320));
  const totalPixels = W * H;
  const union = new Uint8Array(totalPixels);
  let coveredPixels = 0;

  for (const op of ops || []) {
    if (!op) continue;
    const maskInfo = op.kind === 'stroke' ? strokeMask(op, W, H) : rectMask(op, W, H);
    if (!maskInfo) continue;
    const { mask, minX, minY, maxX, maxY } = maskInfo;
    for (let y = minY; y <= maxY; y++) {
      const row = y * W;
      for (let x = minX; x <= maxX; x++) {
        const i = row + x;
        if (mask[i] && !union[i]) {
          union[i] = 1;
          coveredPixels++;
        }
      }
    }
  }

  return {
    coveredPixels,
    totalPixels,
    ratio: totalPixels > 0 ? coveredPixels / totalPixels : 0,
  };
}

function applyTool(data, maskInfo, tool, W, H) {
  const { mask, minX, minY, maxX, maxY } = maskInfo;

  if (tool === 'gray' || tool === 'black') {
    const value = tool === 'gray' ? PAD : 0;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const i = y * W + x;
        if (!mask[i]) continue;
        const j = i * 4;
        data[j] = value;
        data[j + 1] = value;
        data[j + 2] = value;
        data[j + 3] = 255;
      }
    }
    return;
  }

  if (tool === 'noise') {
    const field = noiseFieldFor(W, H);
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const i = y * W + x;
        if (!mask[i]) continue;
        const j = i * 4;
        const n = i * 3;
        data[j] = clampByte(data[j] + field[n] * NOISE_SIGMA);
        data[j + 1] = clampByte(data[j + 1] + field[n + 1] * NOISE_SIGMA);
        data[j + 2] = clampByte(data[j + 2] + field[n + 2] * NOISE_SIGMA);
        data[j + 3] = 255;
      }
    }
    return;
  }

  /* mosaic：按全画布固定 12px 网格，求网格内被覆盖像素的均色再回填。 */
  const src = new Uint8ClampedArray(data);
  const block = MOSAIC_BLOCK;
  const bx0 = Math.floor(minX / block) * block;
  const by0 = Math.floor(minY / block) * block;
  for (let by = by0; by <= maxY; by += block) {
    const yEnd = Math.min(H, by + block);
    for (let bx = bx0; bx <= maxX; bx += block) {
      const xEnd = Math.min(W, bx + block);
      let r = 0;
      let g = 0;
      let b = 0;
      let count = 0;
      for (let y = by; y < yEnd; y++) {
        for (let x = bx; x < xEnd; x++) {
          const i = y * W + x;
          if (!mask[i]) continue;
          const j = i * 4;
          r += src[j];
          g += src[j + 1];
          b += src[j + 2];
          count++;
        }
      }
      if (!count) continue;
      const ar = (r / count) | 0;
      const ag = (g / count) | 0;
      const ab = (b / count) | 0;
      for (let y = by; y < yEnd; y++) {
        for (let x = bx; x < xEnd; x++) {
          const i = y * W + x;
          if (!mask[i]) continue;
          const j = i * 4;
          data[j] = ar;
          data[j + 1] = ag;
          data[j + 2] = ab;
          data[j + 3] = 255;
        }
      }
    }
  }
}

/** 从原始 letterbox 画布出发，按顺序应用干预操作，返回一张新画布（不修改 baseCanvas）。 */
export function renderPerturbedCanvas(baseCanvas, ops = []) {
  if (!baseCanvas) return null;
  const W = baseCanvas.width;
  const H = baseCanvas.height;
  const out = document.createElement('canvas');
  out.width = W;
  out.height = H;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(baseCanvas, 0, 0);
  if (!ops || ops.length === 0) return out;

  const image = ctx.getImageData(0, 0, W, H);
  const data = image.data;
  for (const op of ops) {
    if (!op) continue;
    const tool = PERTURB_TOOLS.includes(op.tool) ? op.tool : 'gray';
    const maskInfo = op.kind === 'stroke' ? strokeMask(op, W, H) : rectMask(op, W, H);
    if (!maskInfo) continue;
    applyTool(data, maskInfo, tool, W, H);
  }
  ctx.putImageData(image, 0, 0);
  return out;
}

/** 构造快捷矩形干预：center / full / bg-only（反向只保留目标框）。 */
export function makePresetOp(kind, det, imgsz = 320, tool = 'gray') {
  if (!det) throw new Error('缺少检测框，无法生成快捷反事实操作');
  const S = imgsz || 320;
  const box = clampRect({ x1: det.x1, y1: det.y1, x2: det.x2, y2: det.y2 }, S, S);
  const usedTool = PERTURB_TOOLS.includes(tool) ? tool : 'gray';

  if (kind === 'center') {
    const cx = (box.x1 + box.x2) / 2;
    const cy = (box.y1 + box.y2) / 2;
    const hw = (box.x2 - box.x1) * 0.25;
    const hh = (box.y2 - box.y1) * 0.25;
    return {
      kind: 'rect',
      rect: clampRect({ x1: cx - hw, y1: cy - hh, x2: cx + hw, y2: cy + hh }, S, S),
      tool: usedTool,
      preset: 'center',
    };
  }
  if (kind === 'full') {
    return { kind: 'rect', rect: box, tool: usedTool, preset: 'full' };
  }
  if (kind === 'bg-only') {
    return { kind: 'rect', rect: box, invert: true, tool: usedTool, preset: 'bg-only' };
  }
  throw new Error('未知的快捷反事实操作：' + kind);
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

/** 同类别 + 最大 IoU 贪心配对，输出保留 / 信心骤降 / 消失 / 新增。 */
export function diffDetections(baseDets = [], pertDets = []) {
  const pairs = [];
  for (let bi = 0; bi < baseDets.length; bi++) {
    for (let pi = 0; pi < pertDets.length; pi++) {
      if (baseDets[bi].classId !== pertDets[pi].classId) continue;
      const iou = boxIoU(baseDets[bi], pertDets[pi]);
      if (iou >= MATCH_IOU_THRESHOLD) pairs.push({ bi, pi, iou });
    }
  }
  pairs.sort((a, b) => b.iou - a.iou || a.bi - b.bi || a.pi - b.pi);

  const usedBase = new Set();
  const usedPert = new Set();
  const matched = new Map();
  for (const pair of pairs) {
    if (usedBase.has(pair.bi) || usedPert.has(pair.pi)) continue;
    usedBase.add(pair.bi);
    usedPert.add(pair.pi);
    matched.set(pair.bi, pair);
  }

  const rows = baseDets.map((baseDet, bi) => {
    const pair = matched.get(bi);
    if (!pair) {
      return {
        baseDet,
        pertDet: null,
        status: 'lost',
        baseScore: baseDet.score,
        pertScore: 0,
        deltaScore: -baseDet.score,
        iou: 0,
        className: baseDet.className,
        classId: baseDet.classId,
      };
    }
    const pertDet = pertDets[pair.pi];
    const deltaScore = pertDet.score - baseDet.score;
    return {
      baseDet,
      pertDet,
      status: deltaScore <= DROP_DELTA_THRESHOLD ? 'dropped' : 'kept',
      baseScore: baseDet.score,
      pertScore: pertDet.score,
      deltaScore,
      iou: pair.iou,
      className: baseDet.className,
      classId: baseDet.classId,
    };
  });

  for (let pi = 0; pi < pertDets.length; pi++) {
    if (usedPert.has(pi)) continue;
    const pertDet = pertDets[pi];
    rows.push({
      baseDet: null,
      pertDet,
      status: 'added',
      baseScore: 0,
      pertScore: pertDet.score,
      deltaScore: pertDet.score,
      iou: 0,
      className: pertDet.className,
      classId: pertDet.classId,
    });
  }
  return rows;
}

function tensorShape(tensor) {
  const dims = tensor && tensor.dims;
  if (!dims || dims.length < 3) throw new Error('需要 3D / 4D 特征张量');
  if (dims.length === 4) return { C: dims[1], H: dims[2], W: dims[3] };
  return { C: dims[0], H: dims[1], W: dims[2] };
}

/** 同一空间层的逐格点 RMS 绝对差值平面 + 全局 maxDiff / meanDiff / relL2。 */
export function layerDiffPlane(baseTensor, pertTensor) {
  if (!baseTensor || !pertTensor) throw new Error('缺少基线或干扰后的层张量');
  const a = tensorShape(baseTensor);
  const b = tensorShape(pertTensor);
  if (a.C !== b.C || a.H !== b.H || a.W !== b.W) throw new Error('基线 / 干扰后张量形状不一致');
  const { C, H, W } = a;
  const HW = H * W;
  const plane = new Float32Array(HW);
  const ad = baseTensor.data;
  const bd = pertTensor.data;
  let sumSqDiff = 0;
  let sumSqBase = 0;

  for (let c = 0; c < C; c++) {
    const off = c * HW;
    for (let i = 0; i < HW; i++) {
      const x = ad[off + i];
      const y = bd[off + i];
      const d = y - x;
      const d2 = d * d;
      plane[i] += d2;
      sumSqDiff += d2;
      sumSqBase += x * x;
    }
  }

  let maxDiff = 0;
  let sumPlane = 0;
  for (let i = 0; i < HW; i++) {
    const v = Math.sqrt(plane[i] / C);
    plane[i] = v;
    if (v > maxDiff) maxDiff = v;
    sumPlane += v;
  }
  const relL2 = Math.sqrt(sumSqDiff) / (Math.sqrt(sumSqBase) + 1e-8);
  return { diff: plane, maxDiff, meanDiff: sumPlane / (HW || 1), relL2, C, H, W };
}

/** 计算 m0…m22 全部空间层的相对 L2 与 maxDiff，按层顺序返回。 */
export function computeLayerProfile(layers = [], baseMap = {}, pertMap = {}) {
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const out = [];
  for (let i = 0; i <= 22; i++) {
    const id = 'm' + i;
    const layer = byId.get(id);
    if (!layer || !layer.tensor) continue;
    const baseTensor = baseMap[layer.tensor];
    const pertTensor = pertMap[layer.tensor];
    if (!baseTensor || !pertTensor) continue;
    const d = layerDiffPlane(baseTensor, pertTensor);
    out.push({
      id,
      group: layer.group,
      block: layer.block,
      stride: layer.stride,
      tensor: layer.tensor,
      relL2: d.relL2,
      maxDiff: d.maxDiff,
      meanDiff: d.meanDiff,
      C: d.C,
      H: d.H,
      W: d.W,
    });
  }
  return out;
}
