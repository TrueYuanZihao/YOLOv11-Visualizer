/* 启动概览页：一屏展示项目定位与 YOLOv8n / YOLO11n / YOLO26n 三代入口。
   所有模型事实均来自 public/models/models.json，本组件不持有第二份模型配置。 */
import { Fragment } from 'react';

const GEN_COLORS = {
  yolov8n: '#38d9c0',
  yolo11n: '#4ea3ff',
  yolo26n: '#3ee6a4',
};

const MODEL_ROLES = {
  yolov8n: '经典基线',
  yolo11n: '推荐起点',
  yolo26n: '端到端新范式',
};

const TRUST_BADGES = [
  '纯浏览器 WASM 本地推理',
  '无需后端 / API Key',
  '真实预训练 ONNX 权重',
];

const CAPABILITY_STRIP = [
  { label: '检测头解剖', color: 'var(--sem-head)' },
  { label: '反事实与遮挡归因', color: 'var(--sem-counterfactual)' },
  { label: 'C2PSA 自注意力', color: 'var(--sem-attention)' },
  { label: '层间 Concat 验证', color: 'var(--sem-relations)' },
  { label: '3D 跳连金字塔', color: 'var(--sem-structure)' },
  { label: '5 关自动判题闯关', color: 'var(--accent-2)' },
];

function generationColor(id) {
  return GEN_COLORS[id] || '#4ea3ff';
}

function ArchDiagram({ item }) {
  const caps = item.capabilities || {};
  const backbone = caps.backboneBlock || 'C3k2';
  const hasAttention = !!caps.hasAttention;
  const end2end = !!caps.end2end;
  const headLabel = end2end ? 'NMS-Free' : (caps.dfl === false ? '无 DFL' : 'DFL + NMS');
  const headNote = end2end ? '无 DFL · TopK 300' : 'Anchor-Free';
  const color = generationColor(item.id);
  const gradientId = 'landing-arch-bg-' + (item.id || 'model');
  const aria = (item.name || item.id || 'YOLO') + ' 结构示意：骨干 ' + backbone
    + '，末端注意力 ' + (hasAttention ? '含 C2PSA' : '无 C2PSA') + '，检测头 ' + headLabel;

  return (
    <svg className="landing-arch" viewBox="0 0 342 82" role="img" aria-label={aria}>
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0d182b" />
          <stop offset="1" stopColor="#091120" />
        </linearGradient>
      </defs>

      <rect x="5" y="5" width="92" height="70" rx="10" fill={'url(#' + gradientId + ')'} stroke={color} strokeOpacity=".34" />
      <text x="51" y="24" textAnchor="middle" className="la-svg-title">Backbone</text>
      <text x="51" y="45" textAnchor="middle" fill={color} className="la-svg-value">{backbone}</text>
      <text x="51" y="63" textAnchor="middle" className="la-svg-note">P3 / P4 / P5</text>

      <path d="M101 40 H117" stroke="#4b607e" strokeWidth="1.2" fill="none" />
      <path d="M116 36.5 L123 40 L116 43.5 Z" fill="#4b607e" />

      <rect x="130" y="5" width="86" height="70" rx="10" fill={'url(#' + gradientId + ')'} stroke={hasAttention ? '#8b73df' : '#34445f'} strokeOpacity=".55" />
      <text x="173" y="24" textAnchor="middle" className="la-svg-title">m10 注意力</text>
      <text x="173" y="45" textAnchor="middle" fill={hasAttention ? '#c4b5fd' : '#7386a3'} className="la-svg-value">{hasAttention ? '+C2PSA' : '无 C2PSA'}</text>
      <text x="173" y="63" textAnchor="middle" className="la-svg-note">接 FPN · PAN</text>

      <path d="M220 40 H236" stroke="#4b607e" strokeWidth="1.2" fill="none" />
      <path d="M235 36.5 L242 40 L235 43.5 Z" fill="#4b607e" />

      <rect x="249" y="5" width="88" height="70" rx="10" fill={'url(#' + gradientId + ')'} stroke={end2end ? '#2b9a76' : '#8a6a35'} strokeOpacity=".6" />
      <text x="293" y="24" textAnchor="middle" className="la-svg-title">Head</text>
      <text x="293" y="45" textAnchor="middle" fill={end2end ? '#7df0c4' : '#ffc46b'} className="la-svg-value">{headLabel}</text>
      <text x="293" y="63" textAnchor="middle" className="la-svg-note">{headNote}</text>
    </svg>
  );
}

