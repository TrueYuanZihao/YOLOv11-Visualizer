/* Step 5 全链路探针：验证 13 步新手引导、第 11 步反事实实验台联动，
   以及导览结束后从 person 检测框经因果回溯直达遮挡敏感度实验。
   用法：先运行 npm run dev，再执行 node tools/probe-causal-tour.mjs [url] [shotsdir] */
import puppeteer from 'puppeteer-core';
import { existsSync, mkdirSync } from 'node:fs';

const outDir = process.argv[3] || 'shots';
mkdirSync(outDir, { recursive: true });
const exe = ['C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => existsSync(p));
if (!exe) {
  console.error('Edge not found');
  process.exit(1);
}

const browser = await puppeteer.launch({
  executablePath: exe,
  headless: true,
  args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
  defaultViewport: { width: 1760, height: 1020 },
});
const page = await browser.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push('[pageerror] ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') errs.push('[console] ' + m.text()); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = {};

function expect(name, cond, detail) {
  checks[name] = !!cond;
  if (!cond) {
    throw new Error('断言失败：' + name + (detail === undefined ? '' : ' :: ' + JSON.stringify(detail)));
  }
}

const waitFor = async (fn, label, timeout = 15000) => {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    if (await page.evaluate(fn)) return;
    await sleep(120);
  }
  throw new Error('等待超时：' + label);
};

const waitForValue = async (fn, label, timeout = 15000, interval = 100) => {
  const t0 = Date.now();
  let last = null;
  while (Date.now() - t0 < timeout) {
    try {
      last = await page.evaluate(fn);
      if (last) return last;
    } catch (error) {
      last = error.message;
    }
    await sleep(interval);
  }
  throw new Error('等待超时：' + label + '; last=' + JSON.stringify(last));
};

const clickSelector = async (sel) => {
  await page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) throw new Error('未找到 ' + s);
    el.click();
  }, sel);
};

const clickText = async (selector, text) => {
  const ok = await page.evaluate(({ selector, text }) => {
    const el = [...document.querySelectorAll(selector)].find((x) => x.textContent.includes(text));
    if (!el) return false;
    el.click();
    return true;
  }, { selector, text });
  if (!ok) throw new Error('未找到文本按钮：' + text);
};

const progress = () => page.$eval('.tour-progress', (e) => e.textContent.trim());
const nextEnabled = () => page.$eval('.tour-next', (e) => !e.disabled);
const clickNext = async () => {
  if (!(await nextEnabled())) throw new Error('下一步仍被禁用');
  await clickSelector('.tour-next');
  await sleep(180);
};

