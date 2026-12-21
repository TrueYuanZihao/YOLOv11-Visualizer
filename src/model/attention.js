/* C2PSA 真实自注意力权重解析与统计。
   输入张量形状为 [1, H, N, N]，行优先对应 P5 的 grid×grid 空间网格。 */

function clamp(value, lo, hi) {
  return value < lo ? lo : value > hi ? hi : value;
}

function resolveHead(headMode, heads) {
  if (headMode === 'avg' || headMode == null) return null;
  const head = typeof headMode === 'string' ? Number(headMode) : headMode;
  if (!Number.isInteger(head) || head < 0 || head >= heads) {
    throw new Error('无效的 Head 索引：' + headMode);
  }
  return head;
}

function cellOf(index, grid) {
  return { r: Math.floor(index / grid), c: index % grid };
}

export function parseAttentionTensor(tensor) {
  if (!tensor || !tensor.dims || !tensor.data) {
    throw new Error('注意力张量缺失');
  }
  const dims = Array.from(tensor.dims, Number);
  if (dims.length !== 4) throw new Error('注意力张量必须是 4D，当前维度：' + dims.length);
  const [batch, heads, queries, keys] = dims;
  if (batch !== 1) throw new Error('注意力张量 batch 必须为 1，当前为 ' + batch);
  if (!Number.isInteger(heads) || heads < 1) throw new Error('无效的 Head 数量：' + heads);
  if (!Number.isInteger(queries) || queries < 1 || queries !== keys) {
    throw new Error('注意力张量最后两维必须相等：' + queries + '×' + keys);
  }
  const grid = Math.round(Math.sqrt(queries));
  if (grid * grid !== queries) {
    throw new Error('注意力 token 数必须是完全平方数：' + queries);
  }
  const expected = batch * heads * queries * keys;
  if (typeof tensor.data.length !== 'number' || tensor.data.length < expected) {
    throw new Error('注意力张量数据长度不足：' + tensor.data.length + ' < ' + expected);
  }
  return { batch, heads, tokens: queries, grid, data: tensor.data, dims };
}

export function attentionRow(tensor, headMode = 'avg', qIndex) {
  const parsed = parseAttentionTensor(tensor);
  const { heads, tokens, grid, data } = parsed;
  if (!Number.isInteger(qIndex) || qIndex < 0 || qIndex >= tokens) {
    throw new Error('无效的 Query 索引：' + qIndex);
  }
  const head = resolveHead(headMode, heads);
  const weights = new Float32Array(tokens);
  const rowBase = qIndex * tokens;

  if (head == null) {
    const scale = 1 / heads;
    for (let k = 0; k < tokens; k += 1) {
      let total = 0;
      for (let h = 0; h < heads; h += 1) total += data[(h * tokens + qIndex) * tokens + k];
      weights[k] = total * scale;
    }
  } else {
    const offset = head * tokens * tokens + rowBase;
    for (let k = 0; k < tokens; k += 1) weights[k] = data[offset + k];
  }

  let rowSum = 0;
  let entropySum = 0;
  let maxWeight = -Infinity;
  let maxIndex = 0;
  for (let k = 0; k < tokens; k += 1) {
    const weight = weights[k];
    rowSum += weight;
    if (weight > 0) entropySum -= weight * Math.log(weight);
    if (weight > maxWeight) {
      maxWeight = weight;
      maxIndex = k;
    }
  }

  const entropyDenom = Math.log(tokens);
  const normEntropy = tokens > 1 && entropyDenom > 0
    ? clamp(entropySum / entropyDenom, 0, 1)
    : 0;

  const order = Array.from({ length: tokens }, (_, index) => index)
    .sort((a, b) => (weights[b] - weights[a]) || (a - b));
  const topTargets = order.slice(0, 5).map((index) => ({
    index,
    ...cellOf(index, grid),
    weight: weights[index],
    isSelf: index === qIndex,
  }));
  const queryCell = cellOf(qIndex, grid);

  return {
    headMode: head == null ? 'avg' : head,
    head,
    qIndex,
    qr: queryCell.r,
    qc: queryCell.c,
    weights,
    rowSum,
    selfWeight: weights[qIndex],
    normEntropy,
    topTargets,
    maxWeight,
    maxIndex,
    grid,
    tokens,
  };
}

export function incomingAttentionMap(tensor, headMode = 'avg') {
  const parsed = parseAttentionTensor(tensor);
  const { heads, tokens, grid, data } = parsed;
  const head = resolveHead(headMode, heads);
  const weights = new Float32Array(tokens);

  for (let q = 0; q < tokens; q += 1) {
    const rowBase = q * tokens;
    for (let k = 0; k < tokens; k += 1) {
      if (head == null) {
        let total = 0;
        for (let h = 0; h < heads; h += 1) total += data[(h * tokens + q) * tokens + k];
        weights[k] += total / heads;
      } else {
        weights[k] += data[head * tokens * tokens + rowBase + k];
      }
    }
  }

  let sum = 0;
  let maxWeight = -Infinity;
  let maxIndex = 0;
  for (let k = 0; k < tokens; k += 1) {
    weights[k] /= tokens;
    sum += weights[k];
    if (weights[k] > maxWeight) {
      maxWeight = weights[k];
      maxIndex = k;
    }
  }

  const topHubs = Array.from({ length: tokens }, (_, index) => index)
    .sort((a, b) => (weights[b] - weights[a]) || (a - b))
    .slice(0, 5)
    .map((index) => ({ index, ...cellOf(index, grid), weight: weights[index] }));

  return {
    headMode: head == null ? 'avg' : head,
    head,
    weights,
    sum,
    maxWeight,
    maxIndex,
    topHubs,
    grid,
    tokens,
  };
}

export function compareHeads(tensor) {
  const parsed = parseAttentionTensor(tensor);
  const { heads, tokens, data } = parsed;
  if (heads < 2) throw new Error('至少需要 2 个 Head 才能比较');
  const headSize = tokens * tokens;
  let l1Total = 0;
  let cosineTotal = 0;
  let minL1 = Infinity;
  let maxL1 = 0;

  for (let q = 0; q < tokens; q += 1) {
    const baseA = q * tokens;
    const baseB = headSize + q * tokens;
    let l1 = 0;
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let k = 0; k < tokens; k += 1) {
      const a = data[baseA + k];
      const b = data[baseB + k];
      l1 += Math.abs(a - b);
      dot += a * b;
      normA += a * a;
      normB += b * b;
    }
    l1Total += l1;
    if (l1 < minL1) minL1 = l1;
    if (l1 > maxL1) maxL1 = l1;
    const denom = Math.sqrt(normA * normB);
    cosineTotal += denom > 0 ? clamp(dot / denom, -1, 1) : 1;
  }

  const avgL1 = l1Total / tokens;
  const avgCosine = cosineTotal / tokens;
  return { avgL1, headL1: avgL1, avgCosine, headCosine: avgCosine, minL1, maxL1, rows: tokens };
}

export function gridCellForDet(det, imgsz, grid) {
  if (!det || !(imgsz > 0) || !(grid > 0)) return null;
  const cellSize = imgsz / grid;
  const cx = (det.x1 + det.x2) / 2;
  const cy = (det.y1 + det.y2) / 2;
  const c = clamp(Math.floor(cx / cellSize), 0, grid - 1);
  const r = clamp(Math.floor(cy / cellSize), 0, grid - 1);
  return { r, c, index: r * grid + c };
}
