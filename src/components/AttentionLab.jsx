/* C2PSA 自注意力剖析浮层：真实读取 m10 内部 Softmax 权重，展示 10×10 空间路由与 100×100 完整矩阵。 */
import { useEffect, useMemo, useRef, useState } from 'react';
import AttentionCanvas, {
  ATTENTION_HEAT_COLORMAP, ATTENTION_HEAT_GAMMA,
} from '../viz/AttentionCanvas.jsx';
import { lut } from '../viz/colormap.js';
import {
  attentionRow, incomingAttentionMap, compareHeads, parseAttentionTensor, gridCellForDet,
} from '../model/attention.js';
import { detectionKey } from '../model/causalTrace.js';

const MODES = [
  { id: 'query', label: '单点关注 Q→K' },
  { id: 'incoming', label: '全局被关注度' },
];

const HEADS = [
  { id: 'avg', label: '双头平均' },
  { id: 0, label: 'Head 0' },
  { id: 1, label: 'Head 1' },
];

function truthNoteFor(layerId) {
  return 'C2PSA 仅作用于 ' + layerId + ' 中经 Split 拆分出的一半通道（128 / 256），运行在 P5 的 10×10（stride=32）粗空间网格上，且输出端包含位置编码（PE）与残差/FFN 支路，因此注意力权重反映该自注意力块的加权路由，不等同于整网端到端归因。';
}

function clamp(value, lo, hi) {
  return value < lo ? lo : value > hi ? hi : value;
}

function pct(value) {
  if (value == null || !Number.isFinite(value)) return '—';
  return (value * 100).toFixed(2) + '%';
}

function headLabel(headMode) {
  if (headMode === 'avg') return '双头平均';
  return 'Head ' + headMode;
}

function initialQuery(dets, imgsz, grid) {
  const first = dets && dets[0];
  const cell = first ? gridCellForDet(first, imgsz, grid) : null;
  if (cell) return cell.index;
  return Math.floor((grid * grid) / 2);
}

function buildLegendGradient() {
  const table = lut(ATTENTION_HEAT_COLORMAP);
  const stops = [];
  for (let i = 0; i <= 12; i += 1) {
    const ratio = i / 12;
    const colorIndex = Math.round(Math.pow(ratio, ATTENTION_HEAT_GAMMA) * 255) * 3;
    stops.push('rgb(' + table[colorIndex] + ',' + table[colorIndex + 1] + ',' + table[colorIndex + 2] + ') ' + (ratio * 100).toFixed(0) + '%');
  }
  return 'linear-gradient(90deg,' + stops.join(',') + ')';
}

