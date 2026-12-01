# M5 运行时测试报告（Test 独立执行）

| 项目 | 内容 |
| --- | --- |
| 报告版本 | Test M5 runtime v1.2（A13/D-11、A16 复核更新；上一版快照 `versions/runtime-m5-report_v1.1_1201.md`；v1.0 快照 `versions/runtime-m5-report_v1.0_1201.md`） |
| 测试时间 | 原始 M5 运行时 2026-12-01 09:45–09:51；A14 复核 11:01–11:15；A13/D-11 与 A16 复核 12:25–12:35（+08:00） |
| 执行人 | 独立运行时 Test 子代理（未兼任 Dev/Accept；未修改实现、验收标准或 01–05） |
| 被测服务 | `http://localhost:3001`；`/api/health` 返回 200；`ok:true`、`service:"06-mvp"`；Node 服务进程启动于 2026-12-01 12:25:31，已加载最终 A13/A16 版本 |
| 浏览器/工具 | Edge CDP `http://127.0.0.1:9225` 既有 `/app` target；Node v24.21.0 原生 `fetch` / `WebSocket`；视口 1440×1000（桌面） |
| 被测件（原始 M5 运行时） | `server.js` 48,303 B / sha256:6A9F5C1310516C3B；`public/app.html` 251,860 B / 882D1BABF04705A4；`src/m3.js` 38,623 B / 335C3AC8F5969161；`src/pipeline.js` 42,781 B / F8867B29991CFEFB；`src/report.js` 21,235 B / 42FBC907FC33088A；`src/export.js` 35,498 B / 93A9DEAD91567BCD |
| 被测件（A14 复核时点） | `server.js` v0.11 50,535 B / B0E0E49900673835；`src/m3.js` v0.9 47,174 B / 66877B957B72ADE9；`public/app.html` v0.11 260,746 B / 79871CDDC2ADA6E0 |
| 被测件（A13/A16 复核时点） | `server.js` v0.11 50,535 B / B0E0E49900673835；`src/m3.js` 最终 68,223 B / 17BC69EB6D1DD044（D-11 + A16）；`public/app.html` 最终 262,440 B / 5ACA63AB3000CA27（A16 徽章 + A13 possible 徽章）；`tests/m5-dedup-unit.js` 28,481 B / 4B1B02DB7BBF3CB7；`tests/m5-classify-unit.js` 21,633 B / 75559140040797CE |
| 数据/任务 | 3 篇：`proj-66617304-44f5-4225-b84e-093d642ade44` / job `5dbc7a0a-c1e2-4732-afb6-37c80dcd504c`（3/6/5/5/8）；58 篇历史：`proj-31380510-7d9e-4033-a472-66d9767904b3` / job `aa085e6f-ac02-47c1-bc34-e14af7fee5cc`（58/50/30/4/4/41，9m5s）；**最终 58 篇：`proj-fdc4b55c-be02-439d-8b59-3be7285a0326`「M5最终代码58篇-复核」/ job `c2f0b861-9f13-4067-8fb5-94e1ac4d0343`（58 上传 / 49 分析 / 9 排除 / 0 失败；dedup 1 组 1、possible 0；29 缺口 / 5 选题 / 5 可行性 / 38 证据；610,359 ms；e3=1）**；A13 夹具：`proj-93ddc7d1-c143-4e0d-88b2-d04a6b48560d` / job `521f07d9-09fc-4f8a-bffd-0a6e33f95b1c`（2/1/1/1）；A14 复核用既有项目：`proj-b33e93ce-81c4-43db-8034-ac4a727c0dac` / job `8f01ae11-fb43-468e-a3cd-6e8b1ff66981`（stepMode=true，succeeded，1/3/3/3）与 `proj-2b8f02df-80f7-4bd8-9957-5e54058de47d` / job `5d302490-cf83-45c2-b01c-81a46662cfb5`（stepMode=true，旧运行 failed at feasibility） |
| 激活码 | 仅从 `data/activation-codes.txt` 的 test 行读取，全文以「测试码」代称；不输出明文。原始 M5 运行时 47/50；A14 复核 45/50；A13/A16 复核时 **43/50**（Test 仅 GET job/运行临时 DB 单测，未扣次），`testFlag:true` |
| 证据文件 | 原始 M5：`data/runtime-m5-results.json`、`data/runtime-m5-limit.json`、`data/runtime-m5-extra.json`、17 张 `data/runtime-m5-*.png`；A14 复核：`tests/m5-step-unit.js` 8/8、`tests/m4-unit.js` 17/17；A13/A16 复核：`data/runtime-m5-a13-a16-review.json`（最终 58 job 统计/排除码/W01-W02 去重）、`tests/m5-dedup-unit.js` 21/21、`tests/m5-classify-unit.js` 14/14；A3 20/20 采用主会话证据（未独立重跑） |

## 1. 结论

