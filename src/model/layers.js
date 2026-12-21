/* 资源路径 + 多模型元数据加载与索引 */

export function assetUrl(p) {
  return new URL(import.meta.env.BASE_URL + p, window.location.href).href;
}

const DEFAULT_MODEL_PATH = 'models/yolo11n_vis.onnx';
const DEFAULT_LAYERS_PATH = 'models/layers.json';
const DEFAULT_GRAPH_PATH = 'models/graph.json';

export const MODEL_URL = () => assetUrl(DEFAULT_MODEL_PATH);
export const ORT_WASM_BASE = () => assetUrl('ort/');
export const SAMPLE_URL = () => assetUrl('samples/street.jpg');

function specPath(spec, key, fallback) {
  if (spec && typeof spec === 'object' && typeof spec[key] === 'string' && spec[key]) {
    return spec[key].replace(/^\/+/, '');
  }
  return fallback;
}

/** 读取 public/models/models.json，返回 { defaultModel, models }。 */
export async function loadModelCatalog() {
  const res = await fetch(assetUrl('models/models.json'));
  if (!res.ok) throw new Error('models.json 加载失败：HTTP ' + res.status);
  const data = await res.json();
  return {
    defaultModel: data && data.defaultModel ? data.defaultModel : 'yolo11n',
    models: data && Array.isArray(data.models) ? data.models : [],
  };
}

/** 模型条目（models.json 的 item）-> ONNX 的绝对 URL；无参时保持 yolo11n 旧路径。 */
export function modelUrlOf(spec) {
  return assetUrl(specPath(spec, 'modelPath', DEFAULT_MODEL_PATH));
}

export async function loadLayers(spec) {
  const res = await fetch(assetUrl(specPath(spec, 'layersPath', DEFAULT_LAYERS_PATH)));
  if (!res.ok) throw new Error('layers.json 加载失败：HTTP ' + res.status);
  return res.json();
}

/** 真实计算图（tools/export_graph.py 从 ONNX 提取） */
export async function loadGraph(spec) {
  const res = await fetch(assetUrl(specPath(spec, 'graphPath', DEFAULT_GRAPH_PATH)));
  if (!res.ok) throw new Error('graph.json 加载失败：HTTP ' + res.status);
  return res.json();
}

const FALLBACK_HEAD_INPUTS = [
  { id: 'm16', scale: 'P3', stride: 8 },
  { id: 'm19', scale: 'P4', stride: 16 },
  { id: 'm22', scale: 'P5', stride: 32 },
];

const hasOwn = (obj, key) => !!obj && Object.prototype.hasOwnProperty.call(obj, key);

function layerListOf(layers) {
  if (Array.isArray(layers)) return layers;
  if (layers && Array.isArray(layers.layers)) return layers.layers;
  return [];
}

function graphOf(graph) {
  if (!graph || typeof graph !== 'object') return { nodes: [], edges: [] };
  return {
    nodes: Array.isArray(graph.nodes) ? graph.nodes : [],
    edges: Array.isArray(graph.edges) ? graph.edges : [],
  };
}

function scaleOfStride(stride) {
  if (stride === 8) return 'P3';
  if (stride === 16) return 'P4';
  if (stride === 32) return 'P5';
  if (stride > 0) return 'P' + Math.max(1, Math.round(Math.log2(stride)));
  return 'P5';
}

function deriveHeadInputs(layerList, graph, headId) {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]));
  const found = [];
  const seen = new Set();
  for (const e of graph.edges) {
    if (!e || e.to !== headId || seen.has(e.from)) continue;
    const n = nodes.get(e.from);
    if (!n) continue;
    const stride = Number(n.stride);
    if (![8, 16, 32].includes(stride)) continue;
    seen.add(e.from);
    found.push({ id: e.from, scale: scaleOfStride(stride), stride });
  }
  if (found.length) return found.sort((a, b) => a.stride - b.stride);

  const fallback = [];
  for (const stride of [8, 16, 32]) {
    let picked = null;
    for (const l of layerList) {
      if (l && l.group === 'neck' && Number(l.stride) === stride) picked = l;
    }
    if (!picked) {
      for (const l of layerList) {
        if (l && l.group === 'backbone' && Number(l.stride) === stride) picked = l;
      }
    }
    if (picked) fallback.push({ id: picked.id, scale: scaleOfStride(stride), stride });
  }
  return fallback.length ? fallback : FALLBACK_HEAD_INPUTS.map((h) => ({ ...h }));
}

