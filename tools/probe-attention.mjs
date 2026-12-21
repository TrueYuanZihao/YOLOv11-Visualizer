/* Step 6 C2PSA 注意力探针：在真实 Edge（1280×800）中验证导出契约、双入口与数学不变量。
   用法：先运行 npm run dev，再执行 node tools/probe-attention.mjs [url] */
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
    hasAttnBanner: !!document.querySelector('.banner.attn-banner'),
    hasAttnButton: !!document.querySelector('[data-banner-attention]'),
    attnButtonDisabled: document.querySelector('[data-banner-attention]')?.disabled ?? null,
    topbarAttnDisabled: document.querySelector('[data-tour="attention-open"]')?.disabled ?? null,
    hasLab: !!document.querySelector('[data-attn-root]'),
  };
});

const readLab = () => page.evaluate(() => {
  const root = document.querySelector('[data-attn-root]');
  if (!root) return null;
  const box = (el) => {
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return {
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      visible: rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0,
    };
  };
  const mainCanvas = document.querySelector('[data-attn-main-canvas]');
  const matrixCanvas = document.querySelector('[data-attn-matrix-canvas]');
  const frame = document.querySelector('[data-attn-canvas-frame]');
  const topRows = [...document.querySelectorAll('[data-attn-top-rank]')].map((el) => ({
    rank: Number(el.getAttribute('data-attn-top-rank')),
    index: Number(el.getAttribute('data-attn-top-index')),
    weight: Number(el.getAttribute('data-attn-top-weight')),
    self: el.getAttribute('data-attn-top-self') === 'true',
  }));
  const targets = [...document.querySelectorAll('[data-attn-target-index]')].map((el) => ({
    index: Number(el.getAttribute('data-attn-target-index')),
    className: el.getAttribute('data-attn-target-class'),
    cell: Number(el.getAttribute('data-attn-target-cell')),
    active: el.classList.contains('is-on'),
  }));
  const truth = document.querySelector('[data-attn-truth]');
  return {
    mode: root.getAttribute('data-attn-mode'),
    head: root.getAttribute('data-attn-head'),
    grid: Number(root.getAttribute('data-attn-grid')),
    qIndex: Number(root.getAttribute('data-attn-q-index')),
    qr: Number(root.getAttribute('data-attn-q-r')),
    qc: Number(root.getAttribute('data-attn-q-c')),
    rowSum: Number(root.getAttribute('data-attn-row-sum')),
    entropy: Number(root.getAttribute('data-attn-entropy')),
    headL1: Number(root.getAttribute('data-attn-head-l1')),
    headCos: Number(root.getAttribute('data-attn-head-cos')),
    incomingSum: Number(root.getAttribute('data-attn-incoming-sum')),
    attentionTensor: root.getAttribute('data-attn-attention-tensor'),
    shapeText: document.querySelector('[data-attn-shape]')?.textContent.trim() || '',
    mainCanvas: mainCanvas ? {
      ...box(mainCanvas),
      intrinsicWidth: mainCanvas.width,
      intrinsicHeight: mainCanvas.height,
      mode: mainCanvas.getAttribute('data-attn-mode'),
      grid: Number(mainCanvas.getAttribute('data-attn-grid')),
      qIndex: mainCanvas.getAttribute('data-attn-q-index'),
    } : null,
    matrixCanvas: matrixCanvas ? {
      ...box(matrixCanvas),
      intrinsicWidth: matrixCanvas.width,
      intrinsicHeight: matrixCanvas.height,
      selectedRow: matrixCanvas.getAttribute('data-attn-matrix-selected-row'),
    } : null,
    userSelect: frame ? getComputedStyle(frame).userSelect : null,
    frameCursor: frame ? getComputedStyle(frame).cursor : null,
    topRows,
    targets,
    modeOptionCount: document.querySelectorAll('[data-attn-mode-option]').length,
    headOptionCount: document.querySelectorAll('[data-attn-head-option]').length,
    truth: truth ? truth.textContent.trim() : '',
    closeVisible: box(document.querySelector('.attn-close'))?.visible || false,
  };
});

async function setHead(option) {
  await page.click(`[data-attn-head-option="${option}"]`);
  return waitFor(async () => {
    const lab = await readLab();
    return lab && lab.head === String(option) ? lab : false;
  }, `head mode ${option}`, 10000);
}

async function setMode(mode) {
  await page.click(`[data-attn-mode-option="${mode}"]`);
  return waitFor(async () => {
    const lab = await readLab();
    return lab && lab.mode === mode ? lab : false;
  }, `attention mode ${mode}`, 10000);
}

