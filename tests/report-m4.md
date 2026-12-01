# 测试报告 — 06-MVP M4 激活码/历史/可行性/导出（Test 独立执行）

| 项目 | 内容 |
| --- | --- |
| 报告版本 | Test M4 v1.0 |
| 测试时间 | 2026-11-30 20:13–20:24（+08:00） |
| 执行人 | Test（独立 Agent；未修改实现/验收标准/01–05；未写文件） |
| 被测件 | `server.js` v0.7、`src/m3.js` v0.6、`src/m3-store.js` v0.3、`src/activation.js`、`src/projects.js`、`src/feasibility.js`、`src/report.js`、`src/export.js`、`public/app.html` v0.6、`README.md` v0.8、`data/app.db`、真实导出文件 |
| 数据 | 3 篇任务 `9e0c5942…`（3 文献/8 缺口/5 选题/5 可行性/10 证据）；58 篇旧任务 `694d418c…`；PDF持久化项目；未重跑 LLM |
| 工具限制 | Test 会话无 Bash（`No such tool available: Bash`），HTTP/CDP/Node 未由 Test 执行；需执行项标 BLOCKED，不把主会话截图/Dev 自检当 Test PASS |
| 落盘 | Test 不能写文件，主会话按其返回内容落盘；结论属 Test |

## 1. 结论

- **M4 Test：FAIL（仅 M4 范围；不判完整 MVP/A1–A34）。**
- **0 Blocker / 1 Major / 2 Minor。**
- Major：项目列表「重命名/删除」按钮调用未定义的 `projectById`，点击抛 `ReferenceError`，A7/A19 的 UI 路径不可用。
- Minor：`GET /api/m3/jobs/:id` 未加激活码门禁；`data/activation-codes.txt` 的 remaining 不随 consume 刷新。
- 其余大量用例因 Test 无 Bash 标 BLOCKED；不据此判定运行时通过。主会话截图/真实导出仅作旁证。

## 2. 用例摘要

### 激活与门禁

- A01 无 session 显示登录门禁：PASS（静态；sessionStorage 无 localStorage 回退）。
- A02 无效码 401：BLOCKED（静态核对服务端/前端）。
- A03 有效码进入项目列表/remaining：BLOCKED（主会话截图旁证 47/50）。
- A04 用尽拒绝新建、历史可用：PASS（静态）。
- A05 A27 并发/双击/重试不重复扣：BLOCKED（未执行；SQLite 事务/幂等键静态存在）。
- A06 码文件 remaining 同步：**FAIL（Minor M4-03）**；文件 test 行仍 50/50，截图 47/50。

### 历史项目

- H01 列表字段/倒序/文档数：PASS（静态+截图）。
- H02 打开 3 篇项目显示 3/8/5/10：BLOCKED（截图旁证）。
- H03 重命名规则/同名后缀：PASS（静态）。
- H04 重命名/删除按钮：**FAIL（Major M4-01）**；`app.html:3949,3954` 调用 `projectById`，全文无定义。
- H05 删除 confirmName/清理/保留台账：PASS（静态）；实际删除被 M4-01 阻断。
- H06 运行中不可删：PASS（静态）。
- H07 一次性项目真实 PDF：PASS（DB/文件头）。
- H08 实际删除清理：BLOCKED（未执行；建议修复后复测）。

### 原始 PDF

- P01 文件路由/`#page`：PASS（静态/文件头）；HTTP BLOCKED。
- P02 无效码/越界：PASS（静态）。
- P03 hasPdf 与旧结果：PASS（静态/DB）。

### 可行性

- F01 5 卡片/5 雷达/5 矩阵点：PASS（静态/DB+截图）；交互 BLOCKED。
- F02 四维/理由/待核实/汇总：PASS（静态/DB+截图）。
- F03 匹配度默认空/保存 1–5/不扣次：PASS（静态/DB；T-001=4、T-002=3）；PATCH 未执行。
- F04 旧结果空态：PASS（静态）；未打开 58 项目第 5 步。
- F05 5 个矩阵点可见：观察；截图仅 3 个可见坐标，疑多组 (cycle,risk) 重合，未判 FAIL。

### 报告与导出