/** 统一补全 meta.arch 缺省字段；不修改传入对象，便于后续模型切换直接消费。 */
export function normalizeArch(meta, layers, graph) {
  const raw = (meta && meta.arch && typeof meta.arch === 'object') ? meta.arch : {};
  const layerList = layerListOf(layers);
  const g = graphOf(graph);
  const graphNodes = g.nodes;

  const detectNode = graphNodes.find((n) => n && n.block === 'Detect')
    || layerList.find((l) => l && l.block === 'Detect')
    || null;
  const headId = raw.headId || (detectNode && detectNode.id) || 'm23';
  const headInputs = Array.isArray(raw.headInputs) && raw.headInputs.length
    ? raw.headInputs.map((h) => ({ ...h }))
    : deriveHeadInputs(layerList, g, headId);

  const outNode = graphNodes.find((n) => n && (n.group === 'output' || n.id === 'output')) || null;
  const outShape = String((outNode && outNode.shape) || '');
  const inferredEnd2end = /×6$/.test(outShape);
  const end2end = typeof raw.end2end === 'boolean' ? raw.end2end : inferredEnd2end;
  const dfl = typeof raw.dfl === 'boolean' ? raw.dfl : !end2end;
  const regMax = Number(raw.regMax) > 0 ? Number(raw.regMax) : (end2end ? 1 : 16);
  const boxFormat = raw.boxFormat === 'xywh' || raw.boxFormat === 'xyxy'
    ? raw.boxFormat
    : (end2end ? 'xyxy' : 'xywh');

  let attentionLayerId = hasOwn(raw, 'attentionLayerId') ? raw.attentionLayerId : null;
  let attentionTensor = hasOwn(raw, 'attentionTensor') ? raw.attentionTensor : null;
  if (!hasOwn(raw, 'attentionLayerId') || !hasOwn(raw, 'attentionTensor')) {
    const attnLayer = layerList.find((l) => l && (l.attentionTensor || l.block === 'C2PSA')) || null;
    if (!hasOwn(raw, 'attentionLayerId')) attentionLayerId = attnLayer ? attnLayer.id : null;
    if (!hasOwn(raw, 'attentionTensor')) {
      attentionTensor = (attnLayer && attnLayer.attentionTensor)
        || (meta && meta.attentionTensor) || null;
    }
  }

  const backboneBlock = raw.backboneBlock
    || (layerList.find((l) => l && l.group === 'backbone' && ['C3k2', 'C2f', 'C3', 'C2'].includes(l.block)) || {}).block
    || 'C3k2';

  const defaultLayerId = raw.defaultLayerId
    || (layerList.find((l) => l && l.group === 'backbone' && Number(l.stride) === 8) || {}).id
    || 'm3';
  const defaultConcatId = raw.defaultConcatId
    || (layerList.find((l) => l && l.group === 'neck' && l.block === 'Concat') || {}).id
    || (headInputs[1] && headInputs[1].id)
    || 'm12';

  let milestoneIds = Array.isArray(raw.milestoneIds) && raw.milestoneIds.length
    ? raw.milestoneIds.slice()
    : null;
  if (!milestoneIds) {
    milestoneIds = ['input'];
    for (const stride of [8, 16, 32]) {
      let picked = null;
      for (const l of layerList) {
        if (l && l.group === 'backbone' && Number(l.stride) === stride) picked = l;
      }
      if (picked && !milestoneIds.includes(picked.id)) milestoneIds.push(picked.id);
    }
    for (const h of headInputs) {
      if (h && h.id && !milestoneIds.includes(h.id)) milestoneIds.push(h.id);
    }
  }

  const weightId = meta && typeof meta.weights === 'string'
    ? meta.weights.replace(/\.(pt|onnx)$/i, '')
    : '';
  const id = raw.id || (meta && meta.id) || weightId || 'yolo11n';
  const known = {
    yolov8n: { name: 'YOLOv8n', family: 'YOLOv8', year: 2023 },
    yolo11n: { name: 'YOLO11n', family: 'YOLO11', year: 2024 },
    yolo26n: { name: 'YOLO26n', family: 'YOLO26', year: 2026 },
  }[id] || null;
  const name = raw.name || (known && known.name) || id;
  const familyMatch = name.match(/^YOLO\s*v?\d+/i);
  const family = raw.family || (known && known.family)
    || (familyMatch ? familyMatch[0].replace(/\s+/g, '') : name);
  const yearNum = Number(raw.year);

  return {
    id,
    name,
    family,
    year: Number.isFinite(yearNum) && yearNum > 0 ? yearNum : ((known && known.year) || 2024),
    backboneBlock,
    end2end,
    dfl,
    regMax,
    boxFormat,
    headId,
    headInputs,
    headRawTensor: raw.headRawTensor || null,
    headAnchorIndexTensor: raw.headAnchorIndexTensor || null,
    attentionLayerId,
    attentionTensor,
    defaultLayerId,
    defaultConcatId,
    milestoneIds,
    maxDet: Number(raw.maxDet) > 0 ? Number(raw.maxDet) : 300,
  };
}

/** layers.json 里 27 个条目；能直接拿到激活张量的只有 pre / m0..m23 / output。 */
export function buildLayerIndex(layers) {
  const byId = new Map();
  const byTensor = new Map();
  for (const l of layers) {
    byId.set(l.id, l);
    if (l.tensor && l.tensor !== 'images') byTensor.set(l.tensor, l);
  }
  return { byId, byTensor };
}

export function groupLabel(g) {
  if (g === 'input') return '输入';
  if (g === 'backbone') return '主干 Backbone';
  if (g === 'neck') return '颈部 Neck';
  if (g === 'head') return '检测头 Head';
  if (g === 'output') return '输出';
  return g;
}