- **本轮指定的 M5 运行时范围：PASS。** A14 于 2026-12-01 09:48 原判 FAIL（当时未实现），11:01–11:15 复核改判 PASS；A13/D-11 与 A16 于 12:25–12:35 复核判定 PASS。
- **A13/D-11：PASS。** 独立运行 `tests/m5-dedup-unit.js` **21/21 PASS**（标题 bigram ≥0.90、全文 5-gram ≥0.85 合并；0.75/0.65 possible 不排除；NBER 页眉误合并修复；DOI/SHA-256 优先）；最终 58 job `c2f0b861…` 真实合并 W01/W02 同标题修订版为 1 组（`duplicateKind=title`），`possibleDuplicates=0`。A13 残余：possible 带未在真实数据中命中、双语运行时未重跑（单测覆盖）。
- **A16：PASS。** 独立运行 `tests/m5-classify-unit.js` **14/14 PASS**（FILE_ENCRYPTED/FILE_SCANNED/FILE_NON_RESEARCH/PDF_PARSE_FAILED、优先级、retry 重建、去重跳过非研究、58 批无误伤）；最终 58 job 9 排除 = 8 `FILE_SCANNED` + 1 去重，0 非研究/0 加密/0 失败。残余：最终 58 未出现真实加密/非研究/损坏样本，这三条实时路径仅单测覆盖。
- **最终 M5 统计（当前实现）：M5 运行时 31 PASS / 0 FAIL / 0 BLOCKED；A13/A16 复核 PASS；相关单元 60/60（m5-dedup 21 + m5-classify 14 + m5-step 8 + m4 17），另 m3-unit 21/21。** 原始运行时 31 项历史记录为 30 PASS / 1 FAIL（当时 A14 缺失），A14 复核后 31/31；A1–A34 全量仍未执行（见 §5），不判完整 MVP。
- **0 Blocker / 0 Major / 0 Minor（实现）。** 原 A14 Major 已关闭；A13/A16 未发现实现缺陷；另 1 项文档观察：`06-mvp/README.md` 第 522 行仍写「未实现逐步模式（A14）」，与同文件第 58 行及实现矛盾，建议主会话更新（不影响 A14 PASS）。
- **A14 仍 PASS（残余未证）**：取消按钮 UI 点击未独立执行（后端 cancel 单测覆盖）；跨重启继续未实测（设计明确不支持，单测覆盖 paused→interrupted）；一键模式 UI 暂停未独立点击（后端单测覆盖一键显式 pause）；逐步项目导出未独立点击；暂停中刷新同进程继续未实测。
- 第 1–4 步四张主图均真实渲染（非占位/样例）：第 1 步环形图、第 2 步方法×场景气泡图、第 3 步缺口类型×等级堆叠柱、第 4 步缺口→选题矩阵；点击气泡/柱段/矩阵点/矩阵行/列标题均产生真实筛选或跳转；四图口径文字均存在。
- A28 排名、2 位小数排序分、分数组成、公式一致性通过；A29 三个新字段与对比文献 PDF 通过；100/101 边界通过；58 项目 1–6 步、7 章预览、Word/PDF 下载通过（历史 job `aa085e6f…`；最终 job `c2f0b861…` 未重跑 UI 导出，见 §5）。
- 整个 UI 流程 **0 JS 异常、0 控制台错误、0 HTTP 4xx/5xx**（UI 流程内）；独立 101 边界测试按预期返回 400，不属于 UI 异常。
- 未重跑 3 篇/58 篇 LLM；未删除 58/3/A13 项目；原始 M5 项目数 13→13、47/50；A14 复核 45/50；A13/A16 复核时现有 17 个项目、激活码 **43/50**（Test 仅 GET job/运行临时 DB 单测，未创建任务、未扣次）。

## 2. 用例表（按必测项）

状态均为 Test 独立执行所得；截图位于 `data/`。用例表按必测项映射，存在跨项引用：`M5-A28-04` 与 `M5-58-08` 为同一次 58 E2 页检查，`M5-A29-03` 与 `M5-58-04`、`M5-A13-03` 与 `M5-58-01` 为同一检查的跨项引用，`M5-100-03` 为单元旁证；§1 的 31 项指原始 M5 运行时（29 主 UI + 1 补充 UI + 1 API），§2.6A 的 A13/D-11、A16 复核为后续新增证据，不混入 31 项计数。

### 2.1 第 1–4 步图表与交互（3 篇项目）

| 编号 | 用例 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| M5-CH-01 | 第 1 步环形图真实渲染 | PASS | `svg.donut-svg` 存在；中心「3 / 篇上传」；1 个可分析分段；图例「上传 3 / 解析 3 / 可分析 3 / 排除 0 / 失败 0」；口径文字完整；`runtime-m5-step1-donut.png` |
| M5-CH-02 | 点击环形图例跳第 2 步并应用解析状态 | PASS | 点「可分析」后进入第 2 步，`#docs-status=parsed`，计数「共 3 篇 · 本页 1–3」，3 张文献卡 |
| M5-CH-03 | 第 2 步方法×场景气泡图真实渲染 | PASS | `svg.bubble-svg`；3 个气泡且计数和为 3；`aria-label` 含「方法 × 场景主题气泡图」；口径文字含关键词粗分/单格计数说明；`runtime-m5-step2-bubble.png` |
| M5-CH-04 | 点击气泡筛选文献，清除后恢复 | PASS | 点「深度学习 × 就业」（1 篇）→ chip「主题：深度学习 × 就业」，计数「共 1 篇」/1 卡；清除后「共 3 篇」/3 卡 |
| M5-CH-05 | 第 3 步缺口类型×等级柱图真实渲染 | PASS | 4 个柱段：方法×E1 1、数据×E1 1、验证×E1 2、验证×E2 2；图例 E1·4 条 / E2·2 条；口径含排序分公式；`runtime-m5-step3-bars.png` |
| M5-CH-06 | 点击柱段按类型+等级筛选 | PASS | 点「方法 × E1」→ chip「缺口筛选：方法 × E1」，下拉同步，计数「共 1 条」；清除后「共 6 条」/5 卡 |
| M5-CH-07 | 第 4 步缺口→选题矩阵真实渲染 | PASS | `svg.assoc-svg`；6 行 × 5 列；6 个关联点（与 API 计算的 6 条关联一致）；口径文字完整；`runtime-m5-step4-matrix.png` |
| M5-CH-08 | 点击矩阵点/行跳第 3 步并定位缺口 | PASS | 分别点 G-001 关联圆点与 G-001 行标签 → 均进入第 3 步；`G-001` 缺口卡存在并带 `jump-flash` 高亮；行点击记录见 `runtime-m5-extra.json.rowClick` |
| M5-CH-09 | 点击矩阵列标题跳第 4 步并高亮选题 | PASS | 点 T-001 列标题 → 第 4 步可见；`T-001` 选题卡存在并带 `jump-flash` 高亮 |

