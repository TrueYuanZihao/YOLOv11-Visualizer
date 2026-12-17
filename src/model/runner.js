/* 真正跑推理的执行器：既能在 Web Worker 里跑，也能在主线程兜底。
   负责：加载 onnxruntime-web -> 指定本地 wasm 路径 -> 建 session -> 串行跑前向。
   默认返回全部输出；传入 fetches 时只拷贝并返回指定输出。 */
import * as ort from 'onnxruntime-web';

let session = null;
let inputName = null;
let outputNames = [];
let threadsUsed = 1;
let loading = null;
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
  if (session) return info();
  if (loading) return loading;
  loading = (async () => {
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
  return loading;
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

export async function runInference(data, dims, fetches) {
  if (!session) throw new Error('推理后端尚未初始化');
  const targetNames = resolveTargetNames(fetches);

  return enqueueInference(async () => {
    const feeds = {};
    feeds[inputName] = new ort.Tensor('float32', data, dims);
    const raw = await session.run(feeds, targetNames);
    const payload = {};
    for (const name of targetNames) {
      const t = raw[name];
      if (!t) throw new Error(`推理结果缺少输出张量：${name}`);
      const src = t.data;
      const copy = src instanceof Float32Array ? src.slice() : Float32Array.from(src);
      payload[name] = { dims: Array.from(t.dims), data: copy };
    }
    return payload;
  });
}