- R01 7 章：PASS（静态+截图）。
- R02 预览计数：PASS（静态+截图 3/8/5/5/3）。
- R03 Word 真实文件/无 UI 图：PASS（ZIP、word/document.xml、无 word/media）。
- R04 PDF 真实文件：PASS（%PDF-1.4）。
- R05 下载/中文/字段/E3/路径：BLOCKED（Test 未下载/提取）；静态过滤 PASS（仅 E1/E2、verified、无 path/图表）。
- R06 导出失败/不覆盖/重试：PASS（静态/文件共存 19:55 与 20:10）；运行时 BLOCKED。

### 安全/UI/边界

- S01 前端无 Key：PASS（源码搜索无 apiKey/sk-/Bearer/.env）。
- S02 PDF 不入库/.gitignore：PASS（文件；当前非 git 仓库）。
- S03 导出/预览/fit 不扣次：PASS（静态；未调接口）。
- S04 错误不泄露 Key/路径/码：PASS（静态）。
- S05 历史读取门禁：**FAIL（Minor M4-02）**；`GET /api/m3/jobs/:id` 无 requireActivation。
- U01 第 2/3/4 步分页/筛选/抽屉：PASS（静态+第2步截图）；交互 BLOCKED。
- U02 打开原文物理页：PASS（静态）；未点击。
- U03 0 JS 异常：**FAIL（M4-01）**；其余 BLOCKED。
- U04 无 404/500：PASS（静态；favicon 204）。
- B01 M3 仍 60 文件/3000 页：PASS（静态）。
- B02 PRD 100 文件/500 页 vs 60/3000：限制，不计 M4 FAIL。
- B03 retry 不重解析失败 PDF：PASS（静态）。
- B04 旧 PDF 无 hasPdf：PASS（静态）。

## 3. 缺陷

| 编号 | 严重度 | 证据 | 影响 | 建议 |
| --- | --- | --- | --- | --- |
| M4-01 | **Major** | `public/app.html:3949,3954` 调 `projectById(...)`；全文无定义；按钮渲染 `:2108-2109` | 点击重命名/删除即 `ReferenceError`，PATCH/DELETE 不发出；A7/A19 UI 不可用 | 定义 `projectById`（`state.projects.find`）或内联查找；复测合法/非法/同名/删除确认 |
| M4-02 | Minor（安全加固） | `server.js:1213-1251` `GET /api/m3/jobs/:id` 无 `requireActivation` | 已知 UUID 可无码读取完整结果；无 Key/路径/PDF 字节，仅本机 | 加只读 requireActivation，或 Accept 明确接受例外 |
| M4-03 | Minor | `src/activation.js:115-132` 写 remaining；仅 ensureCodes/reset 调用；consume 不刷新 | 码文件剩余次数失真；API/DB 正确 | consume 成功后重写文件，或标注“初始额度” |
| 观察 | Minor | `src/report.js:366-381` 把可选 fit 缺失计入 missingFields | 5 条可行性存在但章节显示“部分(partial)”，与 D-08 匹配度可空不一致 | 修正：fit.score=null 视为未评估，不使章节 partial |
| 观察 | Minor | 风险矩阵截图仅 3 个可见点 | 多组 (cycle,risk) 重合，A11 可读性 | 加偏移/聚合/标签 |
| 文案 | Minor | `app.html:2362-2365` 删除提示“共享文件按引用计数” | 当前每项目独立 uploads/exports，无引用计数，误导 | 修复 M4-01 时改文案 |

## 4. 限制/未覆盖

- Test 无 Bash，所有 HTTP/CDP/Node 执行项 BLOCKED；主会话截图与真实导出仅旁证，不是 Test 运行时证据。
- 未重跑 58 篇/3 篇 LLM；未删除项目；未点击第 3/4/5/6 步；未做实际 PATCH/下载/错误码/并发/双击；未测 Chrome、8GB。
- 未解压 DOCX XML/渲染 PDF 文本；中文内容仅主会话旁证。
- 当前非 git 仓库，A32 提交历史未验。
- 不判完整 MVP/A1–A34。

## 5. 退回与复测建议

1. 修 M4-01，修/决议 M4-02、M4-03、报告 fit partial 与矩阵重合。
2. 由具备 Bash/CDP 的 Test 复测：激活无效/有效/用尽；列表排序；重命名/删除（confirmName 错误/正确、DB/PDF 清理、code_usage 保留、运行中拒绝）；PDF 路由/#page；第5步 5卡/雷达/矩阵与 fit；预览/Word/PDF 下载/中文/E3/图表/路径；导出失败；第2/3/4步分页/筛选/抽屉/控制台；A27 并发。
3. 不删除 58 篇旧项目与 `M4全流程验收 (2)`；不重跑大批量 LLM。
