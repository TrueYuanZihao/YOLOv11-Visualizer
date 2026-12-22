/* 网络结构图页面：整屏展示真实计算图，右侧是选中节点的详情。
   点节点 = 选中该层；「回中间看数据」按钮关闭本页，中间的视图就停在这一层上。 */
import { useEffect, useMemo } from 'react';
import GraphView from '../viz/GraphView.jsx';
import CausalTracePanel from './CausalTracePanel.jsx';
import { GROUP_COLOR, levelTag } from '../state/graphLayout.js';

function fmt(v) {
  if (v == null || !isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a !== 0 && (a < 0.01 || a >= 10000)) return v.toExponential(2);
  return v.toFixed(3);
}

function evolutionLine(arch, meta) {
  if (!arch) return '';
  const modules = meta && meta.modules != null ? meta.modules : '—';
  const nodes = meta && meta.onnxNodes != null ? meta.onnxNodes : '—';
  if (arch.end2end) {
    return (arch.year || '2026') + ' 范式跃迁 · 算子增至 ' + nodes + ' · 移除 DFL · One-to-One 端到端 NMS-Free 直出';
  }
  if (arch.attentionLayerId) {
    return (arch.year || '2024') + ' 升级 · ' + (arch.backboneBlock || 'C3k2') + ' 替换 C2f · 骨干新增 ' + arch.attentionLayerId + ' C2PSA 自注意力 · ' + modules + ' 模块';
  }
  return (arch.year || '2023') + ' 基线 · ' + (arch.backboneBlock || 'C2f') + ' 积木 · 无 C2PSA 注意力 · ' + modules + ' 模块';
}

