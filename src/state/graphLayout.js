/* 结构图布局：横向 = 真实 rank（最长路径深度），纵向 = layers.json 里的 group。
   连边全部来自 public/models/graph.json（由 ONNX 图提取），不是手画的。 */

export const NODE_W = 112;
export const NODE_H = 48;

export const GROUP_COLOR = {
  input: '#8ea0bd',
  backbone: '#4ea3ff',
  neck: '#3ee6a4',
  head: '#ffb84d',
  output: '#c78bff',
};

export const ROW_LABELS = ['骨干 Backbone', '颈部 Neck', '检测头 / 输出'];

/** 由 graph.json 算出每个节点的画布坐标 */
export function buildLayout(graph, opts = {}) {
  const colGap = opts.colGap || 134;
  const rowGap = opts.rowGap || 238;
  const padX = 56;
  const padY = 92;

  const rows = new Map();
  for (const n of graph.nodes) {
    if (!rows.has(n.row)) rows.set(n.row, []);
    rows.get(n.row).push(n);
  }

  const nodes = [];
  const rowY = [];
  for (const row of [...rows.keys()].sort((a, b) => a - b)) {
    rowY[row] = padY + row * rowGap;
    const list = rows.get(row).slice().sort((a, b) => a.rank - b.rank);
    list.forEach((n, i) => {
      nodes.push({
        ...n,
        index: i,
        x: padX + i * colGap,
        y: padY + row * rowGap,
        w: NODE_W,
        h: NODE_H,
      });
    });
  }

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = graph.edges
    .filter((e) => byId.has(e.from) && byId.has(e.to))
    .map((e) => ({ ...e, key: e.from + '->' + e.to }));
  const incoming = new Map();
  for (const e of edges) {
    if (!incoming.has(e.to)) incoming.set(e.to, []);
    incoming.get(e.to).push(e.from);
  }

  const width = Math.max(...nodes.map((n) => n.x + n.w)) + padX;
  const height = Math.max(...nodes.map((n) => n.y + n.h)) + padY * 0.7;

  return { nodes, byId, edges, incoming, width, height, rowY, rowGap, padY, rowCount: rows.size, nodeW: NODE_W, nodeH: NODE_H };
}

/** 三次贝塞尔连线：同行的走左右，跨行的走上下 */
export function edgePath(a, b) {
  if (!a || !b) return null;
  const down = b.y > a.y + 4;
  let x1, y1, x2, y2, c1x, c1y, c2x, c2y;
  if (down) {
    x1 = a.x + a.w / 2; y1 = a.y + a.h;
    x2 = b.x + b.w / 2; y2 = b.y;
    const dy = Math.max(36, (y2 - y1) * 0.45);
    c1x = x1; c1y = y1 + dy;
    c2x = x2; c2y = y2 - dy;
  } else {
    const forward = b.x >= a.x;
    x1 = forward ? a.x + a.w : a.x; y1 = a.y + a.h / 2;
    x2 = forward ? b.x : b.x + b.w; y2 = b.y + b.h / 2;
    const dx = Math.max(28, Math.abs(x2 - x1) * 0.5) * (forward ? 1 : -1);
    c1x = x1 + dx; c1y = y1;
    c2x = x2 - dx; c2y = y2;
  }
  const d = 'M ' + x1 + ' ' + y1 + ' C ' + c1x + ' ' + c1y + ', ' + c2x + ' ' + c2y + ', ' + x2 + ' ' + y2;
  const mx = (x1 + 3 * c1x + 3 * c2x + x2) / 8;
  const my = (y1 + 3 * c1y + 3 * c2y + y2) / 8;
  return { d, mid: [mx, my], start: [x1, y1], end: [x2, y2] };
}

/** 反向追溯：所有能到达 id 的节点与连边（= 这一层的「上游依赖」） */
export function ancestorsOf(id, edges) {
  const nodes = new Set([id]);
  const edgeKeys = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of edges) {
      if (!nodes.has(e.to) || edgeKeys.has(e.key)) continue;
      edgeKeys.add(e.key);
      if (!nodes.has(e.from)) { nodes.add(e.from); changed = true; }
    }
  }
  return { nodes, edgeKeys };
}

/** 从 id 出发能到达的节点（= 下游影响） */
export function descendantsOf(id, edges) {
  const nodes = new Set([id]);
  const edgeKeys = new Set();
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of edges) {
      if (!nodes.has(e.from) || edgeKeys.has(e.key)) continue;
      edgeKeys.add(e.key);
      if (!nodes.has(e.to)) { nodes.add(e.to); changed = true; }
    }
  }
  return { nodes, edgeKeys };
}

