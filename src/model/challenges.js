/* 探究式互动实验：规则判题与本地进度存储（纯数据 / 纯函数）。
   所有 passed / stars 都只读取真实推理与交互状态，不提供手动“完成”入口。 */

export const CHALLENGE_STORAGE_KEY = 'yolo11-challenges-v1';

function pct(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return (n * 100).toFixed(1) + '%';
}

function failed(metricText) {
  return { passed: false, metricText };
}

function finiteOr(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function p3HeadId(state = {}) {
  const inputs = state.arch && Array.isArray(state.arch.headInputs) ? state.arch.headInputs : null;
  return (inputs && inputs[0] && inputs[0].id) || 'm16';
}

export const CHALLENGES = [
  {
    id: 'scale-p3',
    title: '尺度分工侦探',
    concept: 'P3 / P4 / P5 多尺度检测',
    goal: (state = {}) => '切换到「公交与行人」场景，找出一个由 P3（' + p3HeadId(state) + ' 小目标头）预测出的检测框，并点击它触发因果回溯。',
    hint: '先把「教学场景」切到 bus.jpg，再逐一点击检测框看回溯面板里的尺度标签；小目标更容易落到 stride=8 的 P3 网格。',
    check(state = {}) {
      const trace = state.causalTrace;
      if (state.activeSampleId !== 'bus') {
        return failed('请先切换到「公交与行人」场景');
      }
      if (!trace || !trace.detection) {
        return failed('点击一个由 P3 预测的检测框触发因果回溯');
      }
      const p3Id = p3HeadId(state);
      const det = trace.detection;
      const anchor = trace.sourceAnchor || {};
      const coord = (anchor.gx == null ? '—' : anchor.gx) + ',' + (anchor.gy == null ? '—' : anchor.gy);
      const real = (trace.sourceScale || '—') + ' / ' + (trace.sourceId || '—')
        + ' · ' + (det.className || '未知类别') + ' ' + pct(det.score)
        + ' · 锚点 #' + (det.anchor == null ? '—' : det.anchor) + ' (' + coord + ')';
      if (trace.sourceScale !== 'P3' || (trace.sourceId && trace.sourceId !== p3Id)) {
        return failed(real + ' · 继续找 P3（' + p3Id + '）框');
      }
      return { passed: true, metricText: real };
    },
  },
  {
    id: 'concat-zero',
    title: '验证 Concat 零计算本质',
    concept: '通道拼接（Concat）只搬运、不计算',
    goal: '打开「层间关系」，切到「跳连拆解」，查看任意可拆分的颈部 Concat 跳连，验证源层与目标层对应通道段的逐元素最大差值为 0.000000。',
    hint: '例如选择 m6 → m12 跳连，右侧“验证”卡会把源层通道与目标层对应通道段逐元素比对；如果 Concat 只是搬运，maxDiff 应当严格为 0。',
    check(state = {}) {
      if (!state.relOpen) {
        return failed('打开「层间关系」并切换至「跳连拆解」');
      }
      const verify = state.concatVerify;
      if (!verify || verify.mode !== 'skip' || !verify.comparable) {
        return failed('在跳连拆解中选择一个可拆分的 Concat 通道段');
      }
      const maxDiff = finiteOr(verify.maxDiff, NaN);
      const metricText = (verify.sourceId || '—') + ' → ' + (verify.targetId || '—')
        + ' · ' + (verify.segChannels == null ? '—' : verify.segChannels) + ' 通道'
        + ' · maxDiff ' + (Number.isFinite(maxDiff) ? maxDiff.toFixed(6) : '—');
      return {
        passed: verify.identical === true && maxDiff === 0,
        metricText,
      };
    },
  },
  {
    id: 'c2psa-heads',
    title: '发现 C2PSA 双头分工',
    concept: 'C2PSA 自注意力与多头分工',
    goal: (state = {}) => {
      const arch = state.arch || {};
      if (arch.id && arch.attentionTensor === null) {
        return '当前模型不含 C2PSA，请切换到 YOLO11n 或 YOLO26n 完成本实验。';
      }
      return '打开「C2PSA 注意」，在单点关注模式下分别查看 Head 0 与 Head 1，对比两个头的归一化熵与关注区域。';
    },
    hint: (state = {}) => {
      const arch = state.arch || {};
      if (arch.id && arch.attentionTensor === null) {
        return '点击「去实验 →」会自动切回 YOLO11n 并进入注意力剖析；YOLO26n 同样支持本实验。';
      }
      return '保持同一个 Query，先后点击「Head 0」和「Head 1」；注意观察归一化熵、Top-5 关注目标，以及双头平均 L1 距离。';
    },
    check(state = {}) {
      const arch = state.arch || {};
      if (arch.id && arch.attentionTensor === null) {
        return failed('当前模型不含 C2PSA，请切换到 YOLO11n 或 YOLO26n 完成本实验');
      }
      const attention = state.attentionSeen || {};
      const heads = attention.heads || {};
      const seen0 = !!(heads[0] || heads['0']);
      const seen1 = !!(heads[1] || heads['1']);
      const headL1 = Math.max(0, finiteOr(attention.headL1, 0));
      const viewed = [seen0 ? 'Head 0' : null, seen1 ? 'Head 1' : null].filter(Boolean).join(' + ') || '尚未查看';
      const passed = seen0 && seen1 && headL1 > 0.1;
      const metricText = '已查看 ' + viewed + ' · 双头平均 L1 ' + headL1.toFixed(4)
        + (passed ? '' : '（需 > 0.1000）');
      return { passed, metricText };
    },
  },
  {
    id: 'minimal-occlusion',
    title: '最小破坏反事实挑战',
    concept: '遮挡敏感度与最小充分扰动',
    goal: '在「街景骑行」场景的手绘反事实沙盒中施加局部干扰，把 bicycle 的置信度降到 40% 以下（含消失），并尽量减少遮挡面积。',
    hint: '遮挡面积 < 12% 得 3 星，< 25% 得 2 星，其余 1 星。不必涂满整个目标：先找到最能破坏判别证据的局部区域。',
    check(state = {}) {
      if (state.activeSampleId !== 'street') {
        return failed('请切换到「街景骑行」场景');
      }
      const experiment = state.counterfactual;
      if (!experiment || experiment.activeMode !== 'paint') {
        return failed('打开「反事实实验」并进入手绘反事实沙盒');
      }
      const ratio = Math.max(0, Math.min(1, finiteOr(experiment.coverageRatio, 0)));
      if (!(experiment.opsCount > 0)) {
        return failed('在画布上施加至少一次局部干扰（当前遮挡面积 0.0%）');
      }
      if (!experiment.finished) {
        return failed('等待本次真实前向完成 · 当前遮挡面积 ' + pct(ratio));
      }
      const row = (experiment.fateRows || []).find((item) => item
        && item.baseDet
        && item.className === 'bicycle');
      if (!row) {
        return failed('当前实验未找到 bicycle 基线框');
      }
      const score = row.status === 'lost' ? 0 : finiteOr(row.pertScore, 1);
      if (!(row.status === 'lost' || score < 0.40)) {
        return failed('bicycle 仍为 ' + pct(score) + ' · 遮挡面积 ' + pct(ratio) + ' · 需降到 40% 以下');
      }
      const stars = ratio < 0.12 ? 3 : ratio < 0.25 ? 2 : 1;
      const outcome = row.status === 'lost' ? '消失' : pct(score);
      return {
        passed: true,
        stars,
        metricText: '遮挡面积 ' + pct(ratio) + ' · bicycle ' + outcome,
      };
    },
  },
  {
    id: 'nms-free-compare',
    title: '端到端 NMS-Free 观察',
    concept: 'One-to-One 检测头与无 NMS 直出',
    goal: '切换到 YOLO26n 模型，打开「检测头解剖」并切到第 4 步「端到端直出（NMS-Free）」，观察 One-to-One 头无需 NMS 直接输出检测框。',
    hint: '点击「去实验 →」会自动切到 YOLO26n 并打开检测头解剖；随后点左侧第 4 步，对照高分候选数与 TopK 直出框。',
    check(state = {}) {
      if (state.activeModelId !== 'yolo26n') {
        return failed('请先切换到 YOLO26n 模型');
      }
      const head = state.headInspect;
      if (!head || !head.open) {
        return failed('打开「检测头解剖」并切到第 4 步「端到端直出（NMS-Free）」');
      }
      if (!head.end2end) {
        return failed('当前检测头不是端到端 NMS-Free 模式');
      }
      if (head.stage !== 'nms') {
        return failed('请切换到第 4 步「端到端直出（NMS-Free）」');
      }
      if (!(head.detCount > 0)) {
        return failed('等待 One-to-One 头直出检测框');
      }
      return {
        passed: true,
        metricText: 'YOLO26n · 候选 ' + head.candCount + ' → 直出 ' + head.detCount + ' 框 · NMS 压掉 0',
      };
    },
  },
];

export function createEmptyProgress() {
  return { version: 1, completed: {} };
}

function normalizeProgress(raw) {
  const out = createEmptyProgress();
  const source = raw && typeof raw === 'object' ? raw.completed : null;
  if (!source || typeof source !== 'object') return out;
  for (const challenge of CHALLENGES) {
    const entry = source[challenge.id];
    if (!entry || typeof entry !== 'object') continue;
    const rawStars = Number(entry.stars);
    const stars = Number.isFinite(rawStars) && rawStars > 0
      ? Math.max(1, Math.min(3, Math.floor(rawStars)))
      : null;
    out.completed[challenge.id] = {
      stars,
      metricText: typeof entry.metricText === 'string' ? entry.metricText : '',
      at: typeof entry.at === 'string' ? entry.at : '',
    };
  }
  return out;
}

export function loadChallengeProgress() {
  if (typeof window === 'undefined' || !window.localStorage) return createEmptyProgress();
  try {
    const raw = window.localStorage.getItem(CHALLENGE_STORAGE_KEY);
    return raw ? normalizeProgress(JSON.parse(raw)) : createEmptyProgress();
  } catch (err) {
    return createEmptyProgress();
  }
}

export function saveChallengeProgress(progress) {
  const normalized = normalizeProgress(progress);
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(CHALLENGE_STORAGE_KEY, JSON.stringify(normalized));
    } catch (err) { /* storage 不可用时仅保留内存进度 */ }
  }
  return normalized;
}

export function resetChallengeProgress() {
  if (typeof window !== 'undefined' && window.localStorage) {
    try { window.localStorage.removeItem(CHALLENGE_STORAGE_KEY); } catch (err) { /* noop */ }
  }
  return createEmptyProgress();
}

export function summarizeChallenges(progress) {
  const normalized = normalizeProgress(progress);
  let completedCount = 0;
  let totalStars = 0;
  for (const challenge of CHALLENGES) {
    const entry = normalized.completed[challenge.id];
    if (!entry) continue;
    completedCount += 1;
    totalStars += entry.stars || 0;
  }
  return {
    completedCount,
    total: CHALLENGES.length,
    totalStars,
    maxStars: 3,
  };
}