try {
  await page.goto(process.argv[2] || 'http://localhost:5173/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitFor(
    () => document.querySelector('.topbar-right .pill:last-child')?.textContent.includes('前向完成'),
    '前向完成',
    60000,
  );

  /* ---------- 1..13 步新手引导 ---------- */
  await clickSelector('.guide-btn');
  await waitFor(() => !!document.querySelector('.tour-card'), '引导打开');
  expect('guideStartsAt1Of13', (await progress()) === '1 / 13', await progress());

  // 1 → 2
  await clickNext();
  const topbarStep = await waitForValue(() => {
    const p = document.querySelector('.tour-progress')?.textContent.trim();
    if (p !== '2 / 13') return null;
    const body = document.querySelector('.tour-body')?.textContent || '';
    if (!body.includes('教学场景') || !body.includes('反事实实验')) return null;
    return { progress: p, body };
  }, '第 2 步顶栏文案');
  expect(
    'step2DescribesSamplesAndOverlays',
    ['选择图片', '教学场景', '检测头解剖', '反事实实验', '层间关系', '网络结构图'].every((t) => topbarStep.body.includes(t)),
    topbarStep.body,
  );

  // 2 → 3
  await clickNext();
  expect('step3Pipeline', (await progress()) === '3 / 13', await progress());
  await clickSelector('[data-tour-layer="m12"]');
  await waitFor(() => !document.querySelector('.tour-next')?.disabled, 'm12 点击验收');
  await clickNext();

  // 4：热力图 pointermove
  await page.evaluate(() => {
    const el = document.querySelector('[data-tour="feature-canvas"]');
    if (!el) throw new Error('缺少 feature-canvas');
    el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: 420, clientY: 420 }));
  });
  await waitFor(() => !document.querySelector('.tour-next')?.disabled, '热力图交互验收');
  await clickNext();

  // 5：修改配色
  await page.evaluate(() => {
    const el = document.querySelector('[data-tour="colormap"]');
    if (!el) throw new Error('缺少 colormap');
    el.value = 'turbo';
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await waitFor(() => !document.querySelector('.tour-next')?.disabled, '配色修改验收');
  await clickNext();

  // 6：3D 金字塔
  await clickText('.tab', '3D 特征金字塔');
  await waitFor(() => !document.querySelector('.tour-next')?.disabled, '3D 切换验收');
  await clickNext();

  // 7：结构图
  await clickSelector('[data-tour="structure-open"]');
  await waitFor(() => !!document.querySelector('.so'), '结构图打开');
  await waitFor(() => !document.querySelector('.tour-next')?.disabled, '结构图步骤验收');
  await clickNext();

  // 8：层间关系
  await clickSelector('[data-tour="relations-open"]');
  await waitFor(() => !!document.querySelector('.lr'), '层间关系打开');
  await waitFor(() => !document.querySelector('.tour-next')?.disabled, '层间关系步骤验收');
  await clickNext();

  // 9：检测头解剖
  await clickSelector('[data-tour="head-open"]');
  await waitFor(() => !!document.querySelector('.dh'), '检测头解剖打开');
  await waitFor(() => !document.querySelector('.tour-next')?.disabled, '检测头步骤验收');
  await clickNext();

  // 10：因果回溯
  expect('step10Causal', (await progress()) === '10 / 13', await progress());
  await page.screenshot({ path: outDir + '/causal-tour-step10.png' });
  await clickSelector('.det-row');
  await waitFor(() => !!document.querySelector('.so'), '点击检测框后结构图打开');
  await waitFor(() => document.querySelectorAll('.gv-node.is-trace-head').length === 3, '三路头节点高亮');
  const trace = await page.evaluate(() => ({
    heads: [...document.querySelectorAll('.gv-node.is-trace-head .gv-id')].map((e) => e.textContent.trim()),
    edges: document.querySelectorAll('.gv-edge.is-trace').length,
    source: document.querySelector('.gv-node.is-trace-source .gv-id')?.textContent.trim() || null,
    progress: document.querySelector('.tour-progress')?.textContent.trim(),
    nextEnabled: !document.querySelector('.tour-next')?.disabled,
    cardHasScale: document.querySelector('.tour-body')?.textContent.includes('P3/P4/P5'),
  }));
  expect('traceHeadsM16M19M22', ['m16', 'm19', 'm22'].every((id) => trace.heads.includes(id)), trace);
  expect('traceSourceAndEdges', !!trace.source && trace.edges >= 1, trace);
  expect('traceStepCardReady', trace.progress === '10 / 13' && trace.nextEnabled && trace.cardHasScale, trace);
  await page.screenshot({ path: outDir + '/causal-tour-trace.png' });

  // 离开第 10 步：清理结构图与回溯状态，进入第 11 步反事实
  await clickNext();
  const cleaned = await waitForValue(() => {
    const p = document.querySelector('.tour-progress')?.textContent.trim();
    if (p !== '11 / 13') return null;
    return {
      progress: p,
      structureClosed: !document.querySelector('.so'),
      traceGone: document.querySelectorAll('.gv-node.is-trace-head').length === 0,
      tracePanelGone: !document.querySelector('[data-trace-panel]'),
      openBtnVisible: !!document.querySelector('[data-tour="counterfactual-open"]'),
      nextDisabled: !!document.querySelector('.tour-next')?.disabled,
      body: document.querySelector('.tour-body')?.textContent || '',
    };
  }, '离开第 10 步进入反事实步骤');
  expect('leavingStep10CleansTrace', cleaned.structureClosed && cleaned.traceGone && cleaned.tracePanelGone, cleaned);
  expect('step11CounterfactualWaitsForOpen', cleaned.openBtnVisible && cleaned.nextDisabled && cleaned.body.includes('反事实实验'), cleaned);

  // 第 11 步：点击顶栏「反事实实验」，任务卡切到观察模式
  await clickSelector('[data-tour="counterfactual-open"]');
  const cfStepOpen = await waitForValue(() => {
    const card = document.querySelector('.tour-card');
    const cf = document.querySelector('.cf');
    if (!card || !cf) return null;
    const p = document.querySelector('.tour-progress')?.textContent.trim();
    const next = document.querySelector('.tour-next');
    const body = document.querySelector('.tour-body')?.textContent || '';
    const action = document.querySelector('.tour-action')?.textContent || '';
    const spot = document.querySelector('.tour-spot')?.getBoundingClientRect();
    const center = document.querySelector('.cf-center')?.getBoundingClientRect();
    const spotOnCenter = !!spot && !!center
      && spot.left < center.right && spot.right > center.left
      && spot.top < center.bottom && spot.bottom > center.top;
    const r = card.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const cardOnTop = !!(hit && hit.closest && hit.closest('.tour-card'));
    if (p !== '11 / 13' || !next || next.disabled) return null;
    if (!body.includes('手绘反事实沙盒') || !body.includes('遮挡敏感度')) return null;
    if (!spotOnCenter || !cardOnTop) return null;
    return {
      progress: p,
      cfOpen: true,
      nextEnabled: !next.disabled,
      bodyText: body,
      actionText: action,
      spotOnCenter,
      cardOnTop,
      layerZ: Number(getComputedStyle(document.querySelector('.tour-layer')).zIndex),
      cfZ: Number(getComputedStyle(cf).zIndex),
    };
  }, '第 11 步反事实实验台观察模式', 15000);
  expect(
    'step11CardNotCoveredByLab',
    cfStepOpen.spotOnCenter && cfStepOpen.cardOnTop && cfStepOpen.layerZ > cfStepOpen.cfZ,
    cfStepOpen,
  );
  expect(
    'step11ExplainsBothModes',
    cfStepOpen.bodyText.includes('手绘反事实沙盒') && cfStepOpen.bodyText.includes('遮挡敏感度'),
    cfStepOpen.bodyText,
  );
  await page.screenshot({ path: outDir + '/causal-tour-step11-counterfactual.png' });

  // 点继续进入第 12 步：实验台必须干净关闭
  await clickNext();
  const step12 = await waitForValue(() => {
    const p = document.querySelector('.tour-progress')?.textContent.trim();
    if (p !== '12 / 13') return null;
    if (document.querySelector('[data-cf-root]')) return null;
    return {
      progress: p,
      cfClosed: !document.querySelector('.cf'),
      cfRootGone: !document.querySelector('[data-cf-root]'),
      structureClosed: !document.querySelector('.so'),
      replayTargetVisible: !!document.querySelector('[data-tour="replay-play"]'),
    };
  }, '第 12 步前向回放且实验台关闭', 10000);
  expect('step12CounterfactualClosedCleanly', step12.cfClosed && step12.cfRootGone && step12.structureClosed && step12.replayTargetVisible, step12);

  // 12：前向回放
  await clickSelector('[data-tour="replay-play"]');
  await waitFor(() => !document.querySelector('.tour-next')?.disabled, '回放启动验收');
  await clickNext();

  // 13：完成
  expect('step13Done', (await progress()) === '13 / 13', await progress());
  const finalBody = await page.$eval('.tour-body', (e) => e.textContent);
  expect('step13SummaryCoversNewModules', finalBody.includes('教学场景') && finalBody.includes('反事实实验'), finalBody);
  await clickNext();
  await waitFor(() => !document.querySelector('.tour-card'), '完成导览');
  const done = await page.evaluate(() => ({
    stored: localStorage.getItem('yolo11-guide-done') === '1',
    button: document.querySelector('.guide-btn')?.textContent.trim() || '',
    tourClosed: !document.querySelector('.tour-layer'),
  }));
  expect('guide13Finished', done.stored && done.tourClosed && done.button.includes('复习引导'), done);

  /* ---------- 导览结束后：person 因果回溯直达遮挡敏感度 ---------- */
  await waitFor(
    () => document.querySelector('.topbar-right .pill:last-child')?.getAttribute('data-status-phase') === 'done'
      && !document.querySelector('.tour-layer') && !document.querySelector('.cf'),
    '导览后主界面就绪',
  );

  const personBaseline = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.det-row')];
    const row = rows.find((r) => r.querySelector('.det-cls')?.textContent.trim() === 'person');
    if (!row) return null;
    const text = row.querySelector('.det-box')?.textContent || '';
    const m = text.match(/([-\d.]+),([-\d.]+)\s*→\s*([-\d.]+),([-\d.]+)/);
    return {
      box: m ? [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])] : null,
      score: row.querySelector('.det-score')?.textContent.trim() || '',
      rowCount: rows.length,
    };
  });
  expect('personBaselineAvailable', !!personBaseline && !!personBaseline.box && personBaseline.rowCount >= 2, personBaseline);

  await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.det-row')];
    const row = rows.find((r) => r.querySelector('.det-cls')?.textContent.trim() === 'person');
    if (!row) throw new Error('未找到 person 检测框');
    row.click();
  });

  const structureTrace = await waitForValue(() => {
    const so = document.querySelector('.so');
    if (!so) return null;
    const cls = so.querySelector('.trace-panel .trace-cls')?.textContent.trim() || '';
    const btn = so.querySelector('[data-trace-counterfactual]');
    const heads = [...so.querySelectorAll('.gv-node.is-trace-head .gv-id')].map((e) => e.textContent.trim());
    if (cls !== 'person' || !btn || heads.length !== 3) return null;
    return {
      soOpen: true,
      cls,
      heads,
      btnText: btn.textContent.trim(),
      counterfactualButtons: so.querySelectorAll('[data-trace-counterfactual]').length,
    };
  }, 'person 因果回溯卡与直达按钮', 15000);
  expect('structureTracePersonReady', structureTrace.cls === 'person'
    && ['m16', 'm19', 'm22'].every((id) => structureTrace.heads.includes(id))
    && structureTrace.counterfactualButtons === 1, structureTrace);

  await clickSelector('.so [data-trace-counterfactual]');
  const linked = await waitForValue(() => {
    const root = document.querySelector('[data-cf-root]');
    if (!root) return null;
    if (document.querySelector('.so')) return null;
    const mode = root.getAttribute('data-cf-active-mode');
    const active = document.querySelector('.cf-left .cf-target.is-on');
    const selectedTarget = active?.querySelector('span')?.textContent.trim() || '';
    if (mode !== 'occlusion' || selectedTarget !== 'person') return null;
    const rectText = root.getAttribute('data-cf-occ-target-rect') || '';
    return {
      cfOpen: true,
      soClosed: true,
      activeMode: mode,
      selectedTarget,
      selectedKey: active?.getAttribute('data-cf-target-key') || '',
      defaultTargetText: document.querySelector('.cf-left .cf-target span')?.textContent.trim() || '',
      targetCount: document.querySelectorAll('.cf-left .cf-target').length,
      targetRect: rectText.split(',').filter(Boolean).map(Number),
      truthNoteVisible: !!document.querySelector('[data-cf-occ-truth]'),
      error: document.querySelector('.cf-error')?.textContent.trim() || '',
    };
  }, '因果回溯直达遮挡实验台并锁定 person', 15000);
  const rectDiff = linked.targetRect.length === 4
    ? Math.max(...linked.targetRect.map((v, i) => Math.abs(v - personBaseline.box[i])))
    : null;
  expect('traceLinkOpensOcclusion', linked.cfOpen && linked.soClosed && linked.activeMode === 'occlusion', linked);
  expect(
    'traceLinkLocksPersonTarget',
    linked.selectedTarget === 'person' && linked.defaultTargetText === 'bicycle' && linked.targetCount >= 2,
    linked,
  );
  expect('traceLinkTargetMatchesPersonBox', rectDiff != null && rectDiff < 1.0, { rectDiff, linked, personBaseline });
  expect('traceLinkLabNoError', linked.error === '' && linked.truthNoteVisible, linked);
  await page.screenshot({ path: outDir + '/causal-tour-trace-occlusion.png' });

  await page.keyboard.press('Escape');
  const postClose = await waitForValue(() => {
    if (document.querySelector('[data-cf-root]')) return null;
    const pill = document.querySelector('.topbar-right .pill:last-child');
    return {
      cfClosed: true,
      phase: pill?.getAttribute('data-status-phase') || null,
      detCount: document.querySelectorAll('.det-row').length,
      errorText: document.querySelector('.errbar')?.textContent.trim() || '',
      bannerBtn: !!document.querySelector('[data-banner-counterfactual]'),
      traceBtn: !!document.querySelector('[data-trace-counterfactual]'),
    };
  }, '关闭遮挡实验台', 10000);
  expect('escClosesTraceLinkedLab', postClose.cfClosed && postClose.phase === 'done' && !postClose.errorText, postClose);
  expect('traceEntriesAvailable', postClose.bannerBtn && postClose.traceBtn, postClose);

  // 额外验证 Viewport 横幅「遮挡验证」入口也携带 person
  await clickSelector('[data-banner-counterfactual]');
  const bannerLinked = await waitForValue(() => {
    const root = document.querySelector('[data-cf-root]');
    if (!root) return null;
    const active = document.querySelector('.cf-left .cf-target.is-on');
    const selectedTarget = active?.querySelector('span')?.textContent.trim() || '';
    if (root.getAttribute('data-cf-active-mode') !== 'occlusion' || selectedTarget !== 'person') return null;
    return { cfOpen: true, activeMode: 'occlusion', selectedTarget };
  }, '横幅遮挡验证入口', 10000);
  expect('bannerLinkLocksPersonTarget', bannerLinked.selectedTarget === 'person', bannerLinked);
  await page.keyboard.press('Escape');
  await waitFor(() => !document.querySelector('[data-cf-root]'), '关闭横幅入口实验台', 5000);

  expect('consoleZeroErrors', errs.length === 0, errs);

  console.log('CAUSAL TOUR PROBE:', JSON.stringify({
    checks,
    topbarStep: { progress: topbarStep.progress, hasSamples: true, hasCounterfactual: true },
    trace,
    cleaned,
    cfStepOpen,
    step12,
    done,
    personBaseline,
    structureTrace,
    linked: { ...linked, rectDiff },
    postClose,
    bannerLinked,
    errors: errs,
  }, null, 2));
  console.log('PASS:', Object.values(checks).every(Boolean) && errs.length === 0);
  console.log('ERRORS:', errs.length ? errs.join('\n') : 'none');
} catch (error) {
  console.error('CAUSAL TOUR PROBE FAILED:', error.message);
  console.error('CHECKS:', JSON.stringify(checks, null, 2));
  console.error('ERRORS:', errs.length ? errs.join('\n') : 'none');
  process.exitCode = 1;
} finally {
  await browser.close();
}