### 2.2 A28：缺口排序分与分数组成

| 编号 | 用例 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| M5-A28-01 | 缺口卡显示排名、2 位小数排序分、分数组成且可点开 | PASS | 第 1 页 5 卡，排名 1–5；每卡「排序分 X.XX」；点「分数组成」后 `details[open]`，含证据权重/文献数/相关性三行与公式；`runtime-m5-a28-gapcard.png` |
| M5-A28-02 | 分数与公式一致（E1=2；前 3 条 docCount1 → 2.00） | PASS | 6 条缺口：G-001…G-004 E1、docCount 1 → 2.00；G-005/G-006 E2、docCount 2 → 1.58。逐条按 `证据权重×log2(1+文献数)×相关性` 复算：E1 即 `2×log2(2)=2`，E2 即 `1×log2(3)=1.58496→1.58`，全部与 UI 2 位小数一致 |
| M5-A28-03 | UI 分数组成与 API `scoreComponents` 一致 | PASS | 5 张当前页卡的分数/证据权重/文献数/相关性与 `GET /api/projects/:id` 返回逐项相等 |
| M5-A28-04 | 58 项目 E2 页排序分（补充） | PASS | 第 3/3 页 G-021…G-030：G-021–G-023 E1 2.00，G-024–G-030 E2 1.58；组成 1/2/1；`runtime-m5-p58-step3-e2.png` |

### 2.3 A29：选题卡新字段与对比文献

| 编号 | 用例 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| M5-A29-01 | 3 篇项目 5 个选题卡新字段完整 | PASS | 5/5 卡「创新增量」「预期贡献」「主要风险」均非空且非「未提供」；「对比文献」字段均显示文件名并有打开按钮；`runtime-m5-a29-topiccard.png` |
| M5-A29-02 | 对比文献若有 PDF 可打开 | PASS | 点击 T-001「对比文献」按钮触发真实 URL；HTTP 200、`application/pdf`、793,458 B、文件头 `%PDF-1.6`、路径 `/api/documents/<id>/file`（不记录含码 query） |
| M5-A29-03 | 58 项目 4 个选题字段齐全 | PASS | 4/4 卡「创新增量/预期贡献/主要风险」均非空；4/4 卡对比文献有 PDF 按钮 |

### 2.4 A13：重复夹具与 58 无重复项目

| 编号 | 用例 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| M5-A13-01 | A13 第 2 步：2 上传 / 1 分析 / 去重 1 篇 / 1 组 | PASS | 摘要：文献（上传）2、文献卡 1、去重合并「1 篇 / 1 组」；文献库「共 2 篇」；警告「dup-B.pdf 与「dup-A.pdf」文件相同（SHA-256），已合并，不重复分析。」；`runtime-m5-a13-dedup.png` |
| M5-A13-02 | 两个「重复组 dup-1」徽章与重复篇标记 | PASS | dup-A.pdf 徽章：中文 / 已解析 / 重复组 dup-1；dup-B.pdf 徽章：中文 / 已排除 / 重复组 dup-1 / 重复（未重复分析），并显示「已排除：重复文献：与「dup-A.pdf」同一 DOI/相同文件；未重复分析」；`runtime-m5-a13-cards.png` |
| M5-A13-03 | 58 项目 dedup=0/组 0，未误合并 | PASS | 摘要「去重合并 0 篇 / 0 组」；58 篇卡中 0 个「重复组」徽章、0 个「重复（未重复分析）」徽章；8 篇排除均为「扫描件或可提取文本不足」，不是去重 |

### 2.5 100 文件上限

| 编号 | 用例 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| M5-100-01 | 第 1 步/上传文案 1–100 | PASS | 步骤副标题「1–100 篇 PDF」；上传区「1–100 篇 · 单文件 ≤50 MB · 总计 ≤500 MB · 总页数 ≤3000」；侧栏「1–100 篇 PDF」；`#file-input multiple=true` |
| M5-100-02 | `POST /api/m3/analyze` 101 文件返回 400 M3_TOO_MANY_FILES | PASS | 独立发送 101 个 dummy `multipart/form-data`：HTTP 400、`code:M3_TOO_MANY_FILES`、`stage:upload`、`error:一次最多上传 100 个 PDF`；未创建项目；激活码 47→47；项目数 13→13 |
| M5-100-03 | 100 上限单元证据 | PASS（旁证） | `node tests/m3-unit.js` exit 0，`M3_UNIT_DONE passed=21 failed=0`；含 `PASS validateFiles: 100 files allowed`、`PASS validateFiles: 101 files rejected` |

### 2.6 58 项目：第 1–6 步、报告与导出

**版本说明**：下列 UI 证据来自历史 job `aa085e6f…`（58/50/30/4/4/41、无去重）；最终 job `c2f0b861…`（58/49/9/0、dedup 1/1、possible 0、29/5/5/38）的统计/去重/排除码以 §2.6A 为准，最终 job 未重跑 UI 全流程与导出。

