# Git 提交历史

> 本文件由仓库的真实 Git 提交对象自动导出，用于竞赛材料审阅。完整、可验证的提交历史以 GitHub 仓库和本地 `.git` 目录为准。

## 仓库信息

- 仓库：https://github.com/TrueYuanZihao/YOLOv11-Visualizer.git
- 分支：main
- 提交总数：28
- 时间范围：2026-10-13 至 2026-12-22
- 最新提交：`8d19ec2`
- 导出日期：2026-12-22

## 核验方式

```powershell
git clone https://github.com/TrueYuanZihao/YOLOv11-Visualizer.git
cd YOLOv11-Visualizer
git log --reverse --oneline --decorate
git show <提交哈希>
```

## 提交列表（按时间正序）

## e2fbaf3 — 初始化YOLOv11可视化仓库，构建项目的初始版本。

- 提交：`e2fbaf302d91a02af5e45b8487e25446fb25e153`
- 日期：2026-10-13T21:57:17+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 README.md                  | 125 +++++++++
 index.html                 | 152 +++++++++++
 js/app.js                  | 661 +++++++++++++++++++++++++++++++++++++++++++++
 js/detector.js             | 255 +++++++++++++++++
 js/kernels.js              | 255 +++++++++++++++++
 js/pipeline.js             | 424 +++++++++++++++++++++++++++++
 js/render.js               | 247 +++++++++++++++++
 js/samples.js              | 193 +++++++++++++
 shots/preview-output.png   | Bin 0 -> 668839 bytes
 shots/preview-overview.png | Bin 0 -> 351659 bytes
 styles.css                 | 271 +++++++++++++++++++
 tools/shot.ps1             |  44 +++
 12 files changed, 2627 insertions(+)
```

## 04841d4 — 使用真实yolo11n权重；使用基于Node的Vite + React组件重构了前端。

- 提交：`04841d4804418e6aeaede1232172102ed8c8b4b5`
- 日期：2026-10-14T21:44:47+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 .gitattributes                          |   16 +
 .gitignore                              |   88 ++
 README.md                               |  196 +++--
 index.html                              |  164 +---
 legacy/README.md                        |  125 +++
 legacy/index.html                       |  152 ++++
 {js => legacy/js}/app.js                |    0
 {js => legacy/js}/detector.js           |    0
 {js => legacy/js}/kernels.js            |    0
 {js => legacy/js}/pipeline.js           |    0
 {js => legacy/js}/render.js             |    0
 {js => legacy/js}/samples.js            |    0
 styles.css => legacy/styles.css         |    0
 package-lock.json                       | 1379 +++++++++++++++++++++++++++++++
 package.json                            |   29 +
 public/models/layers.json               |  522 ++++++++++++
 public/models/yolo11n_vis.onnx          |  Bin 0 -> 10602142 bytes
 public/samples/street.jpg               |  Bin 0 -> 87447 bytes
 src/App.jsx                             |  438 ++++++++++
 src/components/ControlPanel.jsx         |  119 +++
 src/components/DetectionList.jsx        |   39 +
 src/components/PipelineList.jsx         |   47 ++
 src/components/StatPanel.jsx            |   60 ++
 src/components/Viewport.jsx             |  106 +++
 src/main.jsx                            |    5 +
 src/model/detect.js                     |   75 ++
 src/model/layers.js                     |   35 +
 src/model/ortWorker.js                  |   30 +
 src/model/preprocess.js                 |   40 +
 src/model/runner.js                     |   65 ++
 src/model/session.js                    |   93 +++
 src/styles.css                          |  241 ++++++
 src/viz/ChannelGrid.jsx                 |   67 ++
 src/viz/FeatureCanvas.jsx               |  208 +++++
 src/viz/VolStack.jsx                    |  308 +++++++
 src/viz/colormap.js                     |   45 +
 src/viz/field.js                        |  268 ++++++
 src/viz/render.js                       |   47 ++
 tools/export_onnx.py                    |  211 +++++
 tools/layers.mjs                        |   43 +
 tools/probe.mjs                         |  100 +++
 tools/sync-ort.mjs                      |   24 +
 tools/verify_onnx.py                    |   53 ++
 ultralytics-main/ultralytics/yolo11n.pt |  Bin 0 -> 5613764 bytes
 vite.config.js                          |   20 +
 45 files changed, 5217 insertions(+), 241 deletions(-)
```

