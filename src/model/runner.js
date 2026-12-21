/* 真正跑推理的执行器：既能在 Web Worker 里跑，也能在主线程兜底。
   负责：加载 onnxruntime-web -> 指定本地 wasm 路径 -> 建 session -> 串行跑前向。
   默认返回全部输出；传入 fetches 时只拷贝并返回指定输出。 */
import * as ort from 'onnxruntime-web';

let session = null;
let inputName = null;
let outputNames = [];
let threadsUsed = 1;
let loading = null;
let disposing = null;
let inferenceQueue = Promise.resolve();

async function createSession(opts, threads) {
  ort.env.logLevel = 'error';
  ort.env.wasm.wasmPaths = opts.wasmPaths;
  ort.env.wasm.numThreads = threads;
  const s = await ort.InferenceSession.create(opts.modelUrl, {
    executionProviders: ['wasm'],
    graphOptimizationLevel: 'all',
  });
  return s;
}

function info() {
  return { inputName, outputNames: outputNames.slice(), threads: threadsUsed };
}

export function runnerInfo() {
  return session ? info() : null;
}

export async function initRunner(opts) {
  if (disposing) {
    try { await disposing; } catch (err) { /* noop */ }
  }
  if (session) return info();
  if (loading) return loading;
  const load = (async () => {
    const wanted = Math.max(1, Math.min(4, Math.floor(opts.numThreads || 1)));
    try {
      session = await createSession(opts, wanted);
      threadsUsed = wanted;
    } catch (err) {
      // 多线程 / SharedArrayBuffer 不可用时退回单线程
      session = await createSession(opts, 1);
      threadsUsed = 1;
    }
    inputName = session.inputNames[0];
    outputNames = session.outputNames.slice();
    return info();
  })();
  loading = load;
  try {
    return await load;
  } finally {
    if (loading === load) loading = null;
  }
}

/** 在串行队列里释放旧 ORT 会话并清空状态，避免与正在执行的 session.run 冲突。 */
export async function disposeRunner() {
  if (disposing) return disposing;
  const loadAtCall = loading;
  const task = enqueueInference(async () => {
    if (loadAtCall) {
      try { await loadAtCall; } catch (err) { /* 初始化失败时同样清理 */ }
    }
    const old = session;
    session = null;
    inputName = null;
    outputNames = [];
    threadsUsed = 1;
    loading = null;
    if (old && typeof old.release === 'function') {
      try { await old.release(); } catch (err) {
        console.warn('[runner] 释放旧 ONNX 会话失败：', err && err.message ? err.message : err);
      }
    }
  });
  disposing = task.finally(() => { disposing = null; });
  return disposing;
}

function resolveTargetNames(fetches) {
  if (fetches == null) return outputNames.slice();
  if (!Array.isArray(fetches)) throw new TypeError('fetches 必须是输出名称数组');
  if (fetches.length === 0) return outputNames.slice();
  for (const name of fetches) {
    if (typeof name !== 'string' || name.length === 0) {
      throw new TypeError('fetches 中的每一项都必须是非空字符串');
    }
  }

  const unknown = [...new Set(fetches.filter((name) => !outputNames.includes(name)))];
  if (unknown.length > 0) {
    throw new Error(`未知的输出张量：${unknown.join(', ')}`);
  }
  return [...new Set(fetches)];
}

function enqueueInference(task) {
  const pending = inferenceQueue.then(task, task);
  inferenceQueue = pending.then(() => undefined, () => undefined);
  return pending;
}

function copyTensorData(src) {
  if (src instanceof Float32Array) return src.slice();
  const isBigInt64 = typeof BigInt64Array !== 'undefined' && src instanceof BigInt64Array;
  const isBigUint64 = typeof BigUint64Array !== 'undefined' && src instanceof BigUint64Array;
  if (isBigInt64 || isBigUint64) return Int32Array.from(src, Number);
  return Float32Array.from(src);
}

export async function runInference(data, dims, fetches) {
  const activeSession = session;
  if (!activeSession) throw new Error('推理后端尚未初始化');
  const activeInputName = inputName;
  const targetNames = resolveTargetNames(fetches);

  return enqueueInference(async () => {
    if (session !== activeSession) throw new Error('推理会话已释放或切换');
    const feeds = {};
    feeds[activeInputName] = new ort.Tensor('float32', data, dims);
    const raw = await activeSession.run(feeds, targetNames);
    const payload = {};
    for (const name of targetNames) {
      const t = raw[name];
      if (!t) throw new Error(`推理结果缺少输出张量：${name}`);
      const src = t.data;
      const copy = copyTensorData(src);
      payload[name] = { dims: Array.from(t.dims), data: copy };
    }
    return payload;
  });
}
