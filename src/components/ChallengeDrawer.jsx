/* 探究式互动实验悬浮抽屉：非阻塞浮层，只负责展示真实判题进度与快捷入口。 */
import { CHALLENGES, summarizeChallenges } from '../model/challenges.js';

function starText(count) {
  const n = Math.max(0, Math.min(3, Number(count) || 0));
  return '★'.repeat(n) + '☆'.repeat(3 - n);
}

export default function ChallengeDrawer({
  open = false,
  state = {},
  progress,
  checks = {},
  toast = null,
  justPassedId = null,
  canGo = {},
  onOpen,
  onCollapse,
  onGo,
  onReset,
}) {
  const summary = summarizeChallenges(progress);
  const completed = (progress && progress.completed) || {};
  const progressPct = summary.total > 0
    ? Math.round((summary.completedCount / summary.total) * 100)
    : 0;

  return (
    <div
      className={'challenge-dock' + (open ? ' is-open' : '')}
      data-challenge-drawer
      data-challenge-open={open ? 'true' : 'false'}
    >
      {toast ? (
        <div className="challenge-toast" data-challenge-toast role="status">
          {toast.message}
        </div>
      ) : null}

      {open ? (
        <section className="challenge-drawer" aria-label="探究式互动实验">
          <header className="challenge-head">
            <div className="challenge-head-title">
              <span className="challenge-kicker">真实推理自动判题</span>
              <h3>探究实验</h3>
            </div>
            <div className="challenge-head-stats">
              <span data-challenge-progress>已完成 {summary.completedCount} / {summary.total}</span>
              {summary.totalStars > 0 ? <b>★ {summary.totalStars}</b> : null}
            </div>
          </header>

          <div className="challenge-progress" aria-hidden="true">
            <i style={{ width: progressPct + '%' }} />
          </div>

          <div className="challenge-list">
            {CHALLENGES.map((challenge, index) => {
              const stored = completed[challenge.id] || null;
              const live = checks[challenge.id] || null;
              const passed = !!(stored || (live && live.passed));
              const bestStars = Math.max(
                stored && stored.stars ? stored.stars : 0,
                live && live.stars ? live.stars : 0,
              );
              const metricText = (live && live.metricText)
                || (stored && stored.metricText)
                || '尚未产生真实测量读数';
              const fresh = justPassedId === challenge.id;
              const goEnabled = canGo[challenge.id] !== false;
              const goalText = typeof challenge.goal === 'function' ? challenge.goal(state) : challenge.goal;
              const hintText = typeof challenge.hint === 'function' ? challenge.hint(state) : challenge.hint;
              return (
                <article
                  key={challenge.id}
                  className={'challenge-card'
                    + (passed ? ' is-passed' : '')
                    + (fresh ? ' is-fresh' : '')}
                  data-challenge-card={challenge.id}
                  data-challenge-passed={passed ? 'true' : 'false'}
                >
                  <div className="challenge-card-top">
                    <span className="challenge-num">{String(index + 1).padStart(2, '0')}</span>
                    <div className="challenge-card-heading">
                      <b>{challenge.title}</b>
                      <span>{challenge.concept}</span>
                    </div>
                    <span className={'challenge-state' + (passed ? ' is-passed' : '')}>
                      {passed ? '✓ 已通关' : '待探索'}
                    </span>
                  </div>

                  <p className="challenge-goal">{goalText}</p>
                  <p className="challenge-hint"><b>思路</b>{hintText}</p>

                  <div className="challenge-result-row">
                    <span className="challenge-metric" data-challenge-metric>{metricText}</span>
                    {challenge.id === 'minimal-occlusion' ? (
                      <span
                        className={'challenge-stars' + (bestStars > 0 ? ' has-stars' : '')}
                        data-challenge-stars={bestStars}
                        title="历史最高星级（3 星：遮挡面积 < 12%；2 星：< 25%）"
                      >{starText(bestStars)}</span>
                    ) : null}
                  </div>

                  <div className="challenge-card-actions">
                    <button
                      type="button"
                      className="challenge-go"
                      data-challenge-go={challenge.id}
                      disabled={!goEnabled}
                      onClick={() => onGo && onGo(challenge.id)}
                    >去实验 →</button>
                    <span>只跳转到实验入口，通关由真实操作自动判定</span>
                  </div>
                </article>
              );
            })}
          </div>

          <footer className="challenge-foot">
            <button
              type="button"
              className="challenge-reset"
              data-challenge-reset
              onClick={onReset}
            >重置实验进度</button>
            <span>进度仅保存在本机浏览器</span>
            <button
              type="button"
              className="challenge-collapse"
              data-challenge-collapse
              onClick={onCollapse}
            >收起</button>
          </footer>
        </section>
      ) : (
        <button
          type="button"
          className="challenge-capsule"
          data-challenge-capsule
          aria-expanded="false"
          onClick={onOpen}
        >
          <span className="challenge-capsule-dot" aria-hidden="true" />
          <b>探究实验</b>
          <em>{summary.completedCount}/{summary.total}</em>
          <span>展开</span>
        </button>
      )}
    </div>
  );
}