| 编号 | 用例 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| M5-58-01 | 第 2 步统计 58/30/4/4/41 且 dedup=0/0 | PASS | 摘要：文献（上传）58、文献卡 50、正式缺口 30、E3 0、候选选题 4、已核验证据 41、去重合并 0 篇 / 0 组；文献库「共 58 篇」；9 条警告（8 篇扫描/文本不足 + 54 候选仅校验前 30）；`runtime-m5-p58-step2.png` |
| M5-58-02 | 第 1 步环形图 58/58/50/8/0 | PASS | 中心「58 / 篇上传」；图例上传 58、解析 58、可分析 50、排除 8、失败 0；2 个分段（可分析/排除）；口径文字存在；`runtime-m5-p58-step1-donut.png` |
| M5-58-03 | 第 3 步 30 缺口与分数/图表 | PASS | 正式缺口 30、E3 0；第 1 页排名 1–5，排序分 2.00；柱图与公式口径存在；`runtime-m5-p58-step3.png` |
| M5-58-04 | 第 4 步 4 个选题字段齐全 | PASS | 4/4 卡新字段均非空；对比文献有 PDF 按钮；`runtime-m5-p58-step4-topics.png` |
| M5-58-05 | 第 5 步可行性可走 | PASS | 可行性 4 卡、4 个雷达图、4 个风险矩阵点；摘要「可行性条目 4 / 关联选题 4」；`runtime-m5-p58-step5-feas.png` |
| M5-58-06 | 第 6 步报告预览 7 章 | PASS | 7/7 章：项目信息、文献清单、研究缺口、候选选题、可行性评估、参考文献、生成说明与分析范围；文献清单为 `partial`，其余 `complete`；计数 58/30/4/4/58；`runtime-m5-p58-step6-report.png` |
| M5-58-07 | Word / PDF 可下载 | PASS | Word HTTP 200、42,133 B、`PK\x03\x04`；PDF HTTP 200、1,246,000 B、`%PDF-1.4`；两个链接均含 `download` 文件名；服务端旧导出文件并存未覆盖；`runtime-m5-p58-export.png` |
| M5-58-08 | 第 3 步 E2 分数页（补充，同 A28-04） | PASS | 第 3/3 页 G-024…G-030 E2 均 1.58，组成 1/2/1；`runtime-m5-p58-step3-e2.png` |

### 2.6A 最终 58 job 与 A13/D-11、A16 复核（2026-12-01 12:25–12:35）

| 编号 | 用例 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| M5-58F-01 | 最终 58 job 统计与计数 | PASS | `GET /api/m3/jobs/c2f0b861…`：succeeded；58 上传 / 58 解析 / **49 分析 / 9 排除 / 0 失败**；cards 49、candidates 55、**gaps 29**、e3 1、**topics 5**、**feasibility 5**、**evidenceVerified 38**、evidenceRejected 1；**dedupMerged 1 / duplicateGroups 1 / possibleDuplicates 0**；duration **610,359 ms**；project `proj-fdc4b55c…`「M5最终代码58篇-复核」 |
| M5-A13D-01 | D-11 标题/全文相似度规则单元 | PASS | 独立运行 `node tests/m5-dedup-unit.js` → **21/21 PASS**：标题 bigram 边界 0.90 合并、0.80 possible 不排除；全文 5-gram ≥0.85 合并、0.75 possible 不排除；DOI/SHA-256 优先；NBER 页眉被忽略、4 个不同 working paper 不误合并；短文本 <500 字符不比较；possible 字段公开 |
| M5-A13D-02 | 最终 58 真实标题合并 | PASS | W01「Canaries in the Coal Mine」为 canonical，W02「2025年12月修订版」为 duplicate（`duplicateGroupId=dup-1`、`duplicateKind=title`、`excludedReason` 标题高度相似）；`possibleDuplicates=0`；9 排除 = 8 `FILE_SCANNED` + 1 去重；无 NBER 页眉误合并 |
| M5-A16-01 | A16 四类文件分类单元 | PASS | 独立运行 `node tests/m5-classify-unit.js` → **14/14 PASS**：FILE_ENCRYPTED/FILE_SCANNED/FILE_NON_RESEARCH/PDF_PARSE_FAILED；加密优先于文件名；损坏不重标；retry 重建码；非研究不参与 DOI/标题/全文合并；58 篇研究模拟无误伤 |
| M5-A16-02 | 最终 58 批分类无误伤 | PASS | 最终 58：8 篇 `FILE_SCANNED`、0 `FILE_ENCRYPTED`、0 `FILE_NON_RESEARCH`、0 `PDF_PARSE_FAILED`、0 parse failed；9 排除中另 1 篇为去重；58 批未见非研究误伤。残余：最终 58 未含真实加密/非研究/损坏样本，三条实时路径仅单测覆盖 |
| M5-A3-01 | A3 20 条证据定位 100% | **主会话证据（未独立重跑）** | 主会话抽查 20/20 quote/page 匹配；Test 未重新读取 20 条原文，故不判为 Test 独立 PASS；最终 job `evidenceVerified=38`、`evidenceRejected=1` 仅作计数旁证 |
| M5-A14-R01 | A14 仍 PASS（app v0.13 未改控制逻辑） | PASS | app v0.13 仍保留 `#step-mode-checkbox`、`#step-continue-btn`、`#step-pause-btn`、`#step-cancel-btn` 与 `#step-controls`；A14 复核证据见 §2.7/§6.5，app v0.13 仅新增 A16/A13 possible 徽章 |

### 2.7 A14：双模式与暂停/恢复/取消

