# 06-MVP · M0–M5 本地完整版（六图 / 排序分 / 去重 / 可行性 / 导出）

> 提交说明：本文件是 `06-mvp/README.md` v0.17 的副本；完整代码、测试与 Release 通过 [`GITHUB链接.md`](GITHUB链接.md) 访问。安装完整产品请下载 Release ZIP，或在 GitHub 仓库中运行 `06-mvp`。

选题工作台的独立本地服务。当前完成 **M0 基础设施**、**M1 核心垂直切片**、**M2 六步工作台**、**M3 异步批处理与持久化**、**M4 产品能力**：真实 PDF 页级解析 → 真实 LLM 结构化抽取 → E1/E2 缺口与原文/页码校验 → 3–5 个带证据候选选题 → 四维可行性与用户匹配度 → 报告预览与 Word/PDF 导出；含激活码门禁、项目历史、原始 PDF 本机跳页。

M1 最小页面 `/m1` 保留同步核心链，分析前需输入激活码（只验不扣次）。M5 最终代码 58 篇真实批量已验证：1947 页、58 上传/58 解析/48 分析/10 排除/0 失败（8 扫描 + 1 CID 乱码 + 1 同标题修订重复合并），30 条正式缺口、5 个选题、5 条可行性、42 条证据，**10 分 4.8 秒**；A3 证据抽查 20/20，A25 独立提取器 20/20 页；Word/PDF 7 章可导出。A1–A34 按**用户终裁**为 **34 PASS / 0 FAIL / 0 BLOCKED**：A31 采用 8GB Job Object 模拟作为替代证据（用户 2026-12-01 确认），**不是干净 Windows 11 整机 8GB 实测**；对外须保留该限制。Pages/Release 已发布，见下文。

## 启动

环境要求：Windows 11、Node.js ≥20.16、本机可用浏览器。

```powershell
cd C:\Users\hegua\Documents\paper\06-mvp
npm install
Copy-Item .env.example .env
# 在 .env 中填写 LLM_BASE_URL、LLM_API_KEY、LLM_MODEL；不要提交 .env
npm start
```

- 首页：<http://localhost:3001/>
- 六步工作台（M4）：<http://localhost:3001/app>
- M1 核心链页面：<http://localhost:3001/m1>（同步核心链；需激活码，只验不扣次）
- M3 API：`POST /api/m3/analyze`、`GET /api/m3/jobs/:id`、`POST /api/m3/jobs/:id/retry`
- M4 API：`POST /api/activate`、`GET/PATCH/DELETE /api/projects*`、`GET /api/documents/:id/file`、`POST /api/projects/:id/export`、`GET /api/projects/:id/report-preview`、`PATCH /api/projects/:id/feasibility/:topicId`
- 默认端口 3001，不占用 05 原型的 3000。

首次启动会在本机 `data/activation-codes.txt` 生成 **10 个生产码 + 1 个测试码**（每码 50 次）；文件不提交仓库、不写入 README。打开 `/app` 先输入激活码，关闭浏览器后需重新输入（sessionStorage）。原始 PDF 仅保存在本机 `data/uploads/<projectId>/`，导出文件在 `data/exports/<projectId>/`；删除项目会清理这些文件。

M0 可以在没有 LLM Key 时启动；M1/M2/M3 的真实分析需要 `.env` 三项配置。真实 Key 只放本机 `.env`，不要提交、发送到对话或写进 README。

## GitHub Pages 静态演示（docs/）

`docs/index.html` 是基于 05 原型的**纯静态样例演示**：不设激活码、不读取 PDF、不调用 API、预载 60 个样例文件，页面固定标识“演示，不进行真实分析”。本地可直接用浏览器打开。

已部署：
- GitHub Pages：<https://SunXiaoSheng13.github.io/research-gap-miner/>
- Windows 本地完整版 Release：<https://github.com/SunXiaoSheng13/research-gap-miner/releases/latest>

