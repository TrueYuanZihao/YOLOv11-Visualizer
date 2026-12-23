# AI 对话历史与 Prompt 快照

> 更新日期：2026-12-22（全国总决赛 v2.0 交付版）  
> 协同工具：Codex（VS Code 扩展，本地 JSONL 会话）+ Antigravity（架构设计、受控提示词编排、无头浏览器逐帧审计）  
> 项目：YOLO 架构演进与特征激活可视化工作坊（仓库 `YOLOv11-Visualizer`）

## 1. 证据说明与真实性分层

本目录记录了项目从 **2026-10-13 初始化**到 **2026-12-22 国赛 v2.0 完成**（共 **28 次细粒度 Git 提交**）的完整 AI 协同演进过程，分为两类严格标注来源的可核验证据：

1. **省赛阶段（`01`–`03`，2026-10-15 至 2026-11-02）**：直接从本机 Codex JSONL 会话导出的原始可见消息快照（已删除系统指令与冗余日志、脱敏本机用户名），保留原始会话 ID、时间与导出时 SHA-256 哈希；
2. **国赛升级阶段（`04`–`05`，2026-12-17 至 2026-12-22）**：采用「**人类目标拍板 + Antigravity 架构拆解/提示词编排/无头浏览器逐帧审查 + Codex 逐步编码实现**」的双 AI 协同工程流水线，共完成 14 次连续迭代提交（`c27c90d` → `8d19ec2`）。这两份快照与 `.git` 提交对象中记录的完整 `AI提示词`、实测探针数值及真实 Bug 修复闭环一一锚定，保留了踩坑与返工过程，不做美化裁剪。

| 快照文件 | 阶段 | 来源与核验锚点 | 起止时间 |
| --- | --- | --- | --- |
| [`01-network-topology.md`](ai-history/01-network-topology.md) | 省赛 v1.0 | Codex 会话 `01a13d92-903e-7f63-a7f8-0f792177e04e` · SHA-256 `746C7062...EC752446` | 2026-10-15 11:19 |
| [`02-detection-head.md`](ai-history/02-detection-head.md) | 省赛 v1.0 | Codex 会话 `01a13e87-4965-7a03-b1ee-83cef01ef44b` · SHA-256 `28C1F18C...8E33B6E` | 2026-10-15 15:46 |
| [`03-guided-tour-causal-trace.md`](ai-history/03-guided-tour-causal-trace.md) | 省赛 v1.0 | Codex 会话 `01a1571e-38d4-70d3-9344-c675413f88ec` · SHA-256 `479CA014...49B8A` | 2026-10-20 10:22 |
| [`04-counterfactual-attention-challenges.md`](ai-history/04-counterfactual-attention-challenges.md) | 国赛 v2.0 | 双 AI 协同 · 锚定 8 次真实提交 `c27c90d`–`620103d` | 2026-12-17 至 2026-12-21 |
| [`05-multi-yolo-evolution-landing.md`](ai-history/05-multi-yolo-evolution-landing.md) | 国赛 v2.0 | 双 AI 协同 · 锚定 6 次真实提交 `aebd823`–`8d19ec2` | 2026-12-21 至 2026-12-22 |

---

## 2. 五条完整 AI 协同 Prompt 链总览

### 链 A（省赛）：从线性层列表到真实 ONNX 网络结构图

文件：[`ai-history/01-network-topology.md`](ai-history/01-network-topology.md)

- **核心意图**：指出颈部存在跨层输入，要求把顺序列表升级为可拖动、可点击的二维拓扑。
- **落地提交**：`110cdfa`、`eb493c6`。
- **迭代与验收**：首轮线性 rank 布局不够直观，二轮改用“纵向分辨率、横向阶段”的 U 形架构排布，并严格从 ONNX 计算图提取 27 节点、32 连边、6 跨层跳连。

### 链 B（省赛）：检测头解剖，把 `output0` 还原为锚点、分类与 NMS

文件：[`ai-history/02-detection-head.md`](ai-history/02-detection-head.md)

- **核心意图**：补齐「特征图 → 锚点 → 类别分数 → 阈值 → NMS → 最终框」的解释链路，且必须与主界面共用同一份解码代码。
- **落地提交**：`496b69b`。
- **验收**：三尺度锚点 `1600 + 400 + 100 = 2100`；可断言的格点中心偏离不变量 12/12 通过。

### 链 C（省赛）：新手引导、检测框因果回溯与状态残留 Bug 修复

文件：[`ai-history/03-guided-tour-causal-trace.md`](ai-history/03-guided-tour-causal-trace.md)

