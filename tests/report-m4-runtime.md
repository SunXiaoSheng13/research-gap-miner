# M4 运行时测试报告（Test 独立执行）

| 项目 | 内容 |
| --- | --- |
| 报告版本 | Test M4 runtime v1.0 |
| 测试时间 | 2026-12-01 00:00–00:05（+08:00）；API 00:00:02–00:00:36，UI 00:04:37–00:04:49 |
| 执行人 | 独立运行时 Test 子代理（未兼任 Dev/Accept；未修改实现、验收标准或 01–05） |
| 被测服务 | `http://localhost:3001`，Node PID 21880，启动于 2026-11-30 23:50:38，`/api/health` 返回 200 |
| 浏览器/工具 | Edge CDP `http://127.0.0.1:9225`；PowerShell + Node v24.21.0（原生 fetch / WebSocket）；新建独立标签页执行，结束后关闭 |
| 视口 | 1440 × 1000（桌面） |
| 被测件 | `server.js` 48,303 B / sha256:6a9f5c1310516c3b；`public/app.html` 198,955 B / fec9cf7c22a19bcb；`src/feasibility.js` 25,798 B / c27677d49d8d267c；`src/report.js` 19,387 B / 987f379d19fc697c；`src/export.js` 33,406 B / 77bb6cace1f4500b；`src/activation.js` 12,833 B / ae5d4d2381355d3a（读取时点哈希） |
| 数据 | 3 篇项目 `proj-17f97ca0-68e1-4e5d-a49a-18bae5c37c3b`（「M4全流程验收 (2)」，job `9e0c5942-6f4a-472a-bd50-ca1ebb17239b`）；未重跑 58 篇/3 篇 LLM；未删除 58/3 篇项目 |
| 激活码 | 仅从 `data/activation-codes.txt` 读取 test 行并使用；本报告、日志、截图与 JSON 均以「测试码」代称，不出现明文 |
| 读数 | 测试码 45/50（测试开始、结束及全部检查后均为 45；本轮全部操作未扣次） |

## 1. 结论

- **M4 运行时测试（本轮指定范围）：PASS。**
- **0 Blocker / 0 Major / 0 Minor；本轮指定必测项 0 BLOCKED。**
- 7 个必测域全部由 Test 独立执行，证据为真实 HTTP 响应、Edge CDP DOM/截图、真实浏览器下载文件头；未采用 Dev 自检或主会话旁证作为 PASS 依据。
- 共执行 68 项自动化检查：API 32 + 修正复测 6 + UI/CDP 30，最终 **68 PASS / 0 FAIL / 0 BLOCKED**。
- 首轮脚本曾报 5 条 API FAIL、2 条 UI FAIL；核对后均为测试脚本判定口径问题（`uncertain:null` 语义、矩阵原始坐标 vs 渲染坐标、ZIP 头按 2 字节比较、服务端导出 URL 由 UI 追加 `code`），**非实现缺陷**；已按正确口径复测/改用 UI 证据，最终全部 PASS。详见 §5.4。
- 不判完整 MVP / A1–A34；重命名/删除（A7/A19）、并发扣次（A27）、retry 免费链、58 篇项目 UI、LLM 重跑均不在本轮指定范围，未独立执行。

## 2. 用例表（按必测项）

状态均为 Test 独立执行所得；证据文件见 §6。

### 2.1 激活与门禁

| 编号 | 用例 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| A01 | `POST /api/activate` 无效码 | PASS | HTTP 401，`AUTH_INVALID`，错误「激活码无效，请检查后重试」，无路径/Key/码泄露 |
| A03 | `POST /api/activate` 测试码 | PASS | HTTP 200，`ok:true`，remaining 45，total 50，`testFlag:true` |
| U01 | 无 session 打开 `/app` | PASS | 门禁可见、顶栏与工作区 hidden、输入框 `type=password`、sessionStorage 无码 |
| U02 | UI 输入无效码 | PASS | 停留门禁，页面显示「激活码无效，请检查后重试」，sessionStorage 仍无码 |
| U03 | UI 输入测试码 | PASS | 门禁隐藏、项目列表渲染（10 个项目，含目标项目）；码仅在 sessionStorage，localStorage 无码，`body.innerText` 不含码，输入框已清空 |
| U04 | 清除 session 后刷新 | PASS | 重新显示门禁、顶栏隐藏、sessionStorage 无码 |