发布时不要把 `.env`、`data/`、激活码、数据库或 PDF 提交仓库。

## 六步工作台（/app）

入口：<http://localhost:3001/app>。先输入激活码；M4 只消费真实异步任务/项目历史，数据不回退到样例。

六步：

1. 上传解析：1–100 篇 PDF；单文件 ≤50MB、总计 ≤500MB、解析后总页数 ≤3000；前端校验数量/类型/大小/重名，页数由服务端解析后校验。调用 `POST /api/m3/analyze` 立即拿到 202（jobId/projectId），页面轮询 `GET /api/m3/jobs/:id`，显示 queued/running/paused、阶段、进度、已用时和 jobId；支持一键自动完成，或勾选「逐步模式」在 parse/extract/gaps/topics/feasibility 每个阶段后暂停，继续/暂停/取消；完成后自动进入第 2 步。第 1 步显示解析环形图/进度。
2. 文献库：文献与文献卡；每页 5/10；按语言（按中英文字符数估算）与解析状态筛选；主题气泡图（方法×场景，关键词粗分，非模型聚类）点击筛选文献；重复组/中英同研究徽章；局限/future work 证据点击打开右侧抽屉。
3. 缺口看板：正式缺口 E1/E2 分页列表，按等级、类型筛选；E3 独立标签区；类型×证据等级柱图点击筛选；缺口卡显示排序分/排名/分数组成（A28）；点击证据打开抽屉；E3 不混入正式缺口。
4. 选题工作区：真实候选选题分页/按尺度筛选；缺口→选题关联矩阵可跳转；显示 gapIds、尺度、创新点、创新增量、预期贡献、主要风险、方法路径、对比文献（可打开 PDF）与证据；不提供前端编辑/选择。
5. 可行性：四维 1–5 分（数据/算力/周期/风险）+ 每维理由/待核实 + 雷达图/风险矩阵；方向匹配度默认「未评估」，用户可自评 1–5 并保存；服务端按 D-23 复算推荐/谨慎/不建议。
6. 导出报告：预览 7 个章节与完成度；生成 Word/PDF《缺口研究报告》，含 A28 排序分/组成与 A29 选题新字段；报告只含文字/表格、不含界面图表；失败可重试、旧报告不被覆盖。

M5 范围与限制：

- 激活码 10×50；`/app` 的 M3 开始分析扣 1 次，查看历史/导出/保存匹配度不扣次，用尽后只能看历史；`/m1` 作为诊断页只校验激活码（含用尽拒绝）、不扣次。
- 项目历史：列表/打开/重命名/删除；删除需输入完整项目名、清理 DB 与原始 PDF/导出文件，保留消费台账；确认文案显示文献数。
- 当前 jobId 存在浏览器 `localStorage`（键 `m3.currentJobId`）；激活码只存 sessionStorage（键 `m3.activationCode`），关闭浏览器失效，重新打开需重新输入。
- 失败或部分失败显示 `job.error`、`failedDocuments`、`warnings`；`job.retryable` 仅在存在可重试的已解析页面时为真。retry 只复用已解析页面，**不会重新解析失败/扫描 PDF**；需重新上传原文件。retry 只验码、不扣次，未限制链式次数。
- 「清空」清除本页 jobId 与结果；不会取消服务端仍在运行的任务。
- 原始 PDF 不再只存内存：解析时复制到本机 `data/uploads/<projectId>/`，旧 M3 结果没有 path，`hasPdf=false`，不伪造原文跳页。
- A13 已实现 D-11 去重：SHA-256、首页带标签 DOI、首页标题规范化相似 ≥0.90、首页前 4000 字符 5-gram ≥0.85；标题/全文相似 0.75/0.65 以上但未达阈值标「可能重复」，不排除；重复组保留在清单但不再分析，显示重复组/中英同研究/可能重复徽章。标题提取为启发式，仍可能误判。
- A14 已实现阶段间双模式：一键默认自动跑完；逐步模式在 parse/extract/gaps/topics/feasibility 后暂停，可继续/暂停/取消，结果与一键共用、都可导出。控制只在本进程内有效；服务重启会把 paused/running 标为 interrupted，**不支持跨重启继续**；暂停期间耗时包含用户等待时间；取消/暂停 UI 仍待最终独立走查。
- A16 分类码：`FILE_ENCRYPTED`/`FILE_SCANNED`/`FILE_NON_RESEARCH`/`PDF_PARSE_FAILED`；非研究仅用窄关键词，58 批 0 误伤。
- 语言筛选由 `chineseChars` / `latinChars` 估算，不是元数据语言字段。
- 右侧证据抽屉显示原文、文件、物理页码、匹配方式与「原文已核验/未核实」；有 `hasPdf` 时提供「打开原文」跳物理页。
- A1–A34 按用户终裁为 34 PASS / 0 FAIL / 0 BLOCKED：A31 采用 8GB Job Object 模拟替代证据（用户 2026-12-01 确认），不是干净整机 8GB 实测；A23 Chrome 158/1366×768 已实测，A30/A32–A34 Pages/Release/README/演示已发布。对外须同时保留 A31 的替代证据限制。
- `/m1` 为同步 M1 诊断页，`/app` 为完整流程；两个页面共用同一服务与激活码。

