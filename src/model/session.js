/* 主线程侧的推理会话封装：优先用 Worker，Worker 不可用时回退主线程执行。
   createSession 同一 modelUrl 复用；switchSession 会先释放旧会话再创建新会话。 */
let workerPromise = null;
let workerKey = null;
let sessionChain = Promise.resolve();

function createAbortError(message = '推理任务已取消') {
  if (typeof DOMException === 'function') return new DOMException(message, 'AbortError');
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err) {
  return !!(err && err.name === 'AbortError');
}

export class WorkerSession {
  constructor(worker, info) {
    this.worker = worker;
    this.info = info;
    this.seq = 0;
    this.pending = new Map();
    this.disposed = false;
    worker.onmessage = (ev) => {
      const m = ev.data || {};
      if (m.type === 'result') {
        const p = this.pending.get(m.id);
        if (p) { this.pending.delete(m.id); p.resolve(m.outputs); }
      } else if (m.type === 'aborted') {
        const p = this.pending.get(m.id);
        if (p) { this.pending.delete(m.id); p.reject(createAbortError()); }
      } else if (m.type === 'error') {
        const p = this.pending.get(m.id);
        if (p) { this.pending.delete(m.id); p.reject(new Error(m.message)); }
        else this.onerror && this.onerror(new Error(m.message));
      }
    };
    worker.onerror = (e) => {
      const err = new Error('推理 Worker 出错：' + (e.message || 'unknown'));
      for (const p of this.pending.values()) p.reject(err);
      this.pending.clear();
    };
  }

  static async create(opts) {
    const worker = new Worker(new URL('./ortWorker.js', import.meta.url), { type: 'module' });
    try {
      const info = await new Promise((resolve, reject) => {
        const onMsg = (ev) => {
          const m = ev.data || {};
          if (m.type === 'ready') { cleanup(); resolve(m); }
          else if (m.type === 'error') { cleanup(); reject(new Error(m.message)); }
        };
        const onErr = (e) => { cleanup(); reject(new Error('Worker 启动失败：' + (e.message || 'unknown'))); };
        const cleanup = () => {
          worker.removeEventListener('message', onMsg);
          worker.removeEventListener('error', onErr);
        };
        worker.addEventListener('message', onMsg);
        worker.addEventListener('error', onErr);
        worker.postMessage({ type: 'init', ...opts });
      });
      return new WorkerSession(worker, info);
    } catch (err) {
      try { worker.terminate(); } catch (e) { /* noop */ }
      throw err;
    }
  }

  run(data, dims, opts = {}) {
    const { fetches, signal } = opts || {};
    if (this.disposed) return Promise.reject(createAbortError('推理会话已关闭'));
    if (signal && signal.aborted) return Promise.reject(createAbortError());

    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      let settled = false;
      let posted = false;
      let onAbort = null;
      const cleanup = () => {
        if (signal && onAbort) signal.removeEventListener('abort', onAbort);
      };
      const settle = (fn, value) => {
        if (settled) return;
        settled = true;
        cleanup();
        fn(value);
      };

      if (signal) {
        onAbort = () => {
          if (settled) return;
          this.pending.delete(id);
          if (posted) {
            try { this.worker.postMessage({ type: 'cancel', id }); } catch (err) { /* noop */ }
          }
          settle(reject, createAbortError());
        };
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) {
          onAbort();
          return;
        }
      }

      this.pending.set(id, {
        resolve: (outputs) => settle(resolve, outputs),
        reject: (err) => settle(reject, err),
      });
      try {
        this.worker.postMessage({ type: 'run', id, data, dims, fetches }, [data.buffer]);
        posted = true;
      } catch (err) {
        this.pending.delete(id);
        settle(reject, err);
      }
    });
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    try { this.worker.terminate(); } catch (e) { /* noop */ }
    for (const p of this.pending.values()) p.reject(createAbortError('推理会话已关闭'));
    this.pending.clear();
  }
}

export class MainThreadSession {
  constructor(info) {
    this.info = info;
    this.mod = null;
    this.queue = [];
    this.running = false;
    this.seq = 0;
    this.disposed = false;
    this.currentTask = null;
    this.disposePromise = null;
  }

  static async create(opts) {
    const mod = await import('./runner.js');
    const info = await mod.initRunner(opts);
    const s = new MainThreadSession(info);
    s.mod = mod;
    return s;
  }

