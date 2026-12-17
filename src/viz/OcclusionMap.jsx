/* 遮挡敏感度热力图：底图 + 逐格双极性热力图 + 目标框 / 因果回溯近似感受野叠加。
   热力图颜色只由真实扫描得到的每格 delta 决定；未扫描格保持透明。 */
import { useEffect, useMemo, useRef, useState } from 'react';

const ZERO_DELTA = 0.005;
const WARM_LO = [255, 176, 74];
const WARM_HI = [239, 68, 68];
const COOL_LO = [56, 189, 248];
const COOL_HI = [37, 99, 235];

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function mixRgb(a, b, t) {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function heatColor(delta, t) {
  const rgb = delta >= 0 ? mixRgb(WARM_LO, WARM_HI, t) : mixRgb(COOL_LO, COOL_HI, t);
  return 'rgb(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ')';
}

function fmtScore(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  return (v * 100).toFixed(1) + '%';
}

function fmtDelta(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  const p = v * 100;
  return (p > 0 ? '+' : '') + p.toFixed(1) + '%';
}

function drawTag(ctx, text, x, y, color, W, H) {
  ctx.save();
  ctx.font = '700 10px ui-monospace, SFMono-Regular, Consolas, monospace';
  const tw = ctx.measureText(text).width;
  const w = Math.ceil(tw) + 8;
  const tx = clamp(Math.round(x), 3, Math.max(3, W - w - 3));
  const ty = clamp(Math.round(y), 12, Math.max(12, H - 5));
  ctx.fillStyle = 'rgba(6,10,18,.84)';
  ctx.fillRect(tx, ty - 11, w, 15);
  ctx.fillStyle = color;
  ctx.fillText(text, tx + 4, ty);
  ctx.restore();
}