## M3 异步批处理 API

M3 保留 M1 同步接口 `/api/m1/analyze`，新增异步批处理；`/app` 已切换到 M3 异步任务：上传 1–100 篇 → 202 → 轮询 → 结果持久化/刷新恢复。

### `POST /api/m3/analyze`

`multipart/form-data`，字段名 `files`，一次 1–100 个 PDF；新增字段 `code`（或 `x-activation-code`）与可选 `projectName`：

- 单文件 ≤50MB；
- 上传总大小 ≤500MB；
- 解析后总页数 ≤3000（58 篇实测 1947 页；异步解析时检查，超出会将该 job 标为失败并返回可读 `PAGES_TOO_MANY`）；
- 文件名不得重复，文件头必须为 `%PDF-`；
- 无效码 401 `AUTH_INVALID`；用尽 403 `AUTH_EXHAUSTED`，均不创建任务；
- 创建任务后扣 1 次并立即返回 HTTP 202，不等待解析/LLM。

```json
{ "ok": true, "jobId": "…", "projectId": "…", "status": "queued" }
```

后台 worker 顺序为：页级解析 → 逐篇抽取（并发 3）→ 缺口分块检测 → 选题 → 可行性评估。LLM 单次超时 120 秒、重试 3 次，不静默切换模型。完成结果增加 `feasibility` 数组（topicId + 四维 + fit + overall + rubricVersion）；可行性失败会使任务失败，不写入假分。

### 100 篇缺口分块

- 不把 100 篇文献卡放进一个 prompt。
- 依据文献卡首个关键词形成主题，按主题排序后每批最多 8 篇。
- 每批独立识别候选缺口；合并同标题/同类型的候选，去重 evidence，取最高声明等级。
- 合并后对**全部文献**统一执行 E1/E2/E3 规则和 quote/page 校验；E2 不足 2 篇降为 E3，E1 无核验证据剔除。
- 单批失败会记为 warning；全部批次失败或没有正式缺口则 job 失败，不伪造结果。

### `GET /api/m3/jobs/:id`

返回任务状态与结果：

```json
{
  "ok": true,
  "job": {
    "id": "…",
    "projectId": "…",
    "stage": "gaps",
    "status": "running",
    "progress": 0.62,
    "error": null,
    "warnings": [],
    "failedDocuments": [],
    "resultAvailable": false,
    "retryable": false,
    "createdAt": "…",
    "startedAt": "…",
    "finishedAt": null
  },
  "result": null,
  "warnings": [],
  "failedDocuments": [],
  "project": { "id": "…", "name": "…", "status": "analyzing" }
}
```

