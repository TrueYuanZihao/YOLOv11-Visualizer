/* Step 8 视觉与 3D 精修探针：验证 RMS 能量条、顶栏语义微标、3D 标签防重叠、
   真实跨层跳连弧线、相机预设与 explode 同步更新，并输出两张人工验收截图。
   用法：先运行 npm run dev，再执行 node tools/probe-polish.mjs [url] [shotsdir] */
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync, statSync } from 'node:fs';

const url = process.argv[2] || 'http://localhost:5173/';
const outDir = process.argv[3] || 'shots';
mkdirSync(outDir, { recursive: true });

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
await page.evaluateOnNewDocument(() => {
  try { window.localStorage.removeItem('yolo11-challenges-v1'); } catch (error) { /* noop */ }
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, label, timeout = 30000, interval = 120) {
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

const readV3d = () => page.evaluate(() => {
  const host = document.querySelector('.v3d');
  if (!host) return null;
  const labels = [...document.querySelectorAll('.v3d-label')];
  const visible = labels.filter((el) => getComputedStyle(el).display !== 'none').length;
  return {
    skipCount: Number(host.getAttribute('data-v3d-skip-count') || 0),
    visibleAttr: Number(host.getAttribute('data-v3d-visible-labels') || 0),
    totalLabels: labels.length,
    visible,
    hovered: host.getAttribute('data-v3d-hovered') || '',
    cameraButtons: [...document.querySelectorAll('[data-v3d-camera]')].map((btn) => btn.textContent.trim()),
    allLabelsText: document.querySelector('[data-v3d-all-labels]')?.textContent.trim() || '',
    allLabelsPressed: document.querySelector('[data-v3d-all-labels]')?.getAttribute('aria-pressed') || '',
    canvas: !!host.querySelector('canvas'),
  };
});

try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const initial = await waitFor(() => page.evaluate(() => {
    const pill = document.querySelector('.topbar-right .pill:last-child');
    if (!pill || pill.getAttribute('data-status-phase') !== 'done') return null;
    return {
      tensors: Number(pill.getAttribute('data-tensor-count') || 0),
      phase: pill.getAttribute('data-status-phase'),
    };
  }), 'initial street forward', 150000);

  const pipeBars = await waitFor(() => page.evaluate(() => {
    const bars = [...document.querySelectorAll('.pipe-bar i')].map((el) => {
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        width: rect.width,
        height: rect.height,
        display: style.display,
        background: style.backgroundImage,
      };
    });
    const visible = bars.filter((bar) => bar.height >= 4 && bar.width > 0
      && bar.display !== 'none' && bar.background !== 'none');
    return bars.length >= 20 && visible.length >= 20 ? {
      count: bars.length,
      visibleCount: visible.length,
      positiveWidthCount: bars.filter((bar) => bar.width > 0).length,
      minHeight: Math.min(...bars.map((bar) => bar.height)),
      maxHeight: Math.max(...bars.map((bar) => bar.height)),
      sampleWidths: bars.slice(0, 8).map((bar) => Number(bar.width.toFixed(1))),
    } : null;
  }), 'RMS energy bars', 15000);

  const typography = await page.evaluate(() => {
    const selectors = ['.pipe-shape', '.det-score', '.pill'];
    const styles = selectors.map((sel) => {
      const el = document.querySelector(sel);
      return el ? { sel, variant: getComputedStyle(el).fontVariantNumeric } : { sel, variant: '' };
    });
    return {
      styles,
      tabular: styles.every((item) => item.variant.includes('tabular-nums')),
    };
  });

  const topbar = await page.evaluate(() => {
    const bar = document.querySelector('.topbar');
    const mid = document.querySelector('.topbar-mid');
    const group = document.querySelector('.topbar-group');
    if (!bar || !mid || !group) return null;
    const rect = bar.getBoundingClientRect();
    const midRect = mid.getBoundingClientRect();
    const children = [...mid.children].filter((el) => el.getBoundingClientRect().width > 0);
    const singleRow = getComputedStyle(mid).flexWrap === 'nowrap' && children.every((el) => {
      const childRect = el.getBoundingClientRect();
      return childRect.top >= midRect.top - 1 && childRect.bottom <= midRect.bottom + 1;
    });
    const buttons = [...group.querySelectorAll('.btn')].map((btn) => {
      const dot = btn.querySelector('.nav-dot');
      const dotRect = dot ? dot.getBoundingClientRect() : null;
      const dotStyle = dot ? getComputedStyle(dot) : null;
      const btnStyle = getComputedStyle(btn);
      return {
        tour: btn.getAttribute('data-tour') || '',
        text: btn.textContent.replace(/\s+/g, '').trim(),
        hasDot: !!dot,
        dotWidth: dotRect ? dotRect.width : 0,
        dotHeight: dotRect ? dotRect.height : 0,
        dotBackground: dotStyle ? dotStyle.backgroundColor : '',
        backgroundImage: btnStyle.backgroundImage,
        borderColor: btnStyle.borderColor,
      };
    });
    return {
      scrollWidth: bar.scrollWidth,
      clientWidth: bar.clientWidth,
      height: Math.round(rect.height),
      singleRow,
      buttons,
      groupText: group.textContent.replace(/\s+/g, ' ').trim(),
    };
  });

  await sleep(250);
  const shot2d = outDir + '/polish-2d.png';
  await page.screenshot({ path: shot2d });

  await page.evaluate(() => {
    const tab = [...document.querySelectorAll('.tab')]
      .find((item) => item.textContent.trim() === '3D 特征金字塔');
    if (!tab) throw new Error('未找到 3D 特征金字塔标签');
    tab.click();
  });

  const pyramid = await waitFor(async () => {
    const state = await readV3d();
    if (!state || !state.canvas || state.skipCount < 4 || state.totalLabels < 7) return null;
    return state.visibleAttr === state.visible ? state : null;
  }, '3D pyramid with skip arcs', 45000, 150);

  await page.click('[data-v3d-all-labels]');
  const allLabels = await waitFor(async () => {
    const next = await readV3d();
    return next && next.visible >= 20 && next.visibleAttr >= 20 && next.visibleAttr === next.visible
      ? next : null;
  }, 'all labels expanded', 8000);

  await page.click('[data-v3d-all-labels]');
  const labelsRestored = await waitFor(async () => {
    const next = await readV3d();
    return next && next.visible <= 10 && next.visibleAttr === next.visible ? next : null;
  }, 'labels restored', 8000);

  const cameraStates = {};
  for (const preset of ['side', 'front', 'iso']) {
    await page.click(`[data-v3d-camera="${preset}"]`);
    await sleep(320);
    cameraStates[preset] = await page.evaluate((id) => {
      const active = document.querySelector(`[data-v3d-camera="${id}"]`);
      const others = [...document.querySelectorAll('[data-v3d-camera]')].filter((btn) => btn !== active);
      return {
        text: active ? active.textContent.trim() : '',
        pressed: active ? active.getAttribute('aria-pressed') : '',
        isOn: active ? active.classList.contains('is-on') : false,
        othersOff: others.every((btn) => btn.getAttribute('aria-pressed') === 'false'),
      };
    }, preset);
  }

  const shot3d = outDir + '/polish-3d-pyramid.png';
  await page.screenshot({ path: shot3d });

  const explodeValue = await page.evaluate(() => {
    const label = [...document.querySelectorAll('.ctl')]
      .find((item) => item.textContent.includes('堆叠间距'));
    const input = label ? label.querySelector('input[type="range"]') : null;
    if (!input) return null;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, '1.85');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return input.value;
  });
  await sleep(450);
  const afterExplode = await readV3d();

  const expectedButtons = {
    'head-open': ['检测头解剖', 'rgb(255, 184, 77)'],
    'counterfactual-open': ['反事实实验', 'rgb(255, 107, 107)'],
    'attention-open': ['C2PSA注意', 'rgb(167, 139, 250)'],
    'relations-open': ['层间关系', 'rgb(62, 230, 164)'],
    'structure-open': ['网络结构图', 'rgb(78, 163, 255)'],
  };
  const buttonByTour = new Map((topbar?.buttons || []).map((button) => [button.tour, button]));
  const navButtonsOk = !!topbar
    && topbar.buttons.length === 5
    && Object.entries(expectedButtons).every(([tour, [text, dotColor]]) => {
      const button = buttonByTour.get(tour);
      return button && button.text.includes(text) && button.hasDot
        && button.dotWidth >= 6.5 && button.dotHeight >= 6.5
        && button.dotBackground === dotColor;
    });
  const glassButtonsOk = !!topbar
    && topbar.buttons.every((button) => button.backgroundImage.includes('gradient'));
  const camerasOk = ['side', 'front', 'iso'].every((preset) => {
    const state = cameraStates[preset];
    return state && state.pressed === 'true' && state.isOn && state.othersOff;
  });

  const errorLogs = logs.filter((line) => /^\[(error|pageerror)\]/.test(line));
  const screenshotsWritten = [shot2d, shot3d].every((file) => existsSync(file) && statSync(file).size > 1000);

  const checks = {
    initialForwardDone: initial.tensors >= 25 && initial.phase === 'done',
    rmsBarsVisible: pipeBars.count >= 20 && pipeBars.visibleCount >= 20
      && pipeBars.positiveWidthCount >= 20 && pipeBars.minHeight >= 4,
    tabularNumsApplied: typography.tabular,
    topbarFiveNavDots: navButtonsOk,
    topbarGlassButtons: glassButtonsOk,
    topbar1280NoOverflow: !!topbar && topbar.scrollWidth <= topbar.clientWidth
      && topbar.height <= 64 && topbar.singleRow,
    pyramidDefaultLabelsCompact: pyramid.visible <= 10 && pyramid.visibleAttr === pyramid.visible,
    pyramidAllLabelsExpanded: allLabels.visible >= 20 && allLabels.visibleAttr >= 20
      && allLabels.allLabelsPressed === 'true',
    pyramidAllLabelsRestored: labelsRestored.visible <= 10
      && labelsRestored.visibleAttr === labelsRestored.visible
      && labelsRestored.allLabelsPressed === 'false',
    pyramidSkipArcsRendered: pyramid.skipCount >= 4 && afterExplode && afterExplode.skipCount >= 4,
    cameraPresetsWork: camerasOk
      && pyramid.cameraButtons.join('|') === '等轴测|侧视|正视',
    explodeKeepsSkipArcs: explodeValue === '1.85' && !!afterExplode && afterExplode.skipCount >= 4,
    screenshotsWritten,
    consoleZeroErrors: errorLogs.length === 0,
  };

  const passed = Object.values(checks).every(Boolean);
  console.log('POLISH PROBE:', JSON.stringify({
    checks,
    samples: {
      initial,
      pipeBars,
      typography,
      topbar,
      pyramid: {
        totalLabels: pyramid.totalLabels,
        visibleLabels: pyramid.visible,
        visibleAttr: pyramid.visibleAttr,
        skipCount: pyramid.skipCount,
        cameraButtons: pyramid.cameraButtons,
      },
      allLabels: {
        visibleLabels: allLabels.visible,
        visibleAttr: allLabels.visibleAttr,
        pressed: allLabels.allLabelsPressed,
      },
      labelsRestored: {
        visibleLabels: labelsRestored.visible,
        visibleAttr: labelsRestored.visibleAttr,
        pressed: labelsRestored.allLabelsPressed,
      },
      cameraStates,
      explode: {
        value: explodeValue,
        skipCountAfter: afterExplode ? afterExplode.skipCount : null,
        visibleLabelsAfter: afterExplode ? afterExplode.visible : null,
      },
      screenshots: [shot2d, shot3d],
    },
    errors: errorLogs,
  }, null, 2));
  console.log('PASS:', passed);
  console.log('ERRORS:', errorLogs.length ? errorLogs.join('\n') : 'none');

  await browser.close();
  if (!passed) process.exitCode = 1;
} catch (error) {
  console.error('POLISH PROBE FAILED:', error.message);
  console.error('LOGS:', logs.join('\n'));
  await browser.close();
  process.exit(1);
}
