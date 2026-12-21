/* 中间视口：2D 特征图 / 通道网格 / 3D 特征金字塔 / 3D 通道堆叠 */
import FeatureCanvas from '../viz/FeatureCanvas.jsx';
import ChannelGrid from '../viz/ChannelGrid.jsx';
import VolStack from '../viz/VolStack.jsx';
import HeadStage from '../viz/HeadStage.jsx';
import ReplayBar from './ReplayBar.jsx';

const TABS = [
  { value: '2d', label: '2D 特征图' },
  { value: 'grid', label: '通道网格' },
  { value: 'pyramid', label: '3D 特征金字塔' },
  { value: 'channels', label: '3D 通道堆叠' },
];

export default function Viewport(props) {
  const {
    view, setView, layer, tensor, shape, inputTensor, inputCanvas, dets, imgsz,
    viz, setViz, energy, stackItems, stackProgress, stackMode, onSelect,
    skipEdges,
    resetSignal, isDetectLayer, onOpenHead, version,
    onOpenRelation, concatInfo,
    replay, onReplayToggle, onReplayStep, onReplaySeek, onReplaySpeed, onReplayReset,
    headStage, causalTrace, onSelectDet, onClearTrace, onOpenCausalGraph,
    onOpenCounterfactual, onOpenAttention, arch, headInputs, milestoneKeys,
  } = props;

  const shownTensor = isDetectLayer ? inputTensor : tensor;
  // 1~3 通道的层（输入层 / Preprocess）本来就该按图像看
  const lowChannel = !!(shape && shape.C <= 3);
  const mapMode = (isDetectLayer || lowChannel) ? 'rgb' : viz.mapMode;
  const channelCount = shape ? shape.C : 0;

  return (
    <section className="viewport">
      <div className="tabs" data-tour="view-tabs">
        {TABS.map((t) => (
          <button type="button" key={t.value}
            className={'tab' + (view === t.value ? ' is-on' : '')}
            onClick={() => setView(t.value)}>{t.label}</button>
        ))}
        <div className="tabs-spacer" />
        <div className="tabs-info">
          {headStage ? <span className="pill warn">检测头阶段 · {headStage.stage.label}</span> : null}
          {causalTrace ? <span className="pill trace">因果回溯 · {causalTrace.sourceScale}</span> : null}
          {layer ? <span className="pill">{layer.id} · {layer.block}</span> : null}
          {stackProgress < 1 && view !== '2d' && view !== 'grid'
            ? <span className="pill warn">正在生成 3D 纹理 {Math.round(stackProgress * 100)}%</span>
            : null}
          {viz.threads ? <span className="pill dim">wasm ×{viz.threads}</span> : null}
        </div>
      </div>

      {replay && replay.stages && replay.stages.length ? (
        <ReplayBar
          stages={replay.stages}
          index={replay.index}
          playing={replay.playing}
          speed={replay.speed}
          touched={replay.touched}
          onToggle={onReplayToggle}
          onStep={onReplayStep}
          onSeek={onReplaySeek}
          onSpeed={onReplaySpeed}
          onReset={onReplayReset}
        />
      ) : null}

      <div className="viewport-body">
        {headStage ? (
          <>
            <div className="banner head">
              <span>
                <b>{headStage.stage.label}</b>（{headStage.stage.sub}）：{headStage.stage.desc}
              </span>
            </div>
            <HeadStage
              stage={headStage.stage}
              boxes={headStage.boxes}
              output={headStage.output}
              imgsz={imgsz}
              inputCanvas={inputCanvas}
              classNames={headStage.classNames}
              headInputs={headInputs}
              colormap={viz.colormap}
              gamma={viz.gamma}
            />
          </>
        ) : null}

        {isDetectLayer && !headStage ? (
          <div className="banner">
            <span>
              {arch && arch.end2end
                ? '这一层是端到端检测头输出，张量形状为 [1, ' + (arch.maxDet || 300)
                  + ', 6]（x1, y1, x2, y2, score, classId），由 One-to-One TopK 直接给出，不经过 NMS。'
                  + '因此这里显示 letterbox 后的输入图 + 真实检测框；上方「检测结果」面板里是所有检出目标。'
                : '这一层是检测头输出，张量形状为 [1, 84, N]（4 个框坐标 + 80 类分数），并不是图像网格。'
                  + '因此这里显示 letterbox 后的输入图 + 真实检测框；上方「检测结果」面板里是所有检出目标。'}
            </span>
            {onOpenHead ? (
              <button type="button" className="btn accent banner-cta" onClick={onOpenHead}>检测头解剖</button>
            ) : null}
          </div>
        ) : null}

        {concatInfo && !headStage ? (
          <div className="banner concat">
            <span>
              这一层是通道拼接：{concatInfo.segments.map((s) => s.from + ' ' + s.channels).join(' + ')}
              {' = '}{concatInfo.total} 通道。
              {concatInfo.segments.filter((s) => s.skip).map((s) => '其中 ' + s.from + ' 是跨层跳连搬过来的（' + s.channels + ' 通道）。').join('')}
              通道顺序就是 ONNX 算子的输入顺序，可以在「层间关系」里拆开验证。
            </span>
            {onOpenRelation ? (
              <button type="button" className="btn accent banner-cta" onClick={onOpenRelation}>拆开看</button>
            ) : null}
          </div>
        ) : null}

        {layer && layer.attentionTensor && !headStage ? (
          <div className="banner attn-banner">
            <span>
              这一层是 <b>{layer.id} · C2PSA 位置敏感自注意力</b>：内部在 P5 的 10×10（stride=32）网格上运行 2 头自注意力，
              且仅作用于 Split 拆分出的一半通道（128 / 256）。打开专属视图可查看真实 Softmax 权重、Top-5 关注目标与 Head 差异。
            </span>
            <button
              type="button"
              className="btn accent banner-cta"
              data-banner-attention
              disabled={!onOpenAttention}
              onClick={onOpenAttention}
            >查看 C2PSA 自注意力</button>
          </div>
        ) : null}

        {causalTrace && !headStage ? (
          <div className="banner trace">
            <span>
              正在回溯 <b>{causalTrace.detection.className}</b>：
              预测来自 {causalTrace.sourceId} 的 {causalTrace.sourceScale} 锚点。
              图中彩色格点是三个尺度的位置投影，虚线框是近似感受野。
            </span>
            {onOpenCausalGraph || onOpenCounterfactual ? (
              <div className="banner-trace-actions">
                {onOpenCausalGraph ? (
                  <button type="button" className="btn accent banner-cta" onClick={onOpenCausalGraph}>查看传播路径</button>
                ) : null}
                {onOpenCounterfactual ? (
                  <button
                    type="button"
                    className="btn banner-cta"
                    data-banner-counterfactual
                    onClick={onOpenCounterfactual}
                  >遮挡验证</button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {view === '2d' && !headStage ? (
          <FeatureCanvas
            tensor={shownTensor}
            layerId={layer ? layer.id : null}
            mapMode={mapMode}
            channel={viz.channel}
            colormap={viz.colormap}
            gamma={viz.gamma}
            rangeMode={viz.rangeMode}
            overlay={viz.overlay}
            showBoxes={viz.showBoxes}
            dets={dets}
            imgsz={imgsz}
            inputCanvas={inputCanvas}
            version={version}
            causalTrace={causalTrace}
            onSelectDet={onSelectDet}
            onClearTrace={onClearTrace}
          />
        ) : null}

        {view === 'grid' && !headStage ? (
          isDetectLayer
            ? <div className="empty">检测头输出是 [1,84,N] 的向量集合，没有通道网格可看。请切换到 3D 特征金字塔查看整体结构。</div>
            : (
              <ChannelGrid
                tensor={tensor}
                shape={shape}
                energy={energy}
                topK={12}
                colormap={viz.colormap}
                gamma={viz.gamma}
                rangeMode={viz.rangeMode}
                selectedChannel={viz.channel}
                onSelect={(c) => setViz((v) => ({ ...v, channel: c, mapMode: 'channel' }))}
              />
            )
        ) : null}

        {!headStage && (view === 'pyramid' || view === 'channels') ? (
          <div className="v3d-host">
            <VolStack
              items={stackItems}
              mode={stackMode}
              explode={viz.explode}
              heightScale={viz.heightScale}
              skipEdges={skipEdges}
              showLabels
              selectedKey={layer ? layer.id : null}
              onSelect={onSelect}
              autoRotate={viz.autoRotate}
              resetSignal={resetSignal}
              milestoneKeys={milestoneKeys}
            />
          </div>
        ) : null}
      </div>
    </section>
  );
}