function topWeightsValid(rows) {
  if (!rows || rows.length !== 5) return false;
  if (!rows.every((row) => Number.isFinite(row.weight) && row.weight >= 0)) return false;
  for (let index = 1; index < rows.length; index += 1) {
    if (rows[index - 1].weight + 1e-9 < rows[index].weight) return false;
  }
  return true;
}

try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

  const initial = await waitFor(async () => {
    const state = await readMain();
    return state.phase === 'done' && state.tensors === 26 && state.detCount > 0 ? state : false;
  }, 'initial street forward with 26 tensors', 150000);

  await page.click('[data-tour-layer="m10"]');
  const m10State = await waitFor(async () => {
    const state = await readMain();
    return state.hasAttnBanner && state.hasAttnButton && state.attnButtonDisabled === false ? state : false;
  }, 'm10 C2PSA banner', 10000);

  await page.click('[data-banner-attention]');
  const labInitial = await waitFor(async () => {
    const lab = await readLab();
    return lab
      && lab.mode === 'query'
      && lab.head === 'avg'
      && lab.grid === 10
      && lab.mainCanvas?.visible
      && lab.matrixCanvas?.visible
      && lab.targets.length === initial.detCount
      && lab.topRows.length === 5
      ? lab
      : false;
  }, 'AttentionLab opened from m10 banner', 15000);

  if (process.env.ATTN_SCREENSHOT) {
    await page.screenshot({ path: process.env.ATTN_SCREENSHOT, type: 'png' });
  }

  const avg = await setHead('avg');
  const head0 = await setHead('0');
  const head1 = await setHead('1');
  await setHead('avg');

  const incoming = await setMode('incoming');
  const queryAgain = await setMode('query');

  const canvasBox = await page.$eval('[data-attn-main-canvas]', (el) => {
    const rect = el.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  });
  const oldQ = queryAgain.qIndex;
  const targetCell = oldQ === 88 ? 11 : 88;
  const targetRow = Math.floor(targetCell / 10);
  const targetCol = targetCell % 10;
  await page.mouse.click(
    canvasBox.left + ((targetCol + 0.5) / 10) * canvasBox.width,
    canvasBox.top + ((targetRow + 0.5) / 10) * canvasBox.height,
  );
  const afterGridClick = await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.qIndex === targetCell ? lab : false;
  }, 'click another 10x10 grid cell', 10000);

  const personTarget = afterGridClick.targets.find((target) => target.className === 'person');
  let afterPerson = null;
  if (personTarget) {
    await page.click(`[data-attn-target-index="${personTarget.index}"]`);
    afterPerson = await waitFor(async () => {
      const lab = await readLab();
      return lab && lab.qIndex === personTarget.cell ? lab : false;
    }, 'locate person target cell', 10000);
  }

  const matrixClickRow = afterGridClick.qIndex === 0 ? 99 : 0;
  const matrixBox = await page.$eval('[data-attn-matrix-canvas]', (el) => {
    const rect = el.getBoundingClientRect();
    return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
  });
  await page.mouse.click(
    matrixBox.left + matrixBox.width * 0.5,
    matrixBox.top + ((matrixClickRow + 0.5) / 100) * matrixBox.height,
  );
  const afterMatrixClick = await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.qIndex === matrixClickRow ? lab : false;
  }, 'click 100x100 matrix row', 10000);

  await page.keyboard.press('Escape');
  const afterEsc = await waitFor(async () => {
    const state = await readMain();
    return !state.hasLab ? state : false;
  }, 'Esc closes AttentionLab', 10000);

  await page.click('[data-tour="attention-open"]');
  const reopened = await waitFor(async () => {
    const lab = await readLab();
    return lab && lab.mainCanvas?.visible && lab.matrixCanvas?.visible ? lab : false;
  }, 'reopen AttentionLab from topbar', 10000);

  const expectedTruth = 'C2PSA 仅作用于 m10 中经 Split 拆分出的一半通道（128 / 256），运行在 P5 的 10×10（stride=32）粗空间网格上，且输出端包含位置编码（PE）与残差/FFN 支路，因此注意力权重反映该自注意力块的加权路由，不等同于整网端到端归因。';
  const firstTarget = labInitial.targets[0] || null;

  const checks = {
    initialStreetDone: initial.phase === 'done' && initial.tensors === 26 && initial.detCount > 0,
    topbar1280NoOverflow: initial.topbar.scrollWidth <= initial.topbar.clientWidth,
    topbarSingleRow: initial.topbar.height <= 64,
    attentionEntryEnabled: initial.topbarAttnDisabled === false,
    m10BannerVisible: m10State.hasAttnBanner && m10State.hasAttnButton,
    opensFromM10Banner: !!labInitial && labInitial.mainCanvas?.visible,
    mainCanvas10x10: labInitial.mainCanvas.intrinsicWidth === 320
      && labInitial.mainCanvas.intrinsicHeight === 320
      && labInitial.grid === 10,
    matrixCanvas100x100: labInitial.matrixCanvas.intrinsicWidth === 100
      && labInitial.matrixCanvas.intrinsicHeight === 100
      && labInitial.matrixCanvas.visible,
    autoLocksTopDetectionCell: !!firstTarget && labInitial.qIndex === firstTarget.cell
      && labInitial.qr === Math.floor(firstTarget.cell / 10)
      && labInitial.qc === firstTarget.cell % 10,
    attentionTensorContract: labInitial.attentionTensor === '/model.10/m/m.0/attn/Softmax_output_0',
    headModesPresent: labInitial.headOptionCount === 3 && labInitial.modeOptionCount === 2,
    avgRowSumOne: Math.abs(avg.rowSum - 1) < 1e-4,
    head0RowSumOne: Math.abs(head0.rowSum - 1) < 1e-4,
    head1RowSumOne: Math.abs(head1.rowSum - 1) < 1e-4,
    avgTop5Monotonic: topWeightsValid(avg.topRows),
    head0Top5Monotonic: topWeightsValid(head0.topRows),
    head1Top5Monotonic: topWeightsValid(head1.topRows),
    headsDiffer: labInitial.headL1 > 0,
    incomingSumOne: Math.abs(incoming.incomingSum - 1) < 1e-4 && incoming.mode === 'incoming',
    modeSwitchBackWorks: queryAgain.mode === 'query' && queryAgain.mainCanvas?.mode === 'query',
    canvasClickSwitchesQuery: afterGridClick.qIndex !== oldQ
      && afterGridClick.qIndex === targetCell
      && Math.abs(afterGridClick.rowSum - 1) < 1e-4,
    targetButtonLocatesPerson: !personTarget || (!!afterPerson && afterPerson.qIndex === personTarget.cell),
    matrixClickSwitchesQuery: afterMatrixClick.qIndex === matrixClickRow
      && Math.abs(afterMatrixClick.rowSum - 1) < 1e-4,
    canvasBlocksTextSelection: labInitial.userSelect === 'none',
    truthStatementExact: labInitial.truth === expectedTruth,
    escClosesLab: afterEsc.hasLab === false && afterEsc.phase === 'done',
    topbarEntryReopens: !!reopened && reopened.mode === 'query',
    mainStill26Tensors: afterEsc.tensors === 26,
  };

  const samples = {
    initial: {
      tensors: initial.tensors,
      detCount: initial.detCount,
      topbar: initial.topbar,
      m10Banner: m10State.hasAttnBanner,
    },
    avg: {
      qIndex: avg.qIndex,
      coord: [avg.qc, avg.qr],
      rowSum: avg.rowSum,
      entropy: avg.entropy,
      headL1: avg.headL1,
      headCos: avg.headCos,
      top5: avg.topRows,
    },
    head0: {
      qIndex: head0.qIndex,
      rowSum: head0.rowSum,
      entropy: head0.entropy,
      top5: head0.topRows,
    },
    head1: {
      qIndex: head1.qIndex,
      rowSum: head1.rowSum,
      entropy: head1.entropy,
      top5: head1.topRows,
    },
    incoming: {
      sum: incoming.incomingSum,
      mode: incoming.mode,
    },
    gridClick: {
      from: oldQ,
      to: afterGridClick.qIndex,
      rowSum: afterGridClick.rowSum,
      coord: [afterGridClick.qc, afterGridClick.qr],
    },
    matrixClick: {
      row: afterMatrixClick.qIndex,
      rowSum: afterMatrixClick.rowSum,
    },
  };

  const errorLogs = logs.filter((line) => /^\[(error|pageerror|reqfail|http [45])/.test(line));
  const passed = Object.values(checks).every(Boolean) && errorLogs.length === 0;

  console.log('ATTENTION PROBE:', JSON.stringify({
    checks,
    samples,
    errors: errorLogs,
  }, null, 2));
  console.log('PASS:', passed);
  console.log('ERRORS:', errorLogs.length ? errorLogs.join('\n') : 'none');

  await browser.close();
  if (!passed) process.exitCode = 1;
} catch (error) {
  console.error('ATTENTION PROBE FAILED:', error.message);
  console.error('LOGS:', logs.join('\n'));
  await browser.close();
  process.exit(1);
}