export default function StructureOverlay({
  graph, meta, arch, selectedId, onSelect, onClose, previewUrl, stats, onGoToLayer,
  previewSource, onPreviewSource, graphMode, onGraphMode,
  onDissect, causalTrace, inputCanvas, onOpenCounterfactual,
  models = [], activeModelId, modelLoading = false, onSwitchModel,
}) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const byId = useMemo(() => new Map(graph.nodes.map((n) => [n.id, n])), [graph]);
  const incoming = useMemo(() => {
    const m = new Map();
    for (const e of graph.edges) {
      if (!m.has(e.to)) m.set(e.to, []);
      m.get(e.to).push(e);
    }
    return m;
  }, [graph]);
  const outgoing = useMemo(() => {
    const m = new Map();
    for (const e of graph.edges) {
      if (!m.has(e.from)) m.set(e.from, []);
      m.get(e.from).push(e);
    }
    return m;
  }, [graph]);
  const skips = useMemo(() => graph.edges.filter((e) => e.kind === 'skip'), [graph]);

  const node = byId.get(selectedId);
  const st = stats ? stats[selectedId] : null;
  const lv = node ? levelTag(node.stride) : null;
  const ins = (incoming.get(selectedId) || []).filter((e) => byId.has(e.from));
  const outs = (outgoing.get(selectedId) || []).filter((e) => byId.has(e.to));

  return (
    <div className="so">
      <header className="so-head">
        <div className="so-titlewrap">
          <div className="so-title">
            <h2>{arch ? arch.name : 'YOLO11'} 网络结构图</h2>
            {arch ? <span className="pill">{arch.backboneBlock}</span> : null}
            {arch ? <span className="pill">{arch.attentionLayerId ? '含 C2PSA' : '无自注意力'}</span> : null}
            {arch ? (
              <span className={'pill' + (arch.end2end ? ' ok' : '')}>
                {arch.end2end ? 'NMS-Free' : 'DFL + NMS'}
              </span>
            ) : null}
            <span className="pill">
              {meta.onnxNodes || '—'} 个算子 · {meta.modules || '—'} 个模块 · {graph.edges.length} 条连边
            </span>
            <span className="pill ok">连边由 ONNX 计算图自动提取</span>
            {causalTrace ? (
              <span className="pill trace">
                因果回溯 · {causalTrace.detection.className} · {causalTrace.sourceScale}
              </span>
            ) : null}
          </div>
          {arch ? <div className="so-evo" data-so-evo>{evolutionLine(arch, meta)}</div> : null}
        </div>
        <div className="so-head-right">
          <div className="so-modes">
            {[['arch', '架构图'], ['rank', '依赖图']].map(([v, label]) => (
              <button
                type="button" key={v}
                className={'so-segbtn' + (graphMode === v ? ' is-on' : '')}
                onClick={() => onGraphMode(v)}
                title={v === 'arch' ? '按分辨率分行、按处理阶段分列，颈部画成真实的 U 形' : '按最长路径深度排成三行'}
              >{label}</button>
            ))}
          </div>
          {models.length ? (
            <div
              className="so-modelquick"
              data-so-model-bar
              data-so-model-loading={modelLoading ? 'true' : 'false'}
              role="group"
              aria-label="原地切换 YOLO 代际对比架构"
            >
              {models.map((item) => {
                const on = item.id === activeModelId;
                return (
                  <button
                    type="button"
                    key={item.id}
                    className={'so-qbtn' + (on ? ' is-on' : '')}
                    data-so-model={item.id}
                    aria-pressed={on}
                    disabled={modelLoading}
                    title={'原地切换到 ' + (item.name || item.id) + '，保持结构图打开'}
                    onClick={() => { if (!on && onSwitchModel) onSwitchModel(item.id); }}
                  >{item.shortName || item.id}</button>
                );
              })}
            </div>
          ) : null}
          <span className="so-hint">拖背景平移 · 滚轮缩放 · 拖节点摆位 · 点节点选中</span>
          <button type="button" className="btn" onClick={onClose}>关闭 (Esc)</button>
        </div>
      </header>

      <div className="so-body">
        <GraphView
          graph={graph} selectedId={selectedId} onSelect={onSelect}
          mode={graphMode} causalTrace={causalTrace} arch={arch}
        />

        <aside className="so-detail">
          {causalTrace ? (
            <CausalTracePanel
              trace={causalTrace}
              inputCanvas={inputCanvas}
              compact
              onOpenCounterfactual={onOpenCounterfactual}
            />
          ) : null}
          {!node ? <p className="panel-desc">点击图中任意节点查看该层的输入来源、统计与说明。</p> : null}

          {node ? (
            <>
              <div className="so-node-head">
                <span className="so-dot" style={{ background: GROUP_COLOR[node.group] }} />
                <b>{node.id}</b>
                <span className="tag">{node.block}</span>
                {lv ? <span className="tag lv">{lv} / stride {node.stride}</span> : null}
              </div>

              <div className="so-seg">
                <span>预览</span>
                {[['pca', 'PCA'], ['channel', '单通道'], ['mean', '均值']].map(([v, label]) => (
                  <button
                    type="button" key={v}
                    className={'so-segbtn' + (previewSource === v ? ' is-on' : '')}
                    onClick={() => onPreviewSource(v)}
                  >{label}</button>
                ))}
              </div>
              <div className="so-preview">
                {previewUrl
                  ? <img src={previewUrl} alt={node.id + ' 特征图预览'} />
                  : <span className="so-preview-empty">该层没有可显示的图像网格</span>}
              </div>

              <div className="kv">
                <div><b>张量形状</b><span>{node.shape || '—'}</span></div>
                <div><b>深度 rank</b><span>{node.rank}</span></div>
                {st ? <div><b>均值 / 标准差</b><span>{fmt(st.mean)} / {fmt(st.std)}</span></div> : null}
                {st ? <div><b>最大 / RMS</b><span>{fmt(st.max)} / {fmt(st.rms)}</span></div> : null}
                {st ? <div><b>正值占比</b><span>{(st.active * 100).toFixed(1)}%</span></div> : null}
              </div>

              {node.desc ? <p className="panel-desc">{node.desc}</p> : null}

              <div className="so-links">
                <div className="so-links-title">输入来自（点击跳转）</div>
                {ins.length === 0 ? <span className="muted">无（网络起点）</span> : null}
                {ins.map((e) => (
                  <button type="button" key={e.from + '->' + e.to} className="so-link" onClick={() => onSelect(e.from)}>
                    <b>{e.from}</b>
                    <i>{byId.get(e.from) ? byId.get(e.from).block : ''}</i>
                    <span>{e.shape || '—'}</span>
                    {e.kind === 'skip' ? <em>跳连</em> : null}
                  </button>
                ))}
              </div>

              {onDissect && ins.some((e) => e.kind === 'skip') ? (
                <button
                  type="button" className="btn"
                  onClick={() => { const s = ins.find((e) => e.kind === 'skip'); onDissect(s.from, s.to); }}
                >拆解这条跳连搬过来的通道</button>
              ) : null}

              <div className="so-links">
                <div className="so-links-title">输出流向（点击跳转）</div>
                {outs.length === 0 ? <span className="muted">无（网络终点）</span> : null}
                {outs.map((e) => (
                  <button type="button" key={e.from + '->' + e.to} className="so-link" onClick={() => onSelect(e.to)}>
                    <b>{e.to}</b>
                    <i>{byId.get(e.to) ? byId.get(e.to).block : ''}</i>
                    <span>{byId.get(e.to) ? byId.get(e.to).shape || '' : ''}</span>
                    {e.kind === 'skip' ? <em>跳连</em> : null}
                  </button>
                ))}
              </div>

              <button type="button" className="btn" onClick={() => onGoToLayer(selectedId)}>
                回中间查看这一层的数据
              </button>
            </>
          ) : null}

          <div className="so-skips">
            <div className="so-links-title">跨层跳连（{skips.length} 条）</div>
            <p className="so-hint">
              这些边在左侧列表里是看不到的 —— 颈部 Concat 把骨干不同层级的特征直接搬了过来，
              正是 FPN/PAN 的结构。
            </p>
            {skips.map((e) => (
              <div className="so-skiprow" key={e.from + '->' + e.to}>
                <button type="button" className="so-skip" onClick={() => onSelect(e.to)}>
                  <b>{e.from}</b>
                  <span>{byId.get(e.from) ? byId.get(e.from).shape : ''}</span>
                  <i>→</i>
                  <b>{e.to}</b>
                  <span>{byId.get(e.to) ? byId.get(e.to).block : ''}</span>
                  <em>跨 {e.span} 层</em>
                </button>
                {onDissect ? (
                  <button
                    type="button" className="so-skip-dissect"
                    onClick={() => onDissect(e.from, e.to)}
                    title="拆开看这条跳连搬过来的通道"
                  >拆解</button>
                ) : null}
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
