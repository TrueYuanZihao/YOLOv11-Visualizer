/* 检测结果面板：类别分布 + 框列表 */
import { detectionKey } from '../model/causalTrace.js';

export default function DetectionList({ dets, hist, imgsz, end2end = false, onHover, selectedKey, onSelect }) {
  return (
    <div className="panel" data-tour="detection-list">
      <div className="panel-title">
        检测结果
        <span
          className={'tag det-paradigm' + (end2end ? ' is-e2e' : '')}
          data-det-paradigm={end2end ? 'nms-free' : 'nms'}
        >{end2end ? 'NMS-Free 直出' : 'NMS 去重'}</span>
        <span className="tag">{dets.length} 个框</span>
        <span className="tag">点击框可回溯</span>
      </div>
      {end2end ? (
        <p className="det-e2e-hint" data-det-e2e-hint>
          One-to-One 端到端直出（未执行 NMS，保留全部过阈值查询），低阈值下可能同时出现重叠框。
        </p>
      ) : null}
      {dets.length === 0 ? (
        <p className="panel-desc">当前阈值下没有检出目标。可调低右侧「置信度阈值」再看看。</p>
      ) : (
        <>
          <div className="chips">
            {hist.map((h) => (
              <span className="chip" key={h.name}>{h.name}<b>{h.count}</b></span>
            ))}
          </div>
          <div className="det-list">
            {dets.slice(0, 40).map((d, i) => (
              <button
                type="button"
                className={'det-row' + (selectedKey === detectionKey(d) ? ' is-selected' : '')}
                key={i}
                onMouseEnter={() => onHover && onHover(d)}
                onMouseLeave={() => onHover && onHover(null)}
                onClick={() => onSelect && onSelect(d)}
                title="回溯这个检测框的 P3/P4/P5 锚点与上游路径"
              >
                <span className="det-cls">{d.className}</span>
                <span className="det-score">{(d.score * 100).toFixed(1)}%</span>
                <span className="det-box">
                  {d.x1.toFixed(0)},{d.y1.toFixed(0)} → {d.x2.toFixed(0)},{d.y2.toFixed(0)}
                  <i> / {imgsz}</i>
                </span>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
