# YOLO 架构演进与特征激活可视化工作坊

> 传智杯 AI 创新应用挑战赛 · 全国总决赛作品（AI 驱动的高交互教育与可视化赛道 · v2.0）  
> 仓库名沿用：`YOLOv11-Visualizer`（从省赛单模型 v1.0 全面演进为 `YOLOv8n → YOLO11n → YOLO26n` 三代跨架构可解释实验台）

- Git 提交日志：[`docs/submission/GIT_COMMIT_HISTORY.md`](docs/submission/GIT_COMMIT_HISTORY.md)（28 次真实细粒度提交）
- Prompt 历史快照：[`docs/submission/AI_PROMPT_HISTORY.md`](docs/submission/AI_PROMPT_HISTORY.md)（含 5 条完整协同链）
- 技术文档 PDF：[`docs/submission/pdf/YOLO-Architecture-Lab-Technical-Report.pdf`](docs/submission/pdf/YOLO-Architecture-Lab-Technical-Report.pdf)
- 演示视频脚本：[`docs/submission/DEMO_VIDEO_SCRIPT.md`](docs/submission/DEMO_VIDEO_SCRIPT.md)
- 技术栈：**Vite 8 + React 19 + Three.js + Canvas / SVG + onnxruntime-web（WASM Worker）**

---

## 核心亮点一览（v2.0 国赛版）

在纯浏览器本地加载 **YOLOv8n（2023）/ YOLO11n（2024）/ YOLO26n（2026）** 真实预训练 ONNX 权重，零后端、零 API Key，将一次真实前向传播拆解为**可观察、可对比、可干预、可证伪、可自动判题**的深度学习工作坊：

| 维度 | YOLOv8n（2023 基线） | YOLO11n（2024 注意力升级） | YOLO26n（2026 端到端范式） |
| --- | --- | --- | --- |
| 主干积木 | `C2f` | `C3k2` | `C3k2`（改进 `SPPF`/`C3k2`） |
| 末端自注意力 | 无 C2PSA | `m10 C2PSA`（2-Head · `10×10`） | `m10 C2PSA`（2-Head · `10×10`） |
| 检测头范式 | 解耦头 · `DFL (reg_max=16) + NMS` | 解耦头 · `DFL (reg_max=16) + NMS` | **端到端 One-to-One · 无 DFL (`reg_max=1`) · NMS-Free** |
| ONNX 算子 / 阶段 / 连边 | 448 算子 · 23 模块 · 26 节点 · 31 边（6 跳连） | 575 算子 · 24 模块 · 27 节点 · 32 边（6 跳连） | 708 算子 · 24 模块 · 27 节点 · 32 边（6 跳连） |
| 导出前向张量数 | **24 个**（`output0 [1,84,2100]`） | **26 个**（含 C2PSA `[1,2,100,100]`） | **28 个**（`output0 [1,300,6]` + Raw `[1,84,2100]` + Gather 索引 `[1,300,1]`） |
| ONNX 权重体积 | `12.71 MB` | `10.60 MB` | `9.81 MB` |

---

## 10 分钟极速复现（评审版）

### 环境要求

| 项目 | 要求 |
| --- | --- |
| Node.js | **≥ 22.12.0**（Vite 8、Rolldown、puppeteer-core 要求；实测 `24.21.0`） |
| npm | 随 Node 安装（实测 `11.19.0`） |
| 浏览器 | 支持 WebAssembly 的现代 Edge / Chrome / Firefox |
| Python / GPU | **运行时完全不需要**；仅在重新导出三代 ONNX 时才需要 Python 3.12 |
| 环境变量 / API Key | **不需要**，见 [`.env.example`](.env.example) |

### 复现步骤

```powershell
git clone https://github.com/TrueYuanZihao/YOLOv11-Visualizer.git
cd YOLOv11-Visualizer
npm ci               # 按 lockfile 安装；postinstall 自动同步 public/ort WASM
npm run dev          # 浏览器打开 http://localhost:5173/
```

- **默认入口 `/`**：先展示**三代 YOLO 架构演进启动概览页**（此时**零 `.onnx` 预加载**），可了解项目定位并按需选择进入 `YOLOv8n`、`YOLO11n` 或 `YOLO26n` 实验台，或点击右下角按钮直接进入 `YOLO11n` 并启动 13 步新手引导。
- **URL 深链直达**：访问 `http://localhost:5173/?model=yolo11n`（或 `yolov8n` / `yolo26n`）可跳过启动页直达指定模型实验台，并自动加载示例图执行一次真实前向。

