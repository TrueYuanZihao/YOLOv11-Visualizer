/* 手绘反事实交互画布：在 320×320 letterbox 输入上直接涂抹。
   拖动过程只在本地画布上做笔刷预览，松手后一次性提交操作，避免每帧重跑推理。 */
import { useEffect, useRef, useState } from 'react';
import { detectionKey } from '../model/causalTrace.js';

const PREVIEW_COLOR = {
  gray: 'rgba(114,114,114,.72)',
  black: 'rgba(0,0,0,.78)',
  mosaic: 'rgba(62,230,164,.28)',
  noise: 'rgba(255,255,255,.24)',
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function previewColor(tool) {
  return PREVIEW_COLOR[tool] || PREVIEW_COLOR.gray;
}

function drawBoxTag(ctx, text, x, y, color, W, H) {
  ctx.save();
  ctx.font = '600 10px ui-monospace, SFMono-Regular, Consolas, monospace';
  ctx.textBaseline = 'middle';
  const tw = ctx.measureText(text).width;
  const w = Math.ceil(tw) + 10;
  const h = 15;
  const tx = clamp(Math.round(x), 3, Math.max(3, W - w - 3));
  const ty = clamp(Math.round(y), 9, Math.max(9, H - 9));
  ctx.fillStyle = 'rgba(7,10,17,.84)';
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(tx, ty - h / 2, w, h, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.fillText(text, tx + 5, ty + 0.5);
  ctx.restore();
}

function drawBox(ctx, det, opts) {
  const { W, H, color, dashed, lineWidth, highlight, tag, tagAtTop } = opts;
  if (!det) return;
  const x1 = clamp(det.x1, 0, W);
  const y1 = clamp(det.y1, 0, H);
  const x2 = clamp(det.x2, 0, W);
  const y2 = clamp(det.y2, 0, H);
  if (x2 - x1 < 1 || y2 - y1 < 1) return;

  ctx.save();
  ctx.setLineDash(dashed ? [6, 4] : []);
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = color;
  if (highlight) {
    ctx.fillStyle = 'rgba(255,209,102,.08)';
    ctx.fillRect(x1, y1, x2 - x1, y2 - y1);
    ctx.shadowColor = color;
    ctx.shadowBlur = 9;
  }
  ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
  ctx.restore();

  if (tag) {
    const ty = tagAtTop ? Math.max(12, y1 - 12) : Math.min(H - 12, y2 + 12);
    drawBoxTag(ctx, tag, x1, ty, color, W, H);
  }
}

export default function PerturbCanvas({
  canvas,
  baseDets = [],
  pertDets = [],
  targetKey = null,
  targetPertKey = null,
  tool = 'gray',
  radius = 24,
  onCommit,
  disabled = false,
}) {
  const canvasRef = useRef(null);
  const dragRef = useRef(null);
  const [draft, setDraft] = useState(null);
  const [cursor, setCursor] = useState(null);

  const W = canvas ? canvas.width : 320;
  const H = canvas ? canvas.height : 320;

  function pointFromEvent(e) {
    const cv = canvasRef.current;
    if (!cv) return { x: 0, y: 0 };
    const rect = cv.getBoundingClientRect();
    return {
      x: clamp(((e.clientX - rect.left) / Math.max(1, rect.width)) * W, 0, W),
      y: clamp(((e.clientY - rect.top) / Math.max(1, rect.height)) * H, 0, H),
    };
  }

  /* ---------- 合成一帧：干扰后输入 + 原始虚线框 + 干扰实线框 + 笔刷预览 ---------- */
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    ctx.clearRect(0, 0, W, H);

    if (!canvas) {
      ctx.fillStyle = '#080b12';
      ctx.fillRect(0, 0, W, H);
      return;
    }
    ctx.drawImage(canvas, 0, 0, W, H);

    for (const det of baseDets) {
      const key = detectionKey(det);
      const isTarget = !!targetKey && key === targetKey;
      drawBox(ctx, det, {
        W,
        H,
        color: isTarget ? '#ffd166' : 'rgba(184,207,240,.78)',
        dashed: true,
        lineWidth: isTarget ? 2.2 : 1.4,
        highlight: isTarget,
        tag: det.className + ' ' + Math.round(det.score * 100) + '% · 原始',
        tagAtTop: true,
      });
    }

    for (const det of pertDets) {
      const key = detectionKey(det);
      const isTarget = !!targetPertKey && key === targetPertKey;
      drawBox(ctx, det, {
        W,
        H,
        color: isTarget ? '#ffd166' : '#3ee6a4',
        dashed: false,
        lineWidth: isTarget ? 2.3 : 1.7,
        highlight: isTarget,
        tag: det.className + ' ' + Math.round(det.score * 100) + '% · 干扰后',
        tagAtTop: false,
      });
    }

    if (draft && draft.points && draft.points.length) {
      const color = previewColor(draft.tool);
      const r = Math.max(1, draft.radius || radius);
      ctx.save();
      ctx.globalAlpha = 0.95;
      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      if (draft.points.length === 1) {
        ctx.beginPath();
        ctx.arc(draft.points[0].x, draft.points[0].y, r, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.lineWidth = r * 2;
        ctx.beginPath();
        ctx.moveTo(draft.points[0].x, draft.points[0].y);
        for (let i = 1; i < draft.points.length; i++) {
          ctx.lineTo(draft.points[i].x, draft.points[i].y);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    if (cursor && !disabled) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(cursor.x, cursor.y, Math.max(1, radius), 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(0,0,0,.7)';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.strokeStyle = '#d9eeff';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    }
  }, [canvas, baseDets, pertDets, targetKey, targetPertKey, draft, cursor, radius, disabled, tool, W, H]);

  function onPointerDown(e) {
    if (disabled || !canvas) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const p = pointFromEvent(e);
    dragRef.current = { pointerId: e.pointerId, points: [p] };
    setCursor(p);
    setDraft({ points: [p], radius, tool });
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* noop */ }
  }

  function onPointerMove(e) {
    if (!canvas) return;
    const p = pointFromEvent(e);
    setCursor(p);
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const last = drag.points[drag.points.length - 1];
    if (Math.hypot(p.x - last.x, p.y - last.y) >= 1.5) {
      drag.points.push(p);
      setDraft({ points: drag.points.slice(), radius, tool });
    }
  }

  function finishStroke(e, commit) {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    setDraft(null);
    if (e && e.pointerId != null) {
      try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (err) { /* noop */ }
    }
    if (commit && drag.points.length && onCommit) {
      onCommit({
        kind: 'stroke',
        points: drag.points,
        radius,
        tool,
        preset: 'brush',
      });
    }
  }

  return (
    <div
      className={'cf-frame cf-perturb-frame' + (disabled ? ' is-disabled' : '')}
      data-cf-perturb-frame
    >
      <canvas
        ref={canvasRef}
        width={W}
        height={H}
        data-cf-perturb-canvas
        aria-label="手绘反事实干预画布"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finishStroke(e, true)}
        onPointerCancel={(e) => finishStroke(e, false)}
        onPointerLeave={() => { if (!dragRef.current) setCursor(null); }}
      />
    </div>
  );
}
