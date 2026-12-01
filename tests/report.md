# 测试报告 — 06-MVP M0 基础设施

| 项目 | 内容 |
| --- | --- |
| 报告版本 | v1.0（Test 首版） |
| 被测实现 | `06-mvp` M0（package.json v0.1.0） |
| 测试日期 | 2026-11-29 19:44–19:56 |
| 执行人 | Test（独立 Agent，未修改实现代码） |
| 测试依据 | `06-MVP开发计划.md` v0.1 §4 M0；`04-PRD.md` v0.5 A1–A34、D-12、D-13、D-17、A16、A32；`CLAUDE.md` §3 |
| 测试语料 | `C:\Users\hegua\Desktop\AI就业文献PDF\B2_廖婉晴等_大语言模型对劳动力需求的影响.pdf`（793,458 字节，未复制进项目） |
| 说明 | Test 子代理的写文件工具被系统策略阻止，本报告由主会话按 Test 返回内容落盘；测试结论仍属 Test，未经 Dev/Accept 修改 |

## 1. 测试环境

| 项 | 值 |
| --- | --- |
| OS | Windows 11 Home China 10.0.22631 |
| Node.js | v24.21.0（`node:sqlite` 可用） |
| npm | 11.19.0 |
| 服务端口 | 3001 |
| 数据库 | SQLite（`node:sqlite`），`06-mvp/data/app.db`；JSON 回退另行模拟 |
| 依赖 | express 4.22.3、multer 2.5.0、pdf-parse 2.4.5 |

测试期间 `06-mvp/.env` 于 19:48:10 出现（含真实 LLM 配置，本报告不记录值）。M0 源文件在测试期间未变化。

## 2. 范围与方法

覆盖：

1. `npm install`、`npm run smoke`；
2. SQLite/JSON 数据库、11 表/集合、ping；
3. 已知 PDF 的 15 页页级解析、页号连续、中文可读、扫描/加密标记；
4. Express `/api/health`、`/api/parse-pages`、无效 PDF、0 文件/错误字段/101 文件；
5. LLM 骨架四种配置场景；
6. M0 计划交付一致性。

**真实端口 3001 的 Test 执行被权限层拒绝**：Test 会话无法绑定本地端口（含最小 3999 测试）。Test 改用真实 Express `app.handle` 进程内验证；真实 TCP 由主会话另行补测（见 §6）。

## 3. 用例与结果

统计：**24 个用例：21 PASS、2 FAIL、1 BLOCKED**。

| 编号 | 目标 | 结果 | 证据摘要 |
| --- | --- | --- | --- |
| T01 | npm install | PASS | 退出码 0；package.json/lock 哈希不变 |
| T02 | npm run smoke | PASS | `SMOKE_DONE`，失败项 0；SQLite 11 表；15 页；textLength=24559；readableChars=18103 |
| T03 | SQLite 11 表 + ping | PASS | backend=sqlite；missingTables=[]；integrity_check=ok |
| T04 | JSON 回退 | PASS | backend=json；11 集合；ping.ok=true |
| T05 | 15 页、页级 text、页号连续 | PASS | pageNums=1..15；15 页均非空 |
| T06 | 中文可读、非扫描/加密 | PASS | CJK 13,217；Latin 4,886；替换符 0；error=null |
| T07 | textLength 口径 | **FAIL（Minor）** | M0=24,559；页合计=24,531；pdf-parse 文档级=24,790；差 -231 |
| T08 | 页对象字段/sample | PASS | 键齐全；sample≤500；charCount 正确 |
| T09 | 真实 3001 启动/停止 | **BLOCKED** | Test 权限层拒绝本地监听；主会话补测通过（§6） |
| T10 | /api/health 三字段 | PASS（进程内） | 200；`{ok,service,m0}` 三字段 |
| T11 | /api/parse-pages 已知 PDF | PASS（进程内） | 15 页；中文文件名；与直接解析全文 SHA-256 一致 |
| T12 | 无效 PDF 分类 | PASS（M0） | 伪/空/截断 PDF 均单篇 error；无结构化错误码（M0-05） |
| T13 | 0 文件 → 400 | PASS | 提示字段名 files |
| T14 | 错误字段名 → 400 | PASS | 提示字段必须为 files |
| T15 | 无 body → 400 | PASS | 不崩溃 |
| T16 | 101 文件 → 400 | PASS | 提示一次最多 100 个 |
| T17 | 混合批次隔离 | PASS | 好 PDF 15 页；坏 PDF error；互不阻断 |
| T18 | M0 解析不落库 | PASS | 11 表行数全 0 |
| T19 | 测试后无残留 | PASS | 3001 无监听；无 server.js 进程 |
| T20 | 缺失 .env 的 LLM 行为 | PASS | isConfigured=false；LLM_NOT_CONFIGURED；网络调用 0 |
| T21 | 真实 .env 的 LLM 行为 | PASS | isConfigured=true；M0 LLM_NOT_IMPLEMENTED；网络调用 0 |
| T22 | .env.example 占位值 | PASS | 尖括号占位被拒；网络调用 0 |
| T23 | 部分配置 | PASS | missing 仅 Key/Model；网络调用 0 |
| T24 | M0「任务骨架」交付 | **FAIL（Major）** | 计划 §4 M0 含任务骨架；实际无 jobs/pipeline API，仅 jobs 表 |

