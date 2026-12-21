/* Step 7 探究实验探针：在真实 Edge（1280×800）中跑通 4 个实验的自动判题、
   掩码去重、本地持久化与重置，同时检查顶栏零溢出。
   用法：先运行 npm run dev，再执行 node tools/probe-challenges.mjs [url] */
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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
    await sleep(interval);
  }
  throw new Error(`Timeout waiting for ${label}; last=${JSON.stringify(last)}`);
}

const readMain = () => page.evaluate(() => {
  const statusPill = document.querySelector('.topbar-right .pill:last-child');
  const topbar = document.querySelector('.topbar');
  const imagePill = document.querySelector('.topbar-image');
  const app = document.querySelector('.app');
  const rect = topbar ? topbar.getBoundingClientRect() : null;
  const midVisible = [...document.querySelectorAll('.topbar-mid > *')].filter((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  });
  const mid = topbar ? topbar.querySelector('.topbar-mid') : null;
  const midRect = mid ? mid.getBoundingClientRect() : null;
  const midWrap = mid ? getComputedStyle(mid).flexWrap : 'nowrap';
  const singleRow = !!mid && !!midRect && midWrap === 'nowrap' && midVisible.every((el) => {
    const r = el.getBoundingClientRect();
    return r.top >= midRect.top - 1 && r.bottom <= midRect.bottom + 1;
  });
  return {
    activeSample: app ? app.getAttribute('data-active-sample') : null,
    phase: statusPill ? statusPill.getAttribute('data-status-phase') : null,
    tensors: statusPill ? Number(statusPill.getAttribute('data-tensor-count') || 0) : 0,
    detCount: document.querySelectorAll('.det-row').length,
    imageName: imagePill ? imagePill.getAttribute('data-image-name') : null,
    errorText: document.querySelector('.errbar')?.textContent.trim() || '',
    topbar: topbar ? {
      scrollWidth: topbar.scrollWidth,
      clientWidth: topbar.clientWidth,
      height: Math.round(rect.height),
      singleRow,
    } : null,
    overlays: {
      structure: !!document.querySelector('.so'),
      relations: !!document.querySelector('.lr'),
      head: !!document.querySelector('.dh'),
      counterfactual: !!document.querySelector('[data-cf-root]'),
      attention: !!document.querySelector('[data-attn-root]'),
    },
    hasSelectedDet: !!document.querySelector('.det-row.is-selected'),
    hasTracePanel: !!document.querySelector('[data-trace-panel]'),
    replayOn: !!document.querySelector('.rp-play.is-on'),
  };
});

const readDrawer = () => page.evaluate(() => {
  const dock = document.querySelector('[data-challenge-drawer]');
  if (!dock) return null;
  const drawer = document.querySelector('.challenge-drawer');
  const drawerRect = drawer ? drawer.getBoundingClientRect() : null;
  const rail = document.querySelector('.col-right');
  const railRect = rail ? rail.getBoundingClientRect() : null;
  const cards = [...dock.querySelectorAll('[data-challenge-card]')].map((card) => ({
    id: card.getAttribute('data-challenge-card'),
    passed: card.getAttribute('data-challenge-passed') === 'true',
    fresh: card.classList.contains('is-fresh'),
    metric: card.querySelector('[data-challenge-metric]')?.textContent.trim() || '',
    stars: card.querySelector('[data-challenge-stars]')
      ? Number(card.querySelector('[data-challenge-stars]').getAttribute('data-challenge-stars'))
      : null,
    go: !!card.querySelector('[data-challenge-go]'),
    goDisabled: card.querySelector('[data-challenge-go]')?.disabled ?? null,
  }));
  return {
    open: dock.getAttribute('data-challenge-open') === 'true',
    progress: dock.querySelector('[data-challenge-progress]')?.textContent.trim() || '',
    count: dock.querySelector('[data-challenge-count]')?.textContent.trim()
      || document.querySelector('[data-challenge-count]')?.textContent.trim()
      || '',
    capsule: dock.querySelector('[data-challenge-capsule]')?.textContent.replace(/\s+/g, ' ').trim() || '',
    toast: dock.querySelector('[data-challenge-toast]')?.textContent.trim() || '',
    cards,
    zIndex: getComputedStyle(dock).zIndex,
    pointerEvents: getComputedStyle(dock).pointerEvents,
    hasBackdrop: !!document.querySelector('.challenge-backdrop'),
    drawerRect: drawerRect ? {
      left: Math.round(drawerRect.left),
      right: Math.round(drawerRect.right),
      top: Math.round(drawerRect.top),
      width: Math.round(drawerRect.width),
      height: Math.round(drawerRect.height),
    } : null,
    rightRailLeft: railRect ? Math.round(railRect.left) : null,
  };
});