### 2.2 API 门禁与不扣次

| 编号 | 用例 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| G01 | `GET /api/m3/jobs/:id` 无码 | PASS | HTTP 401，`AUTH_INVALID` |
| G02 | `GET /api/m3/jobs/:id` 带码 | PASS | HTTP 200，job `succeeded`，返回 3 文献/8 缺口/5 选题/5 可行性/10 已核验证据 |
| G03 | job 读取不扣次 | PASS | remaining 45 → 45 |
| G04 | `POST /api/m1/analyze` 无码 | PASS | HTTP 401，`AUTH_INVALID` |
| G05 | `POST /api/m1/analyze` 带码无文件 | PASS | HTTP 400，`NO_FILES`，「没有收到文件（multipart 字段名应为 files）」 |
| G06 | m1 失败请求不扣次 | PASS | remaining 45 → 45 |

### 2.3 项目历史与原始 PDF

| 编号 | 用例 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| P01 | `GET /api/projects` | PASS | HTTP 200，列表含目标项目，`documentCount:3`，`latestJobStatus:succeeded`，`resultAvailable:true`；当前 10 个项目 |
| P02 | `GET /api/projects/:id` | PASS | 3 文献 / 8 正式缺口 / 5 选题 / 5 可行性 / 10 已核验证据；warnings 0，failedDocuments 0 |
| P03 | 原始 PDF 无码 | PASS | HTTP 401（JSON） |
| P04 | 原始 PDF 带头码 | PASS | HTTP 200，`%PDF-`，793,458 B，`application/pdf`，inline disposition，sha256 前 16 位 81150cda17cc443f |
| P05 | 原始 PDF query code | PASS | HTTP 200，`%PDF-`，793,458 B（UI 下载 URL 形态） |
| U09 | UI 点击「打开原文」 | PASS | 新建 PDF 目标；URL 含 `/api/documents/:id/file`、`code` 参数与 `#page=1`；PDF 文件本体已由 P04/P05 验证；测试后关闭该目标 |
| U05 | 打开 3 篇项目 | PASS | 自动进入第 2 步；3 张文献卡；PDF 按钮与证据按钮存在；分页控件可见 |

### 2.4 第 5 步：可行性

| 编号 | 用例 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| F01 | 可行性条目 | PASS | 5 条，topicId T-001…T-005 唯一 |
| F02R | 四维字段语义 | PASS | 5 条 × 4 维均含 `score`（1–5 整数）、`reason`（全部非空字符串）、`uncertain`（`null` 或字符串）；`overall` 全部非空 |
| U19 | 5 卡片 / 5 雷达 / 5 个不同矩阵点 | PASS | `.feas-card` 5、`.radar-svg` 5、`.matrix-point` 5；渲染中心唯一 5 个：`325.0,159.0`、`191.5,206.5`、`203.6,227.5`、`458.5,159.0`、`179.4,227.5` |
| U20 | 四维分数/理由/待核实/overall 渲染 | PASS | 20 个维度行、20 条非空理由、15 个「待核实」徽标；overall 依次「谨慎/不建议/不建议/谨慎/不建议」；摘要「可行性条目5、关联选题5、匹配度已评估3、待核实维度15」 |
| F04 | API 保存 T-004=3 | PASS | `PATCH /api/projects/:id/feasibility/T-004` HTTP 200，返回 fit `{score:3, reason:"M4 runtime test"}` |
| F05 | API 读回 T-004=3 | PASS | 重新 GET 项目详情，T-004 `fit.score=3` |
| U21 | UI 保存 T-004=3 并读回 | PASS | 选择 3 分、理由「UI runtime test」、点击「保存匹配度」；提示「匹配度已保存。」；页面内 GET 详情读回 `score:3` |
| F06 / U22 | 保存不扣次 | PASS | API 45 → 45；UI 保存前后 45 → 45 |

