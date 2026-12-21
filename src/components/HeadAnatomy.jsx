/* 检测头解剖：把「特征图 → 锚点 → 分类分数 → 阈值 → (NMS / One-to-One TopK) → 检测框」这条链路摊开。

   同时兼容传统 DFL + NMS（YOLOv8 / YOLO11）与 YOLO26 的 One-to-One 端到端 NMS-Free 检测头：
   - 步骤 1–3 统一基于原始头张量 rawOutput（v8/11 为 output0，26 为 headRawTensor [1,84,2100]）；
   - 步骤 4 传统模型逐步回放 NMS，YOLO26 直接展示 TopK 直出的最终框并对照候选数。 */
import { useEffect, useMemo, useRef, useState } from 'react';
import AnchorGrid from '../viz/AnchorGrid.jsx';
import { decodeCandidates, decodeDetections, nmsTrace } from '../model/detect.js';
import {
  scaleGrids, analyzeOutput, classPlane, anchorDetail, anchorAt, sliceGrid,
  BOX_CHANNELS, DFL_BINS,
} from '../model/headAnatomy.js';

const SCALE_COLOR = ['#4ea3ff', '#3ee6a4', '#ffb84d'];

function buildStages(end2end) {
  return [
    {
      key: 'branches',
      title: '特征图 → 分支',
      desc: end2end
        ? '三路不同分辨率的特征图，经 One-to-One 解耦头直接预测 xyxy 框与类别，不再使用 DFL。'
        : '三路不同分辨率的特征图，各自独立地预测框和类别。',
    },
    {
      key: 'anchors',
      title: '锚点网格',
      desc: '把 N 个格点铺回图像：每个格点独立预测一个框和一套类别分数。',
    },
    {
      key: 'filter',
      title: '置信度筛选',
      desc: end2end
        ? '按分数阈值筛出高分候选；端到端头由 One-to-One 查询直接给出最终框，不再依赖 NMS 压掉重复框。'
        : '先按分数过一遍阈值。一个目标周围的多个格点会同时响应，此时都还留着。',
    },
    {
      key: 'nms',
      title: end2end ? '端到端直出（NMS-Free）' : 'NMS 抑制',
      desc: end2end
        ? 'One-to-One 头经 TopK 直接输出最终检测框，跳过 NMS 后处理，不会压掉任何重复框。'
        : '同类框互相重叠时只留分数最高的那个，被压掉的框在这里逐个退场。',
    },
  ];
}

