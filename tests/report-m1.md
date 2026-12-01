# 测试报告 — 06-MVP M1 核心链（Test 独立执行）

| 项目 | 内容 |
| --- | --- |
| 报告版本 | Test M1 v1.0（首版） |
| 被测实现 | `06-mvp`（package.json 0.1.0；M1 README） |
| 测试日期 | 2026-11-29 21:13–21:21（+08:00） |
| 执行人 | Test（独立 Agent；未修改实现、验收标准或 01–05） |
| 测试依据 | `06-MVP开发计划.md` v0.1 §4 M1；`04-PRD.md` v0.5 A2/A3/A4/A24、E1/E2/E3、缺口/选题字段；`tests/report.md` M0；`CLAUDE.md` §3 |
| 服务 | `http://localhost:3001`，由主会话启动（Node PID 5180，21:11:39 启动）；Test 未另起监听 |
| 测试语料 | `B2_廖婉晴等_大语言模型对劳动力需求的影响.pdf`（793,458 字节，15 页）；`W07_AcemogluRestrepo_The_Wrong_Kind_of_AI_NBER25682_2019.pdf`（122,417 字节，15 页） |
| 安全 | 未读取/输出 `.env`；未输出 Key |
| 落盘说明 | Test 子代理写文件被策略阻止，本报告由主会话按 Test 返回内容落盘；结论仍属 Test |

环境：Windows 11 Home China 10.0.22631；Node v24.21.0；npm 11.19.0；PowerShell 5.1。

## 1. 用例与结果

统计：**23 个用例：19 PASS、1 FAIL（Minor UI）、3 N/A、0 BLOCKED；无 Blocker/Major。**

| 编号 | 目标 | 结果 | 证据摘要 |
| --- | --- | --- | --- |
| M1-T01 | 单元测试 | PASS | `m1-unit.js` 11/11 PASS；JSON/quote/E1-E2-E3/gapIds 覆盖 |
| M1-T02 | `/api/health` | PASS | 200；`{ok:true,service:'06-mvp',m0:true}` |
| M1-T03 | 不存在 job | PASS | 404；`JOB_NOT_FOUND`；不崩溃 |
| M1-T04 | 最小任务骨架 | PASS | POST /api/jobs 201；GET /api/jobs/:id 200；queued/0 |
| M1-T05 | 真实 analyze（2 篇） | PASS | 200；documents/cards/gaps/e3/topics/stats；job succeeded；96.7s |
| M1-T06 | stats 一致性 | PASS | 2/2/2；30 页；59,012 字符；cards=2；gaps=5；topics=5；verified=5 |
| M1-T07 | parse-pages 契约 | PASS | pageCount=15+15；页对象；B2 zh=13217/latin=4886；W07 latin=27434；textLength=sum(page.text.length) |
| M1-T08 | 正式缺口规则 | PASS | 5 条均 E1/formal；每条 ≥1 条 verified=true；无 E3 混入 |
| M1-T09 | E2 跨文献规则 | N/A（真实） | 本批 E2=0；单元测试构造的 E2 跨 A/B 通过、单篇降 E3 通过 |
| M1-T10 | E3 隔离 | N/A（真实） | 本批 E3=0；单元测试覆盖 E3 只入 e3 |
| M1-T11 | 证据独立复核 | PASS | 5/5 quote 在对应文件/页文本中独立匹配；页码：13/13/13/12/8 |
| M1-T12 | 选题规则 | PASS | 5 个；gapIds 均存在；各关联 1 条 E1；字段完整；证据 5/5 verified |
| M1-T13 | `/m1` 静态入口 | PASS | 200；上传/开始/文献卡/缺口/E3/选题/错误提示均存在 |
| M1-T14 | 死按钮/事件 | PASS | 无 `href="#"`；form submit/click/file input 绑定 |
| M1-T15 | 成功概览可见性 | **FAIL（Minor UI）** | `#summary-section` 初始 hidden；`resetResults()` 只设 true；全文件无 `=false`；job/warnings 不可见 |
| M1-T16 | 0 文件 analyze | PASS | 400；`NO_FILES` |
| M1-T17 | 0 文件 parse | PASS | 400；字段名提示 |
| M1-T18 | 伪 PDF analyze | PASS | 400；`FILE_INVALID` |
| M1-T19 | 伪 PDF parse | PASS（Minor 注记） | 200 + 英文 error；无 code（M0-05 遗留） |
| M1-T20 | 损坏 PDF analyze | PASS | 422；`NO_ANALYZABLE_DOCUMENTS`；job failed；未进 extract |
| M1-T21 | 11 文件 | PASS | 400；`TOO_MANY_FILES` |
| M1-T22 | 总页数/总大小上限 | N/A | 未构造 >500 页/>500MB；代码常量存在 |
| M1-T23 | Key 泄露检查 | PASS | 响应/页面/可读文件无 `sk-`/Bearer/LLM_*；日志仅代码审查 |

## 2. 真实 M1 结果

### 2.1 文档

| 文档 | 大小 | 页数 | textLength | 中文 | 拉丁 | 扫描/加密 |
| --- | --- | --- | --- | --- | --- | --- |
| B2 廖婉晴等 | 793,458 | 15 | 24,531 | 13,217 | 4,886 | false / false |
| W07 Acemoglu & Restrepo | 122,417 | 15 | 34,481 | 0 | 27,434 | false / false |

合计 2 篇、30 页、59,012 字符；2 张文献卡。

### 2.2 stats

