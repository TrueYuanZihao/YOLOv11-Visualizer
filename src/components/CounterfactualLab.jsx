/* 反事实实验台 · 模式 A：手绘反事实沙盒；模式 B：自动遮挡敏感度热力图。
   模式 A 在真实 letterbox 输入图上施加像素干预并调用全量 25 张量前向；
   模式 B 按网格逐格遮挡并只取 output0，实时绘制遮挡敏感度双极性热力图。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PerturbCanvas from '../viz/PerturbCanvas.jsx';
import OcclusionMap from '../viz/OcclusionMap.jsx';
import { decodeDetections } from '../model/detect.js';
import { isAbortError } from '../model/session.js';
import { detectionKey, buildCausalTrace } from '../model/causalTrace.js';
import {
  renderPerturbedCanvas, makePresetOp, diffDetections, layerDiffPlane, computeLayerProfile,
  computeMaskCoverage,
} from '../model/counterfactual.js';
import {
  buildOcclusionGrid, runOcclusionScan, summarizeOcclusion,
} from '../model/occlusionScan.js';
import {
  shapeOf, reduceChannels, planeRange, normalizePlane,
} from '../viz/field.js';
import { planeToCanvas } from '../viz/render.js';
import { GROUP_COLOR } from '../state/graphLayout.js';

const MODES = [
  { id: 'paint', label: '手绘反事实沙盒' },
  { id: 'occlusion', label: '遮挡敏感度' },
];

const OCC_GRID_OPTIONS = [
  { size: 4, hint: '16 格 · 快速', patch: 80 },
  { size: 6, hint: '36 格 · 推荐', patch: 64 },
  { size: 8, hint: '64 格 · 精细', patch: 48 },
];

const OCC_PATCH_DEFAULT = { 4: 80, 6: 64, 8: 48 };

const OCC_TRUTH_NOTE = '遮挡敏感度热力图属于前向像素干预归因实验，不是反向传播梯度（Grad-CAM）或自注意力权重；数值受网格密度、遮挡块尺寸与 114 填充灰值影响。';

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

function rectText(rect) {
  if (!rect) return '';
  return [rect.x1, rect.y1, rect.x2, rect.y2].map((v) => Number(v).toFixed(2)).join(',');
}

function resolveSeedMode(seed) {
  return seed && (seed.mode === 'paint' || seed.mode === 'occlusion') ? seed.mode : 'paint';
}

function resolveSeedTarget(baseDets, seedTargetKey) {
  if (seedTargetKey && baseDets.some((det) => detectionKey(det) === seedTargetKey)) {
    return seedTargetKey;
  }
  return baseDets[0] ? detectionKey(baseDets[0]) : null;
}

function statusText(status, ms, tensorCount) {
  if (status === 'running') return '真实前向中…';
  if (status === 'done') return '真实前向 · ' + ms.toFixed(0) + ' ms · ' + tensorCount + ' 个张量';
  if (status === 'error') return '前向失败';
  return '基线 · 未干扰';
}

export default function CounterfactualLab({
  arch = null,
  layers = [],
  meta = null,
  imgsz = 320,
  baseMap = null,
  baseDets = [],
  baseCanvas = null,
  conf = 0.25,
  iou = 0.45,
  sceneName = '',
  activeSampleId = null,
  graph = null,
  seed = null,
  runCounterfactual,
  onExperimentUpdate,
  onClose,
}) {
  const classNames = useMemo(() => (meta && meta.classNames) || [], [meta]);
  const headRawTensorName = (arch && arch.headRawTensor) || 'output0';

  const [tool, setTool] = useState('gray');
  const [radius, setRadius] = useState(24);
  const [ops, setOps] = useState([]);
  const [targetKey, setTargetKey] = useState(() => resolveSeedTarget(baseDets, seed && seed.targetKey));
  const [selectedLayerId, setSelectedLayerId] = useState(() => (arch && arch.defaultConcatId) || 'm12');
  const [featureView, setFeatureView] = useState('diff');
  const [showOverlay, setShowOverlay] = useState(true);
  const [featureHover, setFeatureHover] = useState(null);
  const [pertResult, setPertResult] = useState(null);
  const [status, setStatus] = useState('baseline');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState(null);

  const [activeMode, setActiveMode] = useState(() => resolveSeedMode(seed));

  const [occGridSize, setOccGridSize] = useState(6);
  const [occPatchSize, setOccPatchSize] = useState(64);
  const [occTool, setOccTool] = useState('gray');
  const [occShowRF, setOccShowRF] = useState(true);
  const [occShowGrid, setOccShowGrid] = useState(true);
  const [occHeatOpacity, setOccHeatOpacity] = useState(0.72);
  const [occCells, setOccCells] = useState([]);
  const [occDone, setOccDone] = useState(0);
  const [occTotal, setOccTotal] = useState(36);
  const [occStatus, setOccStatus] = useState('idle');
  const [occCurrentCell, setOccCurrentCell] = useState(null);
  const [occElapsedMs, setOccElapsedMs] = useState(0);
  const [occSelectedIndex, setOccSelectedIndex] = useState(null);
  const [occError, setOccError] = useState(null);

  const runSeqRef = useRef(0);
  const baseCanvasRef = useRef(baseCanvas);
  const featureCanvasRef = useRef(null);
  const occAbortRef = useRef(null);
  const occRunSeqRef = useRef(0);

  const resetOcclusion = useCallback((gridOverride) => {
    occRunSeqRef.current += 1;
    if (occAbortRef.current) {
      occAbortRef.current.abort();
      occAbortRef.current = null;
    }
    const n = gridOverride == null ? occGridSize : gridOverride;
    setOccCells([]);
    setOccDone(0);
    setOccTotal(n * n);
    setOccStatus('idle');
    setOccCurrentCell(null);
    setOccElapsedMs(0);
    setOccSelectedIndex(null);
    setOccError(null);
  }, [occGridSize]);

  /* ---------- Esc 关闭（与其它整屏浮层一致） ---------- */
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (occAbortRef.current) occAbortRef.current.abort();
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
    resetOcclusion();
  }, [baseCanvas, baseDets, resetOcclusion]);

  /* ---------- 空间层清单：pre + m0…m22 ---------- */
  const spatialLayers = useMemo(
    () => layers.filter((layer) => layer.id === 'pre' || (layer.module != null && layer.group !== 'head')),
    [layers],
  );
  const layerById = useMemo(() => new Map(spatialLayers.map((layer) => [layer.id, layer])), [spatialLayers]);

  useEffect(() => {
    if (layerById.has(selectedLayerId)) return;
    const preferred = (arch && arch.defaultConcatId) || 'm12';
    const fallback = layerById.has(preferred) ? preferred : (spatialLayers[0] ? spatialLayers[0].id : null);
    if (fallback !== selectedLayerId) setSelectedLayerId(fallback);
  }, [layerById, spatialLayers, selectedLayerId, arch]);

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

  const selectTarget = useCallback((key) => {
    if (!key || key === targetKey) return;
    setTargetKey(key);
    resetOcclusion();
  }, [targetKey, resetOcclusion]);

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
  const coverage = useMemo(
    () => computeMaskCoverage(ops, imgsz, imgsz),
    [ops, imgsz],
  );

  const pertCanvas = useMemo(
    () => (baseCanvas ? renderPerturbedCanvas(baseCanvas, ops) : null),
    [baseCanvas, ops],
  );

  useEffect(() => {
    if (activeMode !== 'paint') return undefined;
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
        const pertDets = decodeDetections(map.output0, {
          conf,
          iou,
          classNames,
          end2end: !!(arch && arch.end2end),
          anchorIndices: arch && arch.headAnchorIndexTensor ? map[arch.headAnchorIndexTensor] : null,
        });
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
  }, [activeMode, baseCanvas, pertCanvas, ops.length, runCounterfactual, conf, iou, classNames, arch]);

  useEffect(() => {
    if (!onExperimentUpdate) return;
    onExperimentUpdate({
      activeMode,
      opsCount: ops.length,
      coverageRatio: coverage.ratio,
      coveredPixels: coverage.coveredPixels,
      totalPixels: coverage.totalPixels,
      fateRows,
      activeSampleId,
      status: activeMode === 'paint' ? status : occStatus,
      finished: activeMode === 'paint' && status === 'done' && !!pertResult && ops.length > 0,
    });
  }, [
    onExperimentUpdate, activeMode, ops.length, coverage.ratio, coverage.coveredPixels,
    coverage.totalPixels, fateRows, activeSampleId, status, occStatus, pertResult,
  ]);

  useEffect(() => () => {
    runSeqRef.current += 1;
    occRunSeqRef.current += 1;
    if (occAbortRef.current) occAbortRef.current.abort();
  }, []);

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

  /* ---------- 遮挡敏感度扫描：网格、生命周期与结果汇总 ---------- */
  const occGridCells = useMemo(
    () => buildOcclusionGrid(imgsz, occGridSize, occPatchSize),
    [imgsz, occGridSize, occPatchSize],
  );
  const occSummary = useMemo(
    () => summarizeOcclusion(occCells, targetDet),
    [occCells, targetDet],
  );
  const occCausalTrace = useMemo(
    () => (targetDet ? buildCausalTrace({
      detection: targetDet,
      imgsz,
      output: baseMap ? baseMap.output0 : null,
      rawOutput: baseMap ? (baseMap[headRawTensorName] || baseMap.output0) : null,
      graph,
      headId: (arch && arch.headId) || 'm23',
      headInputs: (arch && arch.headInputs) || undefined,
    }) : null),
    [targetDet, imgsz, baseMap, graph, headRawTensorName, arch],
  );

  const occRunning = occStatus === 'running';
  const occTotalDisplay = occTotal || occGridSize * occGridSize;
  const occProgressPct = occTotalDisplay > 0
    ? clamp((occDone / occTotalDisplay) * 100, 0, 100)
    : 0;

  const stopOcclusionScan = useCallback(() => {
    if (occAbortRef.current) occAbortRef.current.abort();
  }, []);

  const startOcclusionScan = useCallback(async () => {
    if (!baseCanvas || !targetDet || occRunning) return;
    if (occAbortRef.current) occAbortRef.current.abort();
    const controller = new AbortController();
    occAbortRef.current = controller;
    const runId = ++occRunSeqRef.current;
    const alive = () => runId === occRunSeqRef.current;

    setOccCells([]);
    setOccDone(0);
    setOccTotal(occGridSize * occGridSize);
    setOccCurrentCell(null);
    setOccSelectedIndex(null);
    setOccElapsedMs(0);
    setOccError(null);
    setOccStatus('running');

    try {
      const res = await runOcclusionScan({
        baseCanvas,
        targetDet,
        imgsz,
        gridSize: occGridSize,
        patchSize: occPatchSize,
        tool: occTool,
        signal: controller.signal,
        outputTensorName: headRawTensorName,
        boxFormat: (arch && arch.boxFormat) || 'xywh',
        runOutput: (canvas, sig) => runCounterfactual(canvas, sig, [headRawTensorName]),
        onCellStart: (cell) => {
          if (!alive() || controller.signal.aborted) return;
          setOccCurrentCell({ ...cell });
        },
        onProgress: (p) => {
          if (!alive() || controller.signal.aborted) return;
          setOccCells(p.grid);
          setOccDone(p.done);
          setOccTotal(p.total);
          setOccElapsedMs(p.elapsedMs);
        },
      });
      if (!alive() || controller.signal.aborted) return;
      setOccCells(res.cells);
      setOccDone(res.total);
      setOccTotal(res.total);
      setOccElapsedMs(res.elapsedMs);
      setOccCurrentCell(null);
      setOccStatus('done');
    } catch (err) {
      if (!alive()) return;
      setOccCurrentCell(null);
      if (isAbortError(err)) {
        setOccStatus('stopped');
        return;
      }
      setOccError((err && err.message) || String(err));
      setOccStatus('error');
    } finally {
      if (occAbortRef.current === controller) occAbortRef.current = null;
      if (alive()) setOccCurrentCell(null);
    }
  }, [
    baseCanvas, targetDet, occRunning, occGridSize, occPatchSize, occTool,
    imgsz, runCounterfactual, headRawTensorName, arch,
  ]);

  const changeOccGrid = useCallback((size) => {
    resetOcclusion(size);
    setOccGridSize(size);
    setOccPatchSize(OCC_PATCH_DEFAULT[size] || occPatchSize);
  }, [occPatchSize, resetOcclusion]);

  const changeOccPatchSize = useCallback((value) => {
    resetOcclusion();
    setOccPatchSize(value);
  }, [resetOcclusion]);

  const changeOccTool = useCallback((value) => {
    resetOcclusion();
    setOccTool(value);
  }, [resetOcclusion]);

  const switchMode = useCallback((id) => {
    if (id === activeMode) return;
    if (occAbortRef.current) occAbortRef.current.abort();
    setActiveMode(id);
  }, [activeMode]);

  const sendOcclusionCellToPaint = useCallback((cell) => {
    if (!cell) return;
    stopOcclusionScan();
    setOps([{
      kind: 'rect',
      rect: { ...cell.rect },
      tool: occTool,
      preset: 'occlusion-cell',
      cellIndex: cell.index,
    }]);
    setActiveMode('paint');
  }, [occTool, stopOcclusionScan]);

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

  /* ---------- 全网空间层扰动传播 ---------- */
  const profileLayers = useMemo(
    () => layers.filter((layer) => layer.module != null && layer.group !== 'head'),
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
  const backboneProfile = profileLayers.filter((layer) => layer.group === 'backbone');
  const neckProfile = profileLayers.filter((layer) => layer.group === 'neck');
  const backboneRange = backboneProfile.length
    ? backboneProfile[0].id + '–' + backboneProfile[backboneProfile.length - 1].id
    : '—';
  const neckRange = neckProfile.length
    ? neckProfile[0].id + '–' + neckProfile[neckProfile.length - 1].id
    : '—';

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

  const occStatusText = occStatus === 'running'
    ? '遮挡扫描 ' + occDone + ' / ' + occTotalDisplay
    : occStatus === 'done'
      ? '扫描完成 · ' + Math.round(occElapsedMs) + ' ms'
      : occStatus === 'stopped'
        ? '已中止 · ' + occDone + ' / ' + occTotalDisplay
        : occStatus === 'error'
          ? '扫描失败'
          : '未扫描';
  const headerStatusClass = activeMode === 'paint'
    ? (status === 'done' ? 'ok' : status === 'running' ? 'run' : status === 'error' ? 'bad' : '')
    : (occStatus === 'done' ? 'ok' : occStatus === 'running' ? 'run' : occStatus === 'error' ? 'bad' : '');
  const headerStatusLabel = activeMode === 'paint' ? statusText(status, elapsedMs, tensorCount) : occStatusText;
  const occTop1 = occSummary.mostSensitive;
  const occBelowConf = !!(occTop1 && occTop1.pertScore < conf);

  const targetCard = (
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
              onClick={() => selectTarget(key)}
            >
              <span>{det.className}</span>
              <em>{fmtScore(det.score)}</em>
            </button>
          );
        }) : <span className="cf-empty">当前场景没有基线检测框</span>}
      </div>
    </section>
  );

  return (
    <div
      className="cf"
      data-cf-root
      data-cf-active-mode={activeMode}
      data-cf-state={status}
      data-cf-running={running ? 'true' : 'false'}
      data-cf-elapsed-ms={Math.round(elapsedMs)}
      data-cf-run-id={pertResult ? pertResult.runId : 0}
      data-cf-ops={ops.length}
      data-cf-coverage={coverage.ratio.toFixed(6)}
      data-cf-covered-pixels={coverage.coveredPixels}
      data-cf-total-pixels={coverage.totalPixels}
      data-cf-occ-state={occStatus}
      data-cf-occ-grid-size={occGridSize}
      data-cf-occ-done={occDone}
      data-cf-occ-total={occTotalDisplay}
      data-cf-occ-elapsed-ms={Math.round(occElapsedMs)}
      data-cf-occ-max-delta={occSummary.scanned ? occSummary.maxPos.toFixed(6) : '0'}
      data-cf-occ-top1-intersects={occSummary.topIntersectsTarget ? 'true' : 'false'}
      data-cf-occ-target-rect={targetDet ? rectText(targetDet) : ''}
      data-cf-occ-top1-rect={occTop1 ? rectText(occTop1.rect) : ''}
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
                aria-pressed={activeMode === mode.id}
                onClick={() => switchMode(mode.id)}
              >{mode.label}</button>
            ))}
          </div>
        </div>
        <div className="cf-head-right">
          <span className={'cf-status ' + headerStatusClass} data-cf-status>
            {headerStatusLabel}
          </span>
          <button type="button" className="cf-close" onClick={onClose} title="关闭（Esc）">关闭 Esc</button>
        </div>
      </header>

      {activeMode === 'paint' && error ? <div className="cf-error">⚠ {error}</div> : null}
      {activeMode === 'occlusion' && occError ? <div className="cf-error" data-cf-occ-error>⚠ {occError}</div> : null}

      <div className="cf-body">
        <aside className="cf-left">
          {activeMode === 'paint' ? (
            <>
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
                <div className="cf-card-title">
                  操作历史
                  <span>
                    已施加 <b data-cf-ops-count>{ops.length}</b> 步 · 已遮盖面积
                    <b data-cf-coverage-label> {(coverage.ratio * 100).toFixed(1)}%</b>
                  </span>
                </div>
                <div className="cf-actions">
                  <button type="button" className="cf-btn" data-cf-undo onClick={undo} disabled={ops.length === 0}>撤销上一步</button>
                  <button type="button" className="cf-btn" data-cf-clear onClick={clearOps} disabled={ops.length === 0}>清空还原</button>
                </div>
                <p className="cf-hint">在左侧画布上按住拖动涂抹；松手后执行一次真实前向。旧推理会被新操作自动取消。</p>
              </section>

              {targetCard}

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
            </>
          ) : (
            <>
              {targetCard}

              <section className="cf-card">
                <div className="cf-card-title">扫描网格 <span>{occGridCells.length} 格</span></div>
                <div className="occ-grid-opts">
                  {OCC_GRID_OPTIONS.map((opt) => (
                    <button
                      type="button"
                      key={opt.size}
                      className={'occ-grid-btn' + (occGridSize === opt.size ? ' is-on' : '')}
                      data-cf-occ-grid={opt.size}
                      onClick={() => changeOccGrid(opt.size)}
                    >
                      <b>{opt.size}×{opt.size}</b>
                      <i>{opt.hint}</i>
                    </button>
                  ))}
                </div>
                <div className="cf-range-row">
                  <span>遮挡块尺寸</span>
                  <b>{occPatchSize} px</b>
                </div>
                <input
                  className="cf-range"
                  type="range"
                  min="24"
                  max="96"
                  step="1"
                  value={occPatchSize}
                  data-cf-occ-patch
                  onChange={(e) => changeOccPatchSize(parseInt(e.target.value, 10))}
                />
                <div className="cf-range-row">
                  <span>填充方式</span>
                  <b>{occTool === 'gray' ? '114 灰块' : '纯黑'}</b>
                </div>
                <div className="cf-seg occ-tool-seg">
                  <button type="button" className={occTool === 'gray' ? 'is-on' : ''} data-cf-occ-tool="gray" onClick={() => changeOccTool('gray')}>114 灰块</button>
                  <button type="button" className={occTool === 'black' ? 'is-on' : ''} data-cf-occ-tool="black" onClick={() => changeOccTool('black')}>纯黑</button>
                </div>
              </section>

              <section className="cf-card">
                <div className="cf-card-title">遮挡扫描 <span>仅取 {headRawTensorName}</span></div>
                {occRunning ? (
                  <button type="button" className="cf-btn occ-run-btn is-danger" data-cf-occ-stop onClick={stopOcclusionScan}>停止扫描</button>
                ) : (
                  <button type="button" className="cf-btn occ-run-btn is-primary" data-cf-occ-start disabled={!baseCanvas || !targetDet} onClick={startOcclusionScan}>开始遮挡扫描</button>
                )}
                <div className="occ-progress" data-cf-occ-progress>
                  <div className="occ-progress-bar"><i style={{ width: occProgressPct + '%' }} /></div>
                  <div className="occ-progress-meta">
                    <span>已完成 <b>{occDone}</b> / {occTotalDisplay}</span>
                    <span>耗时 {Math.round(occElapsedMs)} ms</span>
                  </div>
                </div>
                <p className="cf-hint">逐格真实前向且只取 {headRawTensorName}；可随时停止，已完成格点会保留。</p>
              </section>

              <section className="cf-card">
                <div className="cf-card-title">叠加与显示 <span>视图选项</span></div>
                <label className="cf-check occ-check-block">
                  <input type="checkbox" checked={occShowRF} data-cf-occ-rf-toggle onChange={(e) => setOccShowRF(e.target.checked)} />
                  <span>显示近似感受野 (4×stride)</span>
                </label>
                <label className="cf-check occ-check-block">
                  <input type="checkbox" checked={occShowGrid} data-cf-occ-grid-toggle onChange={(e) => setOccShowGrid(e.target.checked)} />
                  <span>显示网格线</span>
                </label>
                <div className="cf-range-row">
                  <span>热力图透明度</span>
                  <b>{Math.round(occHeatOpacity * 100)}%</b>
                </div>
                <input
                  className="cf-range"
                  type="range"
                  min="0.2"
                  max="1"
                  step="0.02"
                  value={occHeatOpacity}
                  data-cf-occ-opacity
                  onChange={(e) => setOccHeatOpacity(parseFloat(e.target.value))}
                />
              </section>
            </>
          )}
        </aside>

        <main className="cf-center">
          {activeMode === 'paint' ? (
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
                {featureData && featureView === 'diff' && !running && ops.length === 0 && featureMaxDiff === 0 ? (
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
          ) : (
            <section className="cf-pane occ-pane">
              <div className="cf-pane-head">
                <b>遮挡敏感度热力图</b>
                <span className="cf-pane-sub">
                  {targetDet ? targetDet.className : '—'} · {imgsz}×{imgsz} · {occGridSize}×{occGridSize}
                </span>
              </div>
              <OcclusionMap
                baseCanvas={baseCanvas}
                imgsz={imgsz}
                gridSize={occGridSize}
                gridCells={occGridCells}
                scannedCells={occCells}
                currentCell={occCurrentCell}
                targetDet={targetDet}
                causalTrace={occCausalTrace}
                conf={conf}
                showReceptiveField={occShowRF}
                showGrid={occShowGrid}
                heatOpacity={occHeatOpacity}
                selectedIndex={occSelectedIndex}
                onSelectCell={setOccSelectedIndex}
              />
              <div className="occ-legend" data-cf-occ-legend>
                <span className="is-cool">冷蓝：遮挡增分（负贡献）</span>
                <span className="occ-legend-bar" aria-hidden="true" />
                <span className="is-warm">暖红：遮挡掉分（关键区域）</span>
              </div>
              <div className="cf-footrow">
                <span className="cf-legend-item"><i className="occ-legend-dash" />近似感受野 4×stride（虚线）</span>
                <span className="cf-legend-item is-target"><i className="cf-legend-target" />当前观察目标</span>
                <span className="cf-stat">填充 <b>{occTool === 'gray' ? '114 灰块' : '纯黑'}</b></span>
                <span className="cf-stat">遮挡块 <b>{occPatchSize} px</b></span>
              </div>
            </section>
          )}
        </main>

        <aside className="cf-right">
          {activeMode === 'paint' ? (
          <>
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
                    onClick={() => { if (row.baseDet) selectTarget(key); }}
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
            <div className="cf-card-title">全网 {profileLayers.length} 层扰动传播 <span>相对 L2</span></div>
            <div className="cf-profile-legend">
              <span><i style={{ background: GROUP_COLOR.backbone }} />Backbone {backboneRange}</span>
              <span><i style={{ background: GROUP_COLOR.neck }} />Neck {neckRange}</span>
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
          </>
          ) : (
          <>
          <section className="cf-card" data-cf-occ-summary>
            <div className="cf-card-title">扫描概览 <span>{occStatusText}</span></div>
            <div className="occ-kv">
              <div><em>观察目标</em><b>{targetDet ? targetDet.className : '—'}</b></div>
              <div><em>基线分数</em><b>{targetDet ? fmtScore(targetDet.score) : '—'}</b></div>
              <div><em>最大掉分格点</em><b>{occTop1 ? '(' + occTop1.r + ', ' + occTop1.c + ')' : '—'}</b></div>
              <div><em>遮后分数</em><b>{occTop1 ? fmtScore(occTop1.pertScore) : '—'}</b></div>
              <div><em>Δconf</em><b className={occTop1 ? (occTop1.delta > 0 ? 'is-warm' : occTop1.delta < 0 ? 'is-cool' : '') : ''}>{occTop1 ? fmtDelta(occTop1.delta) : '—'}</b></div>
              <div><em>网格 / 块尺寸</em><b>{occGridSize}×{occGridSize} / {occPatchSize}px</b></div>
            </div>
            <div className="occ-threshold-row">
              <span>当前阈值 {fmtScore(conf)}</span>
              <b className={occTop1 ? (occBelowConf ? 'is-bad' : 'is-ok') : ''}>
                {occTop1 ? (occBelowConf ? '跌破阈值，得不到框' : '仍在阈值之上') : '等待扫描'}
              </b>
            </div>
            <div className="cf-footrow">
              <span className="cf-stat">平均每格 <b>{occDone ? (occElapsedMs / occDone).toFixed(1) + ' ms' : '—'}</b></span>
              <span className="cf-stat">已扫描 <b>{occDone} / {occTotalDisplay}</b></span>
              <span className="cf-stat">耗时 <b>{occDone ? Math.round(occElapsedMs) + ' ms' : '—'}</b></span>
            </div>
            {occTop1 ? (
              <p className="cf-hint">
                最敏感格点 ({occTop1.r}, {occTop1.c}) 的遮挡矩形{occTop1.intersectsTarget ? '与目标框相交' : '位于目标框外'}；Δconf = 基线分数 − 遮后分数。
              </p>
            ) : (
              <p className="cf-hint">选择目标与网格后开始扫描，每格数值均来自真实 {headRawTensorName} 前向。</p>
            )}
          </section>

          <section className="cf-card" data-cf-occ-top3>
            <div className="cf-card-title">Top-3 关键敏感区域 <span>按 Δconf 降序</span></div>
            {occSummary.top3.length ? (
              <div className="occ-top-list">
                {occSummary.top3.map((cell, idx) => {
                  const below = cell.pertScore < conf;
                  const selected = occSelectedIndex === cell.index;
                  return (
                    <div
                      key={cell.index}
                      className={'occ-top-row' + (selected ? ' is-selected' : '')}
                      data-cf-occ-top-row={idx}
                      data-cf-occ-index={cell.index}
                      data-cf-occ-r={cell.r}
                      data-cf-occ-c={cell.c}
                      data-cf-occ-rect={rectText(cell.rect)}
                      data-cf-occ-pert-score={cell.pertScore.toFixed(6)}
                      data-cf-occ-delta={cell.delta.toFixed(6)}
                      data-cf-occ-below-conf={below ? 'true' : 'false'}
                      data-cf-occ-intersects={cell.intersectsTarget ? 'true' : 'false'}
                    >
                      <button
                        type="button"
                        className="occ-top-main"
                        onClick={() => setOccSelectedIndex(cell.index)}
                        title="在热力图上高亮该格"
                      >
                        <span className="occ-top-rank">#{idx + 1}</span>
                        <span className="occ-top-coord">格点 ({cell.r}, {cell.c})</span>
                        <span className="occ-top-delta">Δconf {fmtDelta(cell.delta)}</span>
                        <span className="occ-top-meta">
                          <span>遮后 {fmtScore(cell.pertScore)}</span>
                          <span>{below ? '跌破阈值' : '高于阈值'}</span>
                          <span>{cell.intersectsTarget ? '与目标框相交' : '目标框外'}</span>
                        </span>
                      </button>
                      <button
                        type="button"
                        className="occ-top-send"
                        data-cf-occ-to-paint
                        onClick={() => sendOcclusionCellToPaint(cell)}
                      >带入沙盒看 {profileLayers.length} 层扰动</button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <span className="cf-empty">尚未扫描。点击左侧「开始遮挡扫描」逐格计算敏感度。</span>
            )}
            {occSummary.mostNegative ? (
              <p className="cf-hint" data-cf-occ-neg>
                最负贡献格点 ({occSummary.mostNegative.r}, {occSummary.mostNegative.c})：遮挡后置信度反而上升 {fmtDelta(-occSummary.mostNegative.delta)}（Δconf {fmtDelta(occSummary.mostNegative.delta)}），可能是背景干扰区域。
              </p>
            ) : null}
          </section>

          <div className="cf-note occ-truth-note" data-cf-occ-truth>{OCC_TRUTH_NOTE}</div>
          </>
          )}
        </aside>
      </div>
    </div>
  );
}