### 2.5 第 6 步：报告与导出

| 编号 | 用例 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| R01 / U23 | 预览 7 章 | PASS | 7/7 `complete`：项目信息(1)、文献清单(3)、研究缺口(8)、候选选题(5)、可行性评估(5)、参考文献(3)、生成说明与分析范围(1) |
| R02 | 预览计数 | PASS | 文献 3 / 正式缺口 8 / 候选选题 5 / 可行性 5 / 参考文献 3；无预览错误 |
| R03 | 预览无码 | PASS | HTTP 401，`AUTH_INVALID` |
| R08 | 导出无码 | PASS | HTTP 401，`AUTH_INVALID` |
| R09 | 非法格式 | PASS | HTTP 400，`EXPORT_FORMAT_INVALID` |
| U24 | Word 生成/下载 | PASS | 导出 HTTP 200；UI 链接含 `code`、链接文字「下载 Word」、页面文本不含码；真实浏览器下载 20,993 B，文件头 `PK\x03\x04` |
| R04R | Word 下载（API/UI 形态） | PASS | 带 `?code=` 下载 HTTP 200，`PK`，20,992 B，DOCX Content-Type |
| U25 / R07R | 旧报告不被覆盖 | PASS | 同格式第二次导出文件名 `…_0004.docx` → `…_0004_2.docx`；第二次真实下载 `PK` 20,992 B；第一次链接再次 GET 仍 HTTP 200、`PK`、20,993 B；服务端两文件并存 |
| R05R | PDF 下载 | PASS | 导出 HTTP 200；带 `?code=` 下载 HTTP 200，`%PDF-`，530,986 B |
| U26 | UI PDF 生成/下载 | PASS | 链接含 `code`、文字「下载 PDF」、页面文本不含码；真实下载 530,994 B，文件头 `%PDF-` |
| U27 | 下载文件保留 | PASS | 下载目录同时保留两次 Word 文件（20,993 B / 20,992 B）与 PDF（530,994 B） |
| R06 | 导出链接安全形态 | PASS | 服务端返回 `/api/exports/...` 不含码；去掉 `code` 参数后下载 HTTP 401；UI 追加 `code` 后才 200 |
| R10 | 预览/导出不扣次 | PASS | 预览前后、导出后 remaining 均为 45 |

### 2.6 UI 回归（第 2/3/4 步、PDF、控制台）

| 编号 | 用例 | 结果 | 关键证据 |
| --- | --- | --- | --- |
| U06 | 第 2 步状态筛选 | PASS | 选「已排除」→ 共 0 篇、0 卡片、显示空态；重置后恢复 3 篇 |
| U07 | 第 2 步每页/分页 | PASS | 每页 10 后仍 3 篇 1 页；3 篇数据下上一页/下一页均禁用（单页限制，见 §3） |
| U08 | 第 2 步证据抽屉 | PASS | 抽屉打开，标题「证据原文 · 第 X 页」，原文引用非空，元数据行存在；关闭后 hidden |
| U10 | 第 3 步首页 | PASS | 正式缺口 8、E3 0、首页 5 卡、第 1/2 页、下一页可用 |
| U11 | 第 3 步翻页 | PASS | 第 2/2 页 3 卡、上一页可用/下一页禁用 |
| U12 | 第 3 步证据等级筛选 | PASS | 选 E1 后计数与卡片联动，无异常 |
| U13 | 第 3 步 E3 标签 | PASS | E3 面板显示、正式面板隐藏 |
| U14 | 第 3 步证据抽屉 | PASS | 原文引用非空，可打开 |
| U15 | 第 4 步首页 | PASS | 选题 5、首页 3 卡、第 1/2 页 |
| U16 | 第 4 步翻页 | PASS | 第 2/2 页 2 卡、下一页禁用 |
| U17 | 第 4 步尺度筛选 | PASS | 选择非「全部」尺度后计数与卡片联动 |
| U18 | 第 4 步证据抽屉 | PASS | 原文引用非空，可打开 |
| U28 | JS 异常 | PASS | 0 个 `Runtime.exceptionThrown` |
| U29 | 控制台/网络 404/500 | PASS | 0 个 HTTP 404/500（favicon 0 个）；网络/控制台无 404/500 |
| U30 | 控制台错误（补充） | PASS | 无未捕获 JS 错误；仅 1 条由测试故意触发无效码产生的 401 资源提示，不属于 404/500，见 §3 |

