/* Step 3 反事实实验台探针：在真实 Edge 中验证手绘反事实沙盒的完整交互链路。
   用法：先运行 npm run dev，再执行 node tools/probe-counterfactual.mjs [url] */
import puppeteer from 'puppeteer-core';
import { existsSync } from 'node:fs';

const url = process.argv[2] || 'http://localhost:5173/';

const candidates = [
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
];
const exe = candidates.find((path) => existsSync(path));
if (!exe) {
  console.error('Edge not found');
  process.exit(1);
}

const browser = await puppeteer.launch({
  executablePath: exe,
  headless: true,
  args: [
    '--no-sandbox',
    '--enable-unsafe-swiftshader',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--window-size=1280,800',
  ],
  defaultViewport: { width: 1280, height: 800 },
});

const page = await browser.newPage();
const logs = [];
page.on('console', (message) => logs.push(`[${message.type()}] ${message.text()}`));
page.on('pageerror', (error) => logs.push(`[pageerror] ${error.message}`));
page.on('requestfailed', (request) => {
  logs.push(`[reqfail] ${request.url()} :: ${request.failure()?.errorText || ''}`);
});
page.on('response', (response) => {
  if (response.status() >= 400) logs.push(`[http ${response.status()}] ${response.url()}`);
});

async function waitFor(fn, label, timeout = 120000, interval = 120) {
  const started = Date.now();
  let last = null;
  while (Date.now() - started < timeout) {
    try {
      last = await fn();
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
  throw new Error(`Timeout waiting for ${label}; last=${JSON.stringify(last)}`);
}

const readMain = () => page.evaluate(() => {
  const statusPill = document.querySelector('.topbar-right .pill:last-child');
  const topbar = document.querySelector('.topbar');
  const imagePill = document.querySelector('.topbar-image');
  const rect = topbar ? topbar.getBoundingClientRect() : null;
  return {
    phase: statusPill ? statusPill.getAttribute('data-status-phase') : null,
    tensors: statusPill ? Number(statusPill.getAttribute('data-tensor-count') || 0) : 0,
    detCount: document.querySelectorAll('.det-row').length,
    imageName: imagePill ? imagePill.getAttribute('data-image-name') : null,
    errorText: document.querySelector('.errbar')?.textContent.trim() || '',
    topbar: topbar ? {
      scrollWidth: topbar.scrollWidth,
      clientWidth: topbar.clientWidth,
      height: Math.round(rect.height),
    } : null,
    hasLab: !!document.querySelector('[data-cf-root]'),
  };
});

const readLab = () => page.evaluate(() => {
  const root = document.querySelector('[data-cf-root]');
  if (!root) return null;
  const featureCanvas = document.querySelector('[data-cf-feature-canvas]');
  const perturbCanvas = document.querySelector('[data-cf-perturb-canvas]');
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      left: r.left,
      top: r.top,
      width: r.width,
      height: r.height,
      visible: r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0,
    };
  };
  const fateRows = [...document.querySelectorAll('[data-cf-fate-row]')].map((el) => ({
    key: el.getAttribute('data-cf-fate-row'),
    className: el.getAttribute('data-cf-fate-class'),
    status: el.getAttribute('data-cf-fate-status'),
    baseScore: Number(el.getAttribute('data-cf-base-score')),
    pertScore: Number(el.getAttribute('data-cf-pert-score')),
    deltaScore: Number(el.getAttribute('data-cf-delta-score')),
    iou: (() => {
      const m = el.textContent.match(/IoU\s+([0-9.]+)/);
      return m ? Number(m[1]) : null;
    })(),
    detKey: el.getAttribute('data-cf-det-key'),
  }));
  const profile = [...document.querySelectorAll('[data-cf-profile-layer]')].map((el) => ({
    id: el.getAttribute('data-cf-profile-layer'),
    relL2: Number(el.getAttribute('data-cf-rel-l2')),
    maxDiff: Number(el.getAttribute('data-cf-profile-max-diff')),
  }));
  const opsNode = document.querySelector('[data-cf-ops-count]');
  return {
    state: root.getAttribute('data-cf-state'),
    running: root.getAttribute('data-cf-running'),
    elapsedMs: Number(root.getAttribute('data-cf-elapsed-ms') || 0),
    runId: Number(root.getAttribute('data-cf-run-id') || 0),
    ops: Number(root.getAttribute('data-cf-ops') || 0),
    opsCountText: opsNode ? opsNode.textContent.trim() : '',
    layerId: featureCanvas ? featureCanvas.getAttribute('data-cf-layer-id') : null,
    view: featureCanvas ? featureCanvas.getAttribute('data-cf-feature-view') : null,
    maxDiff: featureCanvas ? Number(featureCanvas.getAttribute('data-cf-max-diff') || 0) : 0,
    relL2: featureCanvas ? Number(featureCanvas.getAttribute('data-cf-rel-l2') || 0) : 0,
    perturbCanvas: box(perturbCanvas),
    featureCanvas: box(featureCanvas),
    fateRows,
    profile,
    profileNonzero: Number(
      document.querySelector('[data-cf-profile-nonzero]')?.getAttribute('data-cf-profile-nonzero') || 0,
    ),
    statusText: document.querySelector('.cf-status')?.textContent.trim() || '',
    error: document.querySelector('.cf-error')?.textContent.trim() || '',
    note: document.querySelector('.cf-note')?.textContent.trim() || '',
    modeCount: document.querySelectorAll('[data-cf-mode]').length,
    perturbUserSelect: document.querySelector('[data-cf-perturb-frame]')
      ? getComputedStyle(document.querySelector('[data-cf-perturb-frame]')).userSelect
      : null,
  };
});