完成时 `result` 形状与 M1 成功结果兼容并增加 `feasibility`：`documents/cards/gaps/e3/topics/feasibility/stats/warnings`。结果同时写入：

- `projects`、`documents`、`pages`、`document_cards`、`gaps`、`evidence`、`topics`、`feasibility` 表；
- `projects.settings.results[jobId]` 保存按 jobId 可取的完整结果；`projects.settings.fits[jobId][topicId]` 保存匹配度自评。

服务重启后已完成结果仍可读取；启动时会把遗留的 `queued/running` M3 job 标记为 `interrupted`，不会假装任务仍在运行。

### `POST /api/m3/jobs/:id/retry`

仅对 `failed`、`interrupted`，或“已完成但存在失败篇目”且**存在可重试的已解析页面**的任务开放。使用已持久化的 pages/cards 重新触发 gaps/topics/feasibility；返回 202 和新 `jobId`。需带有效 `code`，但不扣次。**不会重新解析失败/扫描 PDF**；解析全部失败或仅为扫描件/无可提取文本时需重新上传可提取文本的原始 PDF。

原任务返回 409（仍在运行、无需重试、没有可复用的已解析页面，或同项目已有 queued/running 任务 `JOB_CONFLICT`）；创建阶段若发现页面已被清理则返回 422 `NO_PAGES_TO_RETRY`。retry 前会清理旧 gaps/evidence/topics/feasibility 行，避免重复；旧结果仍保留在 `settings.results`。

### M3 边界

- `1–100` 篇、异步；单次总页数 3000（58 篇实测 1947 页）。58 篇真实批量已验证，仍不等同 A1–A34 验收。
- 页数口径：用户 2026-12-01 批准单批 ≤3000 页（PRD v0.6 已替代原 500 页）；58 篇实测 1947 页，3000 页上限生效。
- `/app` 已接入 M4 激活码、项目历史、可行性/匹配度、报告导出与原始 PDF 跳页；M1 同步接口保留，分析需激活码校验（只验不扣次）。
- 分块检测是工程近似：跨完全不同主题的 E2 可能只在合并后由已有 evidence 命中，不能承诺召回全部跨主题缺口。
- 测试：`node tests/m3-unit.js`（不调用 LLM，使用临时 DB 与 no-op scheduler）。

## M4 激活码 / 历史 / 可行性 / 导出

### 激活码

- 首次启动生成 10 个生产码 + 1 个测试码（每码 50 次）；明文只在 `data/activation-codes.txt`，不写 README/日志/仓库。
- `POST /api/activate` `{code}` → `{ok,remaining,total,used,testFlag}`；无效 401 `AUTH_INVALID`；用尽仍返回 remaining=0，可看历史。
- 分析扣次以 jobId 幂等，同一任务重试不重复扣；查看历史/打开原文/报告预览/导出/保存匹配度不扣次。

### 项目历史与删除

- `GET /api/projects`（code）→ 项目列表；`GET /api/projects/:id` → 项目 + 最新 job/result；`PATCH` 重命名；`DELETE` 需 `confirmName` 完全一致。
- 删除清理 documents/pages/cards/gaps/evidence/topics/feasibility/jobs/project、`data/uploads/<projectId>/` 与 `data/exports/<projectId>/`；保留 `code_usage` 台账；运行中项目返回 `PROJECT_ACTIVE`。
- 原始 PDF：`GET /api/documents/:id/file?code=...`，仅本机 `data/uploads/` 内文件；报告下载：`GET /api/exports/:projectId/:fileName?code=...`。

### 可行性与匹配度

- `PATCH /api/projects/:id/feasibility/:topicId` `{code,fitScore,fitReason}`；`fitScore` 为 null（未评估）或 1–5；只改 `projects.settings.fits[jobId]`，不重写 results、不扣次。
- 汇总规则：任一维 ≤2 → 不建议；四维均值 ≥4 且无待核实 → 推荐；否则谨慎；缺分/非法 → 待核实。模型给的 overall/fit 不采信。

### 报告导出

