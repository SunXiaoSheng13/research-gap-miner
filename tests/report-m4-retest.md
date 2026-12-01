# 测试报告 — 06-MVP M4 复测（缺陷关闭复核）

| 项目 | 内容 |
| --- | --- |
| 报告版本 | Test M4 retest v1.0 |
| 测试时间 | 2026-11-30 20:53–20:58（+08:00） |
| 执行人 | Test（独立 Agent；只读复核；未修改实现/验收标准/01–05；未写文件） |
| 被测件 | `app.html` v0.7、`server.js` v0.8、`src/activation.js` v0.3、`src/report.js` v0.4、`tests/m4-fix-unit.js` v0.4、`README.md` v0.8、`data/app.db`、uploads/exports |
| 数据 | 复用 3 篇 `9e0c5942…`、58 篇旧 job；未重跑 LLM；未删除 58/3 篇项目 |
| 工具限制 | Test 会话仍无 Bash；未独立执行 HTTP/CDP/Node。运行时采用主会话证据并明确标旁证；静态/文件/DB 由 Test 复核 |
| 落盘 | Test 不能写文件，主会话按其返回内容落盘；结论属 Test |

## 1. 结论

- **M4 Test 复测：PASS（有条件，基于静态复核 + 主会话运行时旁证）。**
- **0 Blocker / 0 Major / 0 Minor。**
- M4-01 关闭：`projectById` 已定义（`app.html:2066-2071`，调用 `:3987,3992`）；主会话 CDP 实际重命名/删除成功，项目列表 9→8，uploads 5→4 个 PDF，项目 uploads/exports 目录消失。
- M4-02 关闭：`GET /api/m3/jobs/:id` 有 `requireActivation`（`server.js:1213-1216`）；主会话无码 401、带码 200、不扣次。
- M4-03 关闭：consume 与 ensureCodes 均刷新 `data/activation-codes.txt`；Test 直接读到 test 行 47/50。
- 报告 partial、矩阵重叠、删除文案均关闭；新增无 Blocker/Major/Minor。
- **条件**：Test 未独立执行运行时；若要求 A6/A7/A8/A15/A19/A27 等的正式验收，仍需具备 Bash/CDP 的 Test 运行时复测。不判完整 MVP/A1–A34。

## 2. 缺陷关闭证据

| 编号 | 状态 | 证据 |
| --- | --- | --- |
| M4-01 projectById 未定义 | **关闭** | 定义 `app.html:2066-2071`；主会话 CDP 重命名 `PDF持久化验证→…-X`、删除成功；项目 9→8；DB project 行 0；uploads/exports 目录不存在；code_usage 保留；无 JS 异常 |
| M4-02 job 端点无门禁 | **关闭** | `server.js:1213-1216` requireActivation；主会话无码 401/带码 200，不扣次；m4-fix 8/8 |
| M4-03 码文件 remaining 失真 | **关闭** | `activation.js` consume/ensureCodes 刷新；Test 读到 47/50；m4-fix 用例覆盖 50→49→幂等→48 与启动修复 |
| 报告可行性 partial | **关闭** | `report.js:323-390` 显式 `uncertain:null` 视为无待核实、fit 空理由不再缺失；主会话 3 篇 preview 7 章全部 complete（可行性 5）；m4-fix 8/8 |
| 矩阵点重合 | **关闭** | `app.html:3256-3306` 同坐标分组偏移；主会话 5 个不同坐标（325,159 / 191.5,206.5 / 203.6,227.5 / 458.5,159 / 179.4,227.5） |
| 删除文案误导 | **关闭** | `app.html:2369-2370` 改为清理本项目 PDF/导出，全文无引用计数 |

## 3. 复测用例摘要

| 编号 | 复核项 | 证据 | 状态 |
| --- | --- | --- | --- |
| R01 | projectById 定义/调用 | 源码 | PASS（静态） |
| R02 | 重命名/删除实际可用 | 主会话 CDP | 关闭（旁证）；Test 运行时 BLOCKED |
| R03 | 删除清理 uploads/exports | Test 文件树 uploads 5→4，项目目录消失；exports 仅剩 3 篇项目 | PASS（文件） |
| R04 | DB 行 0/台账保留 | 主会话 SQL + m4-unit 16/16；删除码不动 code_usage | 关闭（旁证/静态）；Test SQL BLOCKED |
| R05 | job 端点 401/200 不扣次 | server + m4-fix + 主会话 | 关闭（静态/旁证）；Test HTTP BLOCKED |
| R06 | 码文件 47/50 | Test 文件读取 | PASS（文件） |
| R07 | 报告 7 章 complete | report v0.4 + 主会话 preview + m4-fix | 关闭（静态/旁证）；Test HTTP BLOCKED |
| R08 | 矩阵 5 个不同坐标 | 源码 + 主会话 DOM | 关闭（静态/旁证） |
| R09 | 删除文案 | 源码 | PASS（静态） |
| R10 | 版本/快照 | CHANGELOG 表 + versions 文件 | PASS（文件） |
| R11 | 主会话回归 20/16/15/10/17/8 | 旁证 | 旁证；Test 未运行 |
| R12 | 修复后重新导出 | 主会话 20:59 重新生成 docx 20,984 B/PDF 530,958 B；报告 preview 全 complete | 旁证；Test 未独立打开 |
| R13 | Test 独立运行时 | 无 Bash/CDP | BLOCKED |

## 4. 残余风险/限制

1. **retry 免费链式重试**：`/api/m3/jobs/:id/retry` 只验码、不检查 remaining/不 consume；`createRetryJob` 每次新 job。D-04“同一 job 免费重试一次”未限次数；是否 A27 违约由 Accept 判定，不计本轮缺陷。
2. **删除耗时较长**：同步删除最终成功，但无进度/超时设计；大项目体验待观察。
3. **证据时效**：旧截图 `m4-ui-report.png` 仍显示 partial（修复前）；20:59 已重新导出；Test 未取得修复后完整截图。
4. **内容核验**：Test 无 pdftoppm/解压工具；中文不乱码、字段级内容、E3/路径排除仍主要靠静态审查与主会话旁证。
5. **M3 边界**：60 文件/3000 页 vs PRD 100/500；retry 不重解析失败/扫描 PDF；旧结果无 hasPdf。按任务记为限制。
6. **无 git 仓库**：A32 提交历史未验，属 M5。
7. **P-02**：app v0.5 快照缺失；当前可回 v0.6 或 v0.4，不能精确回 v0.5；Accept 需判定流程风险。

## 5. 声明

本报告为 M4 复测结论，仅覆盖 M4 范围；不判完整 MVP/A1–A34。运行时证据来自主会话并标注旁证，Test 未独立执行的部分保留 BLOCKED。未修改实现、验收标准或 01–05；未输出激活码。