## 3. 缺陷与观察

### 3.1 缺陷

**本轮未发现 Blocker / Major / Minor 缺陷。**

### 3.2 观察与非缺陷限制

| 编号 | 类型 | 证据 | 说明/建议 |
| --- | --- | --- | --- |
| O1 | 观察 | API 原始 `(cycle,risk)` 仅 3 个不同组合：3\|3、2\|2、2\|2、4\|3、2\|2；UI 渲染中心 5 个唯一值 | 实现按同坐标分组偏移，满足「5 个不同矩阵点」；建议保留该偏移逻辑，后续可加原始分重合说明 |
| O2 | 限制 | 第 2 步仅 3 篇文献，每页 5/10 均单页 | 分页按钮的单页禁用态已验证；多页翻页在第 3/4 步验证。若验收要求第 2 步多页，需 >5 篇数据 |
| O3 | 观察 | 无效码测试产生 1 条控制台「401 (Unauthorized)」资源提示 | 由测试故意触发，非 404/500、非 JS 异常；建议验收口径区分「预期鉴权失败」与「前端错误」 |
| O4 | 设计说明 | 服务端导出 URL 不含码；去掉 `code` 后 401；UI 追加 `code` 后 200 | 与「下载链接含 code、页面不显示码」一致；码会出现在链接/浏览器历史中，属该验收要求的设计取舍 |
| O5 | 数据变更 | T-004 匹配度由空改为 3，理由「UI runtime test」 | 本轮任务允许保存 3 分并读回；匹配度已评估数因此为 3（T-001=4、T-002=3、T-004=3）。如需复原请另行批准 |
| O6 | 限制 | PDF 目标 URL 含 `#page=1` 且文件为有效 `%PDF-` | 未在 PDF 查看器内验证视觉滚动到第 1 页；如需该层证据需人工/截图检查 |
| O7 | 限制 | DOCX/PDF 仅验文件头、大小与下载，不解析正文 | 本轮必测项只要求文件头 `PK`/`%PDF-`；中文/字段/图表排除未做内容级提取 |
| O8 | 观察 | 测试码文件与 API 均为 45/50；静态 Test 报告曾记 47/50 | 本轮开始、结束均 45，所有检查未扣次；差异发生在本轮之前（可能来自并行 58 任务/其他会话），非本轮造成 |

## 4. 与 Test 静态报告的差异

对照 `C:\Users\hegua\Documents\paper\tests\report-m4-retest.md`（2026-11-30 20:53–20:58）与 `report-m4.md`：

