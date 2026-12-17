/* 顶栏教学场景选择器：配置驱动的预设图库浮层 */
import { useEffect, useRef, useState } from 'react';
import { SAMPLES, sampleUrl } from '../model/samples.js';

export default function SamplePicker({ activeSampleId, onSelect, disabled = false }) {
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

  const active = SAMPLES.find((sample) => sample.id === activeSampleId) || null;

  const choose = (sample) => {
    setOpen(false);
    if (onSelect) onSelect(sample);
  };

  return (
    <div className="sample-picker" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={'btn sample-trigger' + (open ? ' is-open' : '')}
        data-tour="sample-picker"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        title="切换教学场景预设图"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="sample-trigger-label">教学场景</span>
        <span className="sample-trigger-active">{active ? active.title : '自定义'}</span>
        <span className="sample-caret" aria-hidden="true">▾</span>
      </button>

      {open ? (
        <div className="sample-menu" role="menu" aria-label="教学场景预设图">
          <div className="sample-menu-head">
            <b>教学场景</b>
            <span>本地预设图 · 320 推理实测</span>
          </div>
          <div className="sample-list">
            {SAMPLES.map((sample) => {
              const isActive = sample.id === activeSampleId;
              return (
                <button
                  key={sample.id}
                  type="button"
                  className={'sample-card' + (isActive ? ' is-active' : '')}
                  data-sample-id={sample.id}
                  role="menuitemradio"
                  aria-checked={isActive}
                  onClick={() => choose(sample)}
                >
                  <span className="sample-thumb">
                    <img src={sampleUrl(sample)} alt={sample.title} draggable={false} />
                  </span>
                  <span className="sample-info">
                    <span className="sample-title-row">
                      <b>{sample.title}</b>
                      <span className="sample-tag">{sample.tag}</span>
                      {isActive ? <span className="sample-current">当前</span> : null}
                    </span>
                    <span className="sample-desc">{sample.desc}</span>
                    <span className="sample-focus">{sample.focus}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="sample-foot">也支持点击「选择图片」或直接把本地图片拖进页面。</div>
        </div>
      ) : null}
    </div>
  );
}