- `GET /api/projects/:id/report-preview?code=...` → 7 章 `chapters` 与计数；`POST /api/projects/:id/export` `{code,format}` → 生成 `data/exports/<projectId>/项目名_缺口研究报告_YYYYMMDD_HHMM.docx|pdf`，返回不含 code 的 `downloadUrl`；UI 下载时追加 `?code=`。
- 报告章节：项目信息、文献清单、研究缺口（正式 E1/E2 + 已核验证据）、候选选题、可行性、参考文献、生成说明与分析范围；不含 E3、不含 UI 图表、不暴露本地路径。
- DOCX 由 `docx` 生成、PDF 由本机 Edge/Chrome headless 打印；原子写、失败不覆盖旧报告；无浏览器时返回 `EXPORT_ENGINE`。
- 当前导出同步执行，PDF 依赖本机浏览器；旧 M3 结果没有 feasibility 时章节显示缺失，不伪造。

### M4 开发自检

```powershell
node tests/m3-unit.js
node tests/m4-unit.js
node tests/m4-feasibility-unit.js
node tests/m4-report-unit.js
node tests/m4-integration-unit.js
```

这些是 Dev 自检，不调用真实 LLM/网络（报告 PDF 用例会实际调用本机 Edge，缺浏览器则 SKIP）；不构成 Test/Accept 验收结论。

## M1 用法

1. 打开 <http://localhost:3001/m1>。
2. 选择 1–10 个文本型 PDF（单文件 ≤50 MB，总计 ≤500 MB，解析后总页数 ≤500）。
3. 点击「开始分析」时，页面会提示输入激活码；取消或留空不会发起请求。激活码只用于本次请求头 `x-activation-code`，不写入 localStorage 或日志。
4. 接口同步执行：解析 → 逐篇抽取 → 缺口校验 → 选题生成。
5. 查看：
   - 文献与解析状态；
   - 文献卡（研究问题/方法/数据/场景/结论/局限/future work/关键词）；
   - 正式缺口（E1/E2 徽章、类型、原文、来源文件、页码、理由）；
   - E3 待核实线索（不进入正式缺口计数）；
   - 选题卡（研究问题、方法路径、创新点、对比文献、尺度与理由、工作量、关联缺口与证据）。

页面会显示阶段文字、各阶段耗时和错误所在阶段。同步请求失败后，修正配置或文件即可再次点击「开始分析」重试。

### M1 证据规则

- 每条 LLM 返回的 quote 必须能在对应文献页文本中规范化匹配；匹配失败会尝试页码重定位，仍失败则标 `verified=false`，不进入正式缺口证据。
- 正式缺口与选题的 `evidence` 对象带 `verified: true`；未核验证据不会进入 formal 缺口或选题证据。API/UI 应据此判断证据是否已核验。
- E1：作者自述（limitation / future work / 结论中的明确表述），至少 1 条已核验证据。
- E2：跨文献对比，至少 2 篇不同文献各有已核验证据；不足 2 篇的 E2 会降为 E3。
- E3：模型推断，单独返回，不参与正式缺口计数。
- 正式缺口不满足「≥1 E1 或 ≥2 E2」时会被剔除或降级；不凑数。
- 每个选题的 `gapIds` 必须存在，且至少关联 1 条 E1 正式缺口。选题证据由服务端从关联缺口汇总，不接受模型自造的选题证据。
- 证据页码为 PDF 物理页（从 1 开始）。M1 页面展示原文与页码，尚未实现“打开原 PDF 跳页”。

## API

### `GET /api/health`

保持 M0 契约：

```json
{ "ok": true, "service": "06-mvp", "m0": true }
```

### `POST /api/parse-pages`

`Content-Type: multipart/form-data`，文件字段名为 `files`，可重复。最多 100 个 PDF，单文件最大 50 MB。M0 诊断接口，不执行 LLM，不强制批次总页数上限；M1 上限见 `/api/m1/analyze`。