## 110cdfa — 新增YOLOv11完整网络结构视图；能够直观展示输入数据的处理逻辑与每一层的特征图。 AI提示词：目前前端页面左侧的一系列卷积层都是顺序排列的，但真实的YOLOv11模型网络不是完全顺序排列的，颈部层会使用骨干层多个层级的信息作为输入。所以我想在前端页面里完整展示YOLOv11网络的真实结构，而不是简单的将每一层顺序放置。这个模型网络展示可以单独放在一个按钮触发的页面，或者直接将当前左侧列表变成一个可以拖动的二维图，点击图中的一个卷积层就可以在中间展示这个层中的数据是如何处理的。你可以根据实际情况进行页面的美化和功能的完善。

- 提交：`110cdfad99240176e4a5b162f262f7e5cda0c658`
- 日期：2026-10-15T09:30:25+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 .gitignore                          |   1 +
 README.md                           |  44 ++-
 package.json                        |   4 +-
 public/models/graph.json            | 595 ++++++++++++++++++++++++++++++++++++
 src/App.jsx                         |  55 +++-
 src/components/PipelineList.jsx     |  13 +-
 src/components/StructureOverlay.jsx | 159 ++++++++++
 src/model/layers.js                 |   7 +
 src/state/graphLayout.js            | 126 ++++++++
 src/styles.css                      | 137 ++++++++-
 src/viz/GraphView.jsx               | 263 ++++++++++++++++
 tools/export_graph.py               | 231 ++++++++++++++
 tools/probe-structure.mjs           | 145 +++++++++
 13 files changed, 1773 insertions(+), 7 deletions(-)
```

## eb493c6 — 加入完整YOLOv11可互动架构图，清晰展示Backbone、Neck、Head之间的连接关系。 AI提示词：目前左上角网络结构图将Backbone、Neck、Head层中的结构排成一列展示，我感觉这还是不够直观。我现在给你提供了YOLOv11 架构.svg作为网络结构参考，我希望左上角网络结构图以这种结构进行展示。YOLOv11 架构.svg的内容可能并不准确，请你根据实际情况进行判断。

- 提交：`eb493c6af792b94e3c8b607d13d519c0dbea54cf`
- 日期：2026-10-15T10:50:24+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 README.md                              |  40 ++++++-
 "YOLOv11 \346\236\266\346\236\204.svg" |   1 +
 src/App.jsx                            |   3 +
 src/components/StructureOverlay.jsx    |  14 ++-
 src/state/graphLayout.js               | 194 +++++++++++++++++++++++++++++++++
 src/styles.css                         |  15 ++-
 src/viz/GraphView.jsx                  |  76 ++++++++++---
 tools/probe-structure.mjs              |  44 +++++++-
 8 files changed, 359 insertions(+), 28 deletions(-)
```

## 496b69b — 增加检测头解剖模块；将特征图如何变成最终的检测定位框进行可视化。 AI提示词：1.我这个项目是想可视化展示YOLOv11如何处理图像。目前项目已经有了一些内容，但我觉得还是比较少，请你帮我分析一下，这个项目还能增加哪些可视化内容？ 2.请你帮我引入 检测头解剖 这个功能或模块,，应该对应你说的检测解码链路。因为目前的项目对于检测头是如何将特征图转换成锚点和分类这一块没有解释清楚，我希望引入这个模块，增加对于模型目标检测的理解。前端具体样式你根据情况制作，要求美观且和之前的风格一致。

- 提交：`496b69b7b25ca5b9e9adb6bbcece3769338f1ec9`
- 日期：2026-10-15T16:28:10+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 README.md                      |  45 ++-
 package.json                   |   3 +-
 src/App.jsx                    |  48 +++-
 src/components/HeadAnatomy.jsx | 624 +++++++++++++++++++++++++++++++++++++++++
 src/components/Viewport.jsx    |  13 +-
 src/model/detect.js            |  54 +++-
 src/model/headAnatomy.js       | 116 ++++++++
 src/styles.css                 | 132 ++++++++-
 src/viz/AnchorGrid.jsx         | 236 ++++++++++++++++
 tools/probe-head.mjs           | 213 ++++++++++++++
 10 files changed, 1462 insertions(+), 22 deletions(-)
