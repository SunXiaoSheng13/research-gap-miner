# 06-MVP开发计划

| 项目 | 内容 |
| --- | --- |
| 文档版本 | v0.4 |
| 文档状态 | 开发中（M4 功能面有条件通过；M5 未完成） |
| 生成日期 | 2026-11-29 |
| 最后更新 | 2026-12-01 00:20 |
| 依据 | 04-PRD.md v0.5；05-prototype.html v0.3；05-prototype-server.js v0.1；CLAUDE.md §3 |
| 目标 | 从「真实解析 + 样例分析」升级为「真实抽取 → 真实缺口 → 带证据题目建议」的本地可用 MVP |
| 范围 | 本机版 C（localhost + 本地服务 + 本地数据）；不做公网多用户 |
| 开发模式 | Dev / Test / Accept 三权分立；用户最终验收 |

## 0. 当前基线与差距

### 0.1 已有

- 05 v0.3：真实 PDF 解析（页数/文本/扫描件/加密/失败），本地 Node 服务；
- 六步工作台 UI、证据抽屉、缺口/选题/可行性页面、报告预览；
- 04 v0.5：A1–A34 验收、D-01–D-30 决策、数据字典与错误分类；
- 已知 PDF 实测：15 页、24,790 字符，真实解析可用。

### 0.2 真实 MVP 仍缺

| 能力 | 当前 | MVP 要求 |
| --- | --- | --- |
| 结构化抽取 | 样例字段 | 真实 LLM 抽取研究问题/方法/数据/场景/结论/局限/future work |
| 缺口与证据 | 12 条样例 | 真实 E1/E2/E3、原文引用、页码校验、不达标不输出 |
| 选题 | 4 个样例 | 基于真实缺口生成 3–5 个选题，含尺度/创新点/证据 |
| 可行性 | 样例评分 | 真实四维评分 + 理由 + 待核实 |
| 报告 | .doc/打印模拟 | 真实 .docx + PDF，字段完整、无 UI 图 |
| 激活码/历史 | localStorage | 服务端台账、10 码×50 次、项目/任务恢复 |
| 任务编排 | 模拟进度 | 真实异步任务、阶段进度、失败隔离、重试 |
| 打包 | 原型 | 本机启动包、README、GitHub Release |

### 0.3 v0.2 范围修订（用户批准完整 MVP）

用户 2026-11-29 21:53 确认：M1 已自查；目标改为**完整 MVP 发布 GitHub，不只核心链**；可熬夜连续开发。执行顺序：

1. **M2 六步工作台（当前）**：在 `06-mvp` 内新做六步 UI（复用 05 视觉/信息架构），承接真实 M1 API；分页/筛选、右侧证据抽屉；先真实接入步骤 1–4；步骤 5–6 明确占位/禁用，不放死按钮。
2. **M3 60 篇批量**：异步任务、分批、进度、失败隔离、断点恢复、持久化；上限从 10 提到 60/100。
3. **M4 产品能力**：可行性评估、真实 Word/PDF 导出、激活码、历史、打开原 PDF 页码。
4. **M5 验收与发布**：A1–A34、60 篇基准、Test/Accept、用户终裁、打包与 GitHub。

**现实约束**：完整 MVP 仍需多轮开发/测试，不能把 M1 核心链包装成完整产品；所有里程碑继续 Dev→Test→Accept，最终以 04 A1–A34 和用户终裁为准。

## 1. 三权分立与交付流程

### 1.1 角色边界

| 角色 | 可做 | 不可做 |
| --- | --- | --- |
| Dev（独立上下文） | 实现功能、修复自身缺陷、提交自测说明 | 编写/修改验收用例、判定通过、修改验收标准 |
| Test（独立上下文） | 依据 04 PRD 设计并执行测试、写 `tests/report.md` | 修改实现代码、修改验收标准 |
| Accept（只读） | 对照 04 PRD 逐条判定、签发建议、退回未通过项 | 修改实现/测试、放行未通过项 |
| 用户 | 终裁、签字、批准变更 | — |

### 1.2 流程

```text
计划（本文件）
→ Dev M0/M1… 实现
→ Test 独立测试并出 tests/report.md
→ Accept 逐条 PASS/FAIL
→ FAIL 退回 Dev，升版本
→ 用户终裁
→ 打包/Release
```

**证据链**：`tests/report.md` → 验收清单（PASS/FAIL + 证据）→ 用户终裁。缺一环视为未完成。

## 2. 目标架构

### 2.1 目录

```text
06-mvp/
  package.json
  server.js              # Express：静态页、API、任务
  public/index.html      # 由 05 工作台演进
  src/
    db.js                # SQLite / 本地持久化
    llm.js               # OpenAI 兼容客户端 + JSON 校验 + 重试
    parse.js             # PDF 页级解析
    pipeline.js          # 抽取→缺口→选题→可行性
    evidence.js          # 原文匹配/页码校验/E1E2E3
    export.js            # docx / PDF
    jobs.js              # 异步任务、进度、恢复
  tests/
    report.md            # Test 产出
  .env.example
  README.md
```