/** stride -> 特征层级标签 */
export function levelTag(stride) {
  if (stride === 8) return 'P3';
  if (stride === 16) return 'P4';
  if (stride === 32) return 'P5';
  return null;
}

/* ==========================================================================
   架构图布局（与 YOLOv8/11 官方架构图同构）
   纵向 = 特征分辨率：越往下 stride 越大（P1/2 → P5/32），所以骨干是「一路向下」。
   横向 = 处理阶段：骨干 → 颈部 FPN（自下而上，上采样）→ 颈部 PAN（自上而下，下采样）→ 检测头。
   颈部因此被画成真实的 U 形；6 条跨层跳连变成骨干指向颈部的横线，一眼看出谁融谁。
   ========================================================================== */

export const NODE_W_ARCH = 118;
export const NODE_H_ARCH = 40;

/** 按算子类型上色（参考官方架构图的配色语言） */
export const BLOCK_COLOR = {
  Input: '#8ea0bd',
  Preprocess: '#8296b3',
  Conv: '#5aa2f0',
  C3k2: '#f0b45f',
  C2f: '#58d5c9',
  A2C2f: '#7bd88f',
  SPPF: '#b98cf5',
  C2PSA: '#8f7bf0',
  Upsample: '#f0799a',
  Concat: '#4fd6a0',
  Detect: '#ffd166',
  Output: '#c78bff',
};

export function blockColor(block) {
  return BLOCK_COLOR[block] || '#8ea0bd';
}

export const ARCH_LANES = [
  { key: 'backbone', label: '骨干 Backbone', sub: '逐级步幅下采样' },
  { key: 'fpn', label: '颈部 · 自顶向下 (FPN)', sub: '上采样 · 语义回流' },
  { key: 'pan', label: '颈部 · 自底向上 (PAN)', sub: '下采样 · 定位回流' },
  { key: 'head', label: '检测头 Head', sub: 'P3 / P4 / P5 三尺度' },
];

/* 尺度带模板；每个带实际占几格由 inferArchSlots 的真实节点数动态决定。 */
export const ARCH_BANDS = [
  { key: 'in', label: '输入', tag: '原图', stride: 0 },
  { key: 'p1', label: 'P1', tag: 'stride 2', stride: 2 },
  { key: 'p2', label: 'P2', tag: 'stride 4', stride: 4 },
  { key: 'p3', label: 'P3', tag: 'stride 8', stride: 8, strong: true },
  { key: 'p4', label: 'P4', tag: 'stride 16', stride: 16, strong: true },
  { key: 'p5', label: 'P5', tag: 'stride 32', stride: 32, strong: true },
];

function bandForNode(node) {
  if (!node) return 'in';
  if (node.group === 'input' || node.id === 'input' || node.id === 'pre') return 'in';
  const stride = Number(node.stride) || 0;
  if (stride <= 2) return 'p1';
  if (stride <= 4) return 'p2';
  if (stride <= 8) return 'p3';
  if (stride <= 16) return 'p4';
  return 'p5';
}