```

## 272fb15 — 添加层与层之间关系的可视化模块；包括连续两层之间的对比图以及跨层连接之间的对比图。 AI提示词：1.我从大模型总结的建议中，看到：层与层的关系（目前完全空白，也是最能补"理解"的） - A/B 对比视图：左右并排两层同步缩放，专治 Upsample/Concat 前后（m6 / m11 / m12 三联，直接看到 Concat 就是把两摞通道拼起来）。 - 层间相似度矩阵：每层全局平均池化 → 25×25 余弦/CKA 热力图，回答"哪些层学到的表示其实很像"。这就是你最初想要的"层级权重/注意力"分析，而且不需要梯度、完全真实。 - 跳连拆解：点结构图里一条跳连，并排显示源层与目标层，并标出 m12 里哪段通道来自 m6（Concat 切分可从 graph 的输入顺序推出）。 我不太理解这个功能是在干什么，请你解释一下 2.请你进行A/B 对比 + 跳连拆解这两块功能模块的实现，通过此模块向用户展示层与层之间是如何进行交互的。具体排版和样式请你结合具体情况进行设计。

- 提交：`272fb15dc561b93ad12c4b352c3c624e4403d0bb`
- 日期：2026-10-15T20:16:52+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 README.md                           |  43 +++
 package.json                        |   3 +-
 src/App.jsx                         |  47 +++
 src/components/LayerRelations.jsx   | 657 ++++++++++++++++++++++++++++++++++++
 src/components/StructureOverlay.jsx |  33 +-
 src/components/Viewport.jsx         |  15 +
 src/model/relations.js              | 181 ++++++++++
 src/styles.css                      | 155 +++++++++
 src/viz/SyncPair.jsx                | 359 ++++++++++++++++++++
 tools/probe-relations.mjs           | 292 ++++++++++++++++
 10 files changed, 1776 insertions(+), 9 deletions(-)
```

## dc72239 — 增加自动播放图像处理功能；方便用户理解yolov11处理图像的全过程。 AI提示词：我记得在最开始不使用Node的版本中，主界面有一个可以自动播放图像处理过程的按钮，但在 后面有Node的版本中被去掉了。我想要添加一个前向回放按钮：时间轴/自动播放从 input 走到 output，左侧列表同步高亮 。按钮的具体位置你可以根据页面实际情况进行布局。

- 提交：`dc722399aaa33aa6d84bb443ce9fc02c19e0fd24`
- 日期：2026-10-16T11:21:44+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 README.md                       |  28 +++++++
 package.json                    |   3 +-
 src/App.jsx                     |  87 +++++++++++++++++++++
 src/components/PipelineList.jsx |  17 ++++-
 src/components/ReplayBar.jsx    |  78 +++++++++++++++++++
 src/components/Viewport.jsx     |  18 +++++
 src/styles.css                  |  65 ++++++++++++++++
 src/viz/FeatureCanvas.jsx       |   4 +-
 tools/probe-replay.mjs          | 162 ++++++++++++++++++++++++++++++++++++++++
 9 files changed, 456 insertions(+), 6 deletions(-)
```

## f724c88 — 自动播放功能中新增检测头的原理解析；方便用户理解检测头的机制原理。 AI提示词：目前的自动播放图对于检测头的机制一笔带过，直接从特征图跳到最终的输出图像。能不能将检测头的步骤也展示在自动播放中，比如先将图中所有的预选框都标出来，然后展示yolov11是如何从这些预选框中找到最终需要输出的框图的。具体原理肯定比这复杂，请你结合具体检测头步骤，完善目前的自动播放功能。

- 提交：`f724c88e789bee4297f1fb4998e6ffcb8b98428f`
- 日期：2026-10-16T14:20:29+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 README.md                    |  39 +++++++-
 src/App.jsx                  | 155 +++++++++++++++++++++++--------
 src/components/ReplayBar.jsx |  57 ++++++------
 src/components/Viewport.jsx  |  38 ++++++--
 src/model/headReplay.js      | 160 ++++++++++++++++++++++++++++++++
 src/styles.css               |  42 ++++++++-
 src/viz/AnchorGrid.jsx       |  20 +++-
 src/viz/HeadStage.jsx        | 107 ++++++++++++++++++++++
 tools/probe-replay.mjs       | 213 +++++++++++++++++++++++++++++++++----------
 9 files changed, 699 insertions(+), 132 deletions(-)
```

## a51daad — 增加新手引导按钮，介绍前端功能，方便用户使用网站。 AI提示词：我想要加入一个新手引导模式，目前的前端页面包含很多内容，对于专业的人来说很好理解，但是对于新手来说过于复杂。请你加入一个新手引导模式模块，该模块能引导用户主动操作前端页面，理解每个功能的意义。具体引导和界面风格，请你结合项目已有的内容进行设计。

- 提交：`a51daad129e10694e4342b68436106dbd20de291`
- 日期：2026-10-20T16:27:10+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 README.md                       |   9 +
 src/App.jsx                     |  83 ++++++-
 src/components/ControlPanel.jsx |   4 +-
 src/components/GuidedTour.jsx   | 483 ++++++++++++++++++++++++++++++++++++++++
 src/components/PipelineList.jsx |   1 +
 src/components/ReplayBar.jsx    |   1 +
 src/components/Viewport.jsx     |   2 +-
 src/styles.css                  | 110 +++++++++
 src/viz/FeatureCanvas.jsx       |   2 +-
 9 files changed, 684 insertions(+), 11 deletions(-)
