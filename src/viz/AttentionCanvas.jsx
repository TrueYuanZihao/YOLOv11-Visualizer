/* C2PSA 注意力交互画布：在 320×320 letterbox 输入上叠加 10×10 真实权重热力网格。 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { lut } from './colormap.js';
import {
  attentionRow, incomingAttentionMap, parseAttentionTensor, gridCellForDet,
} from '../model/attention.js';

export const ATTENTION_HEAT_COLORMAP = 'turbo';
export const ATTENTION_HEAT_GAMMA = 0.7;

const RANK_COLORS = ['#ffd166', '#ff9b6a', '#ff7b92', '#c78bff', '#6ab6ff'];

function clamp(value, lo, hi) {
  return value < lo ? lo : value > hi ? hi : value;
}

function rgba(hex, alpha) {
  const raw = hex.replace('#', '');
  const value = parseInt(raw.length === 3
    ? raw.split('').map((ch) => ch + ch).join('')
    : raw, 16);
  return 'rgba(' + ((value >> 16) & 255) + ',' + ((value >> 8) & 255) + ',' + (value & 255) + ',' + alpha + ')';
}

function drawTag(ctx, text, x, y, color, S, alignRight = false) {
  ctx.save();
  ctx.font = '700 9px ui-monospace, SFMono-Regular, Consolas, monospace';
  const width = Math.ceil(ctx.measureText(text).width) + 8;
  const tx = alignRight
    ? clamp(Math.round(x - width), 3, Math.max(3, S - width - 3))
    : clamp(Math.round(x), 3, Math.max(3, S - width - 3));
  const ty = clamp(Math.round(y), 12, Math.max(12, S - 5));
  ctx.fillStyle = 'rgba(6,10,18,.84)';
  ctx.fillRect(tx, ty - 11, width, 14);
  ctx.fillStyle = color;
  ctx.fillText(text, tx + 4, ty);
  ctx.restore();
}

export default function AttentionCanvas({
  tensor = null,
  baseCanvas = null,
  imgsz = 320,
  headMode = 'avg',
  mode = 'query',
  qIndex = null,
  dets = [],
  showBoxes = true,
  showLinks = true,
  showGrid = true,
  onLockQuery,
  onHoverCell,
}) {
  const canvasRef = useRef(null);
  const frameRef = useRef(null);
  const [hoverIndex, setHoverIndex] = useState(null);

  const parsed = useMemo(() => {
    if (!tensor) return null;
    try { return parseAttentionTensor(tensor); } catch (err) { return null; }
  }, [tensor]);

  const S = Math.max(1, imgsz || 320);
  const grid = parsed ? parsed.grid : 10;
  const displayQuery = mode === 'query' ? (hoverIndex != null ? hoverIndex : qIndex) : null;

  const row = useMemo(() => {
    if (!tensor || !parsed || mode !== 'query' || displayQuery == null) return null;
    try { return attentionRow(tensor, headMode, displayQuery); } catch (err) { return null; }
  }, [tensor, parsed, mode, displayQuery, headMode]);

  const incoming = useMemo(() => {
    if (!tensor || !parsed || mode !== 'incoming') return null;
    try { return incomingAttentionMap(tensor, headMode); } catch (err) { return null; }
  }, [tensor, parsed, mode, headMode]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const cell = S / grid;
    const table = lut(ATTENTION_HEAT_COLORMAP);

    ctx.clearRect(0, 0, S, S);
    if (baseCanvas) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(baseCanvas, 0, 0, S, S);
    } else {
      ctx.fillStyle = '#080b12';
      ctx.fillRect(0, 0, S, S);
    }

    const heatWeights = row ? row.weights : (incoming ? incoming.weights : null);
    const heatMax = row ? row.maxWeight : (incoming ? incoming.maxWeight : 0);
    if (heatWeights && heatMax > 0) {
      for (let index = 0; index < heatWeights.length; index += 1) {
        const r = Math.floor(index / grid);
        const c = index % grid;
        const ratio = clamp(heatWeights[index] / heatMax, 0, 1);
        const tone = Math.pow(ratio, ATTENTION_HEAT_GAMMA);
        const colorIndex = Math.round(tone * 255) * 3;
        ctx.fillStyle = 'rgba(' + table[colorIndex] + ',' + table[colorIndex + 1] + ',' + table[colorIndex + 2] + ',' + (0.14 + 0.66 * tone).toFixed(3) + ')';
        ctx.fillRect(c * cell, r * cell, cell + 0.5, cell + 0.5);
      }
    }

    if (showGrid) {
      ctx.save();
      ctx.strokeStyle = 'rgba(184,207,240,.24)';
      ctx.lineWidth = 1;
      for (let i = 0; i <= grid; i += 1) {
        const p = Math.round(i * cell) + 0.5;
        ctx.beginPath();
        ctx.moveTo(p, 0);
        ctx.lineTo(p, S);
        ctx.moveTo(0, p);
        ctx.lineTo(S, p);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (row && showLinks) {
      const queryX = (row.qc + 0.5) * cell;
      const queryY = (row.qr + 0.5) * cell;
      row.topTargets.forEach((target, rank) => {
        const targetX = (target.c + 0.5) * cell;
        const targetY = (target.r + 0.5) * cell;
        const rel = row.maxWeight > 0 ? clamp(target.weight / row.maxWeight, 0, 1) : 0;
        const color = RANK_COLORS[rank % RANK_COLORS.length];
        if (target.index !== row.qIndex) {
          const dx = targetX - queryX;
          const dy = targetY - queryY;
          const dist = Math.hypot(dx, dy) || 1;
          const bend = Math.min(46, dist * 0.16) * (rank % 2 === 0 ? 1 : -1);
          const controlX = (queryX + targetX) / 2 - (dy / dist) * bend;
          const controlY = (queryY + targetY) / 2 + (dx / dist) * bend;
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(queryX, queryY);
          ctx.quadraticCurveTo(controlX, controlY, targetX, targetY);
          ctx.strokeStyle = rgba(color, 0.3 + 0.6 * rel);
          ctx.lineWidth = 1 + 4.2 * rel;
          ctx.lineCap = 'round';
          ctx.stroke();
          ctx.restore();
        }
        ctx.save();
        ctx.beginPath();
        ctx.arc(targetX, targetY, 6 + 4 * rel, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.4 + 1.4 * rel;
        if (target.isSelf) ctx.setLineDash([3, 2]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.font = '700 9px ui-monospace, SFMono-Regular, Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(rank + 1), targetX, targetY + 0.5);
        ctx.restore();
      });
    }

    if (incoming) {
      incoming.topHubs.slice(0, 3).forEach((hub, rank) => {
        const x = (hub.c + 0.5) * cell;
        const y = (hub.r + 0.5) * cell;
        const color = RANK_COLORS[rank % RANK_COLORS.length];
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, Math.max(10, cell * 0.36), 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.4 - rank * 0.35;
        ctx.shadowColor = color;
        ctx.shadowBlur = 8;
        ctx.stroke();
        ctx.restore();
        drawTag(ctx, '焦点 #' + (rank + 1), hub.c * cell + 3, hub.r * cell + 13, color, S);
      });
    }

    if (showBoxes && dets && dets.length) {
      ctx.save();
      ctx.lineWidth = Math.max(1.2, S / 260);
      for (const det of dets) {
        const cellForDet = gridCellForDet(det, S, grid);
        const active = !!(cellForDet && qIndex != null && cellForDet.index === qIndex);
        const color = active ? '#ffd166' : 'rgba(140,255,205,.92)';
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = active ? 2.2 : 1.4;
        ctx.strokeRect(det.x1, det.y1, det.x2 - det.x1, det.y2 - det.y1);
        ctx.restore();
        drawTag(ctx, det.className + ' ' + Math.round(det.score * 100) + '%', det.x1, Math.max(12, det.y1 - 3), color, S);
      }
      ctx.restore();
    }

    if (mode === 'query' && row) {
      const x = row.qc * cell;
      const y = row.qr * cell;
      const previewing = hoverIndex != null && hoverIndex !== qIndex;
      ctx.save();
      ctx.strokeStyle = previewing ? '#f2f7ff' : '#ffd166';
      ctx.lineWidth = previewing ? 2 : 2.4;
      if (previewing) ctx.setLineDash([4, 3]);
      ctx.strokeRect(x + 1.5, y + 1.5, cell - 3, cell - 3);
      ctx.setLineDash([]);
      const cx = x + cell / 2;
      const cy = y + cell / 2;
      ctx.beginPath();
      ctx.moveTo(cx - 7, cy);
      ctx.lineTo(cx + 7, cy);
      ctx.moveTo(cx, cy - 7);
      ctx.lineTo(cx, cy + 7);
      ctx.stroke();
      ctx.restore();
      drawTag(ctx, (previewing ? '预览 Q ' : 'Q ') + '#' + row.qIndex, x + 2, y + 12, previewing ? '#f2f7ff' : '#ffd166', S);
    }

    if (hoverIndex != null && (mode === 'incoming' || hoverIndex !== displayQuery)) {
      const r = Math.floor(hoverIndex / grid);
      const c = hoverIndex % grid;
      ctx.save();
      ctx.strokeStyle = 'rgba(242,247,255,.9)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(c * cell + 1.5, r * cell + 1.5, cell - 3, cell - 3);
      ctx.restore();
    }
  }, [
    baseCanvas, S, grid, row, incoming, mode, showBoxes, showLinks, showGrid,
    dets, qIndex, hoverIndex, displayQuery,
  ]);

  function indexFromEvent(event) {
    const cv = canvasRef.current;
    if (!cv) return null;
    const rect = cv.getBoundingClientRect();
    const x = clamp(((event.clientX - rect.left) / Math.max(1, rect.width)) * S, 0, S - 0.001);
    const y = clamp(((event.clientY - rect.top) / Math.max(1, rect.height)) * S, 0, S - 0.001);
    const cell = S / grid;
    const c = clamp(Math.floor(x / cell), 0, grid - 1);
    const r = clamp(Math.floor(y / cell), 0, grid - 1);
    return r * grid + c;
  }

  const onMove = (event) => {
    if (!parsed) return;
    const index = indexFromEvent(event);
    setHoverIndex(index);
    if (onHoverCell) onHoverCell(index);
  };

  const onLeave = () => {
    setHoverIndex(null);
    if (onHoverCell) onHoverCell(null);
  };

  const onClick = (event) => {
    if (!parsed || mode !== 'query') return;
    const index = indexFromEvent(event);
    if (index == null || !onLockQuery) return;
    onLockQuery(index === qIndex ? null : index);
  };

  const hoverCell = hoverIndex == null ? null : {
    r: Math.floor(hoverIndex / grid),
    c: hoverIndex % grid,
  };
  const hoverReadout = hoverCell && row
    ? '预览 Query (' + hoverCell.c + ', ' + hoverCell.r + ') · 最大关注 ' + (row.maxWeight * 100).toFixed(1) + '%'
    : hoverCell && incoming
      ? '格点 (' + hoverCell.c + ', ' + hoverCell.r + ') 被关注度 ' + (incoming.weights[hoverIndex] * 100).toFixed(2) + '%'
      : null;

  return (
    <div ref={frameRef} className="attn-canvas-frame" data-attn-canvas-frame>
      <canvas
        ref={canvasRef}
        width={S}
        height={S}
        data-attn-main-canvas
        data-attn-mode={mode}
        data-attn-head={String(headMode)}
        data-attn-grid={grid}
        data-attn-q-index={displayQuery == null ? '' : displayQuery}
        data-attn-hover-index={hoverIndex == null ? '' : hoverIndex}
        aria-label="C2PSA 10×10 注意力交互画布"
        onPointerMove={onMove}
        onPointerLeave={onLeave}
        onPointerDown={(event) => { if (event.button === 0) event.preventDefault(); }}
        onDragStart={(event) => event.preventDefault()}
        onClick={onClick}
      />
      {hoverReadout ? (
        <div className="attn-hover-pill" data-attn-hover-pill>
          {hoverReadout}
        </div>
      ) : null}
    </div>
  );
}