| 编号 | 用例 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| M5-A14-01 | 一键/逐步双模式、阶段间暂停/继续/取消（复核改判） | **PASS（复核改判）** | 原 09:48 判 FAIL（当时未实现）。复核：`server.js` v0.11 新增 `POST /api/m3/jobs/:id/continue|/pause|/cancel`；`src/m3.js` v0.9 在 parse/extract/gaps/topics/feasibility 五道阶段闸门暂停/继续/取消；`/api/m3/analyze` 接受 `stepMode=1`；GET job 返回 `stepMode/canContinue/canPause/canCancel/pausedAtStage`；一键默认 `stepMode=false`；重启将 paused/active 标 interrupted（不支持跨重启继续）。UI v0.11 有「逐步模式（每阶段暂停）」复选框与继续/暂停/取消按钮，暂停文案含阶段中文名/进度/已完成阶段保留 |
| M5-A14-02 | 五道闸门暂停/继续与取消（独立单元） | PASS | 独立运行 `node tests/m5-step-unit.js`：**8/8 PASS**。覆盖五道边界暂停、逐次 continue 到同一共享结果、paused cancel 保留阶段数据/旧结果、一键不暂停、一键显式 pause、running cancel、HTTP 401/404/409、analyze stepMode=1、paused 重启标记 interrupted |
| M5-A14-03 | 暂停任务删除守卫（回归） | PASS | 独立运行 `node tests/m4-unit.js`：**17/17 PASS**，含「paused 项目拒绝删除且项目/任务/台账保留；failed/succeeded 可删；删除后 code_usage 保留」 |
| M5-A14-04 | 实时 API 字段与错误契约 | PASS | 既有 58 job GET 暴露五个 A14 字段；succeeded job 上 POST pause→409 `JOB_TERMINAL`、continue→409 `JOB_NOT_PAUSED`、cancel→409 `JOB_TERMINAL`、无码→401 `AUTH_INVALID`、不存在→404 `JOB_NOT_FOUND`；job 仍 succeeded；激活码 45→45 |
| M5-A14-05 | 真实逐步任务结果与主会话逐步走查 | PASS（含旁证） | 「A14 UI逐步验收」job `8f01ae11…`：`stepMode=true`、succeeded、`pausedAtStage=null`、1 文献/3 缺口/3 选题/3 可行性/3 证据；「A14逐步API」job `5d302490…`：stepMode=true、旧运行 feasibility failed（仅证明 meta 持久化，不作为通过依据）。主会话 UI/CDP：五次 pause/continue 后 succeeded、自动进第 2 步、0 JS 异常（**旁证**，未单独作为唯一 PASS 依据） |
| M5-A14-06 | A14 残余未证项 | 未独立执行 | 取消按钮 UI 点击；跨重启继续（设计不支持）；一键模式 UI 暂停；逐步项目导出独立点击；暂停中刷新同进程继续。均不计 FAIL/BLOCKED，但不得宣称已全量覆盖 |

### 2.8 运行时健康与不扣次

| 编号 | 用例 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| M5-JS-01 | 全流程 0 JS 异常 | PASS | 0 个 `Runtime.exceptionThrown` |
| M5-NET-01 | UI 流程 0 HTTP 4xx/5xx | PASS | 0 条 4xx/5xx（独立 101 边界测试的 400 不计入 UI 流程） |
| M5-CONSOLE-01 | 全流程 0 控制台错误 | PASS | 0 条 error/assert/Log error |
| M5-QUOTA-01 | 测试过程不扣分析次数 | PASS | 开始 47 → 结束 47（总 50，测试码） |

## 3. 缺陷与观察

### 3.1 缺陷

**M5-D01｜已关闭（复核改判 PASS）｜A14 一键/逐步双模式、暂停/恢复/取消。**

- **原缺陷（2026-12-01 09:48）**：旧版本只有六步导航；无模式开关、无暂停/恢复/取消控件与路由；当时判 Major / FAIL。
- **关闭依据（2026-12-01 11:01–11:15 复核）**：`server.js` v0.11 新增 continue/pause/cancel 路由；`src/m3.js` v0.9 五道阶段闸门与 in-process 控制；`app.html` v0.11 逐步模式复选框与继续/暂停/取消按钮；独立运行 `m5-step-unit` 8/8、`m4-unit` 17/17；实时 API 字段与 401/404/409 契约通过；真实逐步 job `8f01ae11…` stepMode=true、succeeded、1/3/3/3。
- **残余风险（非缺陷，未证项）**：取消按钮 UI 点击、跨重启继续（设计不支持）、一键模式 UI 暂停、逐步项目导出独立点击、暂停中刷新同进程继续未实测；不得宣称已全量覆盖。
- **文档观察（Minor，非实现）**：`06-mvp/README.md` 第 522 行仍保留旧句「未实现逐步模式（A14）」，与同文件第 58 行的 A14 已实现说明及本轮证据矛盾；建议主会话更新 README，不计入实现缺陷。

本轮未发现 Blocker / Major / Minor 实现缺陷。

**A13/D-11 复核**：未发现实现缺陷。独立 `m5-dedup-unit` 21/21；最终 58 真实合并 W01/W02 为 dup-1（title），possible=0；NBER 页眉误合并由单测覆盖。残余风险：possible 带（0.75/0.65）在最终 58 未命中，真实数据未验证 possible 徽章；中英双语运行时未重跑（单测覆盖）；最终 58 的 UI 去重徽章未重新截图（API/数据已证）。
**A16 复核**：未发现实现缺陷。独立 `m5-classify-unit` 14/14；最终 58 为 8 `FILE_SCANNED` + 1 去重、0 非研究/0 加密/0 失败、0 误伤。残余风险：最终 58 未含真实加密/非研究/损坏样本，`FILE_ENCRYPTED`/`FILE_NON_RESEARCH`/`PDF_PARSE_FAILED` 的实时路径仅单测覆盖；app v0.13 A16 徽章仅源码复核，未独立截图。
**A3 复核**：20/20 为主会话证据，Test 未独立重跑 20 条 quote/page 匹配，不计独立 PASS。

### 3.2 观察与非缺陷限制