```powershell
curl.exe -X POST http://localhost:3001/api/parse-pages `
  -F "files=@C:\path\to\paper.pdf"
```

成功响应（M0-02 契约）：

```json
{
  "ok": true,
  "files": [
    {
      "name": "paper.pdf",
      "size": 123456,
      "pages": [
        {
          "page": 1,
          "text": "页级原文……",
          "textLength": 1200,
          "charCount": 1050,
          "sample": "页级原文……"
        }
      ],
      "pageCount": 15,
      "textLength": 24531,
      "chineseChars": 13217,
      "latinChars": 4886,
      "sample": "文件级样本……",
      "isScanned": false,
      "isEncrypted": false,
      "error": null
    }
  ]
}
```

- `pages[].page` 是物理页码；`pages[].text` 保留完整页文本。
- `pageCount` 是页数；`chineseChars` 统计 CJK 字符，`latinChars` 统计 A–Z/a–z。
- 文件级 `sample` 为全文压缩空白后的前 500 字。
- **`textLength` 口径固定为 `sum(page.text.length)`**，不含页间分隔符，也不再使用 pdf-parse 的文档级长度。M1 页面和缺口引用只使用这套页级契约。
- 损坏或无法解析的文件在对应文件对象中返回 `error`，不阻断同批其他文件。
- 参数错误（0 个文件、字段名错误、超过 100 个、单文件超过 50 MB）返回 HTTP 400。

### `POST /api/m1/analyze`

同步 M1 核心链接口。`Content-Type: multipart/form-data`，字段名 `files`，一次 1–10 个 PDF。需要有效激活码：请求头 `x-activation-code`；无码或错码返回 401 `AUTH_INVALID`，不启动分析、不扣次。

限制：

- 单文件 ≤50 MB；
- 上传总大小 ≤500 MB；
- 解析后总页数 ≤500；
- 文件名不得重复（保证证据可追溯）；
- 仅接受 PDF（文件头 `%PDF-`）。

```powershell
curl.exe -X POST http://localhost:3001/api/m1/analyze `
  -H "x-activation-code: <你的激活码>" `
  -F "files=@C:\path\to\paper1.pdf" `
  -F "files=@C:\path\to\paper2.pdf"
