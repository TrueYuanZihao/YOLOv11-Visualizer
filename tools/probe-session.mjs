/* Step 1 推理通道探针：在真实浏览器页面中验证按需 fetches、串行队列与 AbortSignal。
   用法：先运行 npm run dev，再执行 node tools/probe-session.mjs [url] */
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

await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });

for (let attempt = 0; attempt < 90; attempt += 1) {
  const status = await page.evaluate(() => {
    const pill = document.querySelector('.topbar-right .pill:last-child');
    return pill ? pill.textContent : '';
  });
  if (/前向完成/.test(status)) break;
  if (attempt === 89) throw new Error(`主界面前向未完成：${status}`);
  await new Promise((resolve) => setTimeout(resolve, 1000));
}

const result = await page.evaluate(async () => {
  const sessionMod = await import('/src/model/session.js');
  const layersMod = await import('/src/model/layers.js');
  const preprocessMod = await import('/src/model/preprocess.js');

  const unhandled = [];
  const onUnhandled = (event) => {
    unhandled.push(String(event.reason?.message || event.reason));
    event.preventDefault();
  };
  window.addEventListener('unhandledrejection', onUnhandled);

  const opts = {
    modelUrl: layersMod.MODEL_URL(),
    wasmPaths: layersMod.ORT_WASM_BASE(),
    numThreads: Math.min(4, navigator.hardwareConcurrency || 1),
  };
  const sess = await sessionMod.createSession(opts);

  const layerData = await layersMod.loadLayers();
  const image = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('示例图加载失败'));
    img.src = layersMod.SAMPLE_URL();
  });
  const pre = preprocessMod.toNCHW(preprocessMod.letterbox(image, layerData.meta.imgsz).canvas);
  const data = pre.data;
  const dims = pre.dims;
  const clone = () => data.slice();

  const captureError = async (promise) => {
    try {
      await promise;
      return { resolved: true, name: '', message: '', error: null };
    } catch (error) {
      return {
        resolved: false,
        name: error?.name || '',
        message: error?.message || String(error),
        error,
      };
    }
  };
  const publicError = (value) => ({
    resolved: value.resolved,
    name: value.name,
    message: value.message,
  });

  const diff = (a, b) => {
    if (!a || !b || a.length !== b.length) return Number.POSITIVE_INFINITY;
    let max = 0;
    for (let i = 0; i < a.length; i += 1) {
      const d = Math.abs(a[i] - b[i]);
      if (d > max) max = d;
      if (Number.isNaN(d)) return Number.NaN;
    }
    return max;
  };

  const full = await sess.run(clone(), dims);
  const emptyFetch = await sess.run(clone(), dims, { fetches: [] });
  const fetched = await sess.run(clone(), dims, { fetches: ['output0'] });
  const fetchedKeys = Object.keys(fetched);
  const fetchedDims = fetched.output0 ? Array.from(fetched.output0.dims) : [];
  const fetchedDiff = fetched.output0 && full.output0
    ? diff(fetched.output0.data, full.output0.data)
    : Number.POSITIVE_INFINITY;

  const concurrentStarted = performance.now();
  const concurrentResults = await Promise.all([
    sess.run(clone(), dims, { fetches: ['output0'] }),
    sess.run(clone(), dims, { fetches: ['output0'] }),
  ]);
  const concurrentMs = Math.round(performance.now() - concurrentStarted);

  const queuedAbort = new AbortController();
  let firstSettled = false;
  const firstPromise = sess.run(clone(), dims, { fetches: ['output0'] })
    .finally(() => { firstSettled = true; });
  const queuedPromise = sess.run(clone(), dims, {
    fetches: ['output0'],
    signal: queuedAbort.signal,
  });
  queuedAbort.abort();
  const workerQueuedAbort = await captureError(queuedPromise);
  const workerQueuedWasPending = !firstSettled;
  const workerAfterAbortPromise = sess.run(clone(), dims, { fetches: ['output0'] });
  await firstPromise;
  const workerAfterAbort = await workerAfterAbortPromise;

  const runningAbort = new AbortController();
  const runningPromise = sess.run(clone(), dims, {
    fetches: ['output0'],
    signal: runningAbort.signal,
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  runningAbort.abort();
  const workerRunningAbort = await captureError(runningPromise);
  const workerAfterRunningAbort = await sess.run(clone(), dims, { fetches: ['output0'] });

  const preAborted = new AbortController();
  preAborted.abort();
  const workerPreAbort = await captureError(sess.run(clone(), dims, {
    fetches: ['output0'],
    signal: preAborted.signal,
  }));

  const workerInvalid = await captureError(sess.run(clone(), dims, { fetches: ['not_exist'] }));
  const workerQueuedIsAbort = sessionMod.isAbortError(workerQueuedAbort.error);

  const main = await sessionMod.MainThreadSession.create(opts);
  const mainFetched = await main.run(clone(), dims, { fetches: ['output0'] });
  const mainFetchDiff = mainFetched.output0 && full.output0
    ? diff(mainFetched.output0.data, full.output0.data)
    : Number.POSITIVE_INFINITY;
  const [mainConcurrentA, mainConcurrentB] = await Promise.all([
    main.run(clone(), dims, { fetches: ['output0'] }),
    main.run(clone(), dims, { fetches: ['output0'] }),
  ]);

  const mainAbort = new AbortController();
  let mainFirstSettled = false;
  const mainFirst = main.run(clone(), dims, { fetches: ['output0'] })
    .finally(() => { mainFirstSettled = true; });
  const mainQueued = main.run(clone(), dims, {
    fetches: ['output0'],
    signal: mainAbort.signal,
  });
  mainAbort.abort();
  const mainQueuedAbort = await captureError(mainQueued);
  const mainQueuedWasPending = !mainFirstSettled;
  const mainAfterAbortPromise = main.run(clone(), dims, { fetches: ['output0'] });
  await mainFirst;
  const mainAfterAbort = await mainAfterAbortPromise;
  const mainInvalid = await captureError(main.run(clone(), dims, { fetches: ['not_exist'] }));

  await new Promise((resolve) => setTimeout(resolve, 50));
  window.removeEventListener('unhandledrejection', onUnhandled);

  return {
    fullCount: Object.keys(full).length,
    emptyFetchCount: Object.keys(emptyFetch).length,
    fetched: {
      keys: fetchedKeys,
      dims: fetchedDims,
      maxAbsDiff: fetchedDiff,
    },
    concurrent: {
      worker: concurrentResults.every((item) => item.output0 && item.output0.data.length === 84 * 2100),
      workerMs: concurrentMs,
      mainThread: [mainConcurrentA, mainConcurrentB].every((item) => item.output0 && item.output0.data.length === 84 * 2100),
    },
    abort: {
      workerQueuedWasPending,
      workerQueued: publicError(workerQueuedAbort),
      workerAfterQueued: !!workerAfterAbort.output0,
      workerRunning: publicError(workerRunningAbort),
      workerAfterRunning: !!workerAfterRunningAbort.output0,
      workerPreAbort: publicError(workerPreAbort),
      mainQueuedWasPending,
      mainQueued: publicError(mainQueuedAbort),
      mainAfterQueued: !!mainAfterAbort.output0,
      isAbortError: workerQueuedIsAbort,
    },
    invalid: {
      worker: publicError(workerInvalid),
      mainThread: publicError(mainInvalid),
    },
    mainThreadFetch: {
      keys: Object.keys(mainFetched),
      dims: Array.from(mainFetched.output0?.dims || []),
      maxAbsDiff: mainFetchDiff,
    },
    unhandled,
  };
});

