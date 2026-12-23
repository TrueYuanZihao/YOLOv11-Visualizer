# 竞赛提交材料索引（全国总决赛 v2.0）

更新时间：2026-12-22

## 可直接提交或上传的材料

| 官网要求 | 文件 | 状态 |
| --- | --- | --- |
| 技术文档 PDF | [`pdf/YOLO-Architecture-Lab-Technical-Report.pdf`](pdf/YOLO-Architecture-Lab-Technical-Report.pdf) | **15 页**，A4，含 15 张 2.0 高清实机截图，封面已填写 |
| 技术文档源 | [`TECHNICAL_REPORT.md`](TECHNICAL_REPORT.md) | 完成（v2.0 国赛版） |
| 打印样式 | [`report.css`](report.css) | 完成 |
| Git 提交日志 | [`GIT_COMMIT_HISTORY.md`](GIT_COMMIT_HISTORY.md) | 28 次真实细粒度提交（2026-10-13 至 2026-12-22） |
| Prompt 索引 | [`AI_PROMPT_HISTORY.md`](AI_PROMPT_HISTORY.md) | 完成（5 条完整协同链） |
| Prompt 快照 | [`ai-history/`](ai-history/) | 省赛 3 条原始快照 + 国赛 2 条双 AI 协同快照 |
| 演示视频脚本 | [`DEMO_VIDEO_SCRIPT.md`](DEMO_VIDEO_SCRIPT.md) | 完成（7 分 35 秒，含 ≥2 分钟真实 AI 协同段），待录制 |
| 提交检查清单 | [`SUBMISSION_CHECKLIST.md`](SUBMISSION_CHECKLIST.md) | 完成 |
| 10 分钟复现指南 | 仓库根目录 [`README.md`](../../README.md) | 完成（v2.0 三代架构与 14 探针） |
| 环境变量模板 | [`../../.env.example`](../../.env.example) | 完成，零密钥 |
| 界面截图 | [`assets/`](assets/) | 15 张 2.0 高清实机截图，已全部嵌入 PDF |

PDF 快照 SHA-256：`3E10B76EDC4EB4E2E204192162566F4050632AFD94BE5139ECEEBC212AC0BECE`

## 仍须人工完成

1. 按 [`DEMO_VIDEO_SCRIPT.md`](DEMO_VIDEO_SCRIPT.md) 录制 5–8 分钟 1080p MP4（至少 2 分钟真实 IDE AI 协同与 Bug 修复过程）；
2. 将最终提交提交至 GitHub 并确认仓库 `https://github.com/TrueYuanZihao/YOLOv11-Visualizer.git` 为 Public；
3. 将录好的 `演示视频.mp4` 放入桌面国赛提交包并补填 `视频和代码.txt` 中的视频链接（如使用网盘/B站外链），随后通过大赛官网完成上传。

## 重新生成 PDF

需要 Pandoc 3.x 与 Microsoft Edge（或仓内 `puppeteer-core`）：

```powershell
cd docs/submission
pandoc TECHNICAL_REPORT.md -f markdown+raw_html -t html5 -s `
  --embed-resources --resource-path=. --css=report.css `
  --metadata charset=utf-8 `
  --metadata pagetitle="YOLO 架构演进与特征激活可视化工作坊 · 技术报告" `
  -o pdf/report.html
```

再通过无头 Edge 打印 `pdf/report.html` 为 A4 `pdf/YOLO-Architecture-Lab-Technical-Report.pdf`（无页眉页脚、保留背景色）。