```

成功响应：

```json
{
  "ok": true,
  "jobId": "…",
  "stats": {
    "documentsUploaded": 2,
    "documentsParsed": 2,
    "documentsAnalyzed": 2,
    "documentsFailed": 0,
    "documentsExcluded": 0,
    "pages": 30,
    "textLength": 50000,
    "cards": 2,
    "candidates": 6,
    "gaps": 4,
    "e3": 2,
    "topics": 3,
    "evidenceVerified": 8,
    "evidenceRejected": 1,
    "stageMs": { "parse": 900, "extract": 12000, "gaps": 9000, "topics": 8000 },
    "durationMs": 29900
  },
  "documents": [
    {
      "id": "doc-1",
      "name": "paper1.pdf",
      "size": 123456,
      "pageCount": 15,
      "textLength": 24531,
      "chineseChars": 13217,
      "latinChars": 4886,
      "sample": "文件级样本……",
      "isScanned": false,
      "isEncrypted": false,
      "parseError": null,
      "extractionError": null,
      "extractionErrorCode": null,
      "excludedReason": null
    }
  ],
  "cards": [
    {
      "documentId": "doc-1",
      "documentName": "paper1.pdf",
      "research_question": "……",
      "method": "……",
      "data": "……",
      "scenario": "……",
      "conclusion": "……",
      "limitations": [
        { "page": 14, "quote": "……", "verified": true, "matchType": "page" }
      ],
      "future_work": [],
      "keywords": ["……"]
    }
  ],
  "gaps": [
    {
      "id": "G-001",
      "title": "……",
      "type": "验证",
      "level": "E1",
      "rationale": "……",
      "docCount": 1,
      "status": "formal",
      "evidence": [
        {
          "documentId": "doc-1",
          "documentName": "paper1.pdf",
          "page": 14,
          "requestedPage": 14,
          "quote": "……",
          "matchType": "page",
          "level": "E1",
          "verified": true
        }
      ]
    }
  ],
  "e3": [
    {
      "id": "E3-001",
      "title": "……",
      "type": "应用",
      "level": "E3",
      "originalLevel": "E2",
      "rationale": "……",
      "docCount": 1,
      "status": "pending_verification",
      "downgradeReason": "E2 需至少 2 篇不同文献的原文证据……",
      "evidence": []
    }
  ],
  "topics": [
    {
      "id": "T-001",
      "name": "……",
      "question": "……",
      "gapIds": ["G-001"],
      "methodPath": "……",
      "innovation": "……",
      "comparisonDoc": "paper1.pdf",
      "scope": "适中",
      "scopeReason": "……",
      "workload": "……",
      "evidence": [
        {
          "gapId": "G-001",
          "gapLevel": "E1",
          "documentName": "paper1.pdf",
          "page": 14,
          "quote": "……",
          "matchType": "page",
          "verified": true
        }
      ]
    }
  ],
  "warnings": []
}
```

失败响应统一包含阶段：

```json
{
  "ok": false,
  "stage": "extract",
  "code": "LLM_TIMEOUT",
  "error": "LLM 请求超时（120 秒）。",
  "jobId": "…"
}
```

常见阶段：`upload`、`parse`、`extract`、`gaps`、`topics`、`jobs`。M1 结果不落库，刷新页面后不保留；仅 `jobs` 表记录任务骨架状态。

### 任务骨架（闭合 M0-01）

`POST /api/jobs` 创建最小任务记录，`GET /api/jobs/:id` 查询；`/api/m1/analyze` 在分析开始时创建 job，并在解析、抽取、缺口、选题阶段更新 `stage/progress`，完成或失败时更新状态。当前是同步执行，不是队列/后台 worker。

```powershell
$body = '{"projectId":"local-demo","stage":"manual","status":"queued","progress":0}'
Invoke-RestMethod -Method Post -Uri http://localhost:3001/api/jobs `
  -ContentType 'application/json' -Body $body
```

返回：

```json
{
  "ok": true,
  "job": {
    "id": "…",
    "projectId": "local-demo",
    "stage": "manual",
    "status": "queued",
    "progress": 0,
    "error": null,
    "startedAt": null,
    "finishedAt": null,
    "createdAt": "…"
  }
}
```

`progress` 为 0–1；状态允许 `queued / running / paused / succeeded / failed / canceled`。

## 数据库

`src/db.js` 暴露 `initDb()`、`getDb()` 和存储句柄上的 `ping()`。

后端选择：

1. 优先 `node:sqlite`，数据库文件：`data/app.db`。
2. 当前 Node 不支持 `node:sqlite` 或打开失败时，回退 JSON：`data/db.json`。

启动时自动创建并校验以下表/集合：

`projects`、`documents`、`pages`、`document_cards`、`gaps`、`evidence`、`topics`、`feasibility`、`jobs`、`activation_codes`、`code_usage`。

M1 只写入 `jobs` 表/集合。文献卡、页文本、缺口、证据和选题仅在本次请求内存中返回，尚未持久化。`data/` 是运行期数据，不应提交或外发。

## LLM 客户端

`src/llm.js` 从 `06-mvp/.env` 读取：

```dotenv
LLM_BASE_URL=https://<your-openai-compatible-host>/v1
LLM_API_KEY=<your-api-key>
LLM_MODEL=<your-model-name>
PORT=3001
```

- `isConfigured()`：三项都非空且不是占位符才返回 `true`。
- `getConfig()`：返回配置与 `configured` 状态。不要暴露到 HTTP 响应或日志。
- `chatJson({ system, user, schemaHint, maxTokens, retries, timeoutMs })`：
  - `POST {baseUrl}/chat/completions`；
  - `temperature=0.2`，`max_tokens` 默认 16000；
  - 超时 120 秒，网络/429/5xx 最多重试 2 次（1s、2s）；
  - 返回空 content 时，以 `max_tokens=16000` 再重试一次（reasoning 模型）；
  - 去除 ```json 围栏并 `JSON.parse`；
  - 401/403/402/404 等配置类错误不重试，返回可读错误码；
  - 错误消息和日志不会包含 Key；服务端对异常消息再做一次 Key 脱敏。

