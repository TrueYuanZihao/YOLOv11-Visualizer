/* Web Worker 外壳：把 ORT 推理放到后台线程，避免阻塞 UI。
   协议：
     in  { type:'init', modelUrl, wasmPaths, numThreads }  -> out { type:'ready', inputName, outputNames, threads }
     in  { type:'run',  id, data, dims, fetches? }         -> out { type:'result', id, outputs }
     in  { type:'cancel', id }                             -> out { type:'aborted', id }
     任何异常                                              -> out { type:'error', id?, message }        */
import { initRunner, runInference } from './runner.js';

const queue = [];
const tasks = new Map();
let running = false;

function errorMessage(err) {
  return (err && err.message) || String(err);
}

function processQueue() {
  if (running) return;
  const task = queue.shift();
  if (!task) return;
  if (task.cancelled) {
    tasks.delete(task.id);
    self.postMessage({ type: 'aborted', id: task.id });
    processQueue();
    return;
  }

  running = true;
  task.state = 'running';
  (async () => {
    try {
      const outputs = await runInference(task.data, task.dims, task.fetches);
      if (task.cancelled) {
        tasks.delete(task.id);
        self.postMessage({ type: 'aborted', id: task.id });
        return;
      }
      const transfer = Object.keys(outputs).map((key) => outputs[key].data.buffer);
      tasks.delete(task.id);
      self.postMessage({ type: 'result', id: task.id, outputs }, transfer);
    } catch (err) {
      tasks.delete(task.id);
      if (task.cancelled) self.postMessage({ type: 'aborted', id: task.id });
      else self.postMessage({ type: 'error', id: task.id, message: errorMessage(err) });
    } finally {
      running = false;
      processQueue();
    }
  })();
}

function cancelTask(id) {
  const task = tasks.get(id);
  if (!task) return;
  task.cancelled = true;
  if (task.state === 'queued') {
    const index = queue.indexOf(task);
    if (index >= 0) queue.splice(index, 1);
    tasks.delete(id);
    self.postMessage({ type: 'aborted', id });
  }
}

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  try {
    if (msg.type === 'init') {
      const info = await initRunner({
        modelUrl: msg.modelUrl,
        wasmPaths: msg.wasmPaths,
        numThreads: msg.numThreads,
      });
      self.postMessage({ type: 'ready', ...info });
      return;
    }
    if (msg.type === 'cancel') {
      cancelTask(msg.id);
      return;
    }
    if (msg.type === 'run') {
      const task = {
        id: msg.id,
        data: msg.data,
        dims: msg.dims,
        fetches: msg.fetches,
        state: 'queued',
        cancelled: false,
      };
      tasks.set(task.id, task);
      queue.push(task);
      processQueue();
      return;
    }
  } catch (err) {
    tasks.delete(msg.id);
    self.postMessage({ type: 'error', id: msg.id, message: errorMessage(err) });
  }
};