### 2.2 技术选型

| 层 | 选型 | 说明 |
| --- | --- | --- |
| 前端 | 现有 05 工作台 + fetch/SSE | 保留六步 UI，替换样例数据为真实 API |
| 服务 | Node + Express | 本地 localhost；复用 05 服务 |
| PDF | pdf-parse（页级文本） | 保留页码；扫描/加密/损坏分类 |
| LLM | OpenAI 兼容 Chat Completions | `.env` 配置 base URL/model/key；JSON 输出校验 |
| 存储 | SQLite（Node 内置 `node:sqlite` 或 better-sqlite3） | 项目、文献、页、卡、缺口、证据、选题、任务、激活码 |
| 任务 | 内存队列 + 落库状态 | 60 篇异步；SSE 或轮询进度；失败隔离 |
| Word | `docx` | 真实 .docx |
| PDF | Edge headless（puppeteer-core）渲染 HTML | Windows 已装 Edge；中文字体稳定 |
| 测试 | Node 脚本 + 固定语料 | Test 独立执行，不依赖 Dev 口头说明 |

> 具体库版本由 Dev 在 M0 锁定并写入 package.json；不得引入云服务/公网依赖。

### 2.3 数据模型（最小）

| 表/实体 | 关键字段 |
| --- | --- |
| projects | id、name、status、created_at、updated_at、settings |
| documents | id、project_id、name、path、sha256、pages、text_len、lang、parse_status、error |
| pages | document_id、page_no、text、char_count |
| document_cards | document_id、research_question、method、data、scenario、conclusion、limitations、future_work、keywords、raw_json、model、version |
| gaps | id、project_id、title、type、evidence_level、score、score_components、status、rank |
| evidence | id、gap_id/topic_id、document_id、page_no、quote、match_type、section、level |
| topics | id、project_id、name、question、gap_ids、method_path、innovation、comparison_doc、scope、scope_reason、workload、status |
| feasibility | topic_id、data/…/fit、reasons、uncertain、overall、rubric_version |
| jobs | id、project_id、stage、status、progress、error、started_at、finished_at |
| activation_codes | code、total、used、status |
| code_usage | code、job_id、delta、reason、created_at、idempotency_key |

### 2.4 API（最小）

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| POST | /api/activate | 激活码校验、剩余次数 |
| GET/POST | /api/projects | 项目列表/新建 |
| POST | /api/projects/:id/files | 上传 PDF |
| POST | /api/projects/:id/analyze | 创建分析任务（抽取→缺口→选题→可行性） |
| GET | /api/jobs/:id | 任务进度/阶段/错误 |
| GET | /api/projects/:id/gaps | 真实缺口+证据 |
| POST | /api/projects/:id/topics | 基于选中缺口生成选题 |
| POST | /api/topics/:id/feasibility | 评估 |
| GET | /api/projects/:id/report | 报告数据/预览 |
| POST | /api/projects/:id/export | 生成 docx/pdf |
| GET | /api/health | 服务检测 |

## 3. 核心流水线与证据规则

### 3.1 阶段

```text
S1 页级解析（PDF→pages，保留页码）
S2 结构化抽取（每篇→文献卡+局限/future work 的原句与页码）
S3 缺口识别（跨文献聚合→E1/E2/E3；E3 只进待核实）
S4 选题生成（缺口→3–5 候选，含尺度/创新点/证据）
S5 可行性评估（四维+匹配度+理由+待核实）
S6 报告导出（docx/pdf）
```

### 3.2 证据校验（硬规则）

- LLM 输出的每条 quote 必须能在对应页原文中匹配；匹配失败 → 重定位 → 仍失败则标 `unverified`，不进入正式证据；
- E1：作者自述（limitation/future work/conclusion）；E2：≥2 篇跨文献对比；E3：无原文支撑的推断，只进待核实；
- 每条正式缺口必须 ≥1 条 E1 或 ≥2 条 E2；不达标不输出；
- 报告中的证据必须带 document_id、page_no、quote；UI 可打开原 PDF 物理页。

### 3.3 LLM 输出约束

- 所有阶段要求 JSON（JSON Schema/示例），服务端校验后落库；
- 解析失败/截断/非法 JSON：重试一次，仍失败按单篇/阶段失败处理；
- 每篇 token 上限、并发 3、超时 120s、重试 3、退避；M3 起按此配置，M1/M2 的 120s/2 次/串行作为已记录的临时实现，A17/A9 以 M3 最终配置为准；
- 模型/参数记录在 document_cards/model、jobs；测试时冻结版本。

## 4. 里程碑