### 常见问题：`Cannot find native binding`

若遇到 Rolldown 原生绑定缺失，通常是 Node.js 版本低于 `22.12.0` 或切换 Node 后沿用了旧 `node_modules`：

```powershell
nvm install 24.21.0
nvm use 24.21.0
node -v                 # 必须 >= 22.12.0
Remove-Item -Recurse -Force node_modules
npm ci
npm run dev
```

若终端处于 Conda `(base)` 环境，请先运行 `conda deactivate`，并用 `where.exe node` 确认指向 nvm 管理的 Node。

### 10 分钟评审体验路线

| 时间 | 动作 | 可核验成功标志 |
| --- | --- | --- |
| 0–1 min | 检查 Node / npm | `node -v` ≥ `22.12.0` |
| 1–4 min | `npm ci` → `npm run dev` | `public/ort/` 自动生成，本地端口就绪 |
| 4–5 min | 打开 `http://localhost:5173/` | 1280×800 一屏显示三代演进启动页，Network 面板无 `.onnx` 请求 |
| 5–6 min | 点击进入 **YOLO11n 实验台** | 顶栏显示 `前向完成 · … ms · 拿到 26 个张量`，检测到 `bicycle` 与 `person` |
| 6–7 min | 打开「网络结构图」，右上角快切 `v8n / 11n / 26n` | 同屏对比 `C2f`/`无 C2PSA 参考位` → `11 新增 C2PSA` → `26 NMS-Free / 无DFL / TopK 300×6` |
| 7–8 min | 切到 **YOLO26n** 打开「检测头解剖」第 4 步 | 右栏显示 `跳过 NMS · 压掉 0 个重复框`，自动触发第 5 关探究实验通关提示 |
| 8–9 min | 切回 **YOLO11n** 打开「C2PSA注意」与「反事实实验」 | 展示 `[1,2,100,100]` 真实注意力矩阵、手绘涂抹 23 层扰动传播与遮挡敏感度热力图 |
| 9–10 min | 点击检测框触发因果回溯，打开「探究实验 0/5」或「新手引导」 | 点亮 `m16/m19/m22` 上游路径、三尺度锚点与 13 步交互引导 |

### 生产构建与 14 个自动化探针验收

```powershell
npm run build                 # 生产构建（Vite 8，约 1s）
npm run probe                 # 主界面四视图 + 控制台零错误
npm run probe:layers          # 逐层冒烟测试
npm run probe:structure       # 结构图拓扑、跳连几何与排布切换
npm run probe:head            # 检测头四步、2100 锚点不变量与 NMS 回放
npm run probe:relations       # 层间关系、Concat 零差值(0.000000)与探针不变量
npm run probe:replay          # 前向回放时间轴与检测头阶段
npm run probe:causal          # 因果回溯 × 13 步新手引导全链路
npm run probe:session         # 按需 fetches、串行队列与 AbortSignal 中止
npm run probe:samples         # street / bus / zidane 三教学场景切换
npm run probe:counterfactual  # 手绘反事实沙盒 Δconf 与 23 层 L2 扰动
npm run probe:occlusion       # 遮挡敏感度扫描、Top-3 敏感区与中途取消
npm run probe:attention       # m10 C2PSA Softmax 行和=1.000000 与双头差异
npm run probe:challenges      # 5 关探究式互动实验自动判题（0/5 -> 5/5）
npm run probe:polish          # 左侧 RMS 能量条、3D 金字塔跳连弧线与顶栏防溢出
```

> 所有探针均在 `npm run dev` 运行期间通过无头 Edge 执行（已同步指向 `http://localhost:5173/?model=yolo11n` 深链）。

### 重新导出与校验三代 ONNX（可选，需 Python 3.12）

```powershell
npm run export:all        # 优先加载仓内 ultralytics-main (8.4.7) 导出三代可视化 ONNX
npm run export:graph:all  # 从三代 ONNX 计算图自动解析生成 graph.json
npm run verify:all        # 与 PyTorch 原生前向逐张量比对，含 YOLO26 Gather 索引零误差校验
```

