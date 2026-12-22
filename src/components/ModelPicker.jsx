/* 顶栏左上角模型切换器：按 models.json 顺序展示三代 YOLO 架构，
   切换时由上层保留当前输入图并自动重新执行真实前向。 */
import { useEffect, useRef, useState } from 'react';

function capabilityBadges(spec) {
  const caps = (spec && spec.capabilities) || {};
  const backbone = caps.backboneBlock || 'C3k2';
  const attention = caps.hasAttention ? 'C2PSA' : '无 C2PSA';
  const head = caps.end2end
    ? '无 DFL · NMS-Free'
    : (caps.dfl === false ? '无 DFL' : 'DFL + NMS');
  return [
    { text: backbone, tone: 'block' },
    { text: attention, tone: caps.hasAttention ? 'attn' : 'muted' },
    { text: head, tone: caps.end2end ? 'end2end' : 'muted' },
  ];
}

export default function ModelPicker({
  models = [],
  activeModelId,
  loading = false,
  onSelect,
  onReturnLanding,
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false);
    };
    const onKeyDown = (event) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      if (triggerRef.current) triggerRef.current.focus();
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (loading) setOpen(false);
  }, [loading]);

  const active = models.find((item) => item.id === activeModelId) || models[0] || null;
  const activeLabel = active ? (active.name || active.shortName || active.id) : '模型';
  const canOpen = models.length > 0 && !loading;

  const choose = (item) => {
    setOpen(false);
    if (onSelect) onSelect(item.id);
  };

  return (
    <div
      className="model-picker"
      ref={rootRef}
      data-model-picker
      data-active-model={activeModelId || ''}
    >
      <button
        ref={triggerRef}
        type="button"
        className={'model-trigger' + (open ? ' is-open' : '') + (loading ? ' is-loading' : '')}
        data-model-trigger
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={'切换模型，当前 ' + activeLabel}
        disabled={!canOpen}
        title={loading ? '正在切换模型并初始化推理会话…' : '切换 YOLO 架构（保留当前输入图并自动重新推理）'}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="model-trigger-dot" aria-hidden="true" />
        <span className="model-trigger-name">{loading ? '切换中…' : activeLabel}</span>
        <span className="model-caret" aria-hidden="true">▾</span>
      </button>

      {open && canOpen ? (
        <div className="model-menu" role="menu" aria-label="YOLO 模型版本">
          <div className="model-menu-head">
            <b>YOLO 架构演进</b>
            <span>2023 → 2026 · 本地 ONNX 真实前向</span>
          </div>
          <div className="model-list">
            {models.map((item) => {
              const isActive = item.id === activeModelId;
              const badges = capabilityBadges(item);
              const size = Number(item.weightsSizeMB);
              return (
                <button
                  key={item.id}
                  type="button"
                  className={'model-card' + (isActive ? ' is-active' : '')}
                  data-model-id={item.id}
                  role="menuitemradio"
                  aria-checked={isActive}
                  onClick={() => choose(item)}
                >
                  <span className="model-card-head">
                    <b>{item.name || item.shortName || item.id}</b>
                    {item.year ? <span className="model-year">{item.year}</span> : null}
                    {Number.isFinite(size) && size > 0
                      ? <span className="model-size">{size.toFixed(2)} MB</span>
                      : null}
                    {isActive ? <span className="model-current">当前</span> : null}
                  </span>
                  <span className="model-badges">
                    {badges.map((badge) => (
                      <span className={'model-badge is-' + badge.tone} key={badge.text}>{badge.text}</span>
                    ))}
                  </span>
                  {item.summary ? <span className="model-summary">{item.summary}</span> : null}
                </button>
              );
            })}
          </div>
          <div className="model-foot">切换模型时保留当前输入图并自动执行真实前向推理</div>
          {onReturnLanding ? (
            <button
              type="button"
              className="model-return"
              data-return-landing
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onReturnLanding();
              }}
            >
              <span aria-hidden="true">←</span> 返回启动概览页
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
