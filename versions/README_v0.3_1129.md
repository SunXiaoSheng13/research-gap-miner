# 06-MVP · M0 基础设施 + M1 核心链 + M2 六步工作台

选题工作台 MVP 的独立本地服务。当前完成 **M0 基础设施**、**M1 核心垂直切片** 与 **M2 六步工作台**：真实 PDF 页级解析 → 真实 LLM 结构化抽取 → E1/E2 缺口与原文/页码校验 → 3–5 个带证据候选选题 → 六步工作台 UI。

M2 入口为 `/app`，M1 最小页面 `/m1` 保持不变。仍不是完整产品：60 篇全量、真实导出、激活码业务、历史项目、完整 A1–A34 验收均未实现。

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
- M2 六步工作台：<http://localhost:3001/app>
- M1 核心链页面：<http://localhost:3001/m1>（保持不变）
- 默认端口 3001，不占用 05 原型的 3000。

M0 可以在没有 LLM Key 时启动；M1/M2 的真实分析需要 `.env` 三项配置。真实 Key 只放本机 `.env`，不要提交、发送到对话或写进 README。

## M2 六步工作台（UI 优先）

入口：<http://localhost:3001/app>。M2 只做 UI 组织，数据只来自真实的 `POST /api/m1/analyze`，**不回退到样例数据**。

六步：

1. 上传解析：1–10 篇 PDF；单文件 ≤50MB、总计 ≤500MB、解析后总页数 ≤500；调用真实 M1 同步接口，显示阶段文字、耗时、错误、job ID；成功后进入第 2 步。
2. 文献库：文献与文献卡；每页 5/10；按语言（按中英文字符数估算）与解析状态筛选；局限/future work 证据点击打开右侧抽屉。
3. 缺口看板：正式缺口 E1/E2 分页列表，按等级、类型筛选；E3 独立标签区按类型筛选；点击证据打开抽屉；E3 不混入正式缺口。
4. 选题工作区：M1 候选选题分页/按尺度筛选；显示 gapIds、尺度、创新点、方法路径、对比文献与证据；不提供前端编辑/选择。
5. 可行性：M4 未接入占位；不显示假评分。
6. 导出报告：M4 未接入占位；不提供假 Word/PDF 导出。

M2 范围与限制：

- 1–10 篇、同步请求；刷新后结果不保留，无历史项目。
- 无真实导出、激活码、60 篇全量或完整 A1–A34 验收。
- Step 5/6 可进入，但只展示 M4 未接入说明和真实结果计数，不伪造评分/导出。
- 语言筛选由 `chineseChars` / `latinChars` 估算，不是元数据语言字段。
- 右侧证据抽屉显示原文、文件、物理页码、匹配方式与「原文已核验/未核实」；未核验证据不进入正式缺口或选题。
- M2 不改 `/m1`；两个页面共用同一 M1 API。

## M1 用法

1. 打开 <http://localhost:3001/m1>。
2. 选择 1–10 个文本型 PDF（单文件 ≤50 MB，总计 ≤500 MB，解析后总页数 ≤500）。
3. 点击「开始分析」。接口同步执行：解析 → 逐篇抽取 → 缺口校验 → 选题生成。
4. 查看：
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

同步 M1 核心链接口。`Content-Type: multipart/form-data`，字段名 `files`，一次 1–10 个 PDF。

限制：

- 单文件 ≤50 MB；
- 上传总大小 ≤500 MB；
- 解析后总页数 ≤500；
- 文件名不得重复（保证证据可追溯）；
- 仅接受 PDF（文件头 `%PDF-`）。

```powershell
curl.exe -X POST http://localhost:3001/api/m1/analyze `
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
- 未实现真实 Word/PDF 导出、激活码业务、历史恢复、打开原 PDF 跳页。
- M2 六步工作台只消费 M1 同步接口，没有后端编辑/选题选择/可行性评分；Step 5/6 为 M4 占位；语言筛选为字符估算。
- 未实现 05 原型的完整六步 UI、完整 A1–A34 验收。
- 仅处理文本型 PDF；扫描件/加密/损坏 PDF 会失败或排除，不做 OCR、不破解密码。
- 全文发送受每篇上下文截断影响；被截断时只提供部分页面，模型只能引用提供的页码，证据校验只对已提供页文本生效。
- 中文抽取准确率、真实 LLM 稳定性和长文档成本尚未做系统评测。
- 上传文件仅存内存，未复制到项目；大文件批次仍有内存压力。
- JSON 数据库回退适合单进程本地开发，不适合并发写入。

## M0 保留能力与限制

- `POST /api/parse-pages` 保留 M0 契约并新增 `pageCount/chineseChars/latinChars/sample`；`textLength` 改为固定口径 `sum(page.text.length)`。
- `/api/parse-pages` 仍允许最多 100 个文件，未加 M1 的 500 页批次上限；它只是诊断接口，不会进入 LLM。
- 仅识别需要密码的加密 PDF；扫描判定使用字符密度近似。
- `GET /api/health` 保持 M0 三字段响应，不替代 M1 健康检查。