- 58 项目 **58 上传、50 可分析、8 排除**：8 篇均为「扫描件或可提取文本不足，未进入抽取」，警告可见；不是去重，也不是失败。
- A28 的 3 篇项目 6 条缺口中有 4 条 E1、`docCount=1`，故前 4 条均为 2.00；2 条 E2、`docCount=2`，为 1.58。任务提示的 `2×log2(1+docCount)` 对应 E1（证据权重 2）；E2 的证据权重为 1，公式仍一致。
- A13 夹具仍为同一文件 SHA-256；D-11 标题 bigram/全文 5-gram 规则由 21/21 单测与最终 58 W01/W02 真实标题合并覆盖；双语/possible 带运行时仍未构造。A16 的加密/非研究/损坏实时样本也未在最终 58 出现，仅单测覆盖。
- 报告导出 UI 一次只展示最近一次导出结果链接；Word 与 PDF 文件均在服务端保留（导出目录可见同批次旧文件），再次导出不覆盖旧文件。
- 首轮脚本曾误报 3 项 FAIL：`#gap-page-size` 写成 `#gaps-page-size`、选题卡内证据 PDF 按钮被与「对比文献」按钮混计；核对为**测试脚本口径问题**，修正后复跑通过，不是实现缺陷。详见 §6。
- UI 流程内的下载证据采用「下载链接 HTTP 实取 + 文件头/大小校验」，未走浏览器下载管理器落盘；链接带 `download` 属性且服务端文件存在。

## 4. M5 与 M4 差异

| 维度 | M4 运行时报告（2026-12-01 00:00–00:05） | M5 本轮（2026-12-01 09:45–09:51） |
| --- | --- | --- |
| 测试项目 | 3 篇「M4全流程验收 (2)」，job `9e0c5942…` | 3 篇「M5 A28A29图表验收」；58 篇「M5最终58篇验收」；A13「A13重复合并验收」 |
| 第 1 步 | 未见环形图验收 | 环形图真实渲染；图例点击跳第 2 步筛选 |
| 第 2 步 | 文献卡/筛选/证据抽屉 | 新增方法×场景气泡图；点气泡叠加筛选 |
| 第 3 步 | 缺口列表/分页/证据等级/E3 | 新增缺口类型×证据等级堆叠柱；点柱段筛选 |
| 第 4 步 | 选题列表/分页/尺度/证据 | 新增缺口→选题矩阵；点/行/列跳转与高亮 |
| A28 | 未验收 | 排名、2 位小数排序分、分数组成、公式一致性通过 |
| A29 | 未验收 | 创新增量/预期贡献/主要风险/对比文献通过 |
| A13 | SHA-256/DOI 去重 | 扩展 D-11：标题 bigram ≥0.90、全文 5-gram ≥0.85 合并；0.75/0.65 possible 不排除；NBER 页眉误合并修复；最终 58 dedup 1/1（W01/W02 title）、possible 0 |
| A16 | 未作为独立验收项 | 新增 FILE_ENCRYPTED/FILE_SCANNED/FILE_NON_RESEARCH/PDF_PARSE_FAILED；最终 58 为 8 scanned + 1 dedup、0 非研究/0 加密/0 失败、0 误伤 |
| 58 项目 UI | 明确未独立执行 | 最终 job `c2f0b861…`：58/49/9/0、29 缺口/5 选题/5 可行性/38 证据；历史 job 的 1–6 步/7 章/Word/PDF UI 证据仍有效，最终 job 未重跑 UI 导出 |
| 100 文件 | M3 已有 100/101 口径线索 | 本轮补 UI 1–100 文案、API 101 拒绝、单元 100/101 证据 |
| A14 | 未实现 | 已实现阶段间双模式：一键默认自动跑完；逐步在 parse/extract/gaps/topics/feasibility 后暂停，可继续/暂停/取消；控制仅本进程有效，重启标 interrupted（不支持跨重启） |
| 结论 | M4 指定范围 68/68 PASS | 原始 31 项：30 PASS / 1 FAIL（A14 当时缺失）；A14 复核后 **31 PASS / 0 FAIL**；A13 21/21、A16 14/14、m5-step 8/8、m4-unit 17/17（相关单元 60/60） |

补充事实：原始 M5 运行时 `server.js` 哈希与 M4 报告相同（6A9F5C1310516C3B）；A14 复核时 `server.js` 升 v0.11，`public/app.html` 增至 260,746 B；A13/A16 最终 `src/m3.js` 68,223 B / 17BC69EB6D1DD044、`app.html` 262,440 B / 5ACA63AB3000CA27；M4 的可行性第 5 步、报告第 6 步、激活码/历史/原文 PDF 能力仍可用。

## 5. 未覆盖与限制

- **未重跑 LLM**：3 篇/58 篇均复用既有成功 job，未重新调用 LLM；本轮不评价模型输出质量，只评价界面呈现与一致性。
- **A14 残余未证**：A14 已实现并改判 PASS，但取消按钮 UI 点击、跨重启继续（设计明确不支持）、一键模式 UI 暂停、逐步项目导出独立点击、暂停中刷新同进程继续未独立执行；暂停期间耗时包含用户等待时间（README 声明）。不得据此宣称 A14 已全量覆盖。
- **A13/D-11 残余**：最终 58 真实覆盖标题合并（W01/W02）、possible=0；但 possible 带（0.75/0.65）未在真实数据命中，中英双语运行时未重跑（单测覆盖）；A13 夹具仍为 SHA-256 同文件；最终 58 的 A13/A16 UI 徽章未重新截图。
- **A16 残余**：最终 58 仅有 8 篇 `FILE_SCANNED` + 1 篇去重，未含真实 `FILE_ENCRYPTED`/`FILE_NON_RESEARCH`/`PDF_PARSE_FAILED` 样本；这三条实时路径仅 `m5-classify-unit` 单测覆盖，A16 UI 徽章仅源码复核。
- **A3 证据定位**：主会话抽查 20/20 quote/page 匹配，属主会话证据；Test 未独立重读原文，不判 Test 独立 PASS；job `evidenceVerified=38` 仅为计数旁证。
- **100 边界**：未上传 100 个有效 PDF 走完整链路（避免进入 LLM/扣次）；「100 允许」由 `m3-unit` 单元旁证，「101 拒绝」由独立 API 实测；真实 100 篇端到端未执行。
- **图表范围**：验证了任务指定的第 1–4 步四张主图 + 第 5 步风险矩阵；未穷举 A11「六图」全部图种与所有空态/异常态。
- **导出内容**：只验证 Word/PDF 可下载、文件头/大小正确与链接可用；未逐页核对 Word/PDF 正文与报告的逐条一致性，也未用 Office/PDF 阅读器人工打开。
- **剩余 A1–A34 未执行/未独立复验项**：A1 解析成功率基准、A2 ≥10 正式缺口基准、A3 20 条证据（仅主会话 20/20）、A4 选题基准（仅字段抽查）、A5 可行性（M4 历史）、A6 激活码门禁（M4 历史）、A7 关闭恢复（M4 历史）、A8 Word/PDF 中文内容、A9 ≤30 分钟演示、A10 10 码×50 次、A11 六图全量、A12 覆盖声明动态、A15 报告全章/文件名、A17 API 错误分类、A18 导出失败重试/不覆盖、A19 删除清理、A20 Key/PDF 保密、A21 抽取完整性、A22 ≤3 步、**A23 双浏览器 1366×768**、A24 E3 区/降级、A25 中文抽取准确率、A26 恢复矩阵、A27 并发扣次、**A30 GitHub Pages**、**A31 Release 干净机启动**、**A32 仓库无密钥/PDF/DB/日志**、**A33 README 发布项**、**A34 演示页标注**。A13/A14/A16/A28/A29 已在本报告范围内复核；其余不判 PASS，不判完整 MVP/A1–A34。