const queuedErrors = [
  result.abort.workerQueued,
  result.abort.workerRunning,
  result.abort.workerPreAbort,
  result.abort.mainQueued,
];
const checks = {
  full25: result.fullCount === 26,
  emptyFetchesAll: result.emptyFetchCount === 26,
  fetchOnlyOutput0: result.fetched.keys.length === 1 && result.fetched.keys[0] === 'output0',
  fetchDims: JSON.stringify(result.fetched.dims) === JSON.stringify([1, 84, 2100]),
  fetchMaxAbsDiffZero: result.fetched.maxAbsDiff === 0,
  concurrentSerial: result.concurrent.worker && result.concurrent.mainThread,
  abortErrors: queuedErrors.every((error) => !error.resolved && error.name === 'AbortError'),
  abortWasQueued: result.abort.workerQueuedWasPending && result.abort.mainQueuedWasPending,
  abortRecovery: result.abort.workerAfterQueued && result.abort.workerAfterRunning && result.abort.mainAfterQueued,
  isAbortHelper: result.abort.isAbortError,
  invalidWorkerError: !result.invalid.worker.resolved && /not_exist/.test(result.invalid.worker.message),
  invalidMainError: !result.invalid.mainThread.resolved && /not_exist/.test(result.invalid.mainThread.message),
  mainThreadFetch: result.mainThreadFetch.keys.length === 1
    && JSON.stringify(result.mainThreadFetch.dims) === JSON.stringify([1, 84, 2100]),
  noUnhandled: result.unhandled.length === 0,
};

const errorLogs = logs.filter((line) => /^\[(error|pageerror|reqfail|http [45])/.test(line));
const passed = Object.values(checks).every(Boolean) && errorLogs.length === 0;

console.log('SESSION PROBE:', JSON.stringify({ checks, result, errors: errorLogs }, null, 2));
console.log('PASS:', passed);
console.log('ERRORS:', errorLogs.length ? errorLogs.join('\n') : 'none');

await browser.close();
if (!passed) process.exitCode = 1;