export default function HeadAnatomy(props) {
  const {
    output, rawOutput = null, finalOutput = null, anchorIndices = null,
    arch = null, meta, imgsz, inputCanvas, headInputs = [], dets = [],
    conf, iou, onConf, onIou, viz, onClose, onGoToHead, onHeadStageChange,
  } = props;

  const end2end = !!(arch && arch.end2end);
  const noDfl = end2end || !!(arch && arch.dfl === false);
  const boxFormat = (arch && arch.boxFormat) || (end2end ? 'xyxy' : 'xywh');
  const modelName = (arch && arch.name) || 'YOLO';
  const modelId = (arch && arch.id) || null;
  const headId = (arch && arch.headId) || 'm23';
  const headLabel = end2end ? '端到端 NMS-Free' : 'DFL + NMS';
  const regMax = (arch && arch.regMax) || (noDfl ? 1 : DFL_BINS);

  const raw = rawOutput || output || null;
  const finalTensor = finalOutput || raw;
  const analysisInputs = useMemo(() => {
    if (Array.isArray(headInputs) && headInputs.length) return headInputs;
    if (arch && Array.isArray(arch.headInputs) && arch.headInputs.length) return arch.headInputs;
    return null;
  }, [arch, headInputs]);

  const classNames = (meta && meta.classNames) || [];
  const [stage, setStage] = useState('branches');
  const [scale, setScale] = useState(0);
  const [mode, setMode] = useState('best');
  const [clsId, setClsId] = useState(-1);
  const [sel, setSel] = useState(null);
  const [showGrid, setShowGrid] = useState(true);
  const [nmsStep, setNmsStep] = useState(0);
  const [playing, setPlaying] = useState(false);

  const stages = useMemo(() => buildStages(end2end), [end2end]);
  const clsName = (id) => classNames[id] || '#' + id;

  /* ---------- 输出张量的三张总表：最高类分数、类别排行、每格读数 ---------- */
  const analysis = useMemo(
    () => analyzeOutput(raw, imgsz, classNames, analysisInputs || undefined),
    [raw, imgsz, classNames, analysisInputs],
  );
  const grids = analysis.grids.length ? analysis.grids : scaleGrids(imgsz, analysisInputs || undefined);
  const grid = grids[Math.min(scale, grids.length - 1)];

  useEffect(() => {
    if (clsId < 0 && analysis.ranked.length) setClsId(analysis.ranked[0].id);
  }, [analysis, clsId]);

  /* ---------- 解码两步：候选框 -> NMS / 端到端直出（与主界面共用同一份实现） ---------- */
  const candRes = useMemo(
    () => decodeCandidates(raw, { conf, preNmsTop: 300, boxFormat }),
    [raw, conf, boxFormat],
  );
  const trace = useMemo(
    () => (end2end
      ? { keep: [], by: new Int32Array(0), log: [] }
      : nmsTrace(candRes.cands, { iou, maxDet: 100 })),
    [end2end, candRes, iou],
  );
  const finalDets = useMemo(() => {
    if (!end2end) return dets;
    if (finalTensor && finalTensor.dims && finalTensor.dims.length >= 3 && finalTensor.dims[2] === 6) {
      return decodeDetections(finalTensor, {
        conf, classNames, end2end: true, anchorIndices,
      });
    }
    return dets;
  }, [end2end, finalTensor, dets, conf, classNames, anchorIndices]);

  useEffect(() => { setNmsStep(0); setPlaying(false); }, [conf, iou, raw]);
  useEffect(() => {
    if (end2end) { setPlaying(false); return; }
    if (playing && nmsStep >= trace.log.length) setPlaying(false);
  }, [end2end, playing, nmsStep, trace]);
  useEffect(() => {
    if (!playing || end2end) return undefined;
    const id = setInterval(() => setNmsStep((s) => s + 1), 620);
    return () => clearInterval(id);
  }, [playing, end2end]);

  /* ---------- 向主工作台实时上报当前解剖状态（供探究实验第 5 关真实判题） ---------- */
  const reportRef = useRef(onHeadStageChange);
  reportRef.current = onHeadStageChange;
  useEffect(() => {
    if (!onHeadStageChange) return;
    onHeadStageChange({
      open: true,
      stage,
      end2end,
      modelId,
      candCount: candRes.cands.length,
      detCount: finalDets.length,
    });
  }, [onHeadStageChange, stage, end2end, modelId, candRes.cands.length, finalDets.length]);
  useEffect(() => () => {
    if (reportRef.current) {
      reportRef.current({
        open: false, stage: null, end2end: false, modelId: null, candCount: 0, detCount: 0,
      });
    }
  }, []);

  /* ---------- 当前格点热力图：最高类分数 或 指定类的概率 ---------- */
  const plane = useMemo(() => {
    if (!raw || !grid) return null;
    if (mode === 'class' && clsId >= 0) return sliceGrid(classPlane(raw, clsId), grid);
    return analysis.bestScore ? sliceGrid(analysis.bestScore, grid) : null;
  }, [raw, grid, mode, clsId, analysis]);

  const pos = useMemo(() => (sel == null ? null : anchorAt(grids, sel)), [grids, sel]);
  const detail = useMemo(
    () => (sel == null || !raw ? null : anchorDetail(raw, sel, classNames, 8, boxFormat)),
    [sel, raw, classNames, boxFormat],
  );
  const selCand = useMemo(
    () => (sel == null ? -1 : candRes.cands.findIndex((c) => c.anchor === sel)),
    [sel, candRes],
  );

  /* ---------- NMS 回放：第 step 步时每个候选框的状态 ---------- */
  const nmsStates = useMemo(() => {
    const st = new Array(candRes.cands.length).fill('pend');
    const log = trace.log;
    for (let s = 0; s < Math.min(nmsStep, log.length); s++) {
      st[log[s].keep] = 'keep';
      for (const k of log[s].kills) st[k] = 'drop';
    }
    if (nmsStep < log.length) st[log[nmsStep].keep] = 'now';
    return st;
  }, [candRes, trace, nmsStep]);

  /* ---------- 画布上的框：随步骤切换含义 ---------- */
  const boxes = useMemo(() => {
    const out = [];
    if (stage === 'anchors') {
      for (const d of finalDets) out.push({ ...d, state: 'keep', label: '' });
      return out;
    }
    if (stage === 'filter') {
      const cands = candRes.cands;
      for (let i = 0; i < cands.length; i++) {
        const c = cands[i];
        const isSel = selCand === i;
        out.push({
          ...c,
          state: isSel ? 'now' : 'pend',
          label: isSel || i < 5 ? clsName(c.classId) + ' ' + (c.score * 100).toFixed(0) + '%' : '',
        });
      }
      return out;
    }
    if (stage === 'nms') {
      if (end2end) {
        for (const d of finalDets) {
          out.push({
            ...d,
            state: 'keep',
            label: clsName(d.classId) + ' ' + (d.score * 100).toFixed(0) + '%',
          });
        }
        return out;
      }
      const cands = candRes.cands;
      for (let i = 0; i < cands.length; i++) {
        const c = cands[i];
        const st = nmsStates[i];
        out.push({
          ...c,
          state: st,
          label: st === 'keep' || st === 'now'
            ? clsName(c.classId) + ' ' + (c.score * 100).toFixed(0) + '%'
            : '',
        });
      }
      return out;
    }
    return out;
  }, [stage, finalDets, candRes, nmsStates, selCand, classNames, end2end]);

  const selectedCell = pos && pos.scale === scale ? { gx: pos.gx, gy: pos.gy } : null;
  const selectedBox = detail && pos && pos.scale === scale
    ? { x1: detail.cx - detail.w / 2, y1: detail.cy - detail.h / 2, x2: detail.cx + detail.w / 2, y2: detail.cy + detail.h / 2 }
    : null;

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  /* 画布随中间栏尺寸走，方图不超出可视区域 */
  const centerRef = useRef(null);
  const [canvasSize, setCanvasSize] = useState(520);
  useEffect(() => {
    const el = centerRef.current;
    if (!el) return undefined;
    const measure = () => {
      const w = el.clientWidth || 560;
      setCanvasSize(Math.max(260, Math.min(w - 34, (window.innerHeight || 900) - 232)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener('resize', measure);
    return () => { ro.disconnect(); window.removeEventListener('resize', measure); };
  }, []);

  /* 左侧步骤卡上的实时数字 */
  const stepCount = (key) => {
    if (key === 'branches') {
      return (analysisInputs ? analysisInputs.length : 3) + ' 路输入 → ' + (BOX_CHANNELS + analysis.nc) + ' 通道';
    }
    if (key === 'anchors') return analysis.n + ' 个格点';
    if (key === 'filter') return candRes.cands.length + ' 个候选';
    if (end2end) return finalDets.length + ' 个框直出';
    return trace.keep.length + ' / ' + candRes.cands.length + ' 保留';
  };

  const onPickCell = (cell) => {
    if (!cell || !grid) { setSel(null); return; }
    setSel(grid.offset + cell.index);
  };

  const stageInfo = stages.find((s) => s.key === stage) || stages[0];

  const rankMax = analysis.ranked.length ? analysis.ranked[0].max : 1;
  const hitClasses = new Set(finalDets.map((d) => d.classId));
  const topPlane = detail && detail.top.length ? detail.top[0].p || 1 : 1;

  /* 第一步用「这张图里分数最高的那个格点」当例子，把抽象数字落到具体位置 */
  const strongest = useMemo(() => {
    if (!raw || !candRes.cands.length) return null;
    const c = candRes.cands[0];
    return {
      cand: c,
      pos: anchorAt(grids, c.anchor),
      detail: anchorDetail(raw, c.anchor, classNames, 3, boxFormat),
    };
  }, [raw, candRes, grids, classNames, boxFormat]);

  const fate = useMemo(() => {
    if (end2end) return end2endFateText(selCand, candRes.cands, finalDets, clsName);
    return fateText(selCand, candRes.cands, trace, clsName);
  }, [end2end, selCand, candRes, finalDets, trace, classNames]);

  const displayInputs = useMemo(() => {
    if (Array.isArray(analysisInputs) && analysisInputs.length) {
      return analysisInputs.map((h) => {
        const g = grids.find((item) => item.id === h.id) || null;
        return {
          ...h,
          coords: h.coords || (g ? g.gw + '×' + g.gh : '—'),
          count: h.count != null ? h.count : (g ? g.count : 0),
        };
      });
    }
    return grids.map((g) => ({
      ...g,
      coords: g.gw + '×' + g.gh,
      count: g.count,
    }));
  }, [analysisInputs, grids]);

  return (
    <div
      className="dh"
      data-head-end2end={end2end ? 'true' : 'false'}
      data-head-stage={stage}
      data-head-model={modelId || ''}
      data-head-cand-count={candRes.cands.length}
      data-head-det-count={finalDets.length}
    >
      <header className="dh-head">
        <div className="dh-title">
          <h2>检测头解剖</h2>
          <span className="pill">{modelName} Detect · {headLabel}</span>
          <span className="pill">{imgsz} × {imgsz}</span>
          <span className="pill">
            {grids.length} 个尺度 · {analysis.n} 个锚点 · 每个锚点 {BOX_CHANNELS + analysis.nc} 个数
          </span>
        </div>
        <div className="dh-head-right">
          <span className="so-hint">点格点读它的预测 · 拖滑杆改阈值不用重跑网络</span>
          {onGoToHead ? (
            <button type="button" className="btn ghost" onClick={onGoToHead}>回中间看 {headId}</button>
          ) : null}
          <button type="button" className="btn" onClick={onClose}>关闭 (Esc)</button>
        </div>
      </header>

      <div className="dh-body">
        <aside className="dh-flow">
          {stages.map((s, i) => (
            <button
              type="button"
              key={s.key}
              className={'dh-step' + (stage === s.key ? ' is-on' : '')}
              onClick={() => setStage(s.key)}
            >
              <span className="dh-step-no">{i + 1}</span>
              <span className="dh-step-body">
                <b>{s.title}</b>
                <i>{s.desc}</i>
                <em>{stepCount(s.key)}</em>
              </span>
            </button>
          ))}
          <p className="dh-flow-note">
            检测头不会「生成」网格：它只是对特征图的每个位置各做一次预测。
            {grids[0] ? grids[0].gw + '×' + grids[0].gh : '40×40'} 就有 {grids[0] ? grids[0].count : 1600} 个位置，
            每处给出 {BOX_CHANNELS + analysis.nc} 个数，三个尺度加起来 {analysis.n} 个锚点。
            {end2end ? '端到端 One-to-One 头再经 TopK 直接给出最终框。' : ''}
          </p>
        </aside>

        <section className="dh-center" ref={centerRef}>
          <div className="dh-stagebar">
            <h3>{stageInfo.title}</h3>
            <p>{stageInfo.desc}</p>
          </div>
          {stage === 'branches' ? (
            <BranchDiagram
              headInputs={displayInputs}
              nc={analysis.nc}
              n={analysis.n}
              end2end={end2end}
              dfl={!noDfl}
              regMax={regMax}
            />
          ) : (
            <div className="dh-canvaswrap">
              <AnchorGrid
                size={canvasSize}
                imgsz={imgsz}
                inputCanvas={inputCanvas}
                grid={grid}
                plane={plane}
                planeLabel={mode === 'class'
                  ? '类别「' + clsName(clsId) + '」的概率（按百分位拉伸）'
                  : '锚点最高类分数（按 1%–99% 分位）'}
                colormap={viz.colormap}
                gamma={viz.gamma}
                rangeMode="p1p99"
                showCells={stage !== 'nms'}
                showGrid={showGrid}
                boxes={boxes}
                selected={stage === 'nms' ? null : selectedCell}
                selectedBox={stage === 'nms' ? null : selectedBox}
                onPick={onPickCell}
                version={nmsStep + (stage === 'filter' ? 7 : 0) + (end2end ? finalDets.length : 0)}
              />
              <div className="dh-canvashint">
                {grid ? grid.scale + ' · stride ' + grid.stride + ' · ' + grid.gw + '×' + grid.gh + ' = ' + grid.count + ' 个格点' : ''}
                {' · 每个格子 = 图像上 ' + (grid ? grid.stride : 0) + '×' + (grid ? grid.stride : 0) + ' 像素的一块'}
              </div>
            </div>
          )}
        </section>

        <aside className="dh-side">
          <div className="panel">
            <div className="panel-title">
              选中格点
              <span className="tag">{sel == null ? '未选' : '#' + sel}</span>
            </div>
            {!detail || !pos ? (
              <p className="panel-desc">
                在图上点任意一个格子，这里会给出它的 4 个框回归量和 {analysis.nc} 个类别分数 ——
                这就是「一个锚点」的全部内容。
              </p>
            ) : (
              <>
                <div className="kv">
                  <div><b>所属尺度</b><span>{pos.grid.scale} / stride {pos.grid.stride}</span></div>
                  <div><b>格点坐标</b><span>({pos.gx}, {pos.gy}) / {pos.grid.gw}×{pos.grid.gh}</span></div>
                  <div><b>中心 cx, cy</b><span>{fmt(detail.cx)}, {fmt(detail.cy)}</span></div>
                  <div><b>宽高 w, h</b><span>{fmt(detail.w)} × {fmt(detail.h)}</span></div>
                </div>
                <div className="chan-list">
                  <div className="chan-title">类别分数（该格点最高的 8 个，点击换热力图）</div>
                  {detail.top.map((s) => (
                    <button
                      type="button"
                      key={s.id}
                      className={'chan-row' + (mode === 'class' && s.id === clsId ? ' is-selected' : '')}
                      onClick={() => { setMode('class'); setClsId(s.id); }}
                    >
                      <span className="chan-name">{s.name}</span>
                      <span className="chan-bar"><i style={{ width: Math.max(2, (s.p / topPlane) * 100) + '%' }} /></span>
                      <span className="chan-val">{pct(s.p)}</span>
                    </button>
                  ))}
                </div>
                <div className="panel-sub">这个格点的命运</div>
                <p className="panel-desc dh-fate">{fate}</p>
              </>
            )}
          </div>
          {stage === 'branches' ? (
            <div className="panel">
              <div className="panel-title">三路输入<span className="tag">颈部 → 检测头</span></div>
              <p className="panel-desc">
                {end2end
                  ? '检测头把颈部给的三张特征图分别送入 One-to-One 解耦头，直接回归 xyxy 框与类别，不再使用 DFL 16-bin 分布。'
                  : '检测头自己不做特征提取：它把颈部给的三张特征图分别投影成预测，每一路都独立完成「框回归 + 分类」，这就是解耦检测头（decoupled head）。'}
              </p>
              {displayInputs.map((h, i) => (
                <div className="dh-inrow" key={h.id}>
                  <span className="dh-swatch" style={{ background: SCALE_COLOR[i] }} />
                  <b>{h.id}</b>
                  <span className="tag">{h.scale}/s{h.stride}</span>
                  <span className="dh-inrow-shape">{h.coords}</span>
                  <span className="dh-inrow-n">{h.count} 格</span>
                </div>
              ))}
              <div className="panel-sub">每个格点预测什么</div>
              <div className="kv">
                {noDfl ? (
                  <>
                    <div><b>框回归</b><span>reg_max={regMax} · 直接 4 通道坐标回归（移除 DFL 16-bin）</span></div>
                    <div><b>检测头范式</b><span>One-to-One 端到端头（NMS-Free）</span></div>
                  </>
                ) : (
                  <div><b>框回归</b><span>4 方向 × {DFL_BINS} bin = 64 通道</span></div>
                )}
                <div><b>类别分数</b><span>{analysis.nc} 通道 · sigmoid</span></div>
                <div><b>一个格点</b><span>{BOX_CHANNELS + analysis.nc} 个数</span></div>
                <div><b>全部格点</b><span>{analysis.n} × {BOX_CHANNELS + analysis.nc}</span></div>
              </div>
              {strongest ? (
                <>
                  <div className="panel-sub">拿这张图里分数最高的格点举例</div>
                  <div className="kv">
                    <div>
                      <b>它落在</b>
                      <span>{strongest.pos ? strongest.pos.grid.scale + ' · 格点 (' + strongest.pos.gx + ', ' + strongest.pos.gy + ')' : '—'}</span>
                    </div>
                    <div>
                      <b>解析出的框</b>
                      <span>{fmt(strongest.detail.cx)}, {fmt(strongest.detail.cy)} · {fmt(strongest.detail.w)}×{fmt(strongest.detail.h)}</span>
                    </div>
                    <div>
                      <b>判成</b>
                      <span>{strongest.detail.best.name} · {pct(strongest.detail.best.p)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn ghost"
                    onClick={() => {
                      if (!strongest.pos) return;
                      setScale(strongest.pos.scale);
                      setSel(strongest.cand.anchor);
                      setStage('anchors');
                    }}
                  >在网格里定位这个格点</button>
                </>
              ) : null}
            </div>
          ) : null}
          {stage === 'anchors' ? (
            <div className="panel">
              <div className="panel-title">锚点网格</div>
              <Seg
                label="尺度（决定格子大小）"
                value={String(scale)}
                onChange={(v) => { setScale(Number(v)); setSel(null); }}
                options={grids.map((g, i) => ({ value: String(i), label: g.scale + ' ' + g.gw + '×' + g.gh }))}
              />
              <Seg
                label="着色"
                value={mode}
                onChange={setMode}
                options={[
                  { value: 'best', label: '最高类分数' },
                  { value: 'class', label: '指定类概率' },
                ]}
              />
              <Check label="显示网格线" value={showGrid} onChange={setShowGrid} />
              <div className="chan-title">类别排行（最高的 12 个，点击换热力图）</div>
              <div className="chan-list">
                {analysis.ranked.slice(0, 12).map((r) => (
                  <button
                    type="button"
                    key={r.id}
                    className={'chan-row' + (mode === 'class' && r.id === clsId ? ' is-selected' : '')}
                    onClick={() => { setMode('class'); setClsId(r.id); }}
                    title={'该类最高分出现在格点 #' + r.anchor}
                  >
                    <span className="chan-name">{r.name}</span>
                    <span className="chan-bar"><i style={{ width: Math.max(2, (r.max / rankMax) * 100) + '%' }} /></span>
                    <span className="chan-val">
                      {hitClasses.has(r.id) ? <i className="dh-hit" title="出现在最终检测结果里" /> : null}
                      {pct(r.max)}
                    </span>
                  </button>
                ))}
              </div>
              <p className="panel-desc">
                {end2end
                  ? '带绿点的是端到端最终直出的类 —— 其余高分格点只是 One-to-One 查询的单峰响应，不需要 NMS 去重。'
                  : '带绿点的是最终检测结果里出现过的类 —— 其余高分格点都被 NMS 当作重复框压掉了。'}
              </p>
              <p className="panel-desc">
                每个格子都是独立的一次预测。格子越大，说明这一路的感受野越大：
                P3 的格子看 8×8 像素，P5 的格子看 32×32 像素，所以小目标归 P3、大目标归 P5。
              </p>
            </div>
          ) : null}
          {stage === 'filter' ? (
            <div className="panel">
              <div className="panel-title">置信度筛选<span className="tag">{candRes.cands.length} 个候选</span></div>
              <Slider
                label="置信度阈值" value={conf} min={0.05} max={0.9} step={0.01} onChange={onConf}
                hint="候选 = 分数 ≥ 阈值的格点；改它只重算解码，不重跑网络"
              />
              <div className="kv">
                <div><b>全部格点</b><span>{analysis.n}</span></div>
                <div><b>过阈值</b><span>{candRes.cands.length}{candRes.cands.length >= 300 ? '（截断到 300）' : ''}</span></div>
                <div>
                  <b>最高分</b>
                  <span>{candRes.cands.length ? clsName(candRes.cands[0].classId) + ' ' + (candRes.cands[0].score * 100).toFixed(1) + '%' : '—'}</span>
                </div>
              </div>
              <div className="chan-title">分数最高的候选（点一行，图上定位它的框）</div>
              <div className="det-list">
                {candRes.cands.slice(0, 14).map((c) => (
                  <button
                    type="button"
                    key={c.anchor}
                    className={'det-row dh-detbtn' + (sel === c.anchor ? ' is-selected' : '')}
                    onClick={() => { const p = anchorAt(grids, c.anchor); if (p) { setScale(p.scale); setSel(c.anchor); } }}
                  >
                    <span className="det-cls">{clsName(c.classId)}</span>
                    <span className="det-score">{(c.score * 100).toFixed(1)}%</span>
                    <span className="det-box">#{c.anchor}</span>
                  </button>
                ))}
              </div>
              <p className="panel-desc">
                {end2end
                  ? '端到端头按阈值取出高分候选，再经 One-to-One 查询由 TopK 直接给出最终框，不需要 NMS 抑制重复框。'
                  : '数量是关键：一个目标周围的许多格子会同时响应，框还互相叠着 —— 这正是下一步 NMS 要处理的问题。'}
              </p>
            </div>
          ) : null}
          {stage === 'nms' ? (
            <div className="panel">
              {end2end ? (
                <>
                  <div className="panel-title" data-head-end2end-panel>
                    端到端直出（NMS-Free）
                    <span className="tag">{finalDets.length} 个框直出</span>
                  </div>
                  <div
                    className="dh-e2e-card"
                    data-head-end2end-card
                    data-head-cand-count={candRes.cands.length}
                    data-head-det-count={finalDets.length}
                  >
                    <div className="dh-e2e-line">
                      跳过 NMS · 压掉 0 个重复框 · 高分候选 {candRes.cands.length} → 直出 {finalDets.length} 框
                    </div>
                    <div className="dh-e2e-sub">
                      One-to-One 端到端头经 TopK 直接输出最终检测框，前向阶段不再逐类做 IoU 抑制。
                    </div>
                  </div>
                  <div className="chan-title">端到端直出框（点一行，图上定位它来自的锚点）</div>
                  <div className="det-list">
                    {finalDets.length ? finalDets.slice(0, 14).map((d, i) => (
                      <button
                        type="button"
                        key={(d.anchor >= 0 ? d.anchor : 'x') + '-' + d.classId + '-' + i}
                        className={'det-row dh-detbtn' + (sel != null && sel === d.anchor ? ' is-selected' : '')}
                        onClick={() => {
                          const p = anchorAt(grids, d.anchor);
                          if (p) { setScale(p.scale); setSel(d.anchor); }
                        }}
                      >
                        <span className="det-cls">{clsName(d.classId)}</span>
                        <span className="det-score">{(d.score * 100).toFixed(1)}%</span>
                        <span className="det-box">#{d.anchor >= 0 ? d.anchor : '—'}</span>
                      </button>
                    )) : (
                      <p className="panel-desc">当前阈值下没有直出框，把置信度调低再看。</p>
                    )}
                  </div>
                  <p className="panel-desc">
                    端到端头把去重交给训练阶段的一对一匹配，前向只做 TopK 直出：
                    候选数只用于对照，最终检测框不依赖 NMS 的 IoU 阈值。
                  </p>
                </>
              ) : (
                <>
                  <div className="panel-title">NMS 抑制回放<span className="tag">{trace.keep.length} / {candRes.cands.length}</span></div>
                  <Slider label="NMS IoU 阈值" value={iou} min={0.1} max={0.9} step={0.01} onChange={onIou} hint="IoU 超过它就算重复框" />
                  <Slider
                    label="回放进度" value={nmsStep} min={0} max={trace.log.length} step={1}
                    onChange={(v) => { setPlaying(false); setNmsStep(v); }}
                    hint={'第 ' + nmsStep + ' / ' + trace.log.length + ' 步'}
                  />
                  <div className="dh-nmsctl">
                    <button type="button" className="btn ghost" onClick={() => { setPlaying(false); setNmsStep((s) => Math.max(0, s - 1)); }}>◀ 上一步</button>
                    <button type="button" className="btn" onClick={() => setPlaying((p) => !p)}>{playing ? '⏸ 暂停' : '▶ 自动播放'}</button>
                    <button type="button" className="btn ghost" onClick={() => { setPlaying(false); setNmsStep((s) => Math.min(trace.log.length, s + 1)); }}>下一步 ▶</button>
                  </div>
                  <div className="chan-title">抑制日志</div>
                  <div className="dh-log">
                    {trace.log.length === 0 ? (
                      <p className="panel-desc">当前阈值下一个候选都没有，把置信度调低再看。</p>
                    ) : null}
                    {trace.log.slice(0, nmsStep + 1).map((e, i) => (
                      <div className={'dh-logrow' + (i === nmsStep - 1 ? ' is-now' : '')} key={'step' + i}>
                        <span className="dh-logstep">{i + 1}</span>
                        <span className="dh-logbox">
                          <b>{clsName(candRes.cands[e.keep].classId)}</b>
                          <em>#{candRes.cands[e.keep].anchor} · {(candRes.cands[e.keep].score * 100).toFixed(0)}%</em>
                        </span>
                        <span className="dh-logkill">{e.kills.length ? '压掉 ' + e.kills.length + ' 个' : '无重叠'}</span>
                      </div>
                    ))}
                  </div>
                  <p className="panel-desc">
                    绿色 = 保留，红色虚线 = 被压掉，蓝色 = 当前正在判定的那个框。
                    每一步都从剩下的框里挑分数最高的，把和它重叠超过 IoU 阈值的同类框全部移除。
                  </p>
                </>
              )}
            </div>
          ) : null}
        </aside>
      </div>
      <div className="dh-funnel">
        <span className="dh-fnode"><b>{grids.length}</b><i>张特征图</i></span>
        <span className="dh-farrow">→</span>
        <span className="dh-fnode"><b>{analysis.n}</b><i>个锚点 × {BOX_CHANNELS + analysis.nc} 个数</i></span>
        <span className="dh-farrow">→</span>
        <span className={'dh-fnode' + (candRes.cands.length ? ' is-hot' : '')}>
          <b>{candRes.cands.length}</b><i>分数 ≥ {conf.toFixed(2)}</i>
        </span>
        <span className="dh-farrow">→</span>
        {end2end ? (
          <span className="dh-fnode is-ok" data-head-e2e-funnel>
            <b>{finalDets.length}</b><i>TopK 端到端直出（无 NMS）</i>
          </span>
        ) : (
          <span className="dh-fnode is-ok"><b>{trace.keep.length}</b><i>NMS 之后保留</i></span>
        )}
        <span className="dh-fnote">左侧每一步点进去都能看到这一段的真实数据</span>
      </div>
    </div>
  );
}

/** 某个候选框的最终归宿：进候选了没、被谁压掉、还是留了下来 */
function fateText(idx, cands, trace, clsName) {
  if (idx < 0) return '这个格点的分数没到阈值，连候选都不是 —— 阈值筛掉的就是这种格点。';
  const c = cands[idx];
  const by = trace.by[idx];
  if (by >= 0) {
    const killer = cands[by];
    return '被 NMS 压掉了：它和 #' + killer.anchor + '（' + clsName(killer.classId) + ' '
      + (killer.score * 100).toFixed(0) + '%）高度重叠，同类只能留一个。';
  }
  const at = trace.keep.indexOf(idx);
  if (at >= 0) return '保留为最终检测框：第 ' + (at + 1) + ' 个被 NMS 接受的框，'
    + clsName(c.classId) + ' ' + (c.score * 100).toFixed(1) + '%。';
  return '还没轮到它：前面的框都没能把它压掉。';
}

/** 端到端模型里某个格点的归宿：直接被 One-to-One TopK 选中，还是止步于候选集 */
function end2endFateText(idx, cands, finalDets, clsName) {
  if (idx < 0) return '这个格点的分数没到阈值，连候选都不是 —— 阈值筛掉的就是这种格点。';
  const c = cands[idx];
  const hit = finalDets.find((d) => d.anchor === c.anchor && d.classId === c.classId)
    || finalDets.find((d) => d.anchor === c.anchor);
  if (hit) {
    return '被 One-to-One 端到端头直接选中：经 TopK 直出为最终检测框，'
      + clsName(hit.classId) + ' ' + (hit.score * 100).toFixed(1) + '%。';
  }
  return '虽然在阈值之上，但 One-to-One TopK 只保留最终少量直出框，这个候选没有进入最终结果。';
}

/** 第一步的示意图：三路特征图 -> 两条分支 -> 拼成一个预测向量 */
function BranchDiagram({ headInputs, nc, n, end2end = false, dfl = true, regMax = DFL_BINS }) {
  const noDfl = end2end || !dfl;
  const regChannels = noDfl ? BOX_CHANNELS : BOX_CHANNELS * DFL_BINS;
  if (!headInputs.length) return <div className="empty">还没有推理结果。</div>;
  return (
    <div className="dh-branches">
      {headInputs.map((h, i) => (
        <div className="dh-bcard" key={h.id}>
          <div className="dh-bcard-top">
            {h.url ? <img src={h.url} alt={h.id + ' 特征图'} /> : <span className="dh-bthumb-empty" />}
            <div className="dh-bcard-meta">
              <b style={{ color: SCALE_COLOR[i] }}>{h.scale} / stride {h.stride}</b>
              <span>{h.id} · {h.coords || '—'}</span>
              <span>{h.count != null ? h.count + ' 个格点' : '格点数量待计算'}</span>
              {noDfl ? <span className="dh-bcard-tag">One-to-One 端到端头</span> : null}
            </div>
          </div>
          <div className="dh-bcard-body">
            {noDfl ? (
              <div className="dh-bbox">
                <b>框回归 4 通道</b>
                <span>reg_max={regMax} · 直接回归 x1, y1, x2, y2（移除 DFL 16-bin）</span>
              </div>
            ) : (
              <div className="dh-bbox">
                <b>框回归 {regChannels} 通道</b>
                <span>4 个方向 × {DFL_BINS} 个 bin（DFL）→ 4 个数</span>
              </div>
            )}
            <div className="dh-bbox">
              <b>类别分数 {nc} 通道</b>
              <span>每个格点 {nc} 个 sigmoid 概率</span>
            </div>
          </div>
          <div className="dh-bcard-foot">{regChannels + nc} 个数 × {h.count != null ? h.count : '—'} 个格点</div>
        </div>
      ))}
      <p className="dh-branches-note">
        {noDfl
          ? '三路拼起来就是原始头输出张量：[1, ' + (BOX_CHANNELS + nc) + ', ' + n + ']（xyxy 坐标，无 DFL）；One-to-One 头再经 TopK 直接输出最终框。'
          : '三路拼起来就是网络输出的那个张量：[1, ' + (BOX_CHANNELS + nc) + ', ' + n + ']。每一路用自己的 stride 负责一类尺度 —— 这也是为什么同一个目标会被多个尺度同时看到。'}
      </p>
    </div>
  );
}

function Slider({ label, value, min, max, step, onChange, hint }) {
  return (
    <label className="ctl">
      <span className="ctl-label">{label}<b>{step >= 1 ? value : value.toFixed(2)}</b></span>
      <input type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))} />
      {hint ? <span className="ctl-hint">{hint}</span> : null}
    </label>
  );
}

function Seg({ label, value, options, onChange }) {
  return (
    <div className="ctl">
      <span className="ctl-label">{label}</span>
      <div className="seg">
        {options.map((o) => (
          <button type="button" key={o.value}
            className={'seg-btn' + (value === o.value ? ' is-on' : '')}
            onClick={() => onChange(o.value)}>{o.label}</button>
        ))}
      </div>
    </div>
  );
}

function Check({ label, value, onChange }) {
  return (
    <label className="ctl check">
      <input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

function fmt(v) {
  if (v == null || !isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a !== 0 && (a < 0.01 || a >= 10000)) return v.toExponential(2);
  return v.toFixed(1);
}

/** 类别分数：sigmoid 之后大多是极小值，太小时改用科学计数，免得全显示 0.0% */
function pct(p) {
  if (!(p > 0)) return '0';
  if (p >= 0.01) return (p * 100).toFixed(1) + '%';
  if (p >= 0.0001) return (p * 100).toFixed(2) + '%';
  return p.toExponential(1);
}
