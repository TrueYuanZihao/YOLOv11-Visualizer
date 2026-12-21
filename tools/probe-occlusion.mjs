/* Step 4 遮挡敏感度热力图探针：在真实 Edge 中验证模式 B 扫描、归因不变量、带入沙盒与中途取消。
   用法：先运行 npm run dev，再执行 node tools/probe-occlusion.mjs [url] */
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

async function waitFor(fn, label, timeout = 120000, interval = 80) {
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

function rectsIntersect(a, b) {
  if (!a || !b || a.length !== 4 || b.length !== 4) return false;
  return Math.min(a[2], b[2]) - Math.max(a[0], b[0]) > 0
    && Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 0;
}

const readMain = () => page.evaluate(() => {
  const statusPill = document.querySelector('.topbar-right .pill:last-child');
  const topbar = document.querySelector('.topbar');
  const imagePill = document.querySelector('.topbar-image');
  const rows = [...document.querySelectorAll('.det-row')].map((row) => {
    const text = row.querySelector('.det-box')?.textContent || '';
    const m = text.match(/([-\d.]+),([-\d.]+)\s*→\s*([-\d.]+),([-\d.]+)/);
    return {
      className: row.querySelector('.det-cls')?.textContent.trim() || '',
      scoreText: row.querySelector('.det-score')?.textContent.trim() || '',
      box: m ? [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] : null,
    };
  });
  return {
    phase: statusPill ? statusPill.getAttribute('data-status-phase') : null,
    tensors: statusPill ? Number(statusPill.getAttribute('data-tensor-count') || 0) : 0,
    imageName: imagePill ? imagePill.getAttribute('data-image-name') : null,
    detCount: rows.length,
    rows,
    errorText: document.querySelector('.errbar')?.textContent.trim() || '',
    topbar: topbar ? { scrollWidth: topbar.scrollWidth, clientWidth: topbar.clientWidth } : null,
    hasLab: !!document.querySelector('[data-cf-root]'),
  };
});

const readLab = () => page.evaluate(() => {
  const root = document.querySelector('[data-cf-root]');
  if (!root) return null;
  const num = (name) => Number(root.getAttribute(name) || 0);
  const parseRect = (text) => (text || '').split(',').filter(Boolean).map(Number);
  const canvas = document.querySelector('[data-cf-occ-canvas]');
  const rfToggle = document.querySelector('[data-cf-occ-rf-toggle]');
  const profile = document.querySelector('[data-cf-profile]');
  const modePaint = document.querySelector('[data-cf-mode="paint"]');
  const modeOcc = document.querySelector('[data-cf-mode="occlusion"]');
  const body = document.querySelector('.cf-body');
  const leftCol = document.querySelector('.cf-left');
  const centerCol = document.querySelector('.cf-center');
  const rightCol = document.querySelector('.cf-right');
  const topRows = [...document.querySelectorAll('[data-cf-occ-top-row]')].map((el) => ({
    row: Number(el.getAttribute('data-cf-occ-top-row')),
    index: Number(el.getAttribute('data-cf-occ-index')),
    r: Number(el.getAttribute('data-cf-occ-r')),
    c: Number(el.getAttribute('data-cf-occ-c')),
    rect: parseRect(el.getAttribute('data-cf-occ-rect')),
    pertScore: Number(el.getAttribute('data-cf-occ-pert-score') || 0),
    delta: Number(el.getAttribute('data-cf-occ-delta') || 0),
    belowConf: el.getAttribute('data-cf-occ-below-conf') === 'true',
    intersectsTarget: el.getAttribute('data-cf-occ-intersects') === 'true',
    sendButton: !!el.querySelector('[data-cf-occ-to-paint]'),
  }));
  return {
    activeMode: root.getAttribute('data-cf-active-mode'),
    paintState: root.getAttribute('data-cf-state'),
    paintElapsedMs: num('data-cf-elapsed-ms'),
    running: root.getAttribute('data-cf-running'),
    runId: num('data-cf-run-id'),
    ops: num('data-cf-ops'),
    profileNonzero: profile ? Number(profile.getAttribute('data-cf-profile-nonzero') || 0) : 0,
    occState: root.getAttribute('data-cf-occ-state'),
    gridSize: num('data-cf-occ-grid-size'),
    done: num('data-cf-occ-done'),
    total: num('data-cf-occ-total'),
    elapsedMs: num('data-cf-occ-elapsed-ms'),
    maxDelta: num('data-cf-occ-max-delta'),
    top1Intersects: root.getAttribute('data-cf-occ-top1-intersects') === 'true',
    targetRect: parseRect(root.getAttribute('data-cf-occ-target-rect')),
    top1Rect: parseRect(root.getAttribute('data-cf-occ-top1-rect')),
    topRows,
    canvasVisible: !!(canvas && canvas.getBoundingClientRect().width > 0 && canvas.getBoundingClientRect().height > 0),
    showRF: canvas ? canvas.getAttribute('data-cf-occ-show-rf') : null,
    rfToggleExists: !!rfToggle,
    rfChecked: rfToggle ? rfToggle.checked : null,
    paintModeOn: !!modePaint && modePaint.classList.contains('is-on'),
    occModeOn: !!modeOcc && modeOcc.classList.contains('is-on'),
    occError: document.querySelector('[data-cf-occ-error]')?.textContent.trim() || '',
    cfError: document.querySelector('.cf-error')?.textContent.trim() || '',
    cfStatus: document.querySelector('[data-cf-status]')?.textContent.trim() || '',
    truthNote: document.querySelector('[data-cf-occ-truth]')?.textContent.trim() || '',
    legendVisible: !!document.querySelector('[data-cf-occ-legend]'),
    occUserSelect: canvas && canvas.parentElement ? getComputedStyle(canvas.parentElement).userSelect : null,
    layout: body ? {
      bodyScrollWidth: body.scrollWidth,
      bodyClientWidth: body.clientWidth,
      leftWidth: Math.round(leftCol.getBoundingClientRect().width),
      centerWidth: Math.round(centerCol.getBoundingClientRect().width),
      rightWidth: Math.round(rightCol.getBoundingClientRect().width),
      centerOverflowX: centerCol.scrollWidth > centerCol.clientWidth,
      rightOverflowX: rightCol.scrollWidth > rightCol.clientWidth,
    } : null,
  };
});

try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

  const initial = await waitFor(async () => {
    const state = await readMain();
    return state.phase === 'done' && state.tensors === 26 && state.detCount > 0 ? state : false;
  }, 'initial street forward', 120000);

  const baselineBicycle = initial.rows.find((row) => row.className === 'bicycle') || null;
  if (!baselineBicycle || !baselineBicycle.box) {
    throw new Error('baseline bicycle detection box not found');
  }

  await page.click('[data-tour="counterfactual-open"]');
  await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.paintState === 'baseline' && lab.ops === 0 ? lab : false;
  }, 'counterfactual lab baseline', 30000);

  await page.click('[data-cf-mode="occlusion"]');
  const occInitial = await waitFor(async () => {
    const lab = await readLab();
    return lab
      && lab.activeMode === 'occlusion'
      && lab.occModeOn
      && lab.gridSize === 6
      && lab.total === 36
      && lab.occState === 'idle'
      && lab.canvasVisible
      && lab.rfToggleExists
      && lab.legendVisible
      ? lab
      : false;
  }, 'occlusion mode ready', 10000);

  /* ---------- 4×4 完整扫描 ---------- */
  await page.click('[data-cf-occ-grid="4"]');
  await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.gridSize === 4 && lab.total === 16 && lab.done === 0 && lab.occState === 'idle' ? lab : false;
  }, '4x4 grid selected', 5000);

  await page.click('[data-cf-occ-start]');
  const scan4 = await waitFor(async () => {
    const lab = await readLab();
    return lab
      && lab.occState === 'done'
      && lab.done === 16
      && lab.total === 16
      ? lab
      : false;
  }, '4x4 occlusion scan done', 60000, 60);

  /* 近似感受野开关可切换且不影响结果 */
  const rfBefore = { checked: scan4.rfChecked, attr: scan4.showRF };
  await page.click('[data-cf-occ-rf-toggle]');
  const rfOff = await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.showRF === 'false' && lab.rfChecked === false ? lab : false;
  }, 'receptive field overlay off', 5000);
  await page.click('[data-cf-occ-rf-toggle]');
  const rfOn = await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.showRF === 'true' && lab.rfChecked === true ? lab : false;
  }, 'receptive field overlay on', 5000);

  /* ---------- 点击 Top-1 带入手绘沙盒 ---------- */
  const beforeSend = scan4;
  await page.click('[data-cf-occ-to-paint]');
  const toPaint = await waitFor(async () => {
    const lab = await readLab();
    return lab
      && lab.activeMode === 'paint'
      && lab.paintModeOn
      && lab.ops === 1
      && lab.paintState === 'done'
      && lab.runId > 0
      && lab.profileNonzero > 0
      && !lab.cfError
      ? lab
      : false;
  }, 'occlusion cell carried into paint sandbox', 120000, 120);

  /* ---------- 8×8 扫描中途停止 ---------- */
  await page.click('[data-cf-mode="occlusion"]');
  await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.activeMode === 'occlusion' && lab.occModeOn ? lab : false;
  }, 'back to occlusion mode', 5000);

  await page.click('[data-cf-occ-grid="8"]');
  await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.gridSize === 8 && lab.total === 64 && lab.done === 0 && lab.occState === 'idle' ? lab : false;
  }, '8x8 grid selected', 5000);

  await page.click('[data-cf-occ-start]');
  const midScan = await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.occState === 'running' && lab.done >= 1 && lab.done < 64 ? lab : false;
  }, '8x8 scan in progress', 30000, 20);

  await page.click('[data-cf-occ-stop]');
  const stopped = await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.occState === 'stopped' ? lab : false;
  }, '8x8 scan stopped', 10000, 30);

  /* 切回模式 A 并确认仍可正常全量前向，再按 Esc 关闭 */
  await page.click('[data-cf-mode="paint"]');
  const paintAfterStop = await waitFor(async () => {
    const lab = await readLab();
    return lab
      && lab.activeMode === 'paint'
      && lab.ops === 1
      && lab.paintState === 'done'
      && lab.runId > toPaint.runId
      && lab.profileNonzero > 0
      && !lab.cfError
      ? lab
      : false;
  }, 'paint sandbox after stop', 120000, 120);

  await page.keyboard.press('Escape');
  await waitFor(() => page.evaluate(() => !document.querySelector('[data-cf-root]')), 'Esc closes lab', 5000);
  const mainAfter = await waitFor(async () => {
    const state = await readMain();
    return state.phase === 'done' && !state.hasLab ? state : false;
  }, 'main workspace after close', 15000);

  const top1 = scan4.topRows[0] || null;
  const top1RectIntersectsBicycle = !!(top1 && rectsIntersect(top1.rect, baselineBicycle.box));
  const expectedTruthNote = '遮挡敏感度热力图属于前向像素干预归因实验，不是反向传播梯度（Grad-CAM）或自注意力权重；数值受网格密度、遮挡块尺寸与 114 填充灰值影响。';

  const checks = {
    initialStreetDone: initial.phase === 'done' && initial.tensors === 26 && initial.detCount > 0,
    topbar1280NoOverflow: initial.topbar.scrollWidth <= initial.topbar.clientWidth,
    modeSwitchesToOcclusion: occInitial.activeMode === 'occlusion' && occInitial.paintModeOn === false,
    occlusionCanvasAndLegendVisible: occInitial.canvasVisible && occInitial.legendVisible,
    scan4Done16Of16: scan4.occState === 'done' && scan4.done === 16 && scan4.total === 16,
    scan4MaxDeltaAbovePoint1: scan4.maxDelta > 0.1,
    scan4Top3Rendered: scan4.topRows.length === 3 && scan4.topRows.every((row) => row.sendButton),
    scan4Top1IntersectsBicycle: top1RectIntersectsBicycle && scan4.top1Intersects,
    scan4Top1BelowOrAboveFlagConsistent: !!top1 && top1.belowConf === (top1.pertScore < 0.25),
    receptiveFieldToggleWorks: rfBefore.checked === true && rfBefore.attr === 'true'
      && rfOff.showRF === 'false' && rfOn.showRF === 'true',
    truthNoteVisible: scan4.truthNote === expectedTruthNote,
    occlusionLayoutFits1280: !!scan4.layout
      && scan4.layout.bodyScrollWidth <= scan4.layout.bodyClientWidth
      && scan4.layout.leftWidth > 0
      && scan4.layout.centerWidth > 0
      && scan4.layout.rightWidth > 0
      && !scan4.layout.centerOverflowX
      && !scan4.layout.rightOverflowX,
    occlusionCanvasBlocksTextSelection: scan4.occUserSelect === 'none',
    carryToPaintSwitchesMode: toPaint.activeMode === 'paint' && toPaint.paintModeOn && toPaint.ops === 1,
    carryToPaintFullForward: toPaint.paintState === 'done' && toPaint.profileNonzero > 0,
    scan8StopsMidway: midScan.done >= 1 && midScan.done < 64,
    scan8StoppedCleanly: stopped.occState === 'stopped' && stopped.done >= 1 && stopped.done < 64 && !stopped.occError,
    paintWorksAfterStop: paintAfterStop.activeMode === 'paint' && paintAfterStop.profileNonzero > 0,
    escClosesLabCleanly: mainAfter.hasLab === false && mainAfter.errorText === '',
    mainResultUntouched: mainAfter.phase === 'done'
      && mainAfter.tensors === 26
      && mainAfter.detCount === initial.detCount
      && mainAfter.imageName === initial.imageName,
  };

  const samples = {
    baselineBicycle,
    targetRectInLab: scan4.targetRect,
    scan4: {
      gridSize: scan4.gridSize,
      done: scan4.done,
      total: scan4.total,
      elapsedMs: Math.round(scan4.elapsedMs),
      avgPerCellMs: Number((scan4.elapsedMs / Math.max(1, scan4.done)).toFixed(1)),
      maxDelta: Number(scan4.maxDelta.toFixed(6)),
      statusText: scan4.cfStatus,
      layout: scan4.layout,
      top1IntersectsBicycle: top1RectIntersectsBicycle,
      top1Rect: top1 ? top1.rect : null,
      top3: scan4.topRows.map((row) => ({
        rank: row.row + 1,
        r: row.r,
        c: row.c,
        rect: row.rect,
        pertScore: Number(row.pertScore.toFixed(6)),
        delta: Number(row.delta.toFixed(6)),
        belowConf: row.belowConf,
        intersectsTarget: row.intersectsTarget,
        intersectsBicycleBox: rectsIntersect(row.rect, baselineBicycle.box),
      })),
    },
    carryToPaint: {
      activeMode: toPaint.activeMode,
      ops: toPaint.ops,
      paintState: toPaint.paintState,
      profileNonzero: toPaint.profileNonzero,
      elapsedMs: Math.round(toPaint.paintElapsedMs),
      runId: toPaint.runId,
    },
    scan8Stop: {
      doneAtStopRequest: midScan.done,
      finalDone: stopped.done,
      total: stopped.total,
      occState: stopped.occState,
      elapsedMs: Math.round(stopped.elapsedMs),
      error: stopped.occError,
    },
    paintAfterStop: {
      activeMode: paintAfterStop.activeMode,
      ops: paintAfterStop.ops,
      paintState: paintAfterStop.paintState,
      profileNonzero: paintAfterStop.profileNonzero,
    },
    mainAfter: {
      phase: mainAfter.phase,
      tensors: mainAfter.tensors,
      detCount: mainAfter.detCount,
      imageName: mainAfter.imageName,
    },
  };

  const errorLogs = logs.filter((line) => /^\[(error|pageerror|reqfail|http [45])/.test(line));
  const passed = Object.values(checks).every(Boolean) && errorLogs.length === 0;

  console.log('OCCLUSION PROBE:', JSON.stringify({
    checks,
    samples,
    errors: errorLogs,
  }, null, 2));
  console.log('PASS:', passed);
  console.log('ERRORS:', errorLogs.length ? errorLogs.join('\n') : 'none');

  await browser.close();
  if (!passed) process.exitCode = 1;
} catch (error) {
  console.error('OCCLUSION PROBE FAILED:', error.message);
  console.error('LOGS:', logs.join('\n'));
  await browser.close();
  process.exit(1);
}
