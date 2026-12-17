/* Step 2 教学场景预设图库探针：在真实 Edge 中验证默认场景、菜单交互、三图切换与 1280×800 顶栏布局。
   用法：先运行 npm run dev，再执行 node tools/probe-samples.mjs [url] */
import puppeteer from 'puppeteer-core';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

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

async function waitFor(fn, label, timeout = 120000, interval = 200) {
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

const readState = () => page.evaluate(() => {
  const app = document.querySelector('.app');
  const statusPill = document.querySelector('.topbar-right .pill:last-child');
  const imagePill = document.querySelector('.topbar-image');
  const cards = [...document.querySelectorAll('.sample-menu [data-sample-id]')];
  return {
    activeSample: app ? app.getAttribute('data-active-sample') : null,
    imageName: imagePill ? imagePill.getAttribute('data-image-name') : null,
    status: statusPill ? statusPill.textContent.trim() : '',
    phase: statusPill ? statusPill.getAttribute('data-status-phase') : null,
    tensors: statusPill ? Number(statusPill.getAttribute('data-tensor-count') || 0) : 0,
    detCount: document.querySelectorAll('.det-row').length,
    hasTracePanel: !!document.querySelector('[data-trace-panel]'),
    hasSelectedDet: !!document.querySelector('.det-row.is-selected'),
    menuOpen: !!document.querySelector('.sample-menu'),
    activeCard: cards.find((card) => card.classList.contains('is-active'))?.getAttribute('data-sample-id') || null,
    cardCount: cards.length,
    errorText: document.querySelector('.errbar')?.textContent.trim() || '',
    replayOn: !!document.querySelector('.rp-play.is-on'),
    headBanner: !!document.querySelector('.banner.head'),
  };
});

async function openMenu() {
  const alreadyOpen = await page.evaluate(() => !!document.querySelector('.sample-menu'));
  if (!alreadyOpen) {
    await page.click('[data-tour="sample-picker"]');
    await waitFor(() => page.evaluate(() => !!document.querySelector('.sample-menu')), 'sample menu open', 5000);
  }
  return waitFor(async () => {
    const info = await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.sample-menu [data-sample-id]')];
      const trigger = document.querySelector('[data-tour="sample-picker"]');
      return {
        count: cards.length,
        expanded: trigger ? trigger.getAttribute('aria-expanded') === 'true' : false,
        loaded: cards.length === 3 && cards.every((card) => {
          const img = card.querySelector('img');
          return img && img.complete && img.naturalWidth > 0;
        }),
      };
    });
    return info.count === 3 && info.expanded && info.loaded ? info : false;
  }, 'sample menu cards and thumbnails', 15000);
}

async function pickSample(id) {
  await openMenu();
  const activeInMenu = await page.evaluate(() => (
    document.querySelector('.sample-menu .sample-card.is-active')?.getAttribute('data-sample-id') || null
  ));
  await page.click(`.sample-menu [data-sample-id="${id}"]`);
  await waitFor(
    () => page.evaluate(() => !document.querySelector('.sample-menu')),
    `menu closes after picking ${id}`,
    5000,
  );
  const state = await waitFor(async () => {
    const next = await readState();
    return next.activeSample === id
      && next.imageName === `${id}.jpg（示例）`
      && next.phase === 'done'
      && next.tensors === 25
      && next.detCount > 0
      && !next.hasTracePanel
      && !next.hasSelectedDet
      && !next.errorText
      ? next
      : false;
  }, `${id} forward ready`, 120000);
  return { activeInMenu, state };
}