  run(data, dims, opts = {}) {
    const { fetches, signal } = opts || {};
    if (this.disposed) return Promise.reject(createAbortError('推理会话已关闭'));
    if (signal && signal.aborted) return Promise.reject(createAbortError());

    return new Promise((resolve, reject) => {
      const task = {
        seq: ++this.seq,
        data,
        dims,
        fetches,
        signal,
        started: false,
        cancelled: false,
        settled: false,
        cleanup: null,
        onAbort: null,
        finishResolve: null,
        finishReject: null,
      };
      const settle = (fn, value) => {
        if (task.settled) return;
        task.settled = true;
        task.cleanup();
        fn(value);
      };
      task.cleanup = () => {
        if (signal && task.onAbort) signal.removeEventListener('abort', task.onAbort);
      };
      task.finishResolve = (outputs) => settle(resolve, outputs);
      task.finishReject = (err) => settle(reject, err);
      task.onAbort = () => {
        if (task.settled) return;
        task.cancelled = true;
        if (!task.started) {
          const index = this.queue.indexOf(task);
          if (index >= 0) this.queue.splice(index, 1);
        }
        task.finishReject(createAbortError());
      };

      if (signal) {
        signal.addEventListener('abort', task.onAbort, { once: true });
        if (signal.aborted) {
          task.onAbort();
          return;
        }
      }
      this.queue.push(task);
      this.processQueue();
    });
  }

  processQueue() {
    if (this.running || this.disposed) return;
    const task = this.queue.shift();
    if (!task) return;
    if (task.cancelled || task.settled) {
      this.processQueue();
      return;
    }

    this.running = true;
    task.started = true;
    this.currentTask = task;
    Promise.resolve()
      .then(() => this.mod.runInference(task.data, task.dims, task.fetches))
      .then((outputs) => task.finishResolve(outputs), (err) => task.finishReject(err))
      .finally(() => {
        if (this.currentTask === task) this.currentTask = null;
        this.running = false;
        if (!this.disposed) this.processQueue();
      });
  }

  dispose() {
    if (this.disposePromise) return this.disposePromise;
    this.disposed = true;
    const err = createAbortError('推理会话已关闭');
    for (const task of this.queue) task.finishReject(err);
    this.queue.length = 0;
    if (this.currentTask) this.currentTask.finishReject(err);
    this.currentTask = null;
    const mod = this.mod;
    this.disposePromise = mod && typeof mod.disposeRunner === 'function'
      ? Promise.resolve(mod.disposeRunner()).catch(() => undefined)
      : Promise.resolve();
    return this.disposePromise;
  }
}

async function createFreshSession(opts) {
  try {
    return await WorkerSession.create(opts);
  } catch (err) {
    console.warn('[session] Worker 不可用，退回主线程推理：', err.message);
    return await MainThreadSession.create(opts);
  }
}

function sessionKeyOf(opts) {
  return String((opts && opts.modelUrl) || 'default');
}

function acquireSession(opts, force) {
  const key = sessionKeyOf(opts);
  const run = async () => {
    if (!force && workerPromise && workerKey === key) return workerPromise;

    const oldPromise = workerPromise;
    workerPromise = null;
    workerKey = null;
    if (oldPromise) {
      try {
        const old = await oldPromise;
        if (old && typeof old.dispose === 'function') await old.dispose();
      } catch (err) { /* 旧会话已经失败或关闭 */ }
    }

    const nextPromise = createFreshSession(opts);
    workerPromise = nextPromise;
    workerKey = key;
    try {
      const sess = await nextPromise;
      return sess;
    } catch (err) {
      if (workerPromise === nextPromise) {
        workerPromise = null;
        workerKey = null;
      }
      throw err;
    }
  };
  const pending = sessionChain.then(run, run);
  sessionChain = pending.then(() => undefined, () => undefined);
  return pending;
}

/** 创建会话：同一 modelUrl 复用；modelUrl 变化时自动释放旧会话后重建。 */
export function createSession(opts) {
  const key = sessionKeyOf(opts);
  if (workerPromise && workerKey === key) return workerPromise;
  return acquireSession(opts, false);
}

/** 强制切换会话：先彻底释放旧 Worker / 主线程 WASM 会话，再初始化新模型。 */
export function switchSession(opts) {
  return acquireSession(opts, true);
}