```

## 78f9baf — 新增检测框回溯功能，将检测结果、检测头、结构图、特征图相关联，方便用户理解。 AI提示词：请你帮我实现功能：检测框因果回溯。点击任意检测框，自动高亮 P3/P4/P5 中命中的锚点，并在结构图中点亮 m16/m19/m22 → 颈部 → 骨干 的传播路径，同时在输入图上标出对应区域或近似感受野 。

- 提交：`78f9bafcdb4155720b8ac83eaefe663c008d76b2`
- 日期：2026-10-29T19:56:18+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 README.md                           |  2 +
 src/App.jsx                         | 58 +++++++++++++++++++++++-
 src/components/CausalTracePanel.jsx | 71 ++++++++++++++++++++++++++++++
 src/components/DetectionList.jsx    | 16 ++++---
 src/components/StructureOverlay.jsx | 16 ++++++-
 src/components/Viewport.jsx         | 19 +++++++-
 src/model/causalTrace.js            | 88 +++++++++++++++++++++++++++++++++++++
 src/styles.css                      | 65 +++++++++++++++++++++++++++
 src/viz/FeatureCanvas.jsx           | 45 ++++++++++++++++---
 src/viz/GraphView.jsx               | 84 +++++++++++++++++++++++++++++------
 src/viz/traceOverlay.js             | 81 ++++++++++++++++++++++++++++++++++
 11 files changed, 518 insertions(+), 27 deletions(-)
```

## ccd49f7 — 修复因果回溯功能未加载进引导界面的Bug。 AI提示词：因果回溯功能是否加载到了之前做的引导部分当中呢，请你确认一下。如果没有，请将其加入引导部分。

- 提交：`ccd49f7596648ab867054c97d7d6a9e4478339ff`
- 日期：2026-11-02T20:21:53+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 README.md                        |  2 +-
 src/App.jsx                      |  6 ++++++
 src/components/DetectionList.jsx |  2 +-
 src/components/GuidedTour.jsx    | 36 ++++++++++++++++++++++++++++++++++++
 4 files changed, 44 insertions(+), 2 deletions(-)
```

## cc62e0b — 对项目结构进行文档化介绍，提供竞赛提交需要的内容；删除非运行需要的额外文件；设定复现要求。

- 提交：`cc62e0b001dc29e841fa8b17fe50350838de2028`
- 日期：2026-11-03T10:54:51+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 .env.example                                       |  11 +
 .gitignore                                         |   3 +-
 .node-version                                      |   1 +
 .npmrc                                             |   1 +
 .nvmrc                                             |   1 +
 README.md                                          |  72 +-
 "YOLOv11 \346\236\266\346\236\204.svg"             |   1 -
 docs/submission/AI_PROMPT_HISTORY.md               |  74 ++
 docs/submission/DEMO_VIDEO_SCRIPT.md               |  90 +++
 docs/submission/README.md                          |  61 ++
 docs/submission/SUBMISSION_CHECKLIST.md            |  65 ++
 docs/submission/TECHNICAL_REPORT.md                | 792 +++++++++++++++++++++
 docs/submission/ai-history/01-network-topology.md  |  71 ++
 docs/submission/ai-history/02-detection-head.md    |  77 ++
 .../ai-history/03-guided-tour-causal-trace.md      | 131 ++++
 docs/submission/assets/causal-trace-graph.jpg      | Bin 0 -> 115242 bytes
 docs/submission/assets/causal-trace-input.jpg      | Bin 0 -> 157932 bytes
 docs/submission/assets/channel-grid.jpg            | Bin 0 -> 117913 bytes
 docs/submission/assets/feature-pyramid.jpg         | Bin 0 -> 102208 bytes
 docs/submission/assets/guided-tour.jpg             | Bin 0 -> 113054 bytes
 docs/submission/assets/head-anchors.jpg            | Bin 0 -> 118722 bytes
 docs/submission/assets/head-nms.jpg                | Bin 0 -> 124742 bytes
 docs/submission/assets/layer-relations.jpg         | Bin 0 -> 110420 bytes
 docs/submission/assets/network-architecture.jpg    | Bin 0 -> 101026 bytes
 docs/submission/assets/replay-candidates.jpg       | Bin 0 -> 139130 bytes
 .../pdf/YOLO11-Visualizer-Technical-Report.pdf     | Bin 0 -> 2331873 bytes
 docs/submission/report.css                         | 188 +++++
 legacy/README.md                                   | 125 ----
 legacy/index.html                                  | 152 ----
 legacy/js/app.js                                   | 661 -----------------
 legacy/js/detector.js                              | 255 -------
 legacy/js/kernels.js                               | 255 -------
 legacy/js/pipeline.js                              | 424 -----------
 legacy/js/render.js                                | 247 -------
 legacy/js/samples.js                               | 193 -----
 legacy/styles.css                                  | 271 -------
 package-lock.json                                  |   3 +
 package.json                                       |  10 +-
 shots/preview-output.png                           | Bin 668839 -> 0 bytes
 shots/preview-overview.png                         | Bin 351659 -> 0 bytes
 tools/check-node.mjs                               |  25 +
 tools/probe-causal-tour.mjs                        | 159 +++++
 tools/shot.ps1                                     |  44 --
 43 files changed, 1825 insertions(+), 2638 deletions(-)
```