function rowByClass(lab, className) {
  return lab && lab.fateRows.find((row) => row.className === className) || null;
}

function compactProfileRow(lab, id) {
  const row = lab && lab.profile.find((item) => item.id === id);
  return row ? { id: row.id, relL2: row.relL2, maxDiff: row.maxDiff } : null;
}

try {
  await page.goto(url, { waitUntil: 'networkidle2', timeout: 120000 });

  const initial = await waitFor(async () => {
    const state = await readMain();
    return state.phase === 'done' && state.tensors === 25 && state.detCount > 0 ? state : false;
  }, 'initial street forward', 120000);

  await page.click('[data-tour="counterfactual-open"]');
  const labInitial = await waitFor(async () => {
    const lab = await readLab();
    return lab
      && lab.state === 'baseline'
      && lab.ops === 0
      && lab.fateRows.length > 0
      && lab.profile.length === 23
      && lab.perturbCanvas?.visible
      && lab.featureCanvas?.visible
      ? lab
      : false;
  }, 'counterfactual lab baseline', 30000);

  await page.click('[data-cf-preset="full"]');
  const labFull = await waitFor(async () => {
    const lab = await readLab();
    return lab
      && lab.ops === 1
      && lab.state === 'done'
      && lab.runId > labInitial.runId
      && rowByClass(lab, 'bicycle')
      ? lab
      : false;
  }, 'full-cover forward done', 120000);

  if (process.env.CF_SCREENSHOT) {
    await page.screenshot({ path: process.env.CF_SCREENSHOT, type: 'png' });
  }

  await page.select('[data-cf-layer-select]', 'pre');
  const labPre = await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.layerId === 'pre' && lab.view === 'diff' ? lab : false;
  }, 'switch to pre layer', 5000);

  await page.click('[data-cf-view-option="pert"]');
  const labViewPert = await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.view === 'pert' ? lab : false;
  }, 'switch feature view to pert', 5000);

  await page.click('[data-cf-view-option="diff"]');
  const labViewDiff = await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.view === 'diff' ? lab : false;
  }, 'switch feature view back to diff', 5000);

  await page.click('[data-cf-profile-layer="m19"]');
  const labLayer19 = await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.layerId === 'm19' && lab.view === 'diff' ? lab : false;
  }, 'switch to m19', 5000);

  await page.click('[data-cf-profile-layer="m12"]');
  const labLayer12 = await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.layerId === 'm12' && lab.view === 'diff' ? lab : false;
  }, 'switch back to m12', 5000);

  const dragBox = labLayer12.perturbCanvas;
  const x0 = dragBox.left + dragBox.width * 0.72;
  const y0 = dragBox.top + dragBox.height * 0.72;
  const x1 = dragBox.left + dragBox.width * 0.88;
  const y1 = dragBox.top + dragBox.height * 0.84;
  await page.mouse.move(x0, y0);
  await page.mouse.down();
  await page.mouse.move(x1, y1, { steps: 10 });
  await page.mouse.up();

  const labDrag = await waitFor(async () => {
    const lab = await readLab();
    return lab
      && lab.ops === 2
      && lab.state === 'done'
      && lab.runId > labFull.runId
      ? lab
      : false;
  }, 'hand-drawn stroke forward done', 120000);

  await page.click('[data-cf-clear]');
  const labCleared = await waitFor(async () => {
    const lab = await readLab();
    return lab
      && lab.ops === 0
      && lab.state === 'baseline'
      && lab.maxDiff === 0
      && lab.profileNonzero === 0
      ? lab
      : false;
  }, 'clear restored baseline', 15000);

  await page.keyboard.press('Escape');
  await waitFor(() => page.evaluate(() => !document.querySelector('[data-cf-root]')), 'Esc closes lab', 5000);
  const mainAfter = await waitFor(async () => {
    const state = await readMain();
    return state.phase === 'done' && !state.hasLab ? state : false;
  }, 'main workspace after close', 15000);

  const bicycleFull = rowByClass(labFull, 'bicycle');
  const bicycleDrag = rowByClass(labDrag, 'bicycle');
  const baselineAllKept = labInitial.fateRows.every((row) => row.status === 'kept' && Math.abs(row.deltaScore) < 1e-9);
  const clearedAllKept = labCleared.fateRows.length === initial.detCount
    && labCleared.fateRows.every((row) => row.status === 'kept' && Math.abs(row.deltaScore) < 1e-9);

  const expectedNote = '这是修改输入像素后的真实前向干预实验，同层特征差值是同一网络同一层的逐点激活变化，不是反向传播梯度或注意力权重。';

  const checks = {
    initialStreetDone: initial.phase === 'done' && initial.tensors === 25 && initial.detCount > 0,
    topbar1280NoOverflow: initial.topbar.scrollWidth <= initial.topbar.clientWidth,
    topbarSingleRow: initial.topbar.height <= 64,
    labOpens: !!labInitial && labInitial.modeCount === 2,
    dualCanvasesVisible: !!labInitial.perturbCanvas?.visible && !!labInitial.featureCanvas?.visible,
    fateTableRendered: labInitial.fateRows.length === initial.detCount,
    profile23Rendered: labInitial.profile.length === 23,
    initialZeroDiff: labInitial.maxDiff === 0 && labInitial.relL2 === 0 && labInitial.profileNonzero === 0,
    initialFatesUnchanged: baselineAllKept,
    fullPresetTargetsBicycle: bicycleFull?.className === 'bicycle' && labFull.ops === 1,
    fullPresetDropsBicycle: !!bicycleFull && (bicycleFull.deltaScore < -0.2 || bicycleFull.status === 'lost'),
    fullPresetLayerDiffNonzero: labFull.maxDiff > 0,
    fullPresetProfileNonzero: labFull.profileNonzero > 0,
    preLayerSelectable: labPre.layerId === 'pre' && labPre.maxDiff > 0,
    featureViewSwitchWorks: labViewPert.view === 'pert' && labViewDiff.view === 'diff',
    layerSwitchWorks: labLayer19.layerId === 'm19' && labLayer12.layerId === 'm12',
    dragAddsOperation: labDrag.ops === 2 && labDrag.opsCountText === '2' && !labDrag.error,
    canvasBlocksTextSelection: labInitial.perturbUserSelect === 'none',
    clearRestoresZero: labCleared.ops === 0 && labCleared.maxDiff === 0 && labCleared.relL2 === 0,
    clearKeepsBaselineBoxes: clearedAllKept,
    escClosesLab: mainAfter.hasLab === false,
    mainResultUntouched: mainAfter.phase === 'done'
      && mainAfter.tensors === 25
      && mainAfter.detCount === initial.detCount
      && mainAfter.imageName === initial.imageName
      && !mainAfter.errorText,
    truthNoteVisible: labInitial.note === expectedNote,
  };

  const samples = {
    fullPreset: {
      ops: labFull.ops,
      elapsedMs: Math.round(labFull.elapsedMs),
      status: labFull.statusText,
      bicycle: bicycleFull,
      layer: { id: labFull.layerId, maxDiff: labFull.maxDiff, relL2: labFull.relL2 },
      profile: ['m3', 'm12', 'm16', 'm22'].map((id) => compactProfileRow(labFull, id)).filter(Boolean),
    },
    handDrawn: {
      ops: labDrag.ops,
      elapsedMs: Math.round(labDrag.elapsedMs),
      status: labDrag.statusText,
      bicycle: bicycleDrag,
      layer: { id: labDrag.layerId, maxDiff: labDrag.maxDiff, relL2: labDrag.relL2 },
      profile: ['m3', 'm12', 'm16', 'm22'].map((id) => compactProfileRow(labDrag, id)).filter(Boolean),
    },
    cleared: {
      ops: labCleared.ops,
      state: labCleared.state,
      maxDiff: labCleared.maxDiff,
      profileNonzero: labCleared.profileNonzero,
      fateRows: labCleared.fateRows,
    },
  };

  const errorLogs = logs.filter((line) => /^\[(error|pageerror|reqfail|http [45])/.test(line));
  const passed = Object.values(checks).every(Boolean) && errorLogs.length === 0;

  console.log('COUNTERFACTUAL PROBE:', JSON.stringify({
    checks,
    samples,
    initialLayout: initial.topbar,
    mainAfter,
    errors: errorLogs,
  }, null, 2));
  console.log('PASS:', passed);
  console.log('ERRORS:', errorLogs.length ? errorLogs.join('\n') : 'none');

  await browser.close();
  if (!passed) process.exitCode = 1;
} catch (error) {
  console.error('COUNTERFACTUAL PROBE FAILED:', error.message);
  console.error('LOGS:', logs.join('\n'));
  await browser.close();
  process.exit(1);
}
