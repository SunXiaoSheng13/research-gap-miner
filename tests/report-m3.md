# 测试报告 — 06-MVP M3 异步批处理与持久化（Test 独立执行）

| 项目 | 内容 |
| --- | --- |
| 报告版本 | Test M3 v1.0 |
| 测试时间 | 2026-11-30 15:30–16:03（+08:00） |
| 执行人 | Test（独立 Agent；未修改实现/验收标准/01–05；未写文件） |
| 被测件 | `src/m3.js`（24,350 B）、`src/m3-store.js`（19,087 B）、`server.js`（23,671 B）、`public/app.html`（102,878 B）、`README.md`、`tests/m3-unit.js`、`data/app.db` |
| 依据 | `06-MVP开发计划.md` v0.3（M3）；`04-PRD.md` v0.5（A7/A9/A12/A16/A24/A26 参考）；README M3；`tests/report-m2.md`；CLAUDE.md §3 |
| 服务/浏览器 | `http://localhost:3001`；Edge 158 CDP `9225` 目标 `/app`；默认视口 746×483 |
| 落盘 | Test 不能写文件，主会话按其返回内容落盘；结论属 Test |

## 1. 结论

- **30 用例：24 PASS、1 FAIL、5 BLOCKED；0 Blocker、1 Major、4 Minor。**
- **M3 功能链通过**：`/app` 为 M3 异步页；202 + jobId/projectId；轮询阶段/进度；结果结构完整；刷新自动恢复；六步/分页/筛选/证据抽屉/失败状态/retry 入口/M4 占位均可用；无样例回退。
- **M3 60 篇目标 FAIL（M3-M01）**：当前批次总页数 ≤500；60×15=900 页，第 34 篇累计 510 页被拒；典型单批最多约 33 篇。需提高上限或重定 PRD 口径后重测。
- 不能判 M3 全部 PASS，也不能判完整 MVP/A1–A34。A9/A16 仅部分证据。

## 2. 真实数据

### 2.1 既有 3 篇任务 `0270eb1a`（复用，未重跑）

| 指标 | 实测 |
| --- | --- |
| 状态 | succeeded/done/progress=1/error=null/resultAvailable=true/retryable=false |
| 总耗时 | 93,865 ms（页面 93.9s） |
| 阶段 | parse 853ms、extract 11,714ms、gaps 45,663ms、topics 35,594ms |
| 文献/页/字符 | 3 / 45 / 86,473 |
| 文献卡/缺口/选题 | 3 / 6（E1=3、E2=3）/ 5 |
| 已核验证据 | 9（rejected=0） |
| 刷新恢复 | localStorage jobId → 自动进入第 2 步，3 文档、3/3/6/0/5/9 |

### 2.2 新增 1 篇 B2 任务 `026ab59e`

| 指标 | 实测 |
| --- | --- |
| POST | 202，70ms；jobId/projectId/queued |
| 轮询 | 2s extract 0.30；12s gaps 0.60；30s topics 0.84；54.45s succeeded |
| 总耗时 | stats 53,415ms；墙钟 54,446ms |
| 阶段 | parse 334ms、extract 11,421ms、gaps 17,984ms、topics 23,625ms |
| 文献/页/字符 | 1 / 15 / 24,531 |
| 卡/候选/正式缺口 | 1 / 4 / 3（全 E1） |
| E3 | 1（E3-001，未降级，独立待核实） |
| 选题/证据 | 3 / 3 verified |
| 空 content | 未出现 `LLM_EMPTY_CONTENT` |

### 2.3 损坏 PDF 失败夹具 `b0dd6eb3`

- 202 → failed/parse/progress 0.28，约 1.07s；
- `NO_ANALYZABLE_DOCUMENTS`；失败篇目 `PDF_PARSE_FAILED / Invalid PDF structure.`；2 warnings；result=null；retryable=true；LLM 0 次。

### 2.4 单元测试与 DB