function ModelCard({ item, onEnter }) {
  const caps = item.capabilities || {};
  const color = generationColor(item.id);
  const role = MODEL_ROLES[item.id] || item.family || '模型入口';
  const size = Number(item.weightsSizeMB);
  const capabilities = [
    { text: (caps.moduleCount != null ? caps.moduleCount : '—') + ' 模块', tone: 'gen' },
    { text: caps.backboneBlock || '主干', tone: 'gen' },
    { text: caps.hasAttention ? 'C2PSA 自注意力' : '无 C2PSA', tone: caps.hasAttention ? 'attn' : 'muted' },
    {
      text: caps.end2end
        ? 'NMS-Free'
        : (caps.dfl === false ? '无 DFL' : 'DFL + NMS'),
      tone: caps.end2end ? 'end' : 'muted',
    },
    { text: 'regMax ' + (caps.regMax != null ? caps.regMax : (caps.end2end ? 1 : 16)), tone: 'muted' },
  ];

  return (
    <section
      className={'landing-card' + (item.id === 'yolo11n' ? ' is-primary' : '')}
      data-landing-card={item.id}
      style={{ '--gen': color }}
    >
      <div className="landing-card-head">
        <div className="landing-card-id">
          <span className="landing-card-dot" aria-hidden="true" />
          <h2>{item.name || item.id}</h2>
          {item.year ? <span className="landing-year">{item.year}</span> : null}
        </div>
        <span className="landing-role">{role}</span>
      </div>
      <div className="landing-card-meta">
        <span>{(item.family || 'YOLO') + ' · ' + (item.shortName || item.id)}</span>
        <span>{Number.isFinite(size) && size > 0 ? size.toFixed(2) + ' MB ONNX' : 'ONNX 权重'}</span>
      </div>
      <div className="landing-arch-wrap">
        <ArchDiagram item={item} />
      </div>
      <div className="landing-caps">
        {capabilities.map((cap) => (
          <span className={'landing-cap is-' + cap.tone} key={cap.text}>{cap.text}</span>
        ))}
      </div>
      {Array.isArray(item.highlights) && item.highlights.length ? (
        <ul className="landing-highlights" aria-label={(item.name || item.id) + ' 演进特征'}>
          {item.highlights.map((text) => <li key={text}>{text}</li>)}
        </ul>
      ) : null}
      <p className="landing-summary">{item.summary}</p>
      <button
        type="button"
        className="landing-enter"
        data-landing-enter={item.id}
        onClick={() => onEnter && onEnter(item.id, { startGuide: false })}
      >
        进入 {item.name || item.id} 实验台 <span aria-hidden="true">→</span>
      </button>
    </section>
  );
}

export default function LandingPage({
  models = [],
  defaultModel = 'yolo11n',
  loading = false,
  error = null,
  onRetry,
  onEnter,
}) {
  const hasModels = models.length > 0;
  const showError = !!error && !hasModels;
  const showLoading = !showError && (loading || !hasModels);
  const guideSpec = models.find((item) => item.id === 'yolo11n')
    || models.find((item) => item.id === defaultModel)
    || models[0]
    || null;

  return (
    <div className="landing" data-landing-root>
      <div className="landing-shell">
        <header className="landing-top">
          <div className="landing-brand">
            <span className="landing-mark" aria-hidden="true"><i /><i /><i /></span>
            <span className="landing-brand-name">YOLO Architecture Lab</span>
            <span className="landing-brand-tag">V2</span>
          </div>
          <div className="landing-trust" aria-label="项目可信度">
            {TRUST_BADGES.map((text) => (
              <span key={text}><i aria-hidden="true" />{text}</span>
            ))}
          </div>
        </header>

        {showError ? (
          <div className="landing-state is-error" data-landing-error>
            <div className="landing-state-code">MODELS.JSON</div>
            <h1>模型目录加载失败</h1>
            <p>{String(error)}</p>
            <button
              type="button"
              className="landing-retry"
              data-landing-retry
              onClick={() => onRetry && onRetry()}
            >
              重新读取模型目录
            </button>
          </div>
        ) : showLoading ? (
          <div className="landing-loading" data-landing-loading>
            <div className="landing-loading-head">
              <span className="landing-spinner" aria-hidden="true" />
              <span>正在读取模型目录 models.json …</span>
            </div>
            <div className="landing-skeleton-grid" aria-hidden="true">
              <div className="landing-skeleton-card" />
              <div className="landing-skeleton-card" />
              <div className="landing-skeleton-card" />
            </div>
          </div>
        ) : (
          <>
            <section className="landing-hero">
              <div className="landing-eyebrow">INTERPRETABLE VISION · LOCAL ONNX</div>
              <h1>YOLO 架构演进与特征激活可视化工作坊</h1>
              <p>
                在浏览器本地加载 YOLOv8n / YOLO11n / YOLO26n 真实 ONNX 权重，
                将一次前向传播拆解为可观察、可对比、可干预、可证伪的深度学习实验台。
              </p>
              <div className="landing-chips" aria-label="核心能力">
                {CAPABILITY_STRIP.map((cap) => (
                  <span className="landing-chip" key={cap.label} style={{ '--chip': cap.color }}>
                    <i aria-hidden="true" />{cap.label}
                  </span>
                ))}
              </div>
            </section>

            <main className="landing-cards" aria-label="三代 YOLO 模型入口">
              {models.map((item, index) => (
                <Fragment key={item.id}>
                  {index > 0 ? <span className="landing-arrow" aria-hidden="true">→</span> : null}
                  <ModelCard item={item} onEnter={onEnter} />
                </Fragment>
              ))}
            </main>

            <footer className="landing-foot">
              <span className="landing-foot-hint">进入实验台后，仍可随时在左上角或网络结构图内切换三代模型</span>
              {guideSpec ? (
                <button
                  type="button"
                  className="landing-guide-btn"
                  data-landing-guide
                  onClick={() => onEnter && onEnter(guideSpec.id, { startGuide: true })}
                >
                  首次使用？进入 YOLO11n 并开启 13 步新手引导 <span aria-hidden="true">→</span>
                </button>
              ) : null}
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