| 项 | 静态报告 | 本轮运行时 | 差异/结论 |
| --- | --- | --- | --- |
| 运行时能力 | 复测会话无 Bash/CDP，R02/R04/R05/R07/R08/R13 等标 BLOCKED，结论为「有条件 PASS」，运行时证据来自主会话旁证 | Test 独立执行真实 HTTP + Edge CDP + 真实下载 | 本轮补齐指定清单的独立运行时证据；该条件在本轮范围内解除 |
| M4-02 job 门禁 | 静态确认已加 `requireActivation`，主会话旁证 401/200 | 独立验证无码 401、带码 200、remaining 45→45 | 一致，关闭得到独立确认 |
| M4-03 码文件同步 | Test 读到 47/50；源码确认 consume 刷新 | 文件 45/50 与 API 45 一致；全部操作不扣次 | 一致；数值差异见 O8 |
| 报告 7 章 complete | 静态修复 + 主会话 preview 旁证 | 独立 preview 7/7 complete，计数 3/8/5/5/3 | 一致 |
| 矩阵点重合 | 静态称已偏移，主会话 5 个坐标 | 独立 DOM 5 个唯一中心，坐标与静态记录一致 | 一致；原始数据仍只有 3 个不同组合（O1） |
| 导出/旧报告 | 静态/文件共存；运行时下载 BLOCKED | 独立生成 DOCX/PDF，真实下载头正确；同格式二次导出不覆盖，旧链接仍 200 PK | 一致，运行时 BLOCKED 解除 |
| 匹配度 | 静态 T-001=4、T-002=3；PATCH 未执行 | 独立 PATCH T-004=3 并读回；不扣次 | 新增运行时证据；项目数据已变更（O5） |
| M4-01 重命名/删除 | 静态确认 `projectById` 已定义，主会话点击成功 | 本轮未执行重命名/删除 | 不在指定清单；静态关闭结论本轮**未独立复验** |
| A27 并发/重试 | 静态未执行；retry 免费链为残余风险 | 本轮未执行 | 风险仍开放，不由本轮判定 |
| 结论 | 有条件 PASS（0 Blocker/Major/Minor） | 指定范围 PASS（0/0/0，0 BLOCKED） | 本轮不新增缺陷；不据此判完整 MVP/A1–A34 |

## 5. 独立执行说明

### 5.1 已独立执行

- 激活：无 session 门禁、无效码、测试码、清 session 刷新门禁（API + UI）。
- API 门禁：M3 job 401/200/不扣次；M1 无码 401、带码无文件 400、不扣次。
- 项目历史：列表、详情计数、原始 PDF 无码/带头码/带 query code。
- 第 5 步：5 卡片、5 SVG 雷达、5 个不同渲染矩阵点、四维分数/理由/待核实/overall、T-004 保存 3 分（API + UI）与读回、不扣次。
- 第 6 步：7 章预览、Word/PDF 真实导出与真实浏览器下载、文件头、链接含码且页面不显示码、同格式二次导出不覆盖、旧链接仍可用、不扣次。
- UI 回归：第 2/3/4 步分页、筛选、标签、证据抽屉、PDF 打开；13 张截图；JS 异常与 404/500 监测。
- 真实浏览器下载：DOCX 两次（20,993 B / 20,992 B，`PK\x03\x04`）、PDF（530,994 B，`%PDF-`）。

### 5.2 BLOCKED

- **本轮指定必测项无 BLOCKED。**
- 未执行且不计 PASS 的内容：重命名/删除（A7/A19）、并发/双击扣次（A27）、retry 免费链、58 篇项目 UI、LLM 重跑、DOCX XML/PDF 文本内容提取、PDF 查看器视觉翻页、Chrome/8GB 环境。原因均为超出本轮指定范围或缺少所需数据/人工观察条件，不伪造结论。

### 5.3 环境与数据约束遵守

- 未读取或输出 `.env`、Key；未输出激活码明文（报告/JSON/截图均只写「测试码」）。
- 未重跑 58 篇/3 篇 LLM；未删除 58/3 篇项目；项目总数测试前后 10，目标项目 3 篇完整。
- 未修改实现文件、验收标准、01–05；仅新增 `data/runtime-*` 报告/证据/截图；导出文件由被测应用自身写入 `data/exports/`。
- 测试用标签页已关闭，CDP 页面列表无 `localhost:3001` 残留；服务健康检查仍 200。

### 5.4 脚本口径修正记录（非实现缺陷）