- **核心意图**：构建必须完成真实操作才能推进的教练层；点击检测框联动三尺度锚点、近似感受野与结构图上游路径。
- **落地提交**：`a51daad`、`78f9baf`、`ccd49f7`。
- **Bug 闭环**：补入因果回溯步骤后，无头浏览器探针捕获离开步骤时状态残留，随后补齐清理逻辑并通过第 `10/12` 步验收。

### 链 D（国赛）：反事实实验台、m10 C2PSA 自注意力与探究式自动判题

文件：[`ai-history/04-counterfactual-attention-challenges.md`](ai-history/04-counterfactual-attention-challenges.md)

- **核心意图**：将系统从“被动观察”升级为“主动干预与探究证伪”——支持手绘涂抹反事实沙盒、逐格遮挡敏感度归因、导出 `m10 C2PSA` 真实双头 Softmax 注意力矩阵 `[1,2,100,100]`，并建设由真实推理自动判题的探究式闯关与 3D 金字塔跳连弧线。
- **落地提交**：`c27c90d`、`66a5bbc`、`dca4310`、`e790a37`、`979fed9`、`8f060f9`、`2d91dba`、`620103d`。
- **关键验收与 Bug 修复**：
  - 按需 `fetches` + 串行队列 + `AbortSignal` 杜绝 ORT 并发冲突；
  - `m10 C2PSA` Softmax 行和验证 `1.000000`，Head 0/1 差异 L1=`0.904964`；
  - 实机截图审查捕获左侧 `.pipe-bar` 能量条因缺高度隐形的 Bug 并修复回归。

### 链 E（国赛）：三代 YOLO 架构演进（v8 → 11 → 26）、端到端 NMS-Free 与启动概览页

文件：[`ai-history/05-multi-yolo-evolution-landing.md`](ai-history/05-multi-yolo-evolution-landing.md)

- **核心意图**：解除单模型硬编码，在浏览器本地统一支持 `YOLOv8n (2023)`、`YOLO11n (2024)` 与 `YOLO26n (2026)` 三代架构，落地端到端 One-to-One `NMS-Free` 检测头解剖、三代结构图原地快切与视觉差异化、以及零预加载的启动概览页。
- **落地提交**：`aebd823`、`7eee59e`、`6bde378`、`72faaed`、`ec1f747`、`8d19ec2`。
- **关键踩坑与修复闭环**：
  1. 排查并修复旧版 `site-packages/ultralytics` 静默把 YOLO26n 导出为 `end2end=False` 的陷阱，改为优先加载仓内 `ultralytics-main (8.4.7)`，`verify:all` 校验 Gather 索引误差 `0.000e+00`；
  2. 修复 `runner.js` 中 `BigInt64Array (int64)` 跨线程拷贝问题；
  3. 视觉审查修复 `GraphView` 硬编码图例、`.challenge-dock` 遮挡检测列表/图例、`HeadAnatomy` 标签折行；
  4. 视觉审查修正启动页 `ArchDiagram` 中 `C2PSA` 的架构归属表述（`Neck` → `m10 注意力 · 接 FPN · PAN`）并使三张卡片能力胶囊单行齐平。

---

## 3. 与 28 次 Git 提交的完整映射

| 阶段 | 提交范围 | 提交数 | 对应核心演进 |
| --- | --- | --- | --- |
| 初始原型与 React/ONNX 重构 | `e2fbaf3` – `04841d4` | 2 | 纯静态原型 → Vite + React + 真实 `yolo11n` ONNX |
| 省赛核心视图与引导闭环 | `110cdfa` – `49525b4` | 12 | 结构图、检测头解剖、层间关系、前向回放、12 步引导、因果回溯与文档化 |
| 国赛主动干预与注意力/闯关 | `c27c90d` – `620103d` | 8 | 串行可中断会话、三教学场景、手绘反事实沙盒、遮挡敏感度热力图、C2PSA 自注意力、探究实验、3D 跳连弧线与精修 |
| 国赛三代 YOLO 架构演进与首页 | `aebd823` – `8d19ec2` | 6 | 三代导出/校验管线、双范式解码与通用 U 形布局、`ModelPicker`、YOLO26 NMS-Free 剖析与第 5 关、全站视觉差异化、启动概览页与按需加载 |

---

## 4. 真实性边界

- 省赛 3 条快照（`01`–`03`）源自本地 Codex JSONL 原始导出，不声称评审可从公网直接打开原会话；国赛 2 条快照（`04`–`05`）整理自双 AI 协同过程并严格以 14 次真实 Git 提交及自动化探针输出为事实锚点。
- 为满足竞赛「可核验」要求，演示视频中仍专门预留至少 **2 分钟真实 IDE 对话与代码 Diff 复现片段**；本文字快照作为评审快速检索索引，与仓库 Git 历史及视频录屏互为印证。
- 仓库当前代码、`.git` 提交历史与 14 个自动化探针输出是最终事实来源。