export default function AttentionLab({
  arch = null,
  attentionTensor = null,
  attentionName = '',
  baseCanvas = null,
  dets = [],
  imgsz = 320,
  sceneName = '',
  onInspectHead,
  onClose,
}) {
  const layerId = (arch && arch.attentionLayerId) || 'm10';
  const modelName = (arch && arch.name) || 'YOLO';
  const truthNote = truthNoteFor(layerId);
  const parsed = useMemo(() => {
    if (!attentionTensor) return null;
    try { return parseAttentionTensor(attentionTensor); } catch (err) { return null; }
  }, [attentionTensor]);

  const grid = parsed ? parsed.grid : 10;
  const tokens = parsed ? parsed.tokens : 100;
  const [mode, setMode] = useState('query');
  const [headMode, setHeadMode] = useState('avg');
  const [qIndex, setQIndex] = useState(() => initialQuery(dets, imgsz, grid));
  const [hoverCell, setHoverCell] = useState(null);
  const [showBoxes, setShowBoxes] = useState(true);
  const [showLinks, setShowLinks] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const matrixRef = useRef(null);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      if (onClose) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (qIndex == null || qIndex < tokens) return;
    setQIndex(null);
  }, [qIndex, tokens]);

  const row = useMemo(() => {
    if (!attentionTensor || !parsed || qIndex == null) return null;
    try { return attentionRow(attentionTensor, headMode, qIndex); } catch (err) { return null; }
  }, [attentionTensor, parsed, headMode, qIndex]);

  const hoverRow = useMemo(() => {
    if (!attentionTensor || !parsed || mode !== 'query' || hoverCell == null) return null;
    try { return attentionRow(attentionTensor, headMode, hoverCell); } catch (err) { return null; }
  }, [attentionTensor, parsed, mode, hoverCell, headMode]);

  const incoming = useMemo(() => {
    if (!attentionTensor || !parsed) return null;
    try { return incomingAttentionMap(attentionTensor, headMode); } catch (err) { return null; }
  }, [attentionTensor, parsed, headMode]);

  const headCompare = useMemo(() => {
    if (!attentionTensor || !parsed) return null;
    try { return compareHeads(attentionTensor); } catch (err) { return null; }
  }, [attentionTensor, parsed]);

  useEffect(() => {
    if (!onInspectHead || mode !== 'query' || headMode === 'avg' || !row || !headCompare) return;
    const head = Number(headMode);
    if (head !== 0 && head !== 1) return;
    onInspectHead({
      headMode: head,
      qIndex: row.qIndex,
      entropy: row.normEntropy,
      headL1: headCompare.avgL1,
      avgCosine: headCompare.avgCosine,
    });
  }, [onInspectHead, mode, headMode, row, headCompare]);

  const matrix = useMemo(() => {
    if (!parsed) return null;
    const size = parsed.tokens * parsed.tokens;
    const values = new Float32Array(size);
    let maxValue = 0;
    if (headMode === 'avg') {
      for (let index = 0; index < size; index += 1) {
        let total = 0;
        for (let head = 0; head < parsed.heads; head += 1) {
          total += parsed.data[head * size + index];
        }
        const value = total / parsed.heads;
        values[index] = value;
        if (value > maxValue) maxValue = value;
      }
    } else {
      const offset = Number(headMode) * size;
      for (let index = 0; index < size; index += 1) {
        const value = parsed.data[offset + index];
        values[index] = value;
        if (value > maxValue) maxValue = value;
      }
    }
    return { values, maxValue, tokens: parsed.tokens };
  }, [parsed, headMode]);

  useEffect(() => {
    const canvas = matrixRef.current;
    if (!canvas || !matrix) return;
    const ctx = canvas.getContext('2d');
    const { values, maxValue, tokens: count } = matrix;
    const image = ctx.createImageData(count, count);
    const table = lut(ATTENTION_HEAT_COLORMAP);
    for (let index = 0; index < values.length; index += 1) {
      const ratio = maxValue > 0 ? clamp(values[index] / maxValue, 0, 1) : 0;
      const tone = Math.pow(ratio, ATTENTION_HEAT_GAMMA);
      const colorIndex = Math.round(tone * 255) * 3;
      const offset = index * 4;
      image.data[offset] = table[colorIndex];
      image.data[offset + 1] = table[colorIndex + 1];
      image.data[offset + 2] = table[colorIndex + 2];
      image.data[offset + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    if (qIndex != null && qIndex >= 0 && qIndex < count) {
      ctx.save();
      ctx.fillStyle = 'rgba(255,255,255,.25)';
      ctx.fillRect(0, qIndex, count, 1);
      ctx.fillStyle = '#ffd166';
      ctx.fillRect(0, qIndex, count, 0.5);
      ctx.fillRect(0, qIndex + 1, count, 0.5);
      ctx.restore();
    }
  }, [matrix, qIndex]);

  const detButtons = useMemo(() => dets.map((det, index) => ({
    det,
    index,
    key: detectionKey(det),
    cell: gridCellForDet(det, imgsz, grid),
  })), [dets, imgsz, grid]);

  const legendGradient = useMemo(() => buildLegendGradient(), []);

  if (!parsed) {
    return (
      <div className="attn" data-attn-root data-attn-unavailable="true">
        <header className="attn-head">
          <div className="attn-title">
            <h2>C2PSA 注意力剖析</h2>
            <span className="attn-chip">张量不可用</span>
          </div>
          <div className="attn-head-right">
            <button type="button" className="attn-close" onClick={onClose} title="关闭（Esc）">关闭 Esc</button>
          </div>
        </header>
        <div className="attn-error">当前前向结果中没有找到 {layerId} 的 C2PSA 注意力 Softmax 张量。</div>
      </div>
    );
  }

  const scaleMax = mode === 'query'
    ? (row ? row.maxWeight : 0)
    : (incoming ? incoming.maxWeight : 0);
  const primaryReadout = mode === 'incoming' && incoming
    ? '全局被关注度 · 100 格权重和 ' + incoming.sum.toFixed(6) + ' · 最大 Hub ('
      + (incoming.maxIndex % grid) + ', ' + Math.floor(incoming.maxIndex / grid) + ') ' + pct(incoming.maxWeight)
    : row
      ? 'Query #' + row.qIndex + ' · 坐标 (' + row.qc + ', ' + row.qr + ') · 行和 ' + row.rowSum.toFixed(6)
        + ' · 自身权重 ' + pct(row.selfWeight) + ' · 熵 ' + row.normEntropy.toFixed(4)
      : '未锁定 Query：点击 10×10 画布任意格点，或点击右侧 Top-5 / 左侧目标定位';

  const hoverReadout = hoverCell != null
    ? '悬停 (' + (hoverCell % grid) + ', ' + Math.floor(hoverCell / grid) + ')'
      + (hoverRow ? ' · 行和 ' + hoverRow.rowSum.toFixed(6) + ' · 最大 ' + pct(hoverRow.maxWeight) : '')
      + (mode === 'incoming' && incoming ? ' · 被关注度 ' + pct(incoming.weights[hoverCell]) : '')
    : null;

  const pickQuery = (index) => {
    setMode('query');
    setQIndex(index);
  };

  const pickMatrixRow = (event) => {
    const canvas = matrixRef.current;
    if (!canvas || !matrix) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = clamp((event.clientY - rect.top) / Math.max(1, rect.height), 0, 0.999999);
    const next = Math.floor(ratio * matrix.tokens);
    pickQuery(next);
  };

  return (
    <div
      className="attn"
      data-attn-root
      data-attn-attention-tensor={attentionName}
      data-attn-mode={mode}
      data-attn-head={String(headMode)}
      data-attn-grid={grid}
      data-attn-q-index={qIndex == null ? '' : qIndex}
      data-attn-q-r={row ? row.qr : ''}
      data-attn-q-c={row ? row.qc : ''}
      data-attn-row-sum={row ? row.rowSum.toFixed(6) : ''}
      data-attn-entropy={row ? row.normEntropy.toFixed(6) : ''}
      data-attn-head-l1={headCompare ? headCompare.avgL1.toFixed(6) : ''}
      data-attn-head-cos={headCompare ? headCompare.avgCosine.toFixed(6) : ''}
      data-attn-incoming-sum={incoming ? incoming.sum.toFixed(6) : ''}
    >
      <header className="attn-head">
        <div className="attn-title">
          <h2>C2PSA 注意力剖析</h2>
          <span className="attn-scene" title={sceneName}>{sceneName || '当前场景'}</span>
          <span className="attn-chip">{modelName} · {layerId} · 位置敏感自注意力</span>
          {attentionName ? <span className="attn-chip attn-chip-mono" title={attentionName}>{attentionName}</span> : null}
        </div>
        <div className="attn-head-right">
          <span className="attn-shape" data-attn-shape>[1, {parsed.heads}, {parsed.tokens}, {parsed.tokens}] · {headLabel(headMode)}</span>
          <button type="button" className="attn-close" onClick={onClose} title="关闭（Esc）">关闭 Esc</button>
        </div>
      </header>

      <div className="attn-body">
        <aside className="attn-left">
          <section className="attn-card">
            <div className="attn-card-title">查看模式 <span>空间路由视角</span></div>
            <div className="attn-stack">
              {MODES.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={'attn-option' + (mode === item.id ? ' is-on' : '')}
                  data-attn-mode-option={item.id}
                  aria-pressed={mode === item.id}
                  onClick={() => setMode(item.id)}
                >
                  <b>{item.label}</b>
                  <i>{item.id === 'query' ? '锁定一格，看它关注哪些位置' : '看全图哪些格点最常被关注'}</i>
                </button>
              ))}
            </div>
          </section>

          <section className="attn-card">
            <div className="attn-card-title">Head 切换 <span>真实 Softmax 行</span></div>
            <div className="attn-heat-options">
              {HEADS.map((item) => (
                <button
                  type="button"
                  key={String(item.id)}
                  className={'attn-heat-option' + (headMode === item.id ? ' is-on' : '')}
                  data-attn-head-option={String(item.id)}
                  aria-pressed={headMode === item.id}
                  onClick={() => setHeadMode(item.id)}
                >{item.label}</button>
              ))}
            </div>
          </section>

          <section className="attn-card">
            <div className="attn-card-title">快速定位目标 <span>{dets.length} 个检测框</span></div>
            <div className="attn-target-list">
              {detButtons.length ? detButtons.map((item) => {
                const active = !!(item.cell && qIndex != null && item.cell.index === qIndex);
                return (
                  <button
                    type="button"
                    key={item.key || item.index}
                    className={'attn-target' + (active ? ' is-on' : '')}
                    data-attn-target-index={item.index}
                    data-attn-target-key={item.key || ''}
                    data-attn-target-class={item.det.className}
                    data-attn-target-cell={item.cell ? item.cell.index : ''}
                    disabled={!item.cell}
                    onClick={() => item.cell && pickQuery(item.cell.index)}
                  >
                    <span className="attn-target-main">
                      <b>{item.det.className}</b>
                      <em>{pct(item.det.score)}</em>
                    </span>
                    <span className="attn-target-sub">
                      {item.cell ? '中心格点 (' + item.cell.c + ', ' + item.cell.r + ') · #' + item.cell.index : '无格点映射'}
                    </span>
                  </button>
                );
              }) : <span className="attn-empty">当前场景没有基线检测框</span>}
            </div>
          </section>

          <section className="attn-card">
            <div className="attn-card-title">显示叠加 <span>画布辅助</span></div>
            <label className="attn-check">
              <input type="checkbox" data-attn-toggle="boxes" checked={showBoxes} onChange={(event) => setShowBoxes(event.target.checked)} />
              检测框
            </label>
            <label className="attn-check">
              <input type="checkbox" data-attn-toggle="links" checked={showLinks} onChange={(event) => setShowLinks(event.target.checked)} />
              Top-5 注意力连线
            </label>
            <label className="attn-check">
              <input type="checkbox" data-attn-toggle="grid" checked={showGrid} onChange={(event) => setShowGrid(event.target.checked)} />
              10×10 网格线
            </label>
            <p className="attn-hint">悬停 10×10 网格可实时预览该格 Query；点击锁定，再次点击当前格可解锁。</p>
          </section>
        </aside>

        <section className="attn-center">
          <div className="attn-stagebar">
            <h3>{mode === 'query' ? '单点关注 Q → K：这一格正在关注全图哪些位置' : '全局被关注度：全图哪些格点最常收到注意力'}</h3>
            <p>
              {mode === 'query'
                ? '每个格点是一个 P5 token（对应原图 32×32 区域）。热力色表示当前 Query 对 100 个 Key 的真实 Softmax 权重，弧线连接 Top-5 Key，线宽与透明度随权重增大。'
                : '把 100 个 Query 的 Softmax 行按列求均值，得到每个 Key 被全图关注的平均权重；所有格点之和应为 1.000000，前 3 位标为视觉焦点。'}
            </p>
          </div>

          <div className="attn-stage">
            <section className="attn-main-card">
              <div className="attn-pane-head">
                <b>10×10 P5 空间网格</b>
                <span>{mode === 'query' ? 'Query → Key' : 'Incoming Hubs'}</span>
              </div>
              <AttentionCanvas
                tensor={attentionTensor}
                baseCanvas={baseCanvas}
                imgsz={imgsz}
                headMode={headMode}
                mode={mode}
                qIndex={qIndex}
                dets={dets}
                showBoxes={showBoxes}
                showLinks={showLinks}
                showGrid={showGrid}
                onLockQuery={(next) => { setMode('query'); setQIndex(next); }}
                onHoverCell={setHoverCell}
              />
              <div className="attn-scale-row">
                <span>0</span>
                <i className="attn-scale-bar" style={{ background: legendGradient }} />
                <span>最大 {pct(scaleMax)}</span>
              </div>
              <div
                className="attn-readout"
                data-attn-readout
                data-attn-readout-mode={mode}
                data-attn-readout-row-sum={row ? row.rowSum.toFixed(6) : ''}
              >
                <span className="attn-readout-main">{primaryReadout}</span>
                {hoverReadout ? <span className="attn-readout-hover" data-attn-hover-readout>{hoverReadout}</span> : null}
              </div>
            </section>

            <section className="attn-matrix-card">
              <div className="attn-pane-head">
                <b>完整 Softmax 矩阵</b>
                <span>{tokens}×{tokens}</span>
              </div>
              <div className="attn-matrix-frame">
                <canvas
                  ref={matrixRef}
                  width={tokens}
                  height={tokens}
                  data-attn-matrix-canvas
                  data-attn-matrix-head={String(headMode)}
                  data-attn-matrix-selected-row={qIndex == null ? '' : qIndex}
                  aria-label="100×100 完整注意力矩阵"
                  onClick={pickMatrixRow}
                />
              </div>
              <p className="attn-hint">
                行 = Query，列 = Key；亮度为真实 Softmax 权重。点击任意一行，可直接跳转到该行的空间关注视图。
              </p>
            </section>
          </div>
        </section>

        <aside className="attn-right">
          <section className="attn-card">
            <div className="attn-card-title">当前 Query 真实读数 <span>{headLabel(headMode)}</span></div>
            {row ? (
              <div className="attn-kv">
                <div><em>Query 坐标 (qx, qy)</em><b data-attn-query-coord>({row.qc}, {row.qr})</b></div>
                <div><em>格点编号</em><b data-attn-query-index>#{row.qIndex} / {row.tokens}</b></div>
                <div><em>Softmax 行和验证</em><b className="is-ok" data-attn-row-sum>{row.rowSum.toFixed(6)}</b></div>
                <div><em>自身权重</em><b data-attn-self-weight>{pct(row.selfWeight)}</b></div>
                <div><em>归一化熵（越低越聚焦）</em><b data-attn-entropy>{row.normEntropy.toFixed(4)}</b></div>
                <div><em>最大权重格点</em><b data-attn-max-index>#{row.maxIndex} · {pct(row.maxWeight)}</b></div>
              </div>
            ) : (
              <span className="attn-empty" data-attn-no-query>未锁定 Query。点击 10×10 网格、矩阵行或目标按钮。</span>
            )}
          </section>

          {mode === 'incoming' && incoming ? (
            <section className="attn-card" data-attn-incoming-card>
              <div className="attn-card-title">全局被关注度读数 <span>{headLabel(headMode)}</span></div>
              <div className="attn-kv">
                <div><em>100 格权重总和</em><b className="is-ok" data-attn-incoming-sum-value>{incoming.sum.toFixed(6)}</b></div>
                <div><em>最大 Hub</em><b>#{incoming.maxIndex} · {pct(incoming.maxWeight)}</b></div>
              </div>
              <div className="attn-hub-list">
                {incoming.topHubs.slice(0, 3).map((hub, rank) => (
                  <button
                    type="button"
                    key={hub.index}
                    className="attn-hub"
                    data-attn-hub-rank={rank}
                    data-attn-hub-index={hub.index}
                    onClick={() => pickQuery(hub.index)}
                  >
                    <b>#{rank + 1}</b>
                    <span>({hub.c}, {hub.r})</span>
                    <em>{pct(hub.weight)}</em>
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          <section className="attn-card" data-attn-compare-card>
            <div className="attn-card-title">Head 0 vs Head 1 分工差异</div>
            {headCompare ? (
              <>
                <div className="attn-kv">
                  <div><em>平均每行 L1 距离</em><b data-attn-head-l1-value>{headCompare.avgL1.toFixed(6)}</b></div>
                  <div><em>平均余弦相似度</em><b data-attn-head-cos-value>{headCompare.avgCosine.toFixed(6)}</b></div>
                </div>
                <p className="attn-hint">L1 越大说明两个 Head 对同一 Query 的 Key 路由越不同；余弦越接近 1 说明分布形状越一致。</p>
              </>
            ) : <span className="attn-empty">至少需要 2 个 Head 才能比较</span>}
          </section>

          <section className="attn-card">
            <div className="attn-card-title">Top-5 关注目标 <span>点击可链式追踪</span></div>
            {row ? (
              <div className="attn-top-list">
                {row.topTargets.map((target, rank) => (
                  <button
                    type="button"
                    key={target.index}
                    className={'attn-top-row' + (target.isSelf ? ' is-self' : '')}
                    data-attn-top-rank={rank}
                    data-attn-top-index={target.index}
                    data-attn-top-coord={target.r + ',' + target.c}
                    data-attn-top-weight={target.weight.toFixed(8)}
                    data-attn-top-self={target.isSelf ? 'true' : 'false'}
                    onClick={() => pickQuery(target.index)}
                  >
                    <span className="attn-top-rank">#{rank + 1}</span>
                    <span className="attn-top-coord">({target.c}, {target.r}) · #{target.index}</span>
                    <span className="attn-top-weight">{pct(target.weight)}</span>
                    <span className="attn-top-bar"><i style={{ width: (row.maxWeight > 0 ? (target.weight / row.maxWeight) * 100 : 0).toFixed(1) + '%' }} /></span>
                    {target.isSelf ? <span className="attn-top-self">自身</span> : null}
                  </button>
                ))}
              </div>
            ) : <span className="attn-empty">锁定 Query 后显示 Top-5 关注目标。</span>}
          </section>

          <section className="attn-truth-card">
            <div className="attn-card-title">真实性边界声明</div>
            <p data-attn-truth>{truthNote}</p>
          </section>
        </aside>
      </div>
    </div>
  );
}