- `m3-unit.js` 16/16 PASS（临时 DB；不调用 LLM）。
- `0270eb1a`：jobs succeeded；项目 ready；documents=3、pages=45、cards=3、gaps=6、topics=5、evidence 18；settings.results 存在。
- `026ab59e`：jobs succeeded；settings.results 存在；documents.path=null、sha256 存在（原始 PDF 未持久化）。

## 3. 用例统计

- 单元/API 8 条：T01–T08 PASS；
- UI 16 条：T09–T23、T30 PASS；
- 60 篇限制/未执行：T24 FAIL、T25–T29 BLOCKED；
- 覆盖：M3 异步 202/轮询、进度、job/result 结构、0/61 文件、重名、非 PDF、404、retry 边界、DB 持久化、刷新恢复两个 job、六步、分页/筛选、E3 独立、选题、证据抽屉、M4 占位、失败/retry、清空/无样例、死按钮、布局。

## 4. 问题

### Blocker

无。

### Major

| 编号 | 问题 | 证据 | 影响 | 建议 |
| --- | --- | --- | --- | --- |
| M3-M01 | 60 篇典型 15 页/篇超出批次 500 页上限 | `src/m3.js:24 MAX_M3_PAGES=500`；`validatePageCount` 累计 >500 抛 `PAGES_TOO_MANY`；app/README 写 500；单测 500 允许/501 拒绝 | 60×15=900，第 34 篇失败；单批无法 60；拆批丢失跨文献缺口聚合 | 提高到 ≥900（建议 1500），同步 app/README/单测/计划，补 60×15 夹具重测 |

### Minor

| 编号 | 问题 | 证据 | 影响 |
| --- | --- | --- | --- |
| M3-m01 | 选题证据抽屉缺 E1/E2 等级徽章（M2-01 继承） | app.html 选题证据调用未传 `gapLevel`；选题抽屉只有「原文已核验」 | 同一证据从缺口/选题进入信息不一致 |
| M3-m02 | 全解析失败任务 retryable=true，点击 retry 返回 422 | `getJobPayload` 对 failed 一律 retryable；`createRetryJob` 无页面抛 `NO_PAGES_TO_RETRY` | 失败类型下重试入口无法成功；文案可读 |
| M3-m03 | E3 卡片 `originalLevel='E3'` 也显示「原 E3」 | app.html 仅判断 originalLevel 存在 | 暗示发生降级，可能误导 |
| M3-m04 | `/favicon.ico` 404（M2-02 继承） | CDP Log 404；无 JS 异常 | 控制台噪音 |

## 5. M3 结论

- **M3 功能面 PASS**（已执行 24 条）；异步、持久化、刷新恢复、六步 UI、失败隔离、retry 入口均可用。
- **M3 60 篇目标 FAIL**（M3-M01）；60 篇真实批量、A9 计时、A16 全量分类未执行。
- 建议 Accept 判「有条件通过/不通过」；先解决页数上限与 60 篇验收口径，再重测。本轮未修。
- 不判完整 MVP/A1–A34。

## 6. 限制

- 未跑 60 篇真实批量（成本/时间）；无 8GB/30 分钟/A9 证据；无 60 篇缺口分块真实召回。
- 既有 3 篇未重跑；新增 1 次单篇 LLM；计数受非确定性影响。
- 未重启共享服务做运行时恢复（仅 DB 持久化与单测 recoverInterruptedJobs）。
- 未执行运行中 UI 实时进度观察（API 轮询阶段迁移已验）；未测加密/扫描/非研究/混合批次、真实部分失败 retry 成功路径。
- 仅打开 4 个证据抽屉；未做 A3 20 条抽样。
- 仅 Edge headless 746×483；未测 Chrome/1366×768/移动端/读屏。
- M3 文件上限 60；PRD 100 文件/批未实现。
- 新建测试数据 `026ab59e`、`b0dd6eb3` 未删除；`/app` 当前加载 3 篇 `0270eb1a`。
