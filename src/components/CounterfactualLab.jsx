/* 反事实实验台 · 模式 A：手绘反事实沙盒。
   在真实 letterbox 输入图上施加像素干预，调用真实 ONNX 全量前向，
   同步展示检测命运、同层逐点特征差值，以及 m0…m22 的扰动传播分布。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PerturbCanvas from '../viz/PerturbCanvas.jsx';
import { decodeDetections } from '../model/detect.js';
import { isAbortError } from '../model/session.js';
import { detectionKey } from '../model/causalTrace.js';
import {
  renderPerturbedCanvas, makePresetOp, diffDetections, layerDiffPlane, computeLayerProfile,
} from '../model/counterfactual.js';
import {
  shapeOf, reduceChannels, planeRange, normalizePlane,
} from '../viz/field.js';
import { planeToCanvas } from '../viz/render.js';
import { GROUP_COLOR } from '../state/graphLayout.js';

const MODES = [
  { id: 'paint', label: '手绘反事实沙盒' },
];

const TOOL_INFO = [
  { id: 'gray', label: '114 灰块', hint: '与 letterbox 灰边同色' },
  { id: 'black', label: '纯黑遮挡', hint: '完全抹除像素信息' },
  { id: 'mosaic', label: '局部马赛克', hint: '12px 色块抹平纹理' },
  { id: 'noise', label: '高斯噪声', hint: '按像素坐标确定性扰动' },
];

const VIEWS = [
  { id: 'diff', label: '激活差值 |Δ|' },
  { id: 'pert', label: '干扰后' },
  { id: 'base', label: '原始' },
];

const FATE_LABEL = {
  kept: '保留',
  dropped: '信心骤降',
  lost: '消失',
  added: '新增',
};

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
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

function fmtMetric(v) {
  if (v == null || !Number.isFinite(v)) return '—';
  if (v === 0) return '0.000000';
  const a = Math.abs(v);
  if (a >= 1000 || a < 0.001) return v.toExponential(2);
  return v.toFixed(4);
}

function fmtRel(v) {
  if (!(v > 0)) return '0.00%';
  if (v < 0.00005) return '<0.01%';
  return (v * 100).toFixed(2) + '%';
}

function statusText(status, ms, tensorCount) {
  if (status === 'running') return '真实前向中…';
  if (status === 'done') return '真实前向 · ' + ms.toFixed(0) + ' ms · ' + tensorCount + ' 个张量';
  if (status === 'error') return '前向失败';
  return '基线 · 未干扰';
}

export default function CounterfactualLab({
  layers = [],
  meta = null,
  imgsz = 320,
  baseMap = null,
  baseDets = [],
  baseCanvas = null,
  conf = 0.25,
  iou = 0.45,
  sceneName = '',
  runCounterfactual,
  onClose,
}) {
  const classNames = useMemo(() => (meta && meta.classNames) || [], [meta]);

  const [tool, setTool] = useState('gray');
  const [radius, setRadius] = useState(24);
  const [ops, setOps] = useState([]);
  const [targetKey, setTargetKey] = useState(() => (baseDets[0] ? detectionKey(baseDets[0]) : null));
  const [selectedLayerId, setSelectedLayerId] = useState('m12');
  const [featureView, setFeatureView] = useState('diff');
  const [showOverlay, setShowOverlay] = useState(true);
  const [featureHover, setFeatureHover] = useState(null);
  const [pertResult, setPertResult] = useState(null);
  const [status, setStatus] = useState('baseline');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState(null);

  const runSeqRef = useRef(0);
  const baseCanvasRef = useRef(baseCanvas);
  const featureCanvasRef = useRef(null);
  const activeMode = 'paint';

  /* ---------- Esc 关闭（与其它整屏浮层一致） ---------- */
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (onClose) onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  /* ---------- 底层图像变化时，清空干预历史并取消未完成前向 ---------- */
  useEffect(() => {
    if (baseCanvasRef.current === baseCanvas) return;
    baseCanvasRef.current = baseCanvas;
    runSeqRef.current += 1;
    setOps([]);
    setPertResult(null);
    setStatus('baseline');
    setElapsedMs(0);
    setError(null);
    setFeatureHover(null);
    setTargetKey(baseDets[0] ? detectionKey(baseDets[0]) : null);
  }, [baseCanvas, baseDets]);

  /* ---------- 空间层清单：pre + m0…m22 ---------- */
  const spatialLayers = useMemo(
    () => layers.filter((layer) => layer.id === 'pre' || /^m(?:[0-9]|1[0-9]|2[0-2])$/.test(layer.id)),
    [layers],
  );
  const layerById = useMemo(() => new Map(spatialLayers.map((layer) => [layer.id, layer])), [spatialLayers]);

  useEffect(() => {
    if (layerById.has(selectedLayerId)) return;
    const fallback = layerById.has('m12') ? 'm12' : (spatialLayers[0] ? spatialLayers[0].id : null);
    if (fallback !== selectedLayerId) setSelectedLayerId(fallback);
  }, [layerById, spatialLayers, selectedLayerId]);

  const selectedLayer = selectedLayerId ? layerById.get(selectedLayerId) || null : null;

  /* ---------- 观察目标与检测命运 ---------- */
  useEffect(() => {
    if (targetKey && baseDets.some((det) => detectionKey(det) === targetKey)) return;
    setTargetKey(baseDets[0] ? detectionKey(baseDets[0]) : null);
  }, [baseDets, targetKey]);

  const targetDet = useMemo(
    () => (targetKey ? baseDets.find((det) => detectionKey(det) === targetKey) || null : null),
    [baseDets, targetKey],
  );

  const baselineRows = useMemo(() => baseDets.map((det) => ({
    baseDet: det,
    pertDet: det,
    status: 'kept',
    baseScore: det.score,
    pertScore: det.score,
    deltaScore: 0,
    iou: 1,
    className: det.className,
    classId: det.classId,
  })), [baseDets]);

  const fateRows = useMemo(
    () => (pertResult ? diffDetections(baseDets, pertResult.dets) : baselineRows),
    [pertResult, baseDets, baselineRows],
  );

  const targetRow = useMemo(
    () => (targetKey
      ? fateRows.find((row) => row.baseDet && detectionKey(row.baseDet) === targetKey) || null
      : null),
    [fateRows, targetKey],
  );
  const targetPertKey = targetRow && targetRow.pertDet ? detectionKey(targetRow.pertDet) : null;

  /* ---------- 干扰画布 + 真实前向 ---------- */
  const pertCanvas = useMemo(
    () => (baseCanvas ? renderPerturbedCanvas(baseCanvas, ops) : null),
    [baseCanvas, ops],
  );

  useEffect(() => {
    const runId = ++runSeqRef.current;
    if (!baseCanvas || !pertCanvas) {
      setPertResult(null);
      setStatus('baseline');
      setElapsedMs(0);
      return undefined;
    }
    if (ops.length === 0) {
      setPertResult(null);
      setStatus('baseline');
      setElapsedMs(0);
      setError(null);
      return undefined;
    }

    const controller = new AbortController();
    let alive = true;
    const t0 = performance.now();
    setError(null);
    setPertResult(null);
    setStatus('running');

    (async () => {
      try {
        const map = await runCounterfactual(pertCanvas, controller.signal);
        if (!alive || controller.signal.aborted || runId !== runSeqRef.current) return;
        const pertDets = decodeDetections(map.output0, { conf, iou, classNames });
        const ms = performance.now() - t0;
        setPertResult({ map, dets: pertDets, ms, runId });
        setElapsedMs(ms);
        setStatus('done');
      } catch (err) {
        if (!alive || isAbortError(err) || runId !== runSeqRef.current) return;
        setError((err && err.message) || String(err));
        setStatus('error');
      }
    })();

    return () => {
      alive = false;
      controller.abort();
    };
  }, [baseCanvas, pertCanvas, ops.length, runCounterfactual, conf, iou, classNames]);

  useEffect(() => () => { runSeqRef.current += 1; }, []);

  const commitStroke = useCallback((op) => {
    if (!op) return;
    setOps((prev) => [...prev, op]);
  }, []);

  const applyPreset = useCallback((kind) => {
    if (!targetDet) return;
    const usedTool = kind === 'bg-only' ? 'gray' : tool;
    const op = makePresetOp(kind, targetDet, imgsz, usedTool);
    setOps([op]);
  }, [targetDet, tool, imgsz]);

  const undo = useCallback(() => setOps((prev) => prev.slice(0, -1)), []);
  const clearOps = useCallback(() => setOps([]), []);

  /* ---------- 同层真实激活差值画布 ---------- */
  const baseTensor = selectedLayer && baseMap ? baseMap[selectedLayer.tensor] || null : null;
  const pertTensor = selectedLayer && pertResult
    ? (pertResult.map && pertResult.map[selectedLayer.tensor]) || baseTensor
    : baseTensor;

  const featureData = useMemo(() => {
    if (!selectedLayer || !baseTensor) return null;
    const shape = shapeOf(baseTensor.dims);
    const pert = pertTensor || baseTensor;
    const pertShape = shapeOf(pert.dims);
    if (!shape.H || !shape.W || shape.C !== pertShape.C || shape.H !== pertShape.H || shape.W !== pertShape.W) {
      return null;
    }

    const diffRes = layerDiffPlane(baseTensor, pert);
    const diffNorm = normalizePlane(diffRes.diff, 0, diffRes.maxDiff > 0 ? diffRes.maxDiff : 1);
    const diffCanvas = planeToCanvas(diffNorm, diffRes.W, diffRes.H, {
      colormap: 'inferno', gamma: 0.72, lo: 0, hi: 1,
    });

    let rawCanvas = null;
    if (featureView === 'base' || featureView === 'pert') {
      if (selectedLayer.id === 'pre') {
        const src = featureView === 'pert' && pertCanvas ? pertCanvas : baseCanvas;
        if (src) {
          rawCanvas = document.createElement('canvas');
          rawCanvas.width = diffRes.W;
          rawCanvas.height = diffRes.H;
          rawCanvas.getContext('2d').drawImage(src, 0, 0, diffRes.W, diffRes.H);
        }
      } else {
        const sourceTensor = featureView === 'pert' ? pert : baseTensor;
        const plane = reduceChannels(sourceTensor.data, diffRes.C, diffRes.H, diffRes.W, 'mean');
        const { lo, hi } = planeRange(plane, 'p1p99');
        rawCanvas = planeToCanvas(normalizePlane(plane, lo, hi), diffRes.W, diffRes.H, {
          colormap: 'viridis', gamma: 1, lo: 0, hi: 1,
        });
      }
    }

    return {
      C: diffRes.C,
      H: diffRes.H,
      W: diffRes.W,
      diffRes,
      diffCanvas,
      rawCanvas,
    };
  }, [selectedLayer, baseTensor, pertTensor, featureView, baseCanvas, pertCanvas]);

  useEffect(() => { setFeatureHover(null); }, [selectedLayerId, featureView, pertResult]);

  useEffect(() => {
    const cv = featureCanvasRef.current;
    if (!cv || !featureData) return;
    const ctx = cv.getContext('2d');
    const { W, H } = featureData;
    ctx.clearRect(0, 0, W, H);

    if (featureView === 'diff') {
      if (showOverlay) {
        const under = pertCanvas || baseCanvas;
        if (under) {
          ctx.save();
          ctx.globalAlpha = 0.38;
          ctx.drawImage(under, 0, 0, W, H);
          ctx.restore();
        }
      }
      ctx.save();
      ctx.globalAlpha = showOverlay ? 0.78 : 1;
      ctx.drawImage(featureData.diffCanvas, 0, 0);
      ctx.restore();
    } else if (featureData.rawCanvas) {
      ctx.drawImage(featureData.rawCanvas, 0, 0);
    }
  }, [featureData, featureView, showOverlay, pertCanvas, baseCanvas]);

  const onFeatureMove = (e) => {
    if (!featureData) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const { W, H } = featureData;
    const x = clamp(Math.floor(((e.clientX - rect.left) / Math.max(1, rect.width)) * W), 0, W - 1);
    const y = clamp(Math.floor(((e.clientY - rect.top) / Math.max(1, rect.height)) * H), 0, H - 1);
    setFeatureHover({ x, y, diff: featureData.diffRes.diff[y * W + x] });
  };

  /* ---------- 全网 23 层扰动传播 ---------- */
  const profileLayers = useMemo(
    () => layers.filter((layer) => /^m(?:[0-9]|1[0-9]|2[0-2])$/.test(layer.id)),
    [layers],
  );

  const profile = useMemo(() => {
    if (!pertResult) {
      return profileLayers.map((layer) => ({
        id: layer.id,
        group: layer.group,
        block: layer.block,
        stride: layer.stride,
        relL2: 0,
        maxDiff: 0,
        meanDiff: 0,
      }));
    }
    const computed = computeLayerProfile(layers, baseMap || {}, pertResult.map || {});
    const byId = new Map(computed.map((row) => [row.id, row]));
    return profileLayers.map((layer) => byId.get(layer.id) || {
      id: layer.id,
      group: layer.group,
      block: layer.block,
      stride: layer.stride,
      relL2: 0,
      maxDiff: 0,
      meanDiff: 0,
    });
  }, [layers, baseMap, pertResult, profileLayers]);

  const profileMax = useMemo(
    () => profile.reduce((max, row) => Math.max(max, row.relL2), 0),
    [profile],
  );
  const profileNonzero = useMemo(
    () => profile.filter((row) => row.relL2 > 1e-9).length,
    [profile],
  );

  function selectProfileLayer(id) {
    setSelectedLayerId(id);
    setFeatureView('diff');
    setFeatureHover(null);
  }

  const tensorCount = pertResult && pertResult.map ? Object.keys(pertResult.map).length : 0;
  const running = status === 'running';
  const featureMaxDiff = featureData ? featureData.diffRes.maxDiff : 0;
  const featureRelL2 = featureData ? featureData.diffRes.relL2 : 0;
  const featureW = featureData ? featureData.W : imgsz;
  const featureH = featureData ? featureData.H : imgsz;
  const selectedLayerLabel = selectedLayer ? selectedLayer.id + ' · ' + selectedLayer.name : '—';

  return (
    <div
      className="cf"
      data-cf-root
      data-cf-state={status}
      data-cf-running={running ? 'true' : 'false'}
      data-cf-elapsed-ms={Math.round(elapsedMs)}
      data-cf-run-id={pertResult ? pertResult.runId : 0}
      data-cf-ops={ops.length}
    >
      <header className="cf-head">
        <div className="cf-title">
          <h2>反事实实验台</h2>
          <span className="cf-scene" title={sceneName}>{sceneName || '当前场景'}</span>
          <div className="cf-modes" data-cf-modes>
            {MODES.map((mode) => (
              <button
                type="button"
                key={mode.id}
                className={'cf-mode-btn' + (activeMode === mode.id ? ' is-on' : '')}
                data-cf-mode={mode.id}
              >{mode.label}</button>
            ))}
          </div>
        </div>
        <div className="cf-head-right">
          <span className={'cf-status ' + (status === 'done' ? 'ok' : status === 'running' ? 'run' : status === 'error' ? 'bad' : '')}>
            {statusText(status, elapsedMs, tensorCount)}
          </span>
          <button type="button" className="cf-close" onClick={onClose} title="关闭（Esc）">关闭 Esc</button>
        </div>
      </header>

      {error ? <div className="cf-error">⚠ {error}</div> : null}

      <div className="cf-body">
        <aside className="cf-left">
          <section className="cf-card">
            <div className="cf-card-title">干扰工具 <span>像素级干预</span></div>
            <div className="cf-tools">
              {TOOL_INFO.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={'cf-tool' + (tool === item.id ? ' is-on' : '')}
                  data-cf-tool={item.id}
                  onClick={() => setTool(item.id)}
                >
                  <b>{item.label}</b>
                  <i>{item.hint}</i>
                </button>
              ))}
            </div>
            <div className="cf-range-row">
              <span>画笔半径</span>
              <b>{radius} px</b>
            </div>
            <input
              className="cf-range"
              type="range"
              min="12"
              max="64"
              step="1"
              value={radius}
              data-cf-radius
              onChange={(e) => setRadius(parseInt(e.target.value, 10))}
            />
          </section>

          <section className="cf-card">
            <div className="cf-card-title">操作历史 <span>已施加 <b data-cf-ops-count>{ops.length}</b> 步</span></div>
            <div className="cf-actions">
              <button type="button" className="cf-btn" data-cf-undo onClick={undo} disabled={ops.length === 0}>撤销上一步</button>
              <button type="button" className="cf-btn" data-cf-clear onClick={clearOps} disabled={ops.length === 0}>清空还原</button>
            </div>
            <p className="cf-hint">在左侧画布上按住拖动涂抹；松手后执行一次真实前向。旧推理会被新操作自动取消。</p>
          </section>

          <section className="cf-card">
            <div className="cf-card-title">观察目标 <span>{baseDets.length} 个基线框</span></div>
            <div className="cf-target-list">
              {baseDets.length ? baseDets.map((det) => {
                const key = detectionKey(det);
                return (
                  <button
                    type="button"
                    key={key}
                    className={'cf-target' + (targetKey === key ? ' is-on' : '')}
                    data-cf-target-key={key}
                    onClick={() => setTargetKey(key)}
                  >
                    <span>{det.className}</span>
                    <em>{fmtScore(det.score)}</em>
                  </button>
                );
              }) : <span className="cf-empty">当前场景没有基线检测框</span>}
            </div>
          </section>

          <section className="cf-card">
            <div className="cf-card-title">快捷反事实实验 <span>替换当前涂抹</span></div>
            <div className="cf-presets">
              <button
                type="button"
                className="cf-preset"
                data-cf-preset="center"
                disabled={!targetDet}
                onClick={() => applyPreset('center')}
              >
                <b>遮盖目标中心</b>
                <span>用当前工具覆盖中心 50%×50%</span>
              </button>
              <button
                type="button"
                className="cf-preset"
                data-cf-preset="full"
                disabled={!targetDet}
                onClick={() => applyPreset('full')}
              >
                <b>遮盖整个目标</b>
                <span>用当前工具覆盖完整目标框</span>
              </button>
              <button
                type="button"
                className="cf-preset"
                data-cf-preset="bg-only"
                disabled={!targetDet}
                onClick={() => applyPreset('bg-only')}
              >
                <b>仅保留目标(灰化背景)</b>
                <span>检验模型对背景上下文的依赖</span>
              </button>
            </div>
          </section>
        </aside>

        <main className="cf-center">
          <div className="cf-pair">
            <section className="cf-pane">
              <div className="cf-pane-head">
                <b>输入干预</b>
                <span className="cf-pane-sub">{imgsz}×{imgsz} letterbox</span>
              </div>
              <PerturbCanvas
                canvas={pertCanvas}
                baseDets={baseDets}
                pertDets={pertResult ? pertResult.dets : []}
                targetKey={targetKey}
                targetPertKey={targetPertKey}
                tool={tool}
                radius={radius}
                onCommit={commitStroke}
                disabled={!baseCanvas}
              />
              <div className="cf-footrow">
                <span className="cf-legend-item"><i className="cf-legend-dash" />基线框（虚线）</span>
                <span className="cf-legend-item"><i className="cf-legend-solid" />干扰后框（实线）</span>
                <span className="cf-legend-item is-target"><i className="cf-legend-target" />当前观察目标</span>
              </div>
            </section>

            <section className="cf-pane">
              <div className="cf-pane-head cf-feature-head">
                <b>同层特征</b>
                <select
                  className="cf-select"
                  data-cf-layer-select
                  value={selectedLayerId || ''}
                  onChange={(e) => { setSelectedLayerId(e.target.value); setFeatureHover(null); }}
                  title={selectedLayerLabel}
                >
                  {spatialLayers.map((layer) => (
                    <option key={layer.id} value={layer.id}>
                      {layer.id} · {layer.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="cf-feature-tools">
                <div className="cf-seg">
                  {VIEWS.map((view) => (
                    <button
                      type="button"
                      key={view.id}
                      className={featureView === view.id ? 'is-on' : ''}
                      data-cf-view-option={view.id}
                      onClick={() => setFeatureView(view.id)}
                    >{view.label}</button>
                  ))}
                </div>
                <label className="cf-check">
                  <input
                    type="checkbox"
                    checked={showOverlay}
                    data-cf-overlay-toggle
                    onChange={(e) => setShowOverlay(e.target.checked)}
                  />
                  <span>叠加底图</span>
                </label>
              </div>
              <div className="cf-frame cf-feature-frame">
                <canvas
                  ref={featureCanvasRef}
                  width={featureW}
                  height={featureH}
                  className={'cf-feature-canvas' + (featureW <= 80 ? ' is-pixel' : '')}
                  data-cf-feature-canvas
                  data-cf-layer-id={selectedLayerId || ''}
                  data-cf-feature-view={featureView}
                  data-cf-max-diff={String(featureMaxDiff)}
                  data-cf-rel-l2={String(featureRelL2)}
                  aria-label="同层特征对照画布"
                  onPointerMove={onFeatureMove}
                  onPointerLeave={() => setFeatureHover(null)}
                />
                {featureData && featureView === 'diff' && featureMaxDiff === 0 ? (
                  <span className="cf-zero-badge">Δ = 0 · 未施加干扰</span>
                ) : null}
                {featureHover && featureData ? (
                  <span
                    className="cf-crosshair"
                    style={{
                      left: ((featureHover.x + 0.5) / featureData.W) * 100 + '%',
                      top: ((featureHover.y + 0.5) / featureData.H) * 100 + '%',
                    }}
                  />
                ) : null}
              </div>
              <div className="cf-footrow">
                <span className="cf-stat">形状 <b>{featureData ? featureData.C + '×' + featureData.H + '×' + featureData.W : '—'}</b></span>
                <span className="cf-stat">maxDiff <b>{fmtMetric(featureMaxDiff)}</b></span>
                <span className="cf-stat">meanDiff <b>{fmtMetric(featureData ? featureData.diffRes.meanDiff : 0)}</b></span>
                <span className="cf-stat">relL2 <b>{fmtMetric(featureRelL2)}</b></span>
                <span className="cf-hover" data-cf-hover-diff={featureHover ? String(featureHover.diff) : ''}>
                  {featureHover
                    ? '格点 (' + featureHover.x + ', ' + featureHover.y + ') Δ ' + fmtMetric(featureHover.diff)
                    : '悬停读取格点 Δ'}
                </span>
              </div>
            </section>
          </div>
        </main>

        <aside className="cf-right">
          <section className="cf-card">
            <div className="cf-card-title">检测命运对比 <span>原始 → 干扰后</span></div>
            <div className="cf-fate-list">
              {fateRows.length ? fateRows.map((row, index) => {
                const key = row.baseDet ? detectionKey(row.baseDet) : 'added-' + index + '-' + detectionKey(row.pertDet);
                const isTarget = !!row.baseDet && key === targetKey;
                const deltaClass = row.deltaScore < -1e-9 ? ' is-neg' : row.deltaScore > 1e-9 ? ' is-pos' : '';
                return (
                  <button
                    type="button"
                    key={key}
                    className={'cf-fate-row' + (isTarget ? ' is-target' : '')}
                    data-cf-fate-row={key}
                    data-cf-fate-class={row.className}
                    data-cf-fate-status={row.status}
                    data-cf-base-score={row.baseScore.toFixed(6)}
                    data-cf-pert-score={row.pertScore.toFixed(6)}
                    data-cf-delta-score={row.deltaScore.toFixed(6)}
                    data-cf-det-key={row.baseDet ? key : ''}
                    disabled={!row.baseDet}
                    onClick={() => { if (row.baseDet) setTargetKey(key); }}
                  >
                    <span className="cf-fate-top">
                      <span className="cf-fate-class">{row.className}</span>
                      <span className={'cf-fate-status is-' + row.status}>{FATE_LABEL[row.status] || row.status}</span>
                    </span>
                    <span className={'cf-delta' + deltaClass}>{fmtDelta(row.deltaScore)}</span>
                    <span className="cf-fate-meta">
                      <span>{fmtScore(row.baseScore)} → {fmtScore(row.pertScore)}</span>
                      <span>IoU {row.iou.toFixed(2)}</span>
                    </span>
                  </button>
                );
              }) : <span className="cf-empty">暂无检测框。</span>}
            </div>
            <p className="cf-hint">状态阈值：同类别 IoU ≥ 0.30 配对；Δconf ≤ −20% 记为「信心骤降」。</p>
          </section>

          <section className="cf-card">
            <div className="cf-card-title">全网 23 层扰动传播 <span>相对 L2</span></div>
            <div className="cf-profile-legend">
              <span><i style={{ background: GROUP_COLOR.backbone }} />Backbone m0–m10</span>
              <span><i style={{ background: GROUP_COLOR.neck }} />Neck m11–m22</span>
            </div>
            <div className="cf-profile" data-cf-profile data-cf-profile-nonzero={profileNonzero}>
              {profile.map((row) => {
                const width = profileMax > 0 && row.relL2 > 0
                  ? Math.max(1.5, (row.relL2 / profileMax) * 100)
                  : 0;
                const color = GROUP_COLOR[row.group] || '#8ea0bd';
                return (
                  <button
                    type="button"
                    key={row.id}
                    className={'cf-profile-row' + (selectedLayerId === row.id ? ' is-on' : '')}
                    data-cf-profile-layer={row.id}
                    data-cf-rel-l2={row.relL2.toFixed(9)}
                    data-cf-profile-max-diff={row.maxDiff.toFixed(9)}
                    title={row.id + ' · ' + row.block + ' · ' + fmtRel(row.relL2) + ' · maxDiff ' + fmtMetric(row.maxDiff)}
                    onClick={() => selectProfileLayer(row.id)}
                  >
                    <span className="cf-profile-id">{row.id}</span>
                    <span className="cf-profile-bar"><i style={{ width: width + '%', background: color }} /></span>
                    <span className="cf-profile-val">{fmtRel(row.relL2)}</span>
                  </button>
                );
              })}
            </div>
            <p className="cf-hint">点击任意层，右侧特征画布会切换到该层查看逐点差值扩散。</p>
          </section>

          <div className="cf-note">
            这是修改输入像素后的真实前向干预实验，同层特征差值是同一网络同一层的逐点激活变化，不是反向传播梯度或注意力权重。
          </div>
        </aside>
      </div>
    </div>
  );
}