## 6. 独立执行声明与证据清单

### 6.1 独立性

- 本报告由 **Test 角色独立上下文**执行：未由 Dev 兼任，未由 Accept 代判；未修改任何实现文件、验收标准或 01–05 文档。
- 每次 PASS 均来自 Test 自己发起的 HTTP 请求、Edge CDP DOM 读取、真实点击与截图；未使用 Dev 自检作为 PASS 依据。A14 例外标注：主会话五次 pause/continue UI/CDP 作为**旁证**；A14 PASS 主要依据 Test 独立运行的 `m5-step-unit` 8/8、`m4-unit` 17/17、实时 API 字段/错误契约与 A14 job 数据，未仅凭旁证判定。
- `tests/m3-unit.js` 只作为 100/101 的**单元旁证**；运行时 100/101 边界由 Test 独立 API 请求验证。A13/A16 复核由 Test 独立运行 `tests/m5-dedup-unit.js` 21/21、`tests/m5-classify-unit.js` 14/14，并只读 GET 最终 58 job `c2f0b861…` 的统计/排除码/W01-W02 去重字段；A3 20/20 明确采用主会话证据、不伪装为独立执行。
- 未重跑 LLM，未删除任何项目；原始 M5 运行时项目数 13→13、激活码 47→47；A14 复核 15 个项目、45/50；A13/A16 复核时 **17 个项目、43/50**（最终 58「M5最终代码58篇-复核」等由协调方创建；Test 未创建任务、未删除、未扣次）；未查看/输出环境变量文件、Key 或激活码明文。
- 所有测试脚本位于临时目录，不在项目内新增实现文件；项目内仅新增本报告、4 个 JSON 证据与 17 张截图、`versions/runtime-m5-report_v1.0_1201.md` 与 `versions/runtime-m5-report_v1.1_1201.md` 快照，以及产品自身导出产生的 `data/exports/` 文件。

### 6.2 证据文件

| 文件 | 内容 |
| --- | --- |
| `data/runtime-m5-results.json` | 29 项 UI 检查明细、异常/控制台/HTTP 记录、配额、截图索引 |
| `data/runtime-m5-limit.json` | 101 文件 API 响应、配额/项目数对照、`tests/m3-unit.js` 输出 |
| `data/runtime-m5-extra.json` | A13 两卡徽章/排除文案、58 项目第 3 页 E2 数据、矩阵行点击记录 |
| `data/runtime-m5-step1-donut.png` | 3 篇项目第 1 步环形图与图例/口径 |
| `data/runtime-m5-step2-bubble.png` | 3 篇项目第 2 步方法×场景气泡图与口径 |
| `data/runtime-m5-step3-bars.png` | 3 篇项目第 3 步缺口类型×等级柱图、E1/E2 图例 |
| `data/runtime-m5-step4-matrix.png` | 3 篇项目第 4 步缺口→选题矩阵（6×5，6 点） |
| `data/runtime-m5-a28-gapcard.png` | 排名 1、排序分 2.00、分数组成展开 |
| `data/runtime-m5-a29-topiccard.png` | T-001 创新增量/对比文献/预期贡献/主要风险 |
| `data/runtime-m5-a13-dedup.png` | A13 摘要「去重合并 1 篇 / 1 组」与合并警告 |
| `data/runtime-m5-a13-cards.png` | dup-A/dup-B 两张卡的 dup-1 徽章与「重复（未重复分析）」 |
| `data/runtime-m5-p58-step1-donut.png` | 58 项目环形图 58/58/50/8/0 |
| `data/runtime-m5-p58-step2.png` | 历史 job `aa085e6f…` 统计 58/50/30/0/4/41、去重 0/0（最终 job 见 §2.6A） |
| `data/runtime-m5-p58-step3.png` | 历史 job 30 缺口、第 1 页排序分 2.00、柱图 |
| `data/runtime-m5-p58-step3-e2.png` | 历史 job 第 3 页 E2 排序分 1.58 |
| `data/runtime-m5-p58-step4-topics.png` | 历史 job 4 个选题及新字段 |
| `data/runtime-m5-p58-step5-feas.png` | 历史 job 可行性卡/雷达图/风险矩阵 |
| `data/runtime-m5-p58-step6-report.png` | 历史 job 7 章预览（文献清单 partial）与计数 |
| `data/runtime-m5-p58-export.png` | 历史 job PDF 导出成功与下载链接（Word 同批次已生成） |
| `data/runtime-m5-a13-a16-review.json` | 最终 58 job `c2f0b861…` 统计、9 排除码、W01/W02 去重字段；A13/A16 复核证据 |
| `data/runtime-m5-a14-nav.png` | 仅六步导航、无模式/暂停/恢复/取消控件的页面 |