### 仓库资产清单（约 49 MB，全部符合 GitHub 大小规范）

- **已入库**：全部前端与工具源码（`src/`、`tools/`）、三代模型可视化 ONNX + `layers.json` + `graph.json` + 目录清单 `public/models/models.json`（最大单文件 `yolov8n/model.onnx` `12.71 MB`）、三张教学示例图（`public/samples/street.jpg`、`bus.jpg`、`zidane.jpg`）、完整竞赛文档与截图（`docs/submission/`）。
- **已排除（可一键再生）**：`node_modules/`（`npm ci`）、`public/ort/`（`postinstall` 自动同步）、`dist/`（`npm run build`）、`.venv312/`、`shots/`、多余 `.pt` 权重。

---

## 系统工作原理与核心模块

```text
启动概览页 (/, 0 ONNX预加载) ──按需选择 YOLOv8n / YOLO11n / YOLO26n──▶ URL ?model=<id>
                                                                             │
street/bus/zidane ──letterbox(114灰边,320×320)──▶ Float32 NCHW ──▶ ORT WASM Worker (串行队列 + AbortSignal)
                                                                             │
                                         24 / 26 / 28 个真实图输出张量 ◀───────┘
       ┌─────────────────────────┬───────────────────────────┬──────────────────────────┐
  单层/3D/前向回放          结构图/层间Concat验证        检测头双范式解剖          C2PSA注意力 / 反事实归因
  (RMS能量+3D跳连弧线)     (通用U形布局+原地三代快切)   (DFL+NMS vs NMS-Free)     (手绘涂抹+遮挡热力图+5关闯关)
```

### 1. 启动概览页与多模型热切换（`LandingPage` + `ModelPicker`）

- 根路径 `/` 仅读取 3 KB 的 `models.json`，不触发任何 ONNX 权重下载；三代卡片用统一的内联架构示意图（`Backbone → m10 注意力 → Head`）和能力胶囊呈现从 `C2f` → `C3k2 + C2PSA` → `端到端 NMS-Free` 的演进脉络。
- 进入工作台后，可通过左上角 `ModelPicker` 或结构图右上角 `v8n | 11n | 26n` 分段条原地热切换模型（释放旧 WASM 会话、保留当前输入图并自动执行新模型前向推理），也可通过下拉菜单底部的「← 返回启动概览页」无损返回首页。

### 2. 主工作台四视图、多教学场景与前向回放

- **左侧流水线**：按 `Backbone / Neck / Head` 分组展示 26/27 个阶段，附算子语义色边、`ATTN` / `NMS-Free` 内联微标、跨层来路提示（如 `← m11 + m6`）及真实逐层 RMS 能量条。
- **中间四视图**：`2D 特征图`（单通道/PCA/均值/最大/L2 + 悬停像素级真实读数）、`通道网格`（能量 Top-12）、`3D 特征金字塔`（Three.js 渲染全部层切片 + 来自 `graph.json` 的真实跨层跳连发光弧线 + 里程碑防重叠标签与快捷视角）、`3D 通道堆叠`（激活值直接驱动地形高度）。
- **多教学场景图库**：顶栏内置 `street.jpg`（街景骑行，P4/P5 经典目标）、`bus.jpg`（公交与行人，P3 小目标与密集框对比）、`zidane.jpg`（人物领带，大小尺度并存），均基于 320 分辨率真实前向编写尺度看点，并支持拖拽上传任意本地图片。
- **前向回放**：从 `input` 走到 `output` 再衔接检测头解码（锚点网格 → 候选框 → NMS 抑制 / 端到端直出），支持倍速、`空格`/`← →` 快捷键与左侧列表自动滚动同步。

### 3. 真实 ONNX 网络结构图（通用 U 形布局 + 三代差异化）

- `tools/export_graph.py` 解析真实 ONNX 计算图算子与外来张量，自动生成 `graph.json`（非人工手画）；`src/state/graphLayout.js` 的 `inferArchSlots` 按分辨率带（P1–P5）与阶段列（Backbone / FPN / PAN / Head）自动推导三代 U 形架构，使 `m6→m12`、`m4→m15` 等跳连平直呈现。
- 针对三代架构差异叠加专属视觉语义微标：YOLOv8n 标注 `v8 · DFL+NMS` 并在 P5 末端绘制 `无 C2PSA（v11 新增）` 虚线参考位；YOLO11n 标注 `11 新增`；YOLO26n 标注 `26 改进`、`26 NMS-Free`、`无DFL`、`TopK 300×6`。