- 首轮 API 32 项：27 PASS、5 脚本判定 FAIL。逐项核对后：
  - F02：测试脚本要求 `uncertain` 必须为字符串；实际无待核实时为 `null`，UI 语义正确。复测 F02R 按「键存在且为 null 或字符串」判定 PASS。
  - F03：脚本比较原始 `(cycle,risk)` 数据坐标；需求指渲染矩阵点。UI U19 独立验证 5 个渲染中心唯一，PASS；原始重合仅作观察 O1。
  - R04/R05/R07：脚本直接下载服务端返回 URL，未带码而 401；UI 会追加 `code`。按 UI 形态复测 R04R/R05R/R07R，全部 PASS；R06 同时验证去码 401。
- 首轮 UI 30 项：28 PASS、2 脚本判定 FAIL；原因仅为把 5 字节 ZIP 头 `PK\x03\x04` 与 2 字节 `PK` 全等比较。改为 `startsWith('PK')` 后复跑，30/30 PASS；截图与 JSON 为最终复跑结果。

## 6. 证据与产物

### 6.1 报告与 JSON

- `C:\Users\hegua\Documents\paper\06-mvp\data\runtime-test-report.md`（本报告）
- `C:\Users\hegua\Documents\paper\06-mvp\data\runtime-api-results.json`（首轮 32 项 API，含 5 条待修正口径原始记录）
- `C:\Users\hegua\Documents\paper\06-mvp\data\runtime-api-retest-results.json`（6 项修正复测，6/6 PASS）
- `C:\Users\hegua\Documents\paper\06-mvp\data\runtime-ui-results.json`（30 项 UI/CDP，30/30 PASS；含控制台/网络计数、下载清单）

### 6.2 截图（13 张，最终复跑）

| 文件 | 内容 |
| --- | --- |
| `runtime-ui-01-gate.png` | 无 session 输入激活码门禁 |
| `runtime-ui-02-invalid-code.png` | 无效码错误、停留门禁 |
| `runtime-ui-03-projects.png` | 测试码进入项目列表（10 项目、目标项目、45/50 测试码、58 任务运行中） |
| `runtime-ui-04-gate-after-clear.png` | 清除 session 刷新后回门禁 |
| `runtime-ui-05-step2.png` | 第 2 步 3 篇文献、计数 3/8/5/0/5/10 |
| `runtime-ui-06-drawer.png` | 第 2 步证据抽屉 |
| `runtime-ui-07-step3.png` | 第 3 步正式缺口 8、分页 |
| `runtime-ui-08-step4.png` | 第 4 步选题 5、分页 |
| `runtime-ui-09-step5-matrix.png` | 5 点风险矩阵与 5 卡片开端 |
| `runtime-ui-10-step5-cards.png` | 四维分数/待核实/T-004 保存 3 分提示 |
| `runtime-ui-11-step6-preview.png` | 7 章全部 complete |
| `runtime-ui-12-step6-export.png` | Word 生成成功/下载入口 |
| `runtime-ui-13-step6-pdf.png` | PDF 生成成功/下载入口 |

### 6.3 关键计数

- 测试码：45/50 → 45/50；total 50，used 5。
- 项目：10 个；目标项目 3 篇、8 缺口、5 选题、5 可行性、10 证据。
- 预览：7 章 complete；文献 3、缺口 8、选题 5、可行性 5、参考文献 3。
- UI：0 JS 异常；0 HTTP 404/500；1 条故意无效码 401 控制台提示。
- 下载：DOCX 20,993 B / 20,992 B，`PK`；PDF 530,994 B（UI）、530,986 B（API 复测），`%PDF-`。

## 7. 声明

本报告仅覆盖本轮指定的 M4 运行时测试范围，不判完整 MVP/A1–A34，不代表 Accept 验收结论。所有 PASS 均由 Test 独立执行；未执行项已在 §5.2 明示，未以旁证冒充独立证据。未修改任何实现文件、验收标准或 01–05；未输出激活码、Key 或 `.env` 内容；未重跑批量 LLM；未删除 58/3 篇项目。最终验收权归用户。