function topoOrder(graph) {
  const nodes = (graph && Array.isArray(graph.nodes)) ? graph.nodes : [];
  const edges = (graph && Array.isArray(graph.edges)) ? graph.edges : [];
  const indexOf = new Map(nodes.map((n, i) => [n.id, i]));
  const ids = new Set(nodes.map((n) => n.id));
  const incoming = new Map(nodes.map((n) => [n.id, 0]));
  const outgoing = new Map(nodes.map((n) => [n.id, []]));
  const seen = new Set();

  for (const e of edges) {
    if (!e || !ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue;
    const key = e.from + '->' + e.to;
    if (seen.has(key)) continue;
    seen.add(key);
    outgoing.get(e.from).push(e.to);
    incoming.set(e.to, incoming.get(e.to) + 1);
  }

  const byIndex = (a, b) => (indexOf.get(a) || 0) - (indexOf.get(b) || 0);
  const ready = nodes.filter((n) => incoming.get(n.id) === 0).map((n) => n.id).sort(byIndex);
  const order = [];
  while (ready.length) {
    const id = ready.shift();
    order.push(id);
    for (const to of outgoing.get(id) || []) {
      const left = incoming.get(to) - 1;
      incoming.set(to, left);
      if (left === 0) {
        ready.push(to);
        ready.sort(byIndex);
      }
    }
  }
  for (const n of nodes) if (!order.includes(n.id)) order.push(n.id);
  return { order, indexOf };
}

/**
 * 自动把任意 YOLO 计算图拆成 U 形架构的四列：
 *   backbone 按拓扑序落到尺度带；neck 在最小 stride（P3）输出块之前归 FPN（自下而上），
 *   之后的下采样回流归 PAN（自上而下）；head / output 单独成列。
 */
export function inferArchSlots(graph) {
  const nodes = (graph && Array.isArray(graph.nodes)) ? graph.nodes : [];
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const { order } = topoOrder(graph);
  const backbone = [];
  const neckNodes = [];
  const head = [];
  const output = [];

  for (const id of order) {
    const n = byId.get(id);
    if (!n) continue;
    if (n.group === 'input' || n.group === 'backbone') {
      backbone.push([id, bandForNode(n)]);
    } else if (n.group === 'neck') {
      neckNodes.push(n);
    } else if (n.group === 'head') {
      head.push(id);
    } else if (n.group === 'output' || n.id === 'output' || n.block === 'Output') {
      output.push(id);
    }
  }

  let minStride = Infinity;
  for (const n of neckNodes) {
    const stride = Number(n.stride);
    if (Number.isFinite(stride) && stride > 0 && stride < minStride) minStride = stride;
  }
  let splitIndex = -1;
  if (Number.isFinite(minStride)) {
    neckNodes.forEach((n, i) => {
      if (Number(n.stride) === minStride) splitIndex = i;
    });
  } else {
    splitIndex = neckNodes.length - 1;
  }

  const fpn = [];
  const pan = [];
  neckNodes.forEach((n, i) => {
    const slot = [n.id, bandForNode(n)];
    if (i <= splitIndex) fpn.push(slot);
    else pan.push(slot);
  });

  return {
    backbone,
    fpn,
    pan,
    head,
    output,
    order,
    minStride: Number.isFinite(minStride) ? minStride : null,
    splitIndex,
  };
}

/** 由 graph.json 算出架构图坐标：{ nodes, edges, lanes, bands, width, height } */
export function buildArchLayout(graph) {
  const imgsz = (graph.meta && graph.meta.imgsz) || 320;
  const SLOT = 50;
  const BAND_GAP = 10;
  const gutter = 104;
  const padTop = 58;
  const laneW = NODE_W_ARCH + 20;
  const laneGap = 58;
  const rightPad = 26;
  const slots = inferArchSlots(graph);

  /* 每个尺度带需要容纳该带里最拥挤的一条流水线，而不是把所有列相加。 */
  const laneBandCount = new Map();
  const countSlots = (laneKey, list) => {
    for (const [, bandKey] of list) {
      const key = laneKey + '|' + bandKey;
      laneBandCount.set(key, (laneBandCount.get(key) || 0) + 1);
    }
  };
  countSlots('backbone', slots.backbone);
  countSlots('fpn', slots.fpn);
  countSlots('pan', slots.pan);
  const bandCells = new Map(ARCH_BANDS.map((b) => {
    const cells = Math.max(
      1,
      laneBandCount.get('backbone|' + b.key) || 0,
      laneBandCount.get('fpn|' + b.key) || 0,
      laneBandCount.get('pan|' + b.key) || 0,
    );
    return [b.key, cells];
  }));

  /* 尺度带：高度 = 格数 × SLOT */
  const bands = [];
  let y = padTop;
  for (const b of ARCH_BANDS) {
    const cells = bandCells.get(b.key) || 1;
    const h = cells * SLOT;
    const side = b.stride ? imgsz / b.stride : imgsz;
    bands.push({ ...b, cells, y, h, res: side + '×' + side });
    y += h + BAND_GAP;
  }
  const bandByKey = new Map(bands.map((b) => [b.key, b]));
  const bandsTop = bands[0].y;
  const bandsBottom = bands[bands.length - 1].y + bands[bands.length - 1].h;

  /* 阶段列 */
  const lanes = ARCH_LANES.map((l, i) => ({
    ...l, x: gutter + i * (laneW + laneGap), w: laneW, y: bandsTop, h: bandsBottom - bandsTop,
  }));
  const laneByKey = new Map(lanes.map((l) => [l.key, l]));

  /* 节点 */
  const src = new Map(graph.nodes.map((n) => [n.id, n]));
  const nodes = [];
  const place = (id, laneKey, bandKey, order, dir) => {
    const n = src.get(id);
    if (!n) return;
    const band = bandByKey.get(bandKey);
    const lane = laneByKey.get(laneKey);
    const row = dir === 'up' ? band.cells - order - 1 : order;
    const cy = band.y + (row + 0.5) * SLOT;
    nodes.push({
      ...n,
      lane: laneKey,
      band: bandKey,
      color: blockColor(n.block),
      x: lane.x + (lane.w - NODE_W_ARCH) / 2,
      y: cy - NODE_H_ARCH / 2,
      w: NODE_W_ARCH,
      h: NODE_H_ARCH,
    });
  };
  const counters = new Map();
  const fill = (laneKey, dir, list) => {
    for (const [id, bandKey] of list) {
      const ck = laneKey + '|' + bandKey;
      const order = counters.get(ck) || 0;
      counters.set(ck, order + 1);
      place(id, laneKey, bandKey, order, dir);
    }
  };
  fill('backbone', 'down', slots.backbone);
  fill('fpn', 'up', slots.fpn);
  fill('pan', 'down', slots.pan);

  /* 检测头：Detect 对着金字塔中部，output 挂在它下面 */
  const p4 = bandByKey.get('p4') || bands[Math.max(0, bands.length - 1)];
  const headLane = laneByKey.get('head');
  const center = p4.y + p4.h / 2;
  const headNodes = slots.head.map((id) => src.get(id)).filter(Boolean);
  headNodes.forEach((detect, i) => {
    const offset = (i - (headNodes.length - 1) / 2) * SLOT;
    nodes.push({
      ...detect, lane: 'head', band: 'p4', color: blockColor(detect.block),
      x: headLane.x + (headLane.w - NODE_W_ARCH) / 2,
      y: center + offset - NODE_H_ARCH / 2, w: NODE_W_ARCH, h: NODE_H_ARCH,
    });
  });
  const outputTop = center + Math.max(0, (headNodes.length - 1) / 2) * SLOT + SLOT * 1.5;
  const outputNodes = slots.output.map((id) => src.get(id)).filter(Boolean);
  outputNodes.forEach((outNode, i) => {
    nodes.push({
      ...outNode, lane: 'head', band: 'p5', color: blockColor(outNode.block),
      x: headLane.x + (headLane.w - NODE_W_ARCH) / 2,
      y: outputTop + i * SLOT, w: NODE_W_ARCH, h: NODE_H_ARCH,
    });
  });

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = graph.edges
    .filter((e) => byId.has(e.from) && byId.has(e.to))
    .map((e) => ({ ...e, key: e.from + '->' + e.to }));
  const incoming = new Map();
  for (const e of edges) {
    if (!incoming.has(e.to)) incoming.set(e.to, []);
    incoming.get(e.to).push(e.from);
  }

  const width = gutter + lanes.length * laneW + (lanes.length - 1) * laneGap + rightPad;
  const height = bandsBottom + 44;

  return {
    nodes, byId, edges, incoming, lanes, bands, gutter,
    width, height, nodeW: NODE_W_ARCH, nodeH: NODE_H_ARCH, arch: true,
    top: bandsTop, slots,
  };
}

/** 架构图连线：同列走纵向，跨列走横向（跳连就是一条横线/短 S 弯） */
export function archEdgePath(a, b) {
  if (!a || !b) return null;
  let x1; let y1; let x2; let y2; let c1x; let c1y; let c2x; let c2y;
  if (a.lane === b.lane) {
    const down = b.y >= a.y;
    x1 = a.x + a.w / 2; y1 = down ? a.y + a.h : a.y;
    x2 = b.x + b.w / 2; y2 = down ? b.y : b.y + b.h;
    /* dy 必须 ≤ 间距的一半，否则控制点会越过端点，曲线来回摆出小尾巴 */
    const dy = Math.min(Math.abs(y2 - y1) * 0.5, 30) * (down ? 1 : -1);
    c1x = x1; c1y = y1 + dy; c2x = x2; c2y = y2 - dy;
  } else {
    const right = b.x >= a.x;
    x1 = right ? a.x + a.w : a.x; y1 = a.y + a.h / 2;
    x2 = right ? b.x : b.x + b.w; y2 = b.y + b.h / 2;
    const dx = Math.abs(x2 - x1) * 0.4 * (right ? 1 : -1);
    c1x = x1 + dx; c1y = y1; c2x = x2 - dx; c2y = y2;
  }
  const d = 'M ' + x1 + ' ' + y1 + ' C ' + c1x + ' ' + c1y + ', ' + c2x + ' ' + c2y + ', ' + x2 + ' ' + y2;
  const mx = (x1 + 3 * c1x + 3 * c2x + x2) / 8;
  const my = (y1 + 3 * c1y + 3 * c2y + y2) / 8;
  return { d, mid: [mx, my], start: [x1, y1], end: [x2, y2] };
}