| 里程碑 | 内容 | 交付/验收 | 预估 |
| --- | --- | --- | --- |
| M0 基础 | 06-mvp 目录、DB、LLM 客户端、页级解析、任务骨架、`.env.example` | `/api/health`；1 篇 PDF 页级文本可查；不调用 LLM | 1–2 天 |
| M1 垂直切片 | 1–10 篇 PDF → 真实抽取 → 真实缺口 E1/E2 → 带证据选题 | 3 篇真实数据：7 缺口（4 E1+3 E2）、4–5 选题、10/10 证据定位 | 已完成（有条件） |
| M2 六步工作台 | 新六步 UI：单步显示、分页/筛选、证据抽屉；步骤 1–4 接真实 M1 数据；步骤 5/6 明确 M4 占位 | Test 35/35 PASS；Accept 功能面有条件通过；0 Blocker/Major、2 Minor | 已完成（有条件） |
| M3 60 篇批量与持久化 | 异步任务、分批/并发、进度、失败隔离、断点恢复、项目/结果落库；60 篇入口 | 60 篇左右可跑、进度可见、刷新可恢复；A9/A16 相关 | 约 1 周 |
| M4 产品能力 | 可行性四维、真实 docx/pdf、激活码、历史、打开原 PDF 页码、M2 两个 Minor 与文案口径 | 导出可打开；10 码×50；历史/恢复；可行性可核 | 已完成（功能面有条件通过；A3/A7/A8/A19/A22/A27/58 UI 待 M5 补测；P-02/P-03 需用户豁免） |
| M5 验收与打包 | A1–A34 测试、Accept 判定、README/Release、GitHub | Test 报告 + Accept 清单 + 用户签字 | 进行中：58 A9 9m42s、运行时 68/68、Release ZIP/Pages 已备；A11/A13/A14/A28/A29、100/500 口径、GitHub 授权/发布未完成 |

**MVP 切分**：M2（UI）已完成有条件通过；下一步 M3 批量/持久化是 60 篇产品的硬门槛。若时间不足，优先保 M3 + M4 的导出/激活码/历史，A11 六图等可后置；不得用样例数据冒充真实结果。

## 5. 测试与验收

### 5.1 Test 独立测试

- 固定语料：5–10 篇（开发期）+ 60 篇左右（验收期），含中英文、扫描/加密/损坏边界；
- 用例覆盖 A1–A34 中与 MVP 相关的项目；证据抽样 20 条；中文抽取准确率抽检；
- 产出 `tests/report.md`：环境、用例、结果、证据、缺陷、复现步骤；
- 不得修改实现；缺陷交 Dev。

### 5.2 Accept 独立判定

- 只读代码/文档/测试报告/运行结果；
- 对照 04 A1–A34 逐条 PASS/FAIL；未通过项不得放行；
- 输出验收清单与结论；用户终裁。

### 5.3 验收基线

- 04 §12 A1–A34；本计划不新增验收项；
- 真实 LLM 输出必须可复核；禁止用样例数据冒充；
- 60 篇 ≤30 分钟、8GB、证据页码可定位。

## 6. 风险与依赖

| 风险/依赖 | 影响 | 应对 |
| --- | --- | --- |
| LLM API Key/预算未提供 | 无法真实抽取/缺口/选题 | 开发前写入 `.env`；先 5 篇试跑估算成本 |
| 模型质量/JSON 不稳定 | 抽取/缺口不可用 | JSON 校验、重试、降级、人工抽检；必要时换模型 |
| 60 篇耗时/成本 | 超 30 分钟/预算 | 并发 3、分块、缓存、pilot 10 篇外推 |
| 页码/quote 错配 | 证据不可信 | 原文规范化匹配、重定位、失败标 unverified |
| 中文字体/PDF 导出 | 报告乱码 | Edge headless 渲染；字体嵌入；导出后核对 |
| SQLite/Node 版本 | 环境不稳 | M0 锁定版本；备选 JSON 持久化 |
| 4–6 周/课程截止 | 做不完 | 按里程碑裁剪；先保核心链 A1–A10 |
| 扫描件/加密/损坏 | 输入失败 | 分类、跳过、重试；不阻断整体 |

## 7. 开发前置（需用户提供）

| # | 事项 | 说明 |
| --- | --- | --- |
| 1 | LLM API | OpenAI 兼容 base URL、model、API Key；Key 写入本机 `.env`，**不要发在对话里**；给出预算上限 |
| 2 | 测试语料 | 先用 5–10 篇（可来自 `AI就业文献PDF` 或施工安全文献）；验收用 60 篇左右；确认可读取路径 |
| 3 | 截止时间 | 课程/答辩日期；用于裁剪里程碑 |
| 4 | 范围确认 | 本机版 C（推荐）；若要做公网 B，另立变更 |

## 8. 版本与下一步

- 本计划 v0.1；用户确认前置项后，Dev 从 M0 开始；
- 每个里程碑结束：Test 测试 → Accept 判定 → 用户确认 → 下一里程碑；
- 代码/测试/验收分角色留痕；所有版本入 CHANGELOG，决策入 dialog.md。