export default function OcclusionMap({
  baseCanvas = null,
  imgsz = 320,
  gridSize = 6,
  gridCells = [],
  scannedCells = [],
  currentCell = null,
  targetDet = null,
  causalTrace = null,
  conf = 0.25,
  showReceptiveField = true,
  showGrid = true,
  heatOpacity = 0.72,
  selectedIndex = null,
  onSelectCell,
}) {
  const canvasRef = useRef(null);
  const [hoverIndex, setHoverIndex] = useState(null);

  const scannedByIndex = useMemo(
    () => new Map(scannedCells.map((cell) => [cell.index, cell])),
    [scannedCells],
  );

  const maxAbsDelta = useMemo(
    () => scannedCells.reduce((max, cell) => Math.max(max, Math.abs(cell.delta || 0)), 0),
    [scannedCells],
  );

  const hoverCell = hoverIndex == null ? null : scannedByIndex.get(hoverIndex) || null;
  const selectedCell = selectedIndex == null ? null : scannedByIndex.get(selectedIndex) || null;

  useEffect(() => {
    if (!scannedCells.length) setHoverIndex(null);
  }, [scannedCells.length, gridSize]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    const S = imgsz;
    const N = Math.max(1, gridSize);
    const cellSize = S / N;
    const scale = Math.max(maxAbsDelta, 0.02);

    ctx.clearRect(0, 0, S, S);
    if (baseCanvas) ctx.drawImage(baseCanvas, 0, 0, S, S);
    else {
      ctx.fillStyle = '#080b12';
      ctx.fillRect(0, 0, S, S);
    }

    for (const cell of scannedCells) {
      const delta = cell.delta || 0;
      const abs = Math.abs(delta);
      if (abs < ZERO_DELTA) continue;
      const t = clamp(abs / scale, 0, 1);
      const tg = Math.pow(t, 0.75);
      const gx = cell.c * cellSize;
      const gy = cell.r * cellSize;
      ctx.save();
      ctx.globalAlpha = clamp(heatOpacity, 0, 1) * tg;
      ctx.fillStyle = heatColor(delta, t);
      ctx.fillRect(gx, gy, cellSize + 0.5, cellSize + 0.5);
      ctx.restore();
    }

    if (showGrid) {
      ctx.save();
      ctx.strokeStyle = 'rgba(184,207,240,.22)';
      ctx.lineWidth = 1;
      for (let i = 0; i <= N; i++) {
        const p = Math.round(i * cellSize) + 0.5;
        ctx.beginPath();
        ctx.moveTo(p, 0);
        ctx.lineTo(p, S);
        ctx.moveTo(0, p);
        ctx.lineTo(S, p);
        ctx.stroke();
      }
      ctx.restore();
    }

    if (showReceptiveField && causalTrace && Array.isArray(causalTrace.anchors)) {
      for (const anchor of causalTrace.anchors) {
        const color = anchor.color || (anchor.scale === 'P3' ? '#6ab6ff' : anchor.scale === 'P4' ? '#ffb84d' : '#c78bff');
        ctx.save();
        ctx.globalAlpha = anchor.exact ? 0.9 : 0.55;
        ctx.strokeStyle = color;
        ctx.lineWidth = anchor.exact ? 1.8 : 1.1;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(anchor.x - anchor.rf / 2, anchor.y - anchor.rf / 2, anchor.rf, anchor.rf);
        ctx.setLineDash(anchor.exact ? [] : [2, 2]);
        ctx.strokeRect(anchor.x - anchor.cell / 2, anchor.y - anchor.cell / 2, anchor.cell, anchor.cell);
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(anchor.x - 5, anchor.y);
        ctx.lineTo(anchor.x + 5, anchor.y);
        ctx.moveTo(anchor.x, anchor.y - 5);
        ctx.lineTo(anchor.x, anchor.y + 5);
        ctx.stroke();
        ctx.restore();

        const label = (anchor.exact ? '★ ' : '') + anchor.scale;
        ctx.save();
        ctx.font = '700 9px ui-monospace, Consolas, monospace';
        const tw = ctx.measureText(label).width;
        const lx = clamp(anchor.x - tw / 2, 2, S - tw - 8);
        const ly = clamp(anchor.y - anchor.cell / 2 - 12, 2, S - 14);
        ctx.fillStyle = 'rgba(6,10,18,.82)';
        ctx.fillRect(lx - 2, ly - 1, tw + 5, 12);
        ctx.fillStyle = color;
        ctx.fillText(label, lx + 1, ly + 9);
        ctx.restore();
      }
    }

    if (targetDet) {
      const x1 = clamp(targetDet.x1, 0, S);
      const y1 = clamp(targetDet.y1, 0, S);
      const x2 = clamp(targetDet.x2, 0, S);
      const y2 = clamp(targetDet.y2, 0, S);
      ctx.save();
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([]);
      ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
      ctx.restore();
      drawTag(ctx, targetDet.className + ' ' + fmtScore(targetDet.score), x1, y1 - 4, '#ffd166', S, S);
    }

    if (selectedCell) {
      const r = selectedCell.rect;
      ctx.save();
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 2.2;
      ctx.setLineDash([7, 3]);
      ctx.strokeRect(r.x1, r.y1, r.x2 - r.x1, r.y2 - r.y1);
      ctx.restore();
    }

    if (currentCell && currentCell.rect) {
      const r = currentCell.rect;
      ctx.save();
      ctx.fillStyle = 'rgba(78,163,255,.12)';
      ctx.fillRect(r.x1, r.y1, r.x2 - r.x1, r.y2 - r.y1);
      ctx.strokeStyle = '#4ea3ff';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([]);
      ctx.strokeRect(r.x1, r.y1, r.x2 - r.x1, r.y2 - r.y1);
      ctx.restore();
      drawTag(ctx, '扫描中', r.x1, r.y1 + 14, '#8fc7ff', S, S);
    }

    if (hoverCell) {
      const r = hoverCell.rect;
      ctx.save();
      ctx.strokeStyle = '#f2f7ff';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(r.x1, r.y1, r.x2 - r.x1, r.y2 - r.y1);
      ctx.restore();
    }
  }, [
    baseCanvas, imgsz, gridSize, scannedCells, currentCell, targetDet, causalTrace,
    showReceptiveField, showGrid, heatOpacity, selectedCell, hoverCell, maxAbsDelta,
  ]);

  function cellIndexFromEvent(e) {
    const cv = canvasRef.current;
    if (!cv) return null;
    const rect = cv.getBoundingClientRect();
    const x = clamp(((e.clientX - rect.left) / Math.max(1, rect.width)) * imgsz, 0, imgsz - 0.001);
    const y = clamp(((e.clientY - rect.top) / Math.max(1, rect.height)) * imgsz, 0, imgsz - 0.001);
    const c = clamp(Math.floor(x / (imgsz / Math.max(1, gridSize))), 0, gridSize - 1);
    const r = clamp(Math.floor(y / (imgsz / Math.max(1, gridSize))), 0, gridSize - 1);
    return r * gridSize + c;
  }

  const hoverRow = hoverIndex == null ? null : Math.floor(hoverIndex / Math.max(1, gridSize));
  const hoverCol = hoverIndex == null ? null : hoverIndex % Math.max(1, gridSize);
  const hoverBelow = !!(hoverCell && hoverCell.pertScore < conf);

  return (
    <div className="occ-wrap" data-cf-occ-map>
      <div className="occ-frame">
        <canvas
          ref={canvasRef}
          width={imgsz}
          height={imgsz}
          data-cf-occ-canvas
          data-cf-occ-grid-size={gridSize}
          data-cf-occ-scanned={scannedCells.length}
          data-cf-occ-total={gridCells.length}
          data-cf-occ-selected={selectedIndex == null ? '' : selectedIndex}
          data-cf-occ-show-rf={showReceptiveField ? 'true' : 'false'}
          data-cf-occ-show-grid={showGrid ? 'true' : 'false'}
          aria-label="遮挡敏感度热力图"
          onPointerMove={(e) => setHoverIndex(cellIndexFromEvent(e))}
          onPointerLeave={() => setHoverIndex(null)}
          onClick={(e) => {
            const index = cellIndexFromEvent(e);
            if (index != null && scannedByIndex.has(index) && onSelectCell) onSelectCell(index);
          }}
        />
      </div>
      <div
        className="occ-readout"
        data-cf-occ-readout
        data-cf-occ-hover-index={hoverIndex == null ? '' : hoverIndex}
        data-cf-occ-hover-delta={hoverCell ? String(hoverCell.delta) : ''}
        data-cf-occ-hover-score={hoverCell ? String(hoverCell.pertScore) : ''}
      >
        {hoverRow == null ? (
          <span>悬停已扫描格点查看遮后分数与 Δconf；点击已扫描格点可选中</span>
        ) : hoverCell ? (
          <>
            <span>格点 ({hoverRow}, {hoverCol})</span>
            <span>遮后 <b>{fmtScore(hoverCell.pertScore)}</b></span>
            <span>Δconf <b className={hoverCell.delta > 0 ? 'is-warm' : hoverCell.delta < 0 ? 'is-cool' : ''}>{fmtDelta(hoverCell.delta)}</b></span>
            <span className={hoverBelow ? 'is-bad' : 'is-ok'}>
              {hoverBelow ? '跌破当前阈值，得不到框' : '仍在当前阈值之上'}
            </span>
          </>
        ) : (
          <span>格点 ({hoverRow}, {hoverCol}) · 尚未扫描</span>
        )}
      </div>
    </div>
  );
}