### 4. 双范式检测头解剖（DFL + NMS vs. 端到端 NMS-Free）

- **YOLOv8n / YOLO11n**：展示三路特征图（`1600 + 400 + 100 = 2100` 锚点）经置信度筛选后的重叠候选框，以及逐类贪心 NMS 抑制单步/自动回放。
- **YOLO26n**：导出 `output0 [1,300,6]`（端到端 `xyxy`）、`headRawTensor`（`[1,84,2100]`）与 `headAnchorIndexTensor`（`[1,300,1]` int64 锚点回溯索引），自动隐藏 DFL 16-bin 叙事，第 4 步切换为 **端到端直出（NMS-Free）**（`跳过 NMS · 压掉 0 个重复框`），同时禁用主界面右侧 NMS IoU 滑块。

### 5. `m10` C2PSA 双头真实自注意力剖析

- 导出 `m10` 内部真实的 Softmax 权重矩阵 `/model.10/m/m.0/attn/Softmax_output_0`（形状 `[1, 2, 100, 100]`，对应 P5 `10×10` 空间网格的 2 个注意力头）。
- 支持「单点关注 Q→K（含 Top-5 关注连线与数值读数）」「全局被关注度」与完整 `100×100` 矩阵联动，实时验证每行 Softmax 和严格等于 `1.000000` 并量化 `Head 0 vs Head 1` 的 L1 距离与余弦相似度。对无 C2PSA 的 YOLOv8n 自动置灰并给出架构原因提示。

### 6. 反事实实验台（手绘沙盒 + 遮挡敏感度归因热力图）

- **模式 A（手绘反事实沙盒）**：支持 114 灰块、纯黑遮挡、局部马赛克与确定性高斯噪声涂抹，以及 3 组快捷反事实实验；每次松手通过独立串行推理队列执行真实前向（不破坏主工作台状态），实时对比检测命运（`Δconf`、保留/骤降/消失/新增）、同层激活差值 `|Δ|` 与全网 23/24 层相对 L2 扰动传播曲线。
- **模式 B（遮挡敏感度热力图）**：仅拉取轻量 `output0` 通道（省去二十余个中间大张量拷贝）对 `4×4` / `6×6` / `8×8` 网格逐格渐进扫描，渲染双极性掉分/增分热力图，可叠加 `4×stride` 近似感受野同屏对比，支持随时 `AbortSignal` 中断及将 Top-3 关键敏感区一键带入沙盒查看全网扰动传播。

### 7. 检测框因果回溯、5 关探究实验与 13 步新手引导

- **因果回溯**：点击画布或右栏任意检测框，立即映射 P3/P4/P5 格点投影与 `4×stride` 近似感受野，点亮结构图上游传播路径，并支持一键带该检测框直达反事实实验台。
- **5 关探究式互动实验**：非阻塞悬浮抽屉内置 5 个由真实推理状态自动判题的实验——① 尺度分工侦探（`bus.jpg` P3 小目标）、② 验证 Concat 零计算本质（`maxDiff = 0.000000`）、③ 发现 C2PSA 双头分工、④ 最小破坏反事实挑战（带遮挡面积并集去重与星级评分）、⑤ 端到端 NMS-Free 观察（YOLO26n 第 4 步直出），进度本地持久化。
- **13 步交互式新手引导**：每一步绑定真实 UI 状态，必须完成对应点击/悬停/实验操作才解锁下一步；启动时若处于非 YOLO11n 模型会自动切回标准教学基线 YOLO11n。

---

## 真实 vs. 推断（诚实边界声明）

