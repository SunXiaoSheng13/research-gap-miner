# 06-MVP · M0 基础设施

选题工作台 MVP 的独立本地服务，当前只完成 **M0 基础设施**。完整六步工作台、LLM 抽取、缺口/证据、选题、可行性、导出和激活码业务尚未实现。

## 启动

环境要求：Windows 11、Node.js ≥20.16、本机可用浏览器。

```powershell
cd C:\Users\hegua\Documents\paper\06-mvp
npm install
Copy-Item .env.example .env
npm start
```

打开 <http://localhost:3001>。服务默认使用 **3001**，不占用 05 原型的 3000。

M0 不要求填写真实 LLM Key；`.env` 可以保持占位值。需要改端口时设置 `.env` 中的 `PORT`，但不建议使用 3000。

## M0 范围

已实现：

- 独立 Express 本地服务（默认 3001）。
- `GET /api/health`：M0 健康检查。
- `POST /api/parse-pages`：用 `pdf-parse` 真实解析 PDF，保留页级文本和物理页码；单批最多 100 个文件、单文件 ≤50 MB。
- 本地持久化初始化：优先 Node 内置 `node:sqlite`，不可用时回退 JSON；创建 M1 需要的 11 张表/集合。
- OpenAI 兼容客户端骨架：读取 `.env`，提供 `isConfigured()`、`getConfig()`、`chatJson()`；M0 不发起任何 LLM 网络请求。
- 最小占位首页，说明 M0 状态；不复制 05 的完整 UI。

明确未实现（不属 M0）：

- LLM 结构化抽取、缺口识别、证据校验、选题生成、可行性评估。
- Word/PDF 报告导出、任务编排、历史项目 API、激活码业务。
- 真实六步工作台界面。
- 扫描件 OCR、加密 PDF 密码破解。

## API

### `GET /api/health`

```json
{ "ok": true, "service": "06-mvp", "m0": true }
```

### `POST /api/parse-pages`

`Content-Type: multipart/form-data`，文件字段名为 `files`，可重复。最多 100 个 PDF，单文件最大 50 MB。

PowerShell 调用示例：

```powershell
curl.exe -X POST http://localhost:3001/api/parse-pages `
  -F "files=@C:\path\to\paper.pdf"
```

成功响应：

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
      "textLength": 24790,
      "isScanned": false,
      "isEncrypted": false,
      "error": null
    }
  ]
}
```

- `pages[].page` 是物理页码（从 1 开始）。
- `pages[].text` 保留完整页文本，供 M1 证据定位使用；`sample` 是压缩空白后的前 500 字。
- `textLength` 为文档级提取文本长度；`charCount` 为页内非空白字符数。
- 页字符极少时 `isScanned` 为 `true`；需要密码时 `isEncrypted` 为 `true`。
- 损坏或无法解析的文件在对应文件对象中返回 `error`，不阻断同批其他文件。
- 参数错误（0 个文件、字段名错误、超过 100 个、单文件超过 50 MB）返回 HTTP 400。

## 数据库

`src/db.js` 暴露 `initDb()`、`getDb()` 和存储句柄上的 `ping()`。

后端选择：

1. 优先 `node:sqlite`，数据库文件：`data/app.db`。
2. 当前 Node 不支持 `node:sqlite` 或打开失败时，回退 JSON：`data/db.json`。

启动时自动创建并校验以下表/集合：

`projects`、`documents`、`pages`、`document_cards`、`gaps`、`evidence`、`topics`、`feasibility`、`jobs`、`activation_codes`、`code_usage`。

M0 只初始化结构，不写入项目、文献或解析结果；业务读写从 M1 开始。`data/` 是运行期数据，不应提交或外发。

## LLM 客户端

`src/llm.js` 从 `06-mvp/.env` 读取：

```dotenv
LLM_BASE_URL=
LLM_API_KEY=
LLM_MODEL=
```

- `isConfigured()`：三项都非空才返回 `true`。
- `getConfig()`：返回配置与 `configured` 状态。不要把该结果暴露到 HTTP 响应或日志。
- `chatJson({ system, user, schemaHint })`：M0 骨架。未配置时抛出 `LLM_NOT_CONFIGURED`，不发起网络请求；已配置时抛出 `LLM_NOT_IMPLEMENTED`，真实调用在 M1 接入。

真实 Key 只放本机 `.env`，不要提交、发送到对话或写进 README。

## Smoke 脚本

```powershell
cd C:\Users\hegua\Documents\paper\06-mvp
npm run smoke
```

脚本会：

1. 初始化数据库并检查必需的 11 张表/集合。
2. 读取本机文件 `C:\Users\hegua\Desktop\AI就业文献PDF\B2_廖婉晴等_大语言模型对劳动力需求的影响.pdf`，检查页级解析（预期 15 页、文本可读）。
3. 该 PDF 不存在时明确提示并跳过 PDF 检查；不会把 PDF 复制进项目。

该脚本是开发期技术 smoke，不是 Test 角色的验收用例，也不构成验收结论。

## M1 前置

1. 在本机 `06-mvp/.env` 填写真实的 OpenAI 兼容 `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL`，并确认预算上限。Key 不要发在对话里。
2. 准备固定试跑语料（建议 5–10 篇中英文文本型 PDF）。
3. 明确 M1 试点范围和抽取字段，先跑通 1 篇 PDF → 结构化文献卡 → 至少 1 条可回跳页码的原文证据。

## M0 已知限制

- 上传文件暂存内存，未落库或复制到项目目录；服务重启后解析结果不保留。
- 只提供解析 API，尚无项目/任务/激活码 API。
- 仅识别需要密码的加密 PDF；空口令加密或损坏文件的细分错误码留给后续里程碑。
- `isScanned` 使用字符密度近似判断，尚未做 OCR。
- JSON 回退适合单进程本地开发，不适合并发写入；SQLite 不可用时会打印回退原因。
- 尚无 LLM 请求、JSON 校验、重试或用量统计。