`.env.example` 只保留占位值，不含真实 Key。

### M1 失败与重试

- LLM 网络错误、429、5xx、超时会自动重试；仍失败则接口返回阶段与错误码，页面可再次点击重试。
- 单篇抽取失败不会阻断其他篇；失败原因显示在文献列表。全部失败时返回 `extract` 阶段错误。
- JSON 非法、字段结构不符、无合格选题等会返回 `PIPELINE_SCHEMA` 或 `RESULT_BELOW_TARGET`，不用样例数据填充。
- 模型输出可能受 token 上限截断；空 content 或 `finish_reason=length` 会以可读错误提示，不伪造结果。

## 单元测试（不调用真实 LLM）

```powershell
cd C:\Users\hegua\Documents\paper\06-mvp
node tests/m1-unit.js
```

覆盖：

- JSON 围栏/包裹文本解析；
- quote 规范化匹配与页码重定位；
- E1/E2/E3 证据规则、E2 降级；
- 选题 `gapIds` 存在性与 E1 关联。

这是 Dev 的开发期单元检查，不是 Test 角色验收用例，也不构成验收结论。真实 LLM、PDF、浏览器和端口联调需另行执行。

## M1 已知限制

- 一次只支持 1–10 篇 PDF；不支持 60 篇全量批处理。总页数上限 500。
- 同步请求，页面在全部完成后一次性展示；没有队列、后台任务、暂停/恢复或进度流。`jobs` 只是最小骨架。
- 分析结果不落库；刷新/重启后需重新分析。没有历史项目。
- **M1 页面**未实现真实 Word/PDF 导出、历史恢复、打开原 PDF 跳页；M1 分析需激活码（只验不扣次），其余完整能力在 `/app`（M4）提供。
- M1 页面没有后端编辑/选题选择/可行性评分；语言筛选为字符估算。
- M3 `/app` 已切换到异步任务/轮询/重试/localStorage 恢复；58 篇真实批量已验证（1947 页、10 分 50 秒）。
- A11 六图、A13 D-11 去重、A14 逐步模式、A16 分类、A23 Chrome、A25 独立提取器、A28/A29、A30/A32–A34 发布均已完成；A31 已由用户确认采用 8GB Job Object 模拟替代证据（非整机实测）。retry 免费链与跨重启逐步继续仍是已知限制。
- 仅处理文本型 PDF；扫描件/加密/损坏 PDF 会失败或排除，不做 OCR、不破解密码。
- 全文发送受每篇上下文截断影响；被截断时只提供部分页面，模型只能引用提供的页码，证据校验只对已提供页文本生效。
- A25 已用 `pdfjs-dist` 独立提取器对 10 篇中文文献 20 页做归一化对照（20/20、Dice=1.0）；更大规模人工字符准确率和长文档成本仍未做全量系统评测。
- 上传文件仅存内存，未复制到项目；大文件批次仍有内存压力。
- JSON 数据库回退适合单进程本地开发，不适合并发写入。

## M0 保留能力与限制

- `POST /api/parse-pages` 保留 M0 契约并新增 `pageCount/chineseChars/latinChars/sample`；`textLength` 改为固定口径 `sum(page.text.length)`。
- `/api/parse-pages` 仍允许最多 100 个文件，未加 M1 的 500 页批次上限；它只是诊断接口，不会进入 LLM。
- 仅识别需要密码的加密 PDF；扫描判定使用字符密度近似。
- `GET /api/health` 保持 M0 三字段响应，不替代 M1 健康检查。