### 6.3 复测记录（测试口径修正，非实现缺陷）

首轮 UI 运行有 4 项 FAIL，其中 3 项为测试脚本口径问题（修正后通过），另 1 项为 A14 真实缺失（当时 FAIL，后于 11:15 复核改判 PASS）：

1. `M5-A28-02`：页码选择器误写为 `#gaps-page-size`，实际为 `#gap-page-size`；
2. `M5-A29-01` / `M5-58-04`：对比文献按钮计数把证据行的「打开原文」PDF 按钮一并计入，导致 2–4 个按钮被判失败；改为只计「对比文献」字段内的 PDF 按钮后通过。

修正后完整复跑：**28 PASS / 1 FAIL（A14）**，0 异常；当时 A14 的 FAIL 非脚本问题。2026-12-01 11:01–11:15 A14 实现复核后改判 PASS（详见 §2.7/§3.1/§6.5）。

### 6.4 文件版本

- 当前版本：`data/runtime-m5-report.md` v1.2（A13/D-11、A16 复核更新；2026-12-01 12:35）。
- 上一版快照：`versions/runtime-m5-report_v1.1_1201.md`；更早：`versions/runtime-m5-report_v1.0_1201.md`。
- 回滚方式：从 `versions/` 复制 `runtime-m5-report_v1.1_1201.md` 回 `06-mvp/data/runtime-m5-report.md`，去掉版本/日期后缀。
- 未修改 `PRD.md`、`prototype.html`、`CHANGELOG.md`、`dialog.md` 或任何 `src/`、`public/`、`server.js` 实现文件。

### 6.5 A14 复核证据（2026-12-01 11:01–11:15）

- **独立单元执行**：`node tests/m5-step-unit.js` → **8/8 PASS**（五道阶段闸门暂停/继续、paused cancel 保留阶段数据与旧结果、一键不暂停、一键显式 pause、running cancel、HTTP 202/409/404/401、analyze stepMode=1、paused 重启标记 interrupted）；`node tests/m4-unit.js` → **17/17 PASS**（含 paused 项目拒绝删除且项目/任务/台账保留）。
- **实时 API 只读探测**：58 succeeded job 的 GET 含 `stepMode/canContinue/canPause/canCancel/pausedAtStage`；POST pause/continue/cancel → 409 `JOB_TERMINAL`/`JOB_NOT_PAUSED`/`JOB_TERMINAL`；无码 → 401 `AUTH_INVALID`；不存在 → 404 `JOB_NOT_FOUND`；job 仍 succeeded；激活码 45→45，项目数 15→15（未新建任务）。
- **真实逐步任务数据**：`proj-b33e93ce-81c4-43db-8034-ac4a727c0dac` / job `8f01ae11…` 的 `stepMode=true`、succeeded、`pausedAtStage=null`，1 文献/3 缺口/3 选题/3 可行性/3 证据；另一个旧 `5d302490…` 逐步 API 任务在 feasibility failed（仅证明 stepMode meta 持久化，不作为通过依据）。
- **主会话旁证**：真实 1 篇逐步 UI/CDP 五次暂停（parse→extract→gaps→topics→feasibility），逐次 Continue 后 succeeded、自动进第 2 步、0 JS 异常；该旁证与上述独立单元/API/job 数据一致，但未单独作为 A14 PASS 的唯一依据。
- **残余未证**：取消按钮 UI 点击、跨重启继续（设计不支持）、一键模式 UI 暂停、逐步项目导出独立点击、暂停中刷新同进程继续；不计 FAIL/BLOCKED，但不得宣称 A14 已全量覆盖。

### 6.6 A13/D-11 与 A16 复核证据（2026-12-01 12:25–12:35）

- **独立单元执行**：`node tests/m5-dedup-unit.js` → **21/21 PASS**（标题 bigram 0.90、全文 5-gram 0.85、possible 0.75/0.65、NBER 页眉忽略、DOI/SHA-256 优先、短文本不比较、possible 字段）；`node tests/m5-classify-unit.js` → **14/14 PASS**（四类错误码、优先级、retry 重建、去重跳过非研究、58 篇研究模拟无误伤）。
- **最终 58 job 只读 API**：`GET /api/m3/jobs/c2f0b861…` → succeeded；58 上传/58 解析/49 分析/9 排除/0 失败；cards 49、candidates 55、gaps 29、e3 1、topics 5、feasibility 5、evidenceVerified 38、evidenceRejected 1；dedupMerged 1、duplicateGroups 1、possibleDuplicates 0；duration 610,359 ms。排除 9 = 8 `FILE_SCANNED` + 1 去重（W02）；0 `FILE_ENCRYPTED`/0 `FILE_NON_RESEARCH`/0 `PDF_PARSE_FAILED`。
- **去重真实性**：W01「Canaries in the Coal Mine」为 canonical；W02「2025年12月修订版」`duplicateGroupId=dup-1`、`duplicateKind=title`、排除原因「标题高度相似；未重复分析」；未见 NBER 页眉误合并。
- **A14 不变**：app v0.13 仍保留逐步模式复选框与继续/暂停/取消按钮/控制容器；app v0.13 仅新增 A16 徽章与 A13 possible 徽章，A14 仍 PASS（依据 §6.5）。
- **A3**：主会话 20/20 quote/page 匹配；Test 未独立重读原文，明确标注为主会话证据，不计独立 PASS。
- **未新建任务/未扣次**：Test 仅 GET 既有 job、运行临时 DB 单元测试；复核时激活码 43/50、项目数 17；未重跑 58/3 LLM。
