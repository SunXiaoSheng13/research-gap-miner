# M1 浏览器动态走查补充（主会话执行）

| 项目 | 内容 |
| --- | --- |
| 报告版本 | v1.0（主会话补充证据，不是 Test 独立结论） |
| 日期 | 2026-11-29 21:26–21:31（+08:00） |
| 被测页面 | `http://localhost:3001/m1`（`06-mvp/public/m1.html`，mtime 21:23:55） |
| 服务 | 主会话启动的 3001 服务（PID 5180） |
| 方法 | Edge headless + CDP：真实设置 `#files`、提交表单、等待真实 LLM 完成、读取 DOM 可见性、截图；随后清空、上传伪 PDF、提交失败路径 |
| 语料 | `B2_廖婉晴等_大语言模型对劳动力需求的影响.pdf`（15 页，793,458 字节）；伪 PDF 为临时文本文件 |
| 限制 | 主会话执行，不是 Test 独立复测；Test 的 M1-01 复测为源码级/服务端页级 |

## 1. 成功路径

真实提交 1 篇 PDF，等待约 30 秒后：

- `#summary-section.hidden = false`，分析概览可见；
- 任务 ID、篇数、文献卡、正式缺口、E3、选题、已核验证据统计可见；
- `#documents-section` / `#cards-section` / `#gaps-section` / `#e3-section` / `#topics-section` 均 `hidden=false`；
- 文献行 1 条、文献卡 1 张、正式缺口卡 3 张、E3 卡 0 张、选题卡 3 张；
- 缺口卡显示 E1、类型、G-00x、涉及文献数、原文 quote、文件/页码、「原文已核验」徽章；
- 选题卡显示 T-00x、尺度、研究问题、方法路径、创新点、对比文献、证据；
- 截图：
  - `m1-ui-success2.png`
  - `m1-ui-gaps2.png`
  - `m1-ui-topics2.png`

摘要统计：

```text
1 / 1 篇数（上传/分析）
1 文献卡
3 正式缺口
0 E3 待核实
3 选题
4 已核验证据
```

## 2. 失败路径

清空后上传伪 PDF（文本改名 `.pdf`），提交：

- `#summary-section.hidden = true`；
- `#error-box.hidden = false`；
- 错误文案：`分析失败 · 阶段：上传校验 / 错误码：FILE_INVALID / 不是有效的 PDF 文件：gapdesk-bad.pdf`；
- `#start` 恢复可用；旧结果已清空；
- 截图：`m1-ui-failure.png`。

## 3. 结论

- M1-01（成功概览/任务 ID/warnings 不显示）在真实浏览器成功路径中**已闭环**；
- 失败路径的错误展示、结果清空、按钮恢复均正常；
- M1 核心链 UI 可操作，未发现死按钮；
- 仍不等同于完整 A1–A34 验收；E2/E3 真实样本、60 篇、导出、激活码、历史未覆盖。

## 4. 证据文件

- `C:\Users\hegua\Documents\paper\m1-ui-success2.png`
- `C:\Users\hegua\Documents\paper\m1-ui-gaps2.png`
- `C:\Users\hegua\Documents\paper\m1-ui-topics2.png`
- `C:\Users\hegua\Documents\paper\m1-ui-failure.png`