| 内容 | 性质与来源 |
| --- | --- |
| 三代模型逐层激活张量、统计、热力图、检测框 | **真实** 预训练 ONNX 权重本地前向计算结果 |
| 结构图连边、跨层跳连与 Concat 通道归属顺序 | **真实** ONNX 计算图自动提取（`maxDiff = 0.000000` 可逐元素验证） |
| `m10` C2PSA 注意力矩阵（`[1,2,100,100]`） | **真实** Softmax 输出（仅作用于 `m10` Split 后一半通道，不等同整网梯度归因） |
| 反事实沙盒 `Δconf`、同层 `|Δ|` 与遮挡敏感度热力图 | **真实** 输入像素干预后的前向结果（非反向传播 Grad-CAM 梯度） |
| YOLO26n 端到端直出与锚点回溯索引 | **真实** One-to-One `output0 [1,300,6]` 与 `Gather` 索引（导出校验 `0.000e+00`） |
| 近似感受野虚线框（`4 × stride`） | **教学近似估算**，用于直观比较 P3/P4/P5 覆盖尺度，非严格有效感受野 |
| 结构图 U 形排布坐标与层中文说明 | **可视化排布与教学解释**，连边与张量形状完全以 ONNX 事实为准 |
| 前向回放时间轴顺序与 NMS 8 段拆分 | **讲解顺序 / 展示切分**，逐类贪心 NMS 判定与被压框集合均来自真实解码 |

---

## 目录结构（精简）

```text
src/
  App.jsx                     主应用状态编排、URL 深链、按需加载与模型热切换
  state/
    graphLayout.js            通用 U 形架构自动推演 (inferArchSlots) + 依赖图布局
    challenges.js             5 关探究式互动实验自动判题状态机
  model/
    layers.js                 models.json 目录与各代 layers/graph 加载 + normalizeArch 契约兜底
    runner.js / ortWorker.js  ORT WASM 执行器（按需 fetches、int64 拷贝修复、会话释放）
    session.js                串行队列、AbortSignal 中止与 switchSession 热切换
    detect.js                 双范式检测解码（DFL+NMS / YOLO26 端到端 xyxy）
    headAnatomy.js / headReplay.js  双范式检测头解剖与回放状态计算
    relations.js              Concat 通道切分、能量占比与零差值验证
    attention.js              m10 C2PSA Softmax 解析、熵与双头差异统计
    counterfactual.js         涂抹干预、面积并集去重、Δconf 命运对比与逐层 L2 传播
    occlusionScan.js          output0 轻量通道渐进遮挡扫描引擎
    causalTrace.js            跨代检测框三尺度锚点与结构图上游路径回溯
    samples.js                street / bus / zidane 三套教学场景配置
  viz/                        2D/3D/SVG 渲染组件（FeatureCanvas, VolStack, GraphView, AnchorGrid, SyncPair, OcclusionMap 等）
  components/                 LandingPage, ModelPicker, StructureOverlay, HeadAnatomy, LayerRelations,
                              AttentionLab, CounterfactualLab, ChallengeDrawer, GuidedTour, ControlPanel 等
public/
  models/                     models.json + yolov8n/ + yolo11n_vis.onnx + layers/graph.json + yolo26n/
  samples/                    street.jpg, bus.jpg, zidane.jpg
  ort/                        onnxruntime-web WASM 运行时（postinstall 自动生成）
tools/
  model_registry.py / export_onnx.py / export_graph.py / verify_onnx.py   三代模型导出与校验管线
  probe*.mjs                  14 个无头 Edge 端到端自动化验收探针
docs/submission/              国赛提交全套材料（技术文档源与 PDF、Git 日志、Prompt 快照、视频脚本、高清截图）
```

---

## 已知限制

1. 运行时使用 CPU WebAssembly（最多 4 线程），未启用 WebGPU；在低配设备上 6×6 遮挡扫描约需 6–10 秒（已支持中途取消并保留已扫结果）。
2. 三代模型均按 `imgsz = 320` 导出，位置编码与 2100 锚点网格与之绑定；修改输入尺寸需重跑 `npm run export:all`。
3. 浏览器的 `onnxruntime-web` WASM 静态文件放在本地 `public/ort/` 以保证断网/校园网环境 100% 可复现，因此 `dist/` 构建产物偏大属预期行为。
4. YOLOv8n / YOLO11n 的框坐标在 ONNX 导出时已由内部 `DFL` 模块解码为 `cx, cy, w, h`，因此检测头解剖中不直接展示 16-bin 离散概率分布；而 YOLO26n 原生 `reg_max = 1` 无 DFL，页面已按真实模型特性区分说明。
5. `m10 C2PSA` 仅作用于 `m10` 内部 Split 拆出的半数通道（`128 / 256`）且运行在 `10×10` 粗网格，其权重反映的是自注意力块的空间加权路由，不等同于输入像素级梯度归因。