| 指标 | 实测 |
| --- | --- |
| documents uploaded/parsed/analyzed | 2 / 2 / 2 |
| failed / excluded | 0 / 0 |
| pages / textLength | 30 / 59,012 |
| cards | 2 |
| candidates | 5 |
| formal gaps | 5 |
| E3 | 0 |
| topics | 5 |
| evidenceVerified / rejected | 5 / 0 |
| stageMs | parse 310；extract 26,301；gaps 50,239；topics 19,794 |
| durationMs / 客户端 | 96,679 / 96.7s |

### 2.3 缺口

| 缺口 | 等级 | 类型 | 来源/页 | 证据 |
| --- | --- | --- | --- | --- |
| G-001 仅评估短期效应，长期影响未研究 | E1 | 验证 | B2 p.13 | 1/1 verified |
| G-002 仅覆盖大型上市公司，代表性不足 | E1 | 数据 | B2 p.13 | 1/1 verified |
| G-003 中文职业暴露度缺本土化测度 | E1 | 方法 | B2 p.13 | 1/1 verified |
| G-004 AI 研发是否投向“错误类型 AI”缺决定性证据 | E1 | 验证 | W07 p.12 | 1/1 verified |
| G-005 AI 个性化教学能否提升教育生产率未知 | E1 | 应用 | W07 p.8 | 1/1 verified |

独立用 `/api/parse-pages` 页文本比对：5/5 匹配；无省略号；无需重定位；人工抽读未见明显语义错配。

### 2.4 选题

5 个（T-001…T-005），gapIds 均存在，各关联 1 条 E1；字段完整；证据 5/5 verified；`comparisonDoc` 与证据文件一致。

### 2.5 证据口径注记

- 正式缺口证据：5 条，5 条 verified，0 条未核验进入 formal。
- 文献卡层：7 条 quote，6 条 verified，1 条被拒（W07 `deÖitive` vs 原文 `deÖnitive`，差 1 字符，`QUOTE_NOT_FOUND`）。
- `stats.evidenceVerified=5` / `evidenceRejected=0` 仅统计正式缺口候选证据，不含文献卡层拒绝；README 未明确定义。

### 2.6 与 PRD 对照（仅事实，不构成验收）

| PRD 项 | 本次事实 | 说明 |
| --- | --- | --- |
| A2 缺口 ≥10 | 2 篇/5 条 | 非 60 篇基准，不判定 |
| A3 20 条证据定位 100% | 5 条/5 条 | 样本不足 20，不判定 |
| A4 选题 3–5 + E1 | 5 个，均关联 E1 | 仅本批事实 |
| A24 E3 独立/0 formal | 页面有 E3 区；本批 E3=0 | 真实降级未触发 |
| E2 | 0 条；跨文献未触发 | 单元测试覆盖；M2 前补真实样本 |
| E3 | 0 条；未混入 formal | 单元测试覆盖 |

## 3. 问题

### Blocker / Major

无。

### Minor

| 编号 | 问题 | 证据 | 影响 | 建议 |
| --- | --- | --- | --- | --- |
| M1-01 | 成功分析后概览/job/warnings 不显示 | `public/m1.html:307,468,611-647`；无 `summarySection.hidden=false` | 6 项统计、job ID、warnings 不可见；其他结果区正常 | Dev 在 `renderResult()` 或成功分支设 `hidden=false`，浏览器走查后复测 |
| M1-02 | parse-pages 伪 PDF 返回 200 + 英文 error，无 code | T19；M0-05 | 诊断接口可读性弱；analyze 路径已 400 FILE_INVALID | M4/A16 统一错误码 |
| M1-03 | 超时/重试/并发口径不一致 | PRD D-13 60s/3/3；06 计划 90s/3/3；代码/README 120s/2/串行 | A17/A9 前需统一 | PM/Dev 在 M2 前确认口径 |
| M1-04 | W07 连字伪字符进入证据 quote（deÖnitive/e¢ cient/di§erent） | parse-pages 页文本与 quote 一致，服务端核验通过；人工看 PDF 正常 | 导师视觉核对可能误认为乱码 | 证据展示/导出前清理连字伪字符，或纳入 A25/A3 抽样 |

## 4. M1 结论（Test 事实，不做最终验收）

- M1 核心链在 2 篇真实 PDF 上跑通：页级解析 → 真实文献卡 → 5 条 E1 正式缺口 → 5 个选题；API 必测项全部 PASS。
- 证据硬规则本批成立：5/5 正式证据在独立解析的对应页文本中匹配；无未核验证据进入 formal；5/5 选题证据 verified。
- 本批 E2=0、E3=0，真实跨文献 E2 与 E3 隔离未触发；单元测试覆盖规则；M2 前应补真实样本。
- 1 个 Minor UI（M1-01，可一行修复）；3 个 N/A；0 Blocker/Major。
- **建议：Dev 修复 M1-01 并做浏览器走查后，M1 API/核心链具备进入 Accept 的条件。** 本报告不构成 A1–A34 验收结论；最终验收权归用户。

## 5. 未覆盖/限制

- 未执行完整 A1–A34、60 篇基准、A2/A3/A4/A24 正式验收；
- 真实 E2/E3 未触发；仅单元测试覆盖；
- 未构造 >500 页/>500 MB/单文件 >50MB/100/101 文件边界；
- 未做浏览器动态走查；UI 结论基于服务端页面与源码；
- 未触发 401/402/429/5xx/超时/非法 JSON/空结果；
- 未执行 05 六步 UI、PDF 跳页、导出、激活码、历史；
- 未做 A3 20 条抽样、A21/A25 中文准确率地面真值；
- W07 连字编码仅记录 Minor，未系统评测字体/CID。