## 8e38a89 — 完善README。

- 提交：`8e38a8995f5a2009d022aee9c4f31482c6a165ea`
- 日期：2026-11-03T23:13:25+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 README.md                             |   5 +-
 docs/submission/DEMO_VIDEO_SCRIPT.md  |  24 ++-
 docs/submission/GIT_COMMIT_HISTORY.md | 350 ++++++++++++++++++++++++++++++++++
 3 files changed, 371 insertions(+), 8 deletions(-)
```

## 49525b4 — 完善README.md

- 提交：`49525b4e002e2b9fe0431fa87a0de1dfb04d7b3f`
- 日期：2026-11-03T23:15:33+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 README.md | 2 ++
 1 file changed, 2 insertions(+)
```

## c27c90d — 增强推理通道：支持按需fetches、串行队列与AbortSignal取消，为反事实实验与批量遮挡扫描提供底座。 AI提示词：扩展runner/ortWorker/session支持按需提取指定输出张量(如output0)、串行队列防ORT并发冲突以及AbortSignal取消，并补充浏览器端probe-session验证。

- 提交：`c27c90da36316ab2ebdca3ac5e5e8231c8951531`
- 日期：2026-12-17T19:10:35+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 src/model/ortWorker.js  |  82 +++++++++++++--
 src/model/runner.js     |  60 ++++++++---
 src/model/session.js    | 148 +++++++++++++++++++++++++--
 tools/probe-session.mjs | 265 ++++++++++++++++++++++++++++++++++++++++++++++++
 4 files changed, 523 insertions(+), 32 deletions(-)
```

## 66a5bbc — 新增多教学场景预设图库与顶栏场景选择器：基于320分辨率真实推理配置street/bus/zidane三场景，换图接入AbortController防竞态并清理旧状态。 AI提示词：将顶栏示例图升级为配置驱动的教学场景下拉菜单，复用ultralytics经典测试图并按真实推理结果撰写尺度看点，补充probe-samples验证三图切换与1280宽布局。

- 提交：`66a5bbc356a83ec446502014ba646d4cfc0ae94c`
- 日期：2026-12-17T21:03:12+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 public/samples/bus.jpg          | Bin 0 -> 137419 bytes
 public/samples/zidane.jpg       | Bin 0 -> 50427 bytes
 src/App.jsx                     |  98 ++++++++---
 src/components/SamplePicker.jsx |  93 +++++++++++
 src/model/samples.js            |  43 +++++
 src/styles.css                  | 102 +++++++++++-
 tools/probe-samples.mjs         | 349 ++++++++++++++++++++++++++++++++++++++++
 7 files changed, 659 insertions(+), 26 deletions(-)
```

## dca4310 — 新增反事实实验台（手绘反事实沙盒）：支持灰块/黑块/马赛克/确定性噪声干预与快捷实验，实时对比检测命运Δconf、同层特征差值与23层相对L2扰动传播。 AI提示词：实现非破坏性反事实实验台浮层、交互涂抹画布与纯函数算法层，复用主界面decodeDetections与AbortController队列，补充probe-counterfactual端到端验证并保持1280宽顶栏不溢出。

- 提交：`dca43107361e37fff84d12f228d7e10567c2a215`
- 日期：2026-12-17T21:38:16+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 src/App.jsx                          |  41 +-
 src/components/CounterfactualLab.jsx | 720 +++++++++++++++++++++++++++++++++++
 src/model/counterfactual.js          | 425 +++++++++++++++++++++
 src/styles.css                       | 231 +++++++++++
 src/viz/PerturbCanvas.jsx            | 244 ++++++++++++
 tools/probe-counterfactual.mjs       | 340 +++++++++++++++++
 6 files changed, 1999 insertions(+), 2 deletions(-)