const cardOf = (drawer, id) => (drawer && drawer.cards.find((card) => card.id === id)) || null;

async function openDrawer() {
  const current = await readDrawer();
  if (!current || !current.open) {
    await page.click('[data-tour="challenges-open"]');
  }
  return waitFor(async () => {
    const next = await readDrawer();
    return next && next.open && next.cards.length === 4 ? next : false;
  }, 'challenge drawer open', 5000);
}

async function pickSample(id) {
  await page.click('[data-tour="sample-picker"]');
  await waitFor(() => page.evaluate(() => !!document.querySelector('.sample-menu [data-sample-id="bus"]')),
    'sample menu open', 5000);
  await page.click(`.sample-menu [data-sample-id="${id}"]`);
  await waitFor(() => page.evaluate(() => !document.querySelector('.sample-menu')),
    `sample menu closes after ${id}`, 5000);
  const expectedCounts = { street: 2, bus: 5, zidane: 3 };
  return waitFor(async () => {
    const state = await readMain();
    return state.activeSample === id
      && state.imageName === `${id}.jpg（示例）`
      && state.phase === 'done'
      && state.tensors === 26
      && state.detCount === expectedCounts[id]
      && !state.errorText
      ? state
      : false;
  }, `${id} forward ready`, 120000);
}