try {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const expectedCounts = { street: 2, bus: 5, zidane: 3 };

  const initial = await waitFor(async () => {
    const state = await readState();
    return state.activeSample === 'street'
      && state.imageName === 'street.jpg（示例）'
      && state.phase === 'done'
      && state.tensors === 25
      && state.detCount > 0
      && !state.errorText
      ? state
      : false;
  }, 'initial street forward', 150000);

  await openMenu();
  const menuInfo = await page.evaluate(() => {
    const trigger = document.querySelector('[data-tour="sample-picker"]');
    const menu = document.querySelector('.sample-menu');
    const footer = document.querySelector('.sample-foot');
    const cards = [...document.querySelectorAll('.sample-menu [data-sample-id]')];
    const busCard = cards.find((card) => card.getAttribute('data-sample-id') === 'bus');
    let menuOnTop = false;
    if (menu && busCard) {
      const rect = busCard.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      menuOnTop = !!hit && menu.contains(hit);
    }
    return {
      ariaExpanded: trigger ? trigger.getAttribute('aria-expanded') : null,
      footer: footer ? footer.textContent.trim() : '',
      menuOnTop,
      menuZIndex: menu ? getComputedStyle(menu).zIndex : null,
      cards: cards.map((card) => {
        const img = card.querySelector('img');
        return {
          id: card.getAttribute('data-sample-id'),
          title: card.querySelector('.sample-title-row b')?.textContent.trim() || '',
          tag: card.querySelector('.sample-tag')?.textContent.trim() || '',
          desc: card.querySelector('.sample-desc')?.textContent.trim() || '',
          focus: card.querySelector('.sample-focus')?.textContent.trim() || '',
          active: card.classList.contains('is-active'),
          checked: card.getAttribute('aria-checked') === 'true',
          imgLoaded: !!img && img.complete && img.naturalWidth > 0,
          naturalWidth: img ? img.naturalWidth : 0,
          naturalHeight: img ? img.naturalHeight : 0,
        };
      }),
    };
  });

  await page.keyboard.press('Escape');
  const escClosed = await waitFor(async () => {
    const state = await page.evaluate(() => ({
      open: !!document.querySelector('.sample-menu'),
      expanded: document.querySelector('[data-tour="sample-picker"]')?.getAttribute('aria-expanded'),
    }));
    return !state.open && state.expanded === 'false' ? state : false;
  }, 'menu closes on Escape', 5000);

  await openMenu();
  await page.click('.brand h1');
  const outsideClosed = await waitFor(async () => {
    const state = await page.evaluate(() => ({
      open: !!document.querySelector('.sample-menu'),
      expanded: document.querySelector('[data-tour="sample-picker"]')?.getAttribute('aria-expanded'),
    }));
    return !state.open && state.expanded === 'false' ? state : false;
  }, 'menu closes on outside click', 5000);

  /* 先在 street 上选中一个检测框，制造因果回溯，再验证切换场景会清掉旧回溯 */
  await page.click('.det-row');
  const traceBeforeSwitch = await waitFor(async () => {
    const state = await readState();
    return state.hasTracePanel && state.hasSelectedDet && await page.evaluate(() => !!document.querySelector('.so'))
      ? state
      : false;
  }, 'causal trace active on street', 8000);
  await page.keyboard.press('Escape');
  await waitFor(() => page.evaluate(() => !document.querySelector('.so')), 'structure overlay closed', 5000);
  const traceAfterOverlayClose = await readState();

  await page.click('.rp-play');
  await waitFor(() => page.evaluate(() => !!document.querySelector('.rp-play.is-on')), 'replay playing', 5000);

  const busPick = await pickSample('bus');
  const busState = busPick.state;

  const zidanePick = await pickSample('zidane');
  const zidaneState = zidanePick.state;

  const streetPick = await pickSample('street');
  const streetState = streetPick.state;

  await openMenu();
  const finalActiveCard = await page.evaluate(() => (
    document.querySelector('.sample-menu .sample-card.is-active')?.getAttribute('data-sample-id') || null
  ));
  await page.keyboard.press('Escape');
  await waitFor(() => page.evaluate(() => !document.querySelector('.sample-menu')), 'final menu close', 5000);

  const fileInput = await page.$('input[type="file"]');
  await fileInput.uploadFile(resolve('public/samples/bus.jpg'));
  const customState = await waitFor(async () => {
    const next = await readState();
    return next.activeSample === 'custom'
      && next.imageName === 'bus.jpg'
      && next.phase === 'done'
      && next.tensors === 25
      && next.detCount === expectedCounts.bus
      && !next.hasTracePanel
      && !next.hasSelectedDet
      && !next.replayOn
      ? next
      : false;
  }, 'custom upload ready', 120000);
  const restorePick = await pickSample('street');

  const layout = await page.evaluate(() => {
    const topbar = document.querySelector('.topbar');
    const mid = document.querySelector('.topbar-mid');
    const right = document.querySelector('.topbar-right');
    const rect = topbar.getBoundingClientRect();
    return {
      viewport: { width: window.innerWidth, height: window.innerHeight },
      topbar: {
        scrollWidth: topbar.scrollWidth,
        clientWidth: topbar.clientWidth,
        height: Math.round(rect.height),
      },
      mid: { scrollWidth: mid.scrollWidth, clientWidth: mid.clientWidth },
      right: { scrollWidth: right.scrollWidth, clientWidth: right.clientWidth },
    };
  });

  const cardsById = Object.fromEntries(menuInfo.cards.map((card) => [card.id, card]));
  const checks = {
    initialStreet: initial.activeSample === 'street'
      && initial.imageName === 'street.jpg（示例）'
      && initial.tensors === 25
      && initial.detCount === expectedCounts.street,
    menuThreeCards: menuInfo.cards.length === 3
      && ['street', 'bus', 'zidane'].every((id) => !!cardsById[id]),
    thumbnailsLoaded: menuInfo.cards.length === 3
      && menuInfo.cards.every((card) => card.imgLoaded && card.naturalWidth > 0),
    menuFooter: menuInfo.footer.includes('也支持点击「选择图片」或直接把本地图片拖进页面。'),
    menuAriaExpanded: menuInfo.ariaExpanded === 'true',
    menuOnTop: menuInfo.menuOnTop,
    escClosesMenu: !!escClosed,
    outsideClickClosesMenu: !!outsideClosed,
    traceCreated: traceBeforeSwitch.hasTracePanel && traceBeforeSwitch.hasSelectedDet,
    traceKeptAfterOverlayClose: traceAfterOverlayClose.hasTracePanel && traceAfterOverlayClose.hasSelectedDet,
    busActiveHighlight: busPick.activeInMenu === 'street',
    busSwitch: busState.activeSample === 'bus'
      && busState.imageName === 'bus.jpg（示例）'
      && busState.tensors === 25
      && busState.detCount === expectedCounts.bus
      && !busState.hasTracePanel
      && !busState.hasSelectedDet,
    zidaneActiveHighlight: zidanePick.activeInMenu === 'bus',
    zidaneSwitch: zidaneState.activeSample === 'zidane'
      && zidaneState.imageName === 'zidane.jpg（示例）'
      && zidaneState.tensors === 25
      && zidaneState.detCount === expectedCounts.zidane
      && !zidaneState.hasTracePanel
      && !zidaneState.hasSelectedDet,
    streetActiveHighlight: streetPick.activeInMenu === 'zidane',
    streetSwitch: streetState.activeSample === 'street'
      && streetState.imageName === 'street.jpg（示例）'
      && streetState.tensors === 25
      && streetState.detCount === expectedCounts.street
      && !streetState.hasTracePanel
      && !streetState.hasSelectedDet,
    replayStopsOnSwitch: !busState.replayOn && !busState.headBanner,
    customUpload: customState.activeSample === 'custom'
      && customState.imageName === 'bus.jpg'
      && customState.detCount === expectedCounts.bus,
    restoreStreetAfterCustom: restorePick.state.activeSample === 'street'
      && restorePick.state.imageName === 'street.jpg（示例）',
    finalActiveCard: finalActiveCard === 'street',
    viewport1280: layout.viewport.width === 1280 && layout.viewport.height === 800,
    topbarNoOverflow: layout.topbar.scrollWidth <= layout.topbar.clientWidth,
    topbarSingleRow: layout.topbar.height <= 64,
  };

  const result = {
    initial,
    menu: menuInfo,
    escClosed,
    outsideClosed,
    traceBeforeSwitch,
    traceAfterOverlayClose,
    transitions: {
      bus: { activeBefore: busPick.activeInMenu, ...busState },
      zidane: { activeBefore: zidanePick.activeInMenu, ...zidaneState },
      street: { activeBefore: streetPick.activeInMenu, ...streetState },
    },
    finalActiveCard,
    customUpload: customState,
    restoreAfterCustom: restorePick.state,
    layout,
  };

  const errorLogs = logs.filter((line) => /^\[(error|pageerror|reqfail|http [45])/.test(line));
  const passed = Object.values(checks).every(Boolean) && errorLogs.length === 0;

  console.log('SAMPLE PROBE:', JSON.stringify({ checks, result, errors: errorLogs }, null, 2));
  console.log('PASS:', passed);
  console.log('ERRORS:', errorLogs.length ? errorLogs.join('\n') : 'none');

  await browser.close();
  if (!passed) process.exitCode = 1;
} catch (error) {
  console.error('SAMPLE PROBE FAILED:', error.message);
  console.error('LOGS:', logs.join('\n'));
  await browser.close();
  process.exit(1);
}