```

## e790a37 — 反事实实验台新增遮挡敏感度热力图（模式B）：复用output0轻量通道逐格渐进扫描，支持叠加4xstride近似感受野、Top-3敏感区一键带入沙盒与中途取消。 AI提示词：实现occlusionScan扫描引擎与OcclusionMap双极性热力图，采用同类别IoU>=0.30连续最高分避免阈值截断，并补充probe-occlusion验证归因不变量与中止恢复。

- 提交：`e790a377b302cc7e6b9cdeecc597a0921b223805`
- 日期：2026-12-17T22:17:27+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 src/App.jsx                          |   5 +-
 src/components/CounterfactualLab.jsx | 659 +++++++++++++++++++++++++++++------
 src/model/occlusionScan.js           | 257 ++++++++++++++
 src/styles.css                       | 115 ++++++
 src/viz/OcclusionMap.jsx             | 283 +++++++++++++++
 tools/probe-counterfactual.mjs       |   2 +-
 tools/probe-occlusion.mjs            | 397 +++++++++++++++++++++
 7 files changed, 1612 insertions(+), 106 deletions(-)
```

## 979fed9 — 串联因果回溯、反事实实验台与新手引导：支持从回溯面板和画布横幅带当前框直达遮挡实验，引导扩充为13步并更新探针。 AI提示词：给CounterfactualLab加上初始目标与模式参数，接通因果回溯入口和第11步引导，补齐package.json里的四个探针命令并跑通全链路测试。

- 提交：`979fed97331b3e3a4ca8e9e419456b147d6bf563`
- 日期：2026-12-17T22:56:01+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 package.json                         |   6 +-
 src/App.jsx                          |  25 +-
 src/components/CausalTracePanel.jsx  |  26 +-
 src/components/CounterfactualLab.jsx |  16 +-
 src/components/GuidedTour.jsx        |  52 +++-
 src/components/StructureOverlay.jsx  |   9 +-
 src/components/Viewport.jsx          |  17 +-
 src/styles.css                       |   9 +-
 tools/probe-causal-tour.mjs          | 478 +++++++++++++++++++++++++++--------
 9 files changed, 505 insertions(+), 133 deletions(-)
```

## 8f060f9 — 导出m10 C2PSA真实自注意力权重，新增交互式注意力剖析页面并整理顶栏布局。 AI提示词：更新export_onnx暴露m10的Softmax注意力矩阵[1,2,100,100]，实现10x10单点关注连线、全局被关注度与100x100矩阵交互，同时把顶栏剖析按钮分组收紧以保持1280宽度不溢出，补上probe-attention并更新已有探针为26张量。

- 提交：`8f060f9139c8e779dab53cae7e4d09b8bb5a059d`
- 日期：2026-12-21T15:56:07+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 package.json                    |   3 +-
 public/models/layers.json       |   6 +-
 public/models/yolo11n_vis.onnx  | Bin 10602142 -> 10602235 bytes
 src/App.jsx                     |  66 +++++-
 src/components/AttentionLab.jsx | 505 ++++++++++++++++++++++++++++++++++++++++
 src/components/Viewport.jsx     |  18 +-
 src/model/attention.js          | 207 ++++++++++++++++
 src/styles.css                  | 210 ++++++++++++++++-
 src/viz/AttentionCanvas.jsx     | 305 ++++++++++++++++++++++++
 tools/export_onnx.py            |  54 +++--
 tools/probe-attention.mjs       | 372 +++++++++++++++++++++++++++++
 tools/probe-counterfactual.mjs  |   6 +-
 tools/probe-occlusion.mjs       |   6 +-
 tools/probe-samples.mjs         |  14 +-
 tools/probe-session.mjs         |   4 +-
 15 files changed, 1727 insertions(+), 49 deletions(-)
```

## 2d91dba — 新增4个探究式互动实验闯关，全部按真实推理结果自动判题。 AI提示词：在counterfactual.js补上像素掩码并集去重的遮挡面积计算，实现尺度分工、Concat零差值、C2PSA双头分工和带星级评分的最小破坏挑战4个实验与非阻塞悬浮抽屉，支持localStorage持久化和probe-challenges全通关验证。

- 提交：`2d91dba711161c8d848a2b4d007dedf70575fe8d`
- 日期：2026-12-21T16:43:32+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 package.json                         |   3 +-
 src/App.jsx                          | 189 +++++++++++++
 src/components/AttentionLab.jsx      |  14 +
 src/components/ChallengeDrawer.jsx   | 151 ++++++++++
 src/components/CounterfactualLab.jsx |  37 ++-
 src/components/LayerRelations.jsx    |  23 +-
 src/model/challenges.js              | 200 ++++++++++++++
 src/model/counterfactual.js          |  32 +++
 src/styles.css                       | 138 ++++++++++
 tools/probe-challenges.mjs           | 518 +++++++++++++++++++++++++++++++++++
 10 files changed, 1302 insertions(+), 3 deletions(-)