try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.evaluate(() => {
    try { window.localStorage.removeItem('yolo11-challenges-v1'); } catch (error) { /* noop */ }
  });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });

  const initial = await waitFor(async () => {
    const state = await readMain();
    return state.activeSample === 'street'
      && state.imageName === 'street.jpg（示例）'
      && state.phase === 'done'
      && state.tensors === 26
      && state.detCount === 2
      && !state.errorText
      ? state
      : false;
  }, 'initial street forward', 150000);

  const drawerCollapsedInitial = await readDrawer();
  const drawerInitial = await openDrawer();

  /* ---------- 实验 1：尺度分工侦探（bus 的 P3 检测行） ---------- */
  await pickSample('bus');
  const busRows = await page.evaluate(() => [...document.querySelectorAll('.det-row')].map((row, index) => ({
    index,
    className: row.querySelector('.det-cls')?.textContent.trim() || '',
    score: row.querySelector('.det-score')?.textContent.trim() || '',
    box: row.querySelector('.det-box')?.textContent.replace(/\s+/g, ' ').trim() || '',
  })));

  let p3Trace = null;
  for (let index = 0; index < busRows.length; index += 1) {
    await page.evaluate((rowIndex) => {
      const row = document.querySelectorAll('.det-row')[rowIndex];
      if (row) row.scrollIntoView({ block: 'center' });
    }, index);
    await page.click(`.det-list .det-row:nth-child(${index + 1})`);
    const trace = await waitFor(() => page.evaluate(() => {
      const panel = document.querySelector('.so .trace-panel');
      if (!panel) return null;
      return {
        scale: panel.querySelector('.trace-tag')?.textContent.trim() || '',
        className: panel.querySelector('.trace-cls')?.textContent.trim() || '',
        score: panel.querySelector('.trace-det b')?.textContent.trim() || '',
        detText: panel.querySelector('.trace-det')?.textContent.replace(/\s+/g, ' ').trim() || '',
      };
    }), `trace for bus row ${index}`, 12000);
    if (trace.scale.includes('P3')) {
      p3Trace = { ...trace, ...busRows[index] };
      break;
    }
    await page.keyboard.press('Escape');
    await waitFor(() => page.evaluate(() => !document.querySelector('.so')), `close structure after row ${index}`, 5000);
  }
  if (!p3Trace) throw new Error('bus 场景未找到 P3 预测检测行');

  const drawerAfter1 = await waitFor(async () => {
    const drawer = await readDrawer();
    const card = cardOf(drawer, 'scale-p3');
    return card && card.passed && drawer.progress.includes('1 / 4')
      ? drawer : false;
  }, 'scale-p3 auto pass', 10000);
  const card1 = cardOf(drawerAfter1, 'scale-p3');
  await page.keyboard.press('Escape');
  await waitFor(() => page.evaluate(() => !document.querySelector('.so')), 'close structure after P3', 5000);

  /* ---------- 实验 2：验证 Concat 零计算本质 ---------- */
  await page.click('[data-tour="relations-open"]');
  await waitFor(() => page.evaluate(() => !!document.querySelector('.lr')), 'LayerRelations open', 8000);
  await page.evaluate(() => {
    const button = [...document.querySelectorAll('.lr-head-right .so-segbtn')]
      .find((item) => item.textContent.includes('跳连'));
    if (!button) throw new Error('未找到跳连拆解按钮');
    button.click();
  });
  const after2 = await waitFor(async () => {
    const drawer = await readDrawer();
    const card = cardOf(drawer, 'concat-zero');
    if (!card || !card.passed || !drawer.progress.includes('2 / 4')) return false;
    const verifyText = await page.evaluate(() => (
      [...document.querySelectorAll('.lr-detail .kv > div')]
        .map((node) => node.textContent.replace(/\s+/g, ' ').trim())
        .join(' | ')
    ));
    const stage = await page.evaluate((text) => ({
      title: document.querySelector('.lr-stagebar h3')?.textContent.trim() || '',
      verifyText: text,
    }), verifyText);
    return { drawer, card, stage };
  }, 'concat-zero auto pass', 12000);
  const card2 = cardOf(after2.drawer, 'concat-zero');
  await page.keyboard.press('Escape');
  await waitFor(() => page.evaluate(() => !document.querySelector('.lr')), 'close LayerRelations', 5000);

  /* ---------- 实验 3：发现 C2PSA 双头分工 ---------- */
  await page.click('[data-tour="attention-open"]');
  await waitFor(() => page.evaluate(() => !!document.querySelector('[data-attn-root]')), 'AttentionLab open', 8000);
  await page.click('[data-attn-head-option="0"]');
  const head0 = await waitFor(() => page.evaluate(() => {
    const root = document.querySelector('[data-attn-root]');
    if (!root || root.getAttribute('data-attn-head') !== '0') return null;
    return {
      head: 0,
      entropy: Number(root.getAttribute('data-attn-entropy')),
      headL1: Number(root.getAttribute('data-attn-head-l1')),
    };
  }), 'Head 0 selected', 5000);
  await page.click('[data-attn-head-option="1"]');
  const head1 = await waitFor(() => page.evaluate(() => {
    const root = document.querySelector('[data-attn-root]');
    if (!root || root.getAttribute('data-attn-head') !== '1') return null;
    return {
      head: 1,
      entropy: Number(root.getAttribute('data-attn-entropy')),
      headL1: Number(root.getAttribute('data-attn-head-l1')),
    };
  }), 'Head 1 selected', 5000);
  const drawerAfter3 = await waitFor(async () => {
    const drawer = await readDrawer();
    const card = cardOf(drawer, 'c2psa-heads');
    return card && card.passed && drawer.progress.includes('3 / 4')
      ? drawer : false;
  }, 'c2psa-heads auto pass', 10000);
  const card3 = cardOf(drawerAfter3, 'c2psa-heads');
  await page.keyboard.press('Escape');
  await waitFor(() => page.evaluate(() => !document.querySelector('[data-attn-root]')), 'close AttentionLab', 5000);

  /* ---------- 实验 4：最小破坏反事实挑战 + 掩码去重 ---------- */
  await pickSample('street');
  await page.click('[data-tour="counterfactual-open"]');
  await waitFor(() => page.evaluate(() => !!document.querySelector('[data-cf-root]')), 'CounterfactualLab open', 10000);

  const coveragePure = await page.evaluate(async () => {
    const mod = await import('/src/model/counterfactual.js');
    const empty = mod.computeMaskCoverage([], 320, 320);
    const rect = { kind: 'rect', rect: { x1: 40, y1: 40, x2: 120, y2: 100 }, tool: 'gray' };
    const stroke = { kind: 'stroke', points: [{ x: 70, y: 60 }, { x: 150, y: 90 }], radius: 24, tool: 'gray' };
    const rectOnce = mod.computeMaskCoverage([rect], 320, 320);
    const rectDup = mod.computeMaskCoverage([rect, rect, rect], 320, 320);
    const strokeOnce = mod.computeMaskCoverage([stroke], 320, 320);
    const strokeDup = mod.computeMaskCoverage([stroke, stroke], 320, 320);
    const union = mod.computeMaskCoverage([rect, stroke], 320, 320);
    return { empty, rectOnce, rectDup, strokeOnce, strokeDup, union };
  });

  await page.click('[data-cf-preset="center"]');
  const centerResult = await waitFor(() => page.evaluate(() => {
    const root = document.querySelector('[data-cf-root]');
    if (!root || root.getAttribute('data-cf-state') !== 'done') return null;
    const row = [...document.querySelectorAll('[data-cf-fate-row]')]
      .find((node) => node.getAttribute('data-cf-fate-class') === 'bicycle');
    return {
      coverage: Number(root.getAttribute('data-cf-coverage')),
      coveredPixels: Number(root.getAttribute('data-cf-covered-pixels')),
      label: document.querySelector('[data-cf-coverage-label]')?.textContent.trim() || '',
      bicycleStatus: row?.getAttribute('data-cf-fate-status') || '',
      bicycleScore: row ? Number(row.getAttribute('data-cf-pert-score')) : null,
    };
  }), 'center preset forward', 120000);

  await page.click('[data-cf-preset="full"]');
  const fullResult = await waitFor(() => page.evaluate(() => {
    const root = document.querySelector('[data-cf-root]');
    if (!root || root.getAttribute('data-cf-state') !== 'done'
      || Number(root.getAttribute('data-cf-ops')) !== 1) return null;
    const row = [...document.querySelectorAll('[data-cf-fate-row]')]
      .find((node) => node.getAttribute('data-cf-fate-class') === 'bicycle');
    return {
      coverage: Number(root.getAttribute('data-cf-coverage')),
      coveredPixels: Number(root.getAttribute('data-cf-covered-pixels')),
      label: document.querySelector('[data-cf-coverage-label]')?.textContent.trim() || '',
      bicycleStatus: row?.getAttribute('data-cf-fate-status') || '',
      bicycleScore: row ? Number(row.getAttribute('data-cf-pert-score')) : null,
    };
  }), 'full preset forward', 120000);

  const drawerAfter4 = await waitFor(async () => {
    const drawer = await readDrawer();
    const card = cardOf(drawer, 'minimal-occlusion');
    return card && card.passed && drawer.progress.includes('4 / 4')
      ? drawer : false;
  }, 'minimal-occlusion auto pass', 10000);
  const card4 = cardOf(drawerAfter4, 'minimal-occlusion');
  await page.keyboard.press('Escape');
  await waitFor(() => page.evaluate(() => !document.querySelector('[data-cf-root]')), 'close CounterfactualLab', 5000);

  /* ---------- 刷新恢复持久化 ---------- */
  const storedBeforeReload = await page.evaluate(() => {
    try { return JSON.parse(window.localStorage.getItem('yolo11-challenges-v1') || 'null'); }
    catch (error) { return null; }
  });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
  const reloaded = await waitFor(async () => {
    const state = await readMain();
    return state.activeSample === 'street'
      && state.phase === 'done'
      && state.tensors === 26
      && state.detCount === 2
      && !state.errorText
      ? state
      : false;
  }, 'reload street ready', 150000);
  const drawerReloadCollapsed = await readDrawer();
  const drawerReload = await openDrawer();

  /* ---------- 重置进度 ---------- */
  await page.click('[data-challenge-reset]');
  const drawerReset = await waitFor(async () => {
    const drawer = await readDrawer();
    return drawer && drawer.progress === '已完成 0 / 4'
      && drawer.cards.every((card) => !card.passed)
      ? drawer
      : false;
  }, 'challenge reset', 5000);
  await sleep(500);
  const drawerStable = await readDrawer();
  const storageAfterReset = await page.evaluate(() => {
    try { return window.localStorage.getItem('yolo11-challenges-v1'); }
    catch (error) { return 'read-error'; }
  });

  const storedStars = storedBeforeReload?.completed?.['minimal-occlusion']?.stars;
  const checks = {
    initialLayout1280: initial.topbar.scrollWidth <= initial.topbar.clientWidth
      && initial.topbar.height <= 64
      && initial.topbar.singleRow,
    initialCapsule0Of4: !drawerCollapsedInitial.open && drawerCollapsedInitial.capsule.includes('0/4'),
    drawerOpensWithFourCards: drawerInitial.open
      && drawerInitial.progress === '已完成 0 / 4'
      && drawerInitial.cards.length === 4
      && drawerInitial.cards.every((card) => card.go && card.goDisabled === false),
    drawerNonBlocking: drawerInitial.zIndex === '150'
      && drawerInitial.pointerEvents === 'none'
      && !drawerInitial.hasBackdrop
      && drawerInitial.drawerRect.right <= drawerInitial.rightRailLeft,
    busHasFiveDetections: busRows.length === 5,
    p3RowFound: !!p3Trace && p3Trace.scale.includes('P3') && p3Trace.className === 'person',
    experiment1AutoPass: !!card1 && card1.passed
      && card1.metric.includes('P3')
      && card1.metric.includes('m16')
      && card1.metric.includes(p3Trace.className)
      && drawerAfter1.progress === '已完成 1 / 4',
    experiment2AutoPass: !!card2 && card2.passed
      && card2.metric.includes('maxDiff 0.000000')
      && after2.stage.verifyText.includes('0.000000')
      && after2.drawer.progress === '已完成 2 / 4',
    experiment3AutoPass: !!card3 && card3.passed
      && card3.metric.includes('Head 0 + Head 1')
      && head0.headL1 > 0.1
      && head1.headL1 > 0.1
      && drawerAfter3.progress === '已完成 3 / 4',
    maskCoverageEmptyZero: coveragePure.empty.coveredPixels === 0
      && coveragePure.empty.ratio === 0
      && coveragePure.empty.totalPixels === 102400,
    maskCoverageDedupRect: coveragePure.rectDup.coveredPixels === coveragePure.rectOnce.coveredPixels
      && coveragePure.rectDup.ratio === coveragePure.rectOnce.ratio,
    maskCoverageDedupStroke: coveragePure.strokeDup.coveredPixels === coveragePure.strokeOnce.coveredPixels
      && coveragePure.strokeDup.ratio === coveragePure.strokeOnce.ratio,
    maskCoverageUnionNotSum: coveragePure.union.coveredPixels
      < coveragePure.rectOnce.coveredPixels + coveragePure.strokeOnce.coveredPixels
      && coveragePure.union.ratio > 0 && coveragePure.union.ratio < 1,
    centerPresetMeasured: centerResult.coverage > 0 && centerResult.coverage < 1
      && centerResult.label === (centerResult.coverage * 100).toFixed(1) + '%',
    fullPresetMeasured: fullResult.coverage > 0 && fullResult.coverage < 1
      && fullResult.label === (fullResult.coverage * 100).toFixed(1) + '%',
    experiment4AutoPass: !!card4 && card4.passed
      && card4.stars >= 1 && card4.stars <= 3
      && drawerAfter4.progress === '已完成 4 / 4'
      && drawerAfter4.toast.includes('最小破坏反事实挑战'),
    persistenceReload: storedBeforeReload
      && Object.keys(storedBeforeReload.completed || {}).length === 4
      && drawerReloadCollapsed.capsule.includes('4/4')
      && drawerReload.progress === '已完成 4 / 4'
      && drawerReload.cards.every((card) => card.passed)
      && cardOf(drawerReload, 'minimal-occlusion').stars === storedStars,
    resetClearsProgress: drawerReset.progress === '已完成 0 / 4'
      && drawerReset.count === '0/4'
      && drawerReset.cards.every((card) => !card.passed)
      && drawerStable.progress === '已完成 0 / 4'
      && (storageAfterReset == null || storageAfterReset === ''),
    resetStaysZero: drawerStable.cards.every((card) => !card.passed),
  };

  const errorLogs = logs.filter((line) => /^\[(error|pageerror|reqfail|http [45])/.test(line));
  const passed = Object.values(checks).every(Boolean) && errorLogs.length === 0;

  console.log('CHALLENGE PROBE:', JSON.stringify({
    checks,
    samples: {
      initialTopbar: initial.topbar,
      drawerInitial: {
        progress: drawerInitial.progress,
        zIndex: drawerInitial.zIndex,
        drawerRect: drawerInitial.drawerRect,
        rightRailLeft: drawerInitial.rightRailLeft,
      },
      busRows,
      p3Trace,
      experiment1: card1 && { metric: card1.metric, metricText: drawerAfter1.progress },
      experiment2: card2 && {
        metric: card2.metric,
        stage: after2.stage,
      },
      experiment3: card3 && {
        metric: card3.metric,
        head0,
        head1,
      },
      coverage: coveragePure,
      experiment4: {
        center: centerResult,
        full: fullResult,
        card: card4,
        toast: drawerAfter4.toast,
      },
      persistence: {
        stored: storedBeforeReload,
        capsule: drawerReloadCollapsed.capsule,
        progress: drawerReload.progress,
      },
      reset: {
        progress: drawerReset.progress,
        count: drawerReset.count,
        stableProgress: drawerStable.progress,
        storage: storageAfterReset,
      },
      reloadedTensors: reloaded.tensors,
    },
    errors: errorLogs,
  }, null, 2));
  console.log('PASS:', passed);
  console.log('ERRORS:', errorLogs.length ? errorLogs.join('\n') : 'none');

  await browser.close();
  if (!passed) process.exitCode = 1;
} catch (error) {
  console.error('CHALLENGE PROBE FAILED:', error.message);
  console.error('LOGS:', logs.join('\n'));
  await browser.close();
  process.exit(1);
}
