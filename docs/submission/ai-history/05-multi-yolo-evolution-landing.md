# AI 协同链 E：三代 YOLO 架构演进（v8 → 11 → 26）、端到端 NMS-Free 与启动概览页

> 阶段：国赛升级第二阶段（2026-12-21 至 2026-12-22）  
> 协同模式：人类决策产品方向 + Antigravity（分步架构设计 / 提示词编写 / 无头浏览器逐帧视觉审查）+ Codex（Step 9–14 逐步落地）  
> 对应真实提交：`aebd823`、`7eee59e`、`6bde378`、`72faaed`、`ec1f747`、`8d19ec2`

---

## 1. 架构跃迁动机

在完成反事实、C2PSA 注意力与探究实验后，项目面临一个核心升级问题：如何让学习者不仅看懂“YOLO11 自己怎么算”，更能直观理解 **YOLO 从 2023 到 2026 三代演进究竟改了什么**？

经架构评审与 GitHub 仓库容量测算（三代可视化 ONNX 合计约 33 MB，单文件最大 `12.71 MB`，远低于 GitHub 50 MB 警告线），团队确定将原本硬编码单模型 YOLO11n 的工程拆分为 **6 个递进 Step（Step 9–Step 14）**，逐个审查、逐个提交。

---

## 2. 六步演进与真实踩坑/修复闭环

### Step 9：多模型导出、拓扑提取与 PyTorch 数值校验管线（`aebd823`）

- **受控 Prompt 摘要**：
  > 引入 `tools/model_registry.py` 统一管理 `yolov8n / yolo11n / yolo26n` 路径与契约，升级 `export_onnx.py / export_graph.py / verify_onnx.py` 生成 `public/models/models.json` 及三代 ONNX、`layers.json(meta.arch)` 与 `graph.json`，同时严格保持根路径 `yolo11n_vis.onnx` 向后兼容。
- **真实踩坑与修复（Ultralytics 版本陷阱）**：
  - 首次导出 YOLO26n 时发现 `.venv312\Lib\site-packages\ultralytics` 版本偏旧，静默把 `YOLO26n` 降级成 `end2end=False` 的旧式 84×2100 头。
  - **根因修复**：在 `export_onnx.py` 与 `verify_onnx.py` 中优先将仓库内置 `ultralytics-main`（`8.4.7`）插入 `sys.path[0]`，成功导出原生 `end2end=True`、`reg_max=1` 的 YOLO26n（28 个输出张量：含 `output0 [1,300,6]` `xyxy`、`headRawTensor [1,84,2100]` 与 `headAnchorIndexTensor [1,300,1]` int64 索引）。
  - **数值验证**：`npm run verify:all` 校验三代模型逐张量与 PyTorch 原生前向一致，其中 YOLO26n `Gather` 锚点索引复算最大误差 `0.000e+00`。

### Step 10：前端多模型会话底座、双范式解码与通用 U 形架构布局（`7eee59e`）

- **受控 Prompt 摘要**：
  > 改造 `layers.js / runner.js / session.js` 支持 `models.json` 目录与热切换释放旧会话；全面参数化 `detect.js / headAnatomy.js / headReplay.js / causalTrace.js / occlusionScan.js` 支持 `DFL+NMS` 与 `YOLO26 端到端 xyxy` 双范式；在 `graphLayout.js` 中用 `inferArchSlots` 替换硬编码位置表，自动推导三代 U 形架构并支持 `C2f` 配色。
- **真实踩坑与修复（`int64` 张量跨 Worker 拷贝）**：
  - YOLO26n 导出的锚点索引张量 `Gather_12_output_0` 为 `int64`（JS 中为 `BigInt64Array`），直接按 `Float32Array` 复制会报错或丢精度。在 `runner.js` 中识别 `BigInt64Array` 并安全转换为 `Int32Array`，确保端到端检测框到 `2100` 锚点的精确溯源。

### Step 11–12：顶栏三代切换器与五大剖析浮层 + 第 5 关探究实验（`6bde378`、`72faaed`）

- **受控 Prompt 摘要**：
  > 替换顶栏静态徽标为 `ModelPicker` 三代切换器（切换时保留当前输入图并自动重推）；去除全站 `m10 / m23 / HEAD_INPUTS` 硬编码；升级 `HeadAnatomy` 双范式解剖（YOLO26n 隐藏 DFL 16-bin、第 4 步切换端到端 TopK 直出并禁用主界面 NMS 滑块）；新增第 5 关探究实验「端到端 NMS-Free 观察」并同步更新 `probe-challenges`。
- **实机视觉审查捕获并修复的 3 处界面缺陷**：
  1. `GraphView` 图例原先硬编码 `C3k2`，切到 YOLOv8n 时图例与节点 `C2f` 不符 → 改为根据当前模型算子集合动态生成图例；
  2. 折叠态 `.challenge-dock` 遮挡右侧 `DetectionList` 检测结果 → 调整定位避免遮挡右栏；
  3. 引导模式下若用户在非 YOLO11n 模型点击「新手引导」，步骤指向会错位 → 启动引导时自动平滑切回教学基线 YOLO11n。

### Step 13：三代架构全站视觉差异化与结构图原地快切（`ec1f747`）

- **人类关键反馈**：
  > “我自己粗略看了一下，怎么三个版本 YOLO 的架构图看起来很像？结合实际界面认真核对，给出全面的差异化修改建议。”
- **受控 Prompt 与落地**：
  - 在 `StructureOverlay` 右上角新增 `v8n | 11n | 26n` 原地快切分段条与代际演进摘要，无需关闭结构图即可同屏对比三代差异；
  - 在 `GraphView` 中提高非选中节点对比度，叠加三代专属演进微标（YOLOv8n 的 `v8 · DFL+NMS` 与 P5 末端 `无 C2PSA（v11 新增）` 虚线参考位；YOLO11n 的 `11 新增`；YOLO26n 的 `26 改进`、`26 NMS-Free`、`无DFL`、`TopK 300×6`）；
  - 将 `GraphView` 图例移至左下角彻底解决与右下角探究实验胶囊的碰撞；在 `PipelineList` 增加 3px 算子语义色边与 `ATTN` / `NMS-Free` 内联微标；修复 `HeadAnatomy` `.kv b` 标签折行。

### Step 14：三代演进启动概览页与按需权重加载（`8d19ec2`）

- **受控 Prompt 摘要**：
  > 在根路径 `/` 新增 `LandingPage` 启动概览页（1280×800 一屏无滚动条），展示项目定位、三代架构演进卡片与「直达 YOLO11n 并开启 13 步新手引导」入口；停留启动页时**严禁预加载任何 `.onnx` 权重**，仅用户点击卡片后按需加载目标模型并同步 URL 为 `?model=<id>`；在 `ModelPicker` 底部补充「返回启动概览页」按钮，并同步 `package.json` 全部 14 个探针至 `?model=yolo11n` 深链。
- **提交前逐帧审查捕获的 2 处精修**：
  1. **架构严谨性修正**：初版启动页 SVG 示意图中将 `+C2PSA / 无 C2PSA` 放在名为 `Neck` 的中间框内；审查指出 `m10 C2PSA` 实际位于 Backbone 末端（`m9 SPPF` 之后、FPN/PAN 之前），随即将中间框改为 `m10 注意力（接 FPN · PAN）`，与工作台左侧 `主干 BACKBONE` 栏 100% 一致；
  2. **卡片排版齐平**：将 YOLO26n 卡片中的 `NMS-Free 端到端` 精简为 `NMS-Free`，消除 `regMax 1` 孤行折行，使三张演进卡片在 1280×800 下完全齐平。