## 4. 发现的问题

### 4.1 测试阻塞（非产品缺陷）

| 编号 | 问题 | 影响 | 建议 |
| --- | --- | --- | --- |
| BLOCK-01 | Test 权限层拒绝所有本地 TCP 监听，T09 未执行 | 真实 3001 未由 Test 验证；进程内 harness 只覆盖 handler 层 | 主会话补测（已完成，见 §6）；后续在允许 localhost 的模式下复测 |

### 4.2 Blocker

未发现产品 Blocker。

### 4.3 Major

| 编号 | 问题 | 事实 | 影响 |
| --- | --- | --- | --- |
| M0-01 | M0 计划「任务骨架」未交付 | 计划 §4 M0 内容列写「任务骨架」；实际 `src/` 仅 db/llm/parse，server 仅 health/parse-pages/root，无 jobs API、pipeline、evidence | 需 Accept/用户裁定是否属 M0 交付；若属，M0 不完整 |
| M0-02 | 06 与 05 解析契约不兼容 | 05 `/api/parse` 的 `pages` 为数字、含 chineseChars/latinChars；06 `/api/parse-pages` 的 `pages` 为页对象数组、无字符统计；05 前端按旧字段读取会显示 0 页/0 字符 | M1 若复用 05 UI 必须适配；M0 本身不受影响 |
| M0-03 | 上传总量/页数边界未实现 | multer 仅 50MB/文件、100 文件；无总 500MB、500 页限制；memoryStorage 理论峰值约 5GB | 8GB 本机极端批次有 OOM 风险；A16/EP-03 风险 |

### 4.4 Minor

| 编号 | 问题 | 事实 | 影响 |
| --- | --- | --- | --- |
| M0-04 | textLength 口径不一致 | 24,559 / 24,531 / 24,790 三种口径 | token/覆盖率估算会差约 0.93% |
| M0-05 | 损坏 PDF 无结构化错误码 | 返回英文 `Invalid PDF structure.`，无 code | PRD §6.4/A16 错误码未满足；M0 已声明留待后续 |
| M0-06 | 06-mvp 无独立 .gitignore | 根 .gitignore 已覆盖 `.env`、`node_modules/`、`*.db`；Test 未见 06-mvp/.gitignore | GitHub 初始化前需做 secret 扫描；Key 不得进仓库 |

## 5. M0 结论（Test 事实，不做最终验收）

- 24 用例：21 PASS、2 FAIL、1 BLOCKED；无产品 Blocker。
- FAIL：T07（Minor）、T24（Major，M0-01 范围一致性）；BLOCKED：T09（Test 权限）。
- **建议条件性进入 Accept**：先由 Accept/用户裁定 M0-01「任务骨架」是否属 M0 交付；T07 记录 Minor；T09 以主会话补测为参考。最终验收权归用户。

## 6. 主会话补充验证（不计入 Test 独立结果）

主会话在允许本地监听的模式下执行：

```text
GET http://localhost:3001/api/health
→ {"ok":true,"service":"06-mvp","m0":true}

POST http://localhost:3001/api/parse-pages
→ ok=true; files=1; name=B2_廖婉晴等_大语言模型对劳动力需求的影响.pdf;
  pages=15; textLength=24559; isScanned=false; error=null
```

服务可启动、可停止；`npm run smoke` 主会话也通过（SQLite、11 表、15 页）。该补充只证明运行环境，不替代 Test 的 T09 独立结论。

## 7. 未覆盖/限制

- 真实 Test 端口 T09 未执行（权限）；主会话补测见 §6；
- 加密/扫描/非研究 PDF 无夹具；分类路径未触发；
- 单文件 50MB、恰好 100 文件、总 500MB/500 页未测；后两者未实现（M0-03）；
- 中文抽取准确率未做 A25 地面真值比对；
- LLM 真实调用/JSON 校验/重试属 M1，未测；
- 06 UI 仅占位页，未做浏览器走查；
- 并发/多进程未测。