```

## 620103d — 修复左侧能量条隐形Bug，统一顶栏语义微标并升级3D金字塔跳连弧线与标签防重叠。 AI提示词：补上.pipe-bar高度让左侧27层RMS条正常显示，把顶栏5个剖析按钮改成暗底五色语义圆点并加点阵背景和等宽数字；3D金字塔默认只显示里程碑与选中/悬停标签，画出graph.json里的真实跨层跳连发光弧线并配3个快捷视角，同步更新引导文案与probe-polish验证。

- 提交：`620103d98a7a3f52bf6e94e6f4dae908b86d6e4a`
- 日期：2026-12-21T19:10:56+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 package.json                  |   3 +-
 src/App.jsx                   |  17 +-
 src/components/GuidedTour.jsx |  14 +-
 src/components/Viewport.jsx   |   2 +
 src/styles.css                | 105 +++++++++++-
 src/viz/VolStack.jsx          | 365 +++++++++++++++++++++++++++++++++++++-----
 tools/probe-causal-tour.mjs   |   2 +-
 tools/probe-polish.mjs        | 318 ++++++++++++++++++++++++++++++++++++
 8 files changed, 766 insertions(+), 60 deletions(-)
```

## aebd823 — 升级多模型导出与拓扑校验，新增 YOLOv8n 与 YOLO26n 可视化 ONNX 及统一架构。 AI提示词：引入 tools/model_registry.py 统一管理三代模型路径，优先加载仓库内置 ultralytics-main 升级 export_onnx/export_graph/verify_onnx，生成 public/models/models.json 及 yolov8n/yolo11n/yolo26n 的 ONNX、layers.json(meta.arch) 与 graph.json，

- 提交：`aebd823666557e29a35341b71995a08a246a6be8`
- 日期：2026-12-21T21:04:06+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 package.json                      |   3 +
 public/models/graph.json          |   2 +-
 public/models/layers.json         |  47 +-
 public/models/models.json         |  84 ++++
 public/models/yolo11n_vis.onnx    | Bin 10602235 -> 10601281 bytes
 public/models/yolo26n/graph.json  | 595 ++++++++++++++++++++++++
 public/models/yolo26n/layers.json | 569 +++++++++++++++++++++++
 public/models/yolo26n/model.onnx  | Bin 0 -> 9809413 bytes
 public/models/yolov8n/graph.json  | 575 +++++++++++++++++++++++
 public/models/yolov8n/layers.json | 552 ++++++++++++++++++++++
 public/models/yolov8n/model.onnx  | Bin 0 -> 12708095 bytes
 tools/export_graph.py             | 286 +++++++-----
 tools/export_onnx.py              | 933 +++++++++++++++++++++++++++++++-------
 tools/model_registry.py           | 181 ++++++++
 tools/verify_onnx.py              | 344 ++++++++++++--
 15 files changed, 3831 insertions(+), 340 deletions(-)
```

## 7eee59e — 重构前端多模型会话底座、双范式检测解剖算法与通用 U 形架构自动布局。 AI提示词：在 layers.js 补齐 models.json 加载与 normalizeArch 契约兜底；在 runner.js/session.js 修复 int64 张量拷贝并支持按模型热切换与旧会话释放；让 detect/headAnatomy/headReplay/causalTrace/occlusionScan 全面参数化支持 NMS 与 YOLO26 端到端 xyxy 双范式；在 graphLayout.js 用 inferArchSlots 自动推导三代 U 形架构并支持 C2f 配色，在 VolStack.jsx 参数化里程碑标签与跳连计数。

- 提交：`7eee59ee005d4481f8f5b6733863824d9b31ba1b`
- 日期：2026-12-21T21:34:50+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 src/model/causalTrace.js   |  32 +++++--
 src/model/detect.js        |  57 +++++++++++--
 src/model/headAnatomy.js   |  28 ++++--
 src/model/headReplay.js    | 115 ++++++++++++++++++++++++-
 src/model/layers.js        | 207 +++++++++++++++++++++++++++++++++++++++++++--
 src/model/occlusionScan.js |  57 ++++++++++---
 src/model/runner.js        |  56 ++++++++++--
 src/model/session.js       | 135 ++++++++++++++++++++++-------
 src/state/graphLayout.js   | 203 ++++++++++++++++++++++++++++++++++----------
 src/viz/VolStack.jsx       |  22 +++--
 10 files changed, 779 insertions(+), 133 deletions(-)
```

## 6bde378 — 新增左上角 ModelPicker 三代模型切换器，实现主工作台架构拓扑与能力状态动态联动。 AI提示词：新增 ModelPicker 替换顶栏静态徽标，在 App.jsx 接入 models.json 与 switchModel 切换生命周期（保留当前输入图并自动重推），移除 m10/m23/HEAD_INPUTS 硬编码；同步联动 YOLOv8n 的 C2PSA 能力禁用态、YOLO26n 的 NMS-Free 徽标与 ControlPanel NMS 滑块禁用、Viewport/HeadStage/StructureOverlay 动态信息及 VolStack 里程碑刷新。

- 提交：`6bde378bbb058dba990c89ee54087ac49d099365`
- 日期：2026-12-21T22:11:34+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 src/App.jsx                         | 203 ++++++++++++++++++++++++++++++------
 src/components/ControlPanel.jsx     |  22 +++-
 src/components/ModelPicker.jsx      | 122 ++++++++++++++++++++++
 src/components/StructureOverlay.jsx |  11 +-
 src/components/Viewport.jsx         |  16 ++-
 src/styles.css                      | 114 +++++++++++++++++---
 src/viz/HeadStage.jsx               |   8 +-
 src/viz/VolStack.jsx                |   2 +-
 8 files changed, 433 insertions(+), 65 deletions(-)
```

## 72faaed — 完成五大剖析浮层与探究实验的跨模型适配，落地 YOLO26 端到端 NMS-Free 检测头解剖。 AI提示词：升级 HeadAnatomy 双范式展示（YOLO26 移除 DFL 16-bin、第 4 步切换端到端 TopK 直出并上报状态）；去硬编码适配 LayerRelations/CounterfactualLab/AttentionLab 与 GraphView 动态算子图例；修复折叠探究实验胶囊遮挡右栏问题；GuidedTour 启动自动回归 YOLO11n；新增第 5 个探究实验“端到端 NMS-Free 观察”并同步更新 probe-challenges。

- 提交：`72faaed63820b8f544b5b089771ab68ea5f4ca32`
- 日期：2026-12-21T23:58:54+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 src/App.jsx                          |  72 +++++-
 src/components/AttentionLab.jsx      |  14 +-
 src/components/ChallengeDrawer.jsx   |   7 +-
 src/components/CounterfactualLab.jsx |  58 +++--
 src/components/GuidedTour.jsx        |   4 +-
 src/components/HeadAnatomy.jsx       | 440 +++++++++++++++++++++++++----------
 src/components/LayerRelations.jsx    |  35 ++-
 src/model/challenges.js              |  61 ++++-
 src/styles.css                       |  17 +-
 src/viz/GraphView.jsx                |   7 +-
 tools/probe-challenges.mjs           | 126 ++++++++--
 11 files changed, 650 insertions(+), 191 deletions(-)
```

## ec1f747 — 强化三代 YOLO 架构全站视觉差异化，新增结构图原地快切与演进微标并修复图例/标签排版。 AI提示词：按模型代际增加克制的顶栏光带与 ModelPicker 主题微点；在 GraphView 提高非选中节点可读性并叠加 v8/11/26 关键演进节点微标与无 C2PSA 参考位，将图例移至左下角避免与探究实验胶囊重叠；在 StructureOverlay 增加 v8n/11n/26n 原地快切分段条与演进摘要；在 PipelineList 加入算子语义色边与 ATTN/NMS-Free 内联微标，在 DetectionList 补齐 NMS-Free 说明并修复 HeadAnatomy kv 标签折行。

- 提交：`ec1f747554a140d8461accbaedcd5b4ec8eed163`
- 日期：2026-12-22T12:52:48+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 src/App.jsx                         |  20 +++++-
 src/components/DetectionList.jsx    |  11 ++-
 src/components/ModelPicker.jsx      |   1 +
 src/components/PipelineList.jsx     |  19 +++++-
 src/components/StructureOverlay.jsx |  78 ++++++++++++++++-----
 src/styles.css                      | 132 ++++++++++++++++++++++++++++++++----
 src/viz/GraphView.jsx               |  72 +++++++++++++++++++-
 7 files changed, 296 insertions(+), 37 deletions(-)
```

## 8d19ec2 — 新增三代 YOLO 演进启动概览页，支持按需加载权重、URL 深链直达与一键返回首页。 AI提示词：新增 LandingPage 启动概览组件，在根路径展示项目定位、三代架构演进卡片与直达新手引导入口，仅在用户选择模型后按需加载对应 ONNX 权重，补充 ModelPicker 返回启动页入口并同步所有自动化探针至 ?model=yolo11n 深链

- 提交：`8d19ec2c86ef771c2418803c7770de718462530b`
- 日期：2026-12-22T16:41:41+08:00
- 作者：YuanShin <Yzh840146078@hotmail.com>

### 变更统计

```text
 package.json                   |  28 ++---
 src/App.jsx                    | 185 ++++++++++++++++++++++++++++--
 src/components/LandingPage.jsx | 246 +++++++++++++++++++++++++++++++++++++++
 src/components/ModelPicker.jsx |  22 +++-
 src/styles.css                 | 254 +++++++++++++++++++++++++++++++++++++++++
 5 files changed, 708 insertions(+), 27 deletions(-)
```
