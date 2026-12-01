# 06-MVP A1–A34 正式验收补测报告（Test 独立执行；A31 经用户终裁采用模拟替代证据）

| 项目 | 内容 |
| --- | --- |
| 报告版本 | Test runtime A1–A34 v1.7（2026-12-01 22:34 +08:00；v1.7 追加 v1.0.3 Release 远端发布核验，A31 仍为 8GB Job Object 模拟替代证据） |
| 被测服务 | `http://localhost:3001`；`/api/health` = `{ok:true,service:"06-mvp",m0:true}` |
| 浏览器 | Edge 158.0.4370.45（Test 独立 CDP）；Chrome for Testing 158.0.8127.88（主会话 A23 实测，Test 复核 1366×768 截图） |
| 最终 58 job（A25 修复后） | `31d40670-ad0b-4fb4-90d7-0bddac5aa734` / `proj-683718d1-e9b0-48f5-9b77-3a7fbaf338d4`「M5最终验收58篇-A25」 |
| 激活码 | 仅从 `data/activation-codes.txt` test 行读取，全文以「测试码」代称；未输出明文。测试开始/结束均为 43/50，`testFlag:true`，未扣次 |
| 独立性 | 未修改实现/验收标准/01–05；未重跑 58/3 篇 LLM；未新建真实分析任务；未删除 58/3/A13/A14/A26 项目；补证仅只读 DB/API/截图/单元测试 |

## 1. 结论

- **A1–A34：34 PASS / 0 FAIL / 0 PARTIAL / 0 BLOCKED（用户终裁口径）。**
- **A25 已修复并改判 PASS。** `src/m3.js` v0.13 新增 `FILE_CID_GARBLED`（文件名含 CJK、`chineseChars=0`、非空白≥200、异常字符≥5%）；`tests/m5-classify-unit.js` 18/18；最终 58 job `31d40670…` 中 N01 `exclusionCode=FILE_CID_GARBLED`、无卡片；58 上传/48 分析/10 排除/0 失败（8 扫描 + 1 CID + 1 同题去重），30 缺口/5 选题/5 可行性/42 证据，604,812ms（10m4.8s）。N01 异常字符比例 17.34%，其余已分析中文文件名文档最高 1.51%，无误伤。**字符准确率补测**：用独立第二提取器 `pdfjs-dist`（legacy build）对 10 篇中文文献各抽 2 页（共 20 页），与库内 `pages.text` 经 NFKC/去空白标点归一化后比较：`min=1.0, avg=1.0, below95=0`，20/20 Dice=1，extracted/stored 均含 CJK；脚本 `%TEMP%\pdfjs-test\a25-check.mjs` 可复现。
- **A23 改判 PASS。** Edge 158 与 Chrome for Testing 158.0.8127.88 在 1366×768 实测第 3 步无横向溢出、SVG 图表渲染；截图 `data/a23-chrome-1366.png` 为 1366×768。Chrome for Testing 是 Google 官方 Chrome 构建（非消费者自动更新通道），版本 158 可作为 Chrome 最新版兼容性证据。
- **A26 改判 PASS。** 刷新/关闭重开/多标签查看已独立通过；服务重启补证：`A26重启恢复` 原 job `1350ef8f…` 由 paused parse 变为 `interrupted`、`pausedAtStage=null`、`retryable=true`、`canContinue=false`，retry 返回 202 新 job `b252e4fa…` 并 succeeded（1/3/3/3）。断电/崩溃补证：`A26断电模拟` 原 job `42c7b4c9…` 在 stage=gaps 时对 Node 服务 `Stop-Process -Force`，重启后 status=`interrupted`、`pausedAtStage=null`、`retryable=true`、`canContinue=false`、无 result；POST retry 返回 202 新 job `dc587410…`（复核时 running/topics 0.84，无 result）。应用层可观测行为与崩溃一致。
- **A31 改判 PASS（用户终裁：8GB Job Object 模拟作为替代证据）。** 用户 2026-12-01 21:55 明确输入「这次模拟作为替代证据并确认通过」。本机 `release/gapdesk-06-mvp-v1.0.zip`（368,332 B，SHA-256 `92BC8322…CDEC63`，35 项，无 `.env`/`data/`）解压至干净临时目录，`npm install` 后用 Windows Job Object 将 Node 进程与 Job 内存上限均设为 8GB（`JOB_OBJECT_LIMIT_PROCESS_MEMORY|JOB_OBJECT_LIMIT_JOB_MEMORY`），`PORT=3016` 启动。结果：`/api/health` 200；无效码 401；有效测试码 200、remaining=50；`/api/projects` 0 个项目；`/app` 248,511 B，含逐步模式与六图标记；Node 峰值工作集 73.5MB。**该 PASS 是用户确认的替代证据口径，不是干净 Windows 11 整机 8GB 实测；不得对外写成「整机 8GB 实测 PASS」。**
- **0 Blocker / 0 Major / 0 Minor。** A1–A34 按用户终裁为 34 PASS；A31 的替代证据限制仍须保留说明。
- A9 的 10 分 4.8 秒来自最终 job 的 DB 时间戳与服务端 `durationMs`，不是 Test 秒表独立计时；报告导出由 Test/主会话独立计时。

## 2. A1–A34 判定表

> 「独立」= Test 自己执行的 API/SQL/CDP/临时 DB/mock；「旁证」= 使用既有 job/主会话产物或静态代码。所有路径相对 `06-mvp/`。

| 编号 | 判定 | 实测证据 | 限制/说明 |
| --- | --- | --- | --- |
| A1 | PASS | 独立 SQL（新 job）：58 上传；8 扫描 + 1 CID 排除后预期文本型 49；49/49 有页文本（100%）；48 分析 + 1 同标题修订去重均解析成功；0 parse failure；1947 页；48 卡。若把 CID 计为失败仍为 48/49=98% ≥95% | CID 按预期分类，不计失败；N01 不再进入分析 |
| A2 | PASS | 独立 SQL（新 job）：30 条 formal（E1 22 / E2 8）；逐条校验：E1 ≥1 条 verified E1，E2 ≥2 篇不同文献 verified 证据；无未核验证据混入；E3 0 条，未进 formal；证据 42 verified / 0 rejected | 模型内容质量按结构规则核对，未重跑 LLM |
| A3 | PASS | 独立抽查新 job 20 条 verified quote（10 中文 + 10 其余），对 DB 页原文独立规范化匹配：20/20 命中，全部 `page`（同页），0 需重定位；主会话另报 20/20 | 仅最终 58 job；未重跑 LLM |
| A4 | PASS | 独立 SQL（新 job）：5 个选题（3–5）；13 个必填字段全非空；每个选题 gapIds 均存在且 ≥1 个 E1（1–3 个）；每卡 ≥1 verified 证据；含尺度/创新点/创新增量/贡献/风险 | 无 |
| A5 | PASS | 独立 SQL（新 job）：5 条可行性；四维 score 1–5、reason 全有；`uncertain` 允许 null（表示无待核实），部分维度有具体待核实；按 D-23 复算 overall：1 谨慎 + 4 不建议，5/5 一致；fit 默认 null（未评估） | null uncertain 为 schema 明确语义，不作为缺字段 |
| A6 | PASS | 独立 API + UI：无效码 401 `AUTH_INVALID`；缺码 401；测试码 200 `remaining=43,total=50,testFlag=true`；UI 无效码显示「激活码无效，请检查后重试」且仍在门禁；有效后进入 17 个项目列表，配额「剩余 43 / 50 次 · 测试码」 | 未输出码 |
| A7 | PASS | 独立 CDP：关闭 /app 标签后新开标签，sessionStorage 清空 → 门禁可见；重输测试码 → 17 个项目；打开最终 58 → 摘要与项目名恢复 | 关闭标签模拟关闭浏览器；未重启服务于该用例 |
| A8 | PASS | 独立导出（新 job）：DOCX 43,049 B，PDF 1,282,681 B；导出件均存在且可下载；此前同导出器字段级核对：7 章、项目名/G001 缺口/T001 选题/证据原文/排序分，DOCX 0 图片、PDF 0 `/Subtype /Image`、中文 0 U+FFFD | 新 job 导出未重新逐页目检；字段级/文本级对照来自同版本导出器 |
| A9 | PASS（旁证计时） | 新 job `durationMs=604,812`（10m4.8s），DB 墙钟 `started 11:46:51.896Z → finished 11:56:56.741Z = 604,845ms`，stageMs 合计 604,692ms；≤25 分钟。报告 DOCX/PDF 可导出 | **非 Test 秒表独立计时**；固定 8 步人工操作时间未单独计时；未重跑 |
| A10 | PASS | 独立临时 DB（不调 LLM）：11 码 = 10 生产 + 1 测试；测试码同一 job 两次只扣 1；50 次后 `remaining=0`；第 51 次 `AUTH_EXHAUSTED`；用尽仍可 `activate` 返回 remaining 0；reset 回到 0/50 | 临时 DB，不影响生产台账 |
| A11 | PASS | CDP 最终 58（A25 修复前同 UI 代码）：第1步环形 58/58/49/9/0 + 图例点击跳第2步 `status=parsed`；第2步 12 气泡，点击筛选「统计计量×就业」21 篇；第3步 8 柱段（E1 25/E2 4），点击「方法×E1」筛到 7 条；证据抽屉显示「原文已核验」、物理页 20、同页匹配；第4步 10×5 矩阵 5 点，点/列跳转均高亮；第5步 5 雷达 + 1 风险矩阵 5 点；第6步 7 章结构预览 | 六图齐全；A25 修复仅改解析分类与徽章，不改图表代码；新 job 图表未重新逐图截图 |
| A12 | PASS | 新 job UI/API 摘要口径：上传58/文献卡48/正式缺口30/E3 0/选题5/证据42/去重1篇1组/排除10（加密0扫描8CID1非研究0）；A13 项目摘要仍为 2/1/3/0/4/3/去重1篇1组；两项目无固定「60 篇」 | 动态来自当前 job stats；A13 项目为历史结果 |
| A13 | PASS | 独立 `tests/m5-dedup-unit.js` 21/21；新 job W01/W02 同标题修订合并 dup-1（title），possible=0 | 真实双语合并未构造，双语标签仅单测；possible 带真实数据未命中 |
| A14 | PASS | 独立 `tests/m5-step-unit.js` 8/8；真实逐步 job `8f01ae11…` stepMode=true、succeeded、1/3/3/3；UI 控件齐全；A26 重启补证确认 paused→interrupted 且 retry 可继续 | 取消按钮 UI 点击未独立执行；跨重启继续设计不支持；运行中暂停/刷新未实测 |
| A15 | PASS | 新 job preview 7/7 章（项目信息、文献清单、研究缺口、候选选题、可行性评估、参考文献、生成说明与分析范围）；计数 58/30/5/5/58，文献清单 `partial`，其余 `complete`；DOCX 43,049 B、PDF 1,282,681 B；文件名 `项目名_缺口研究报告_YYYYMMDD_HHMM.docx|pdf` 合规；此前同导出器 0 图片/无 UI 图表 | 文献清单 `partial`（58 篇中 8 扫描 + 1 CID + 1 去重），非章节缺失 |
| A16 | PASS | 独立 `tests/m5-classify-unit.js` **18/18**（新增 CID 用例：N01 被排除、8 扫描 + 1 去重、48 分析）；新 job：8 FILE_SCANNED + 1 FILE_CID_GARBLED + 1 去重，0 加密/0 非研究/0 parse failed，0 误伤 | 真实加密/非研究/损坏样本未出现在 58 批，仅单测覆盖；CID 已在真实 N01 命中 |
| A17 | PASS | 独立 mock LLM（无真实 API）：401→LLM_AUTH 1 次不重试；402→LLM_QUOTA 1 次；429/5xx→各 3 次退避后 LLM_RATE_LIMIT/LLM_SERVER；超时→3 次 LLM_TIMEOUT；网络断→3 次 LLM_NETWORK；非法 HTTP 体→3 次 LLM_BAD_RESPONSE；非法 JSON content→1 次 LLM_INVALID_JSON；空 content→2 次 LLM_EMPTY_CONTENT；错误信息不含 Key | 不重复扣次由 A10/A27 独立证明（扣次在 job 创建、jobId 幂等）；未走完整 job 级故障注入 |
| A18 | PASS | 独立 `exportReport`：同时间同项目名 DOCX 两次生成 `_1/_2`，首文件哈希不变；预置旧文件后生成 `_3`，旧文件字节不变；PDF 两次 `_1/_2` 均 `%PDF-`；outputDir 为文件→`EXPORT_WRITE`；写 System32→`EXPORT_DISK`；文件名清洗通过 | 未模拟 Windows 文件被 Word 占用（EBUSY）与真实磁盘满；失败码/原子写路径已覆盖 |
| A19 | PASS | 独立临时 DB 两项目：错误确认名→`CONFIRM_MISMATCH` 且文件/项目保留；运行中 job→`PROJECT_ACTIVE`；删除 p1：projects/documents/pages/cards/gaps/evidence/topics/feasibility/jobs 行全清、uploads/exports 目录删除；p2 行/文件完整；code_usage 保留 | 临时 DB，未删真实项目；共享文件机制为「每项目独立副本」，未构造跨项目共享引用 |
| A20 | PASS | UI/CDP 网络记录：6 个请求全部 `http://localhost:3001`（activate/projects/project/preview/favicon），无外部主机、无 `Authorization`、无 multipart、无 PDF 外发；`public/` 无 Key/`sk-`/`LLM_API_KEY`；Key 仅后端 env，LLM 请求体只含文本 messages | 未在真实 LLM 调用时抓包（未重跑 LLM）；静态核查 + UI 请求 |
| A21 | PASS（边缘） | 新 job 10 篇抽检：6 核心字段（研究问题/方法/数据/场景/结论/关键词）10/10 非空；5/10 有局限/future work 证据；人工核对 5 篇空值中仅 B4 p27 有明确局限句未抽，其余无明确局限/future work 段落；按「字段齐全且无明显错配」计 9/10，≥8/10 下限；N01 已排除，不再进入样本 | 无余量；B4 为 1 处抽取遗漏；不单独判 FAIL |
| A22 | PASS | CDP：项目列表→「新建分析」（1）→选择 1 个 PDF（2）→「开始分析」按钮可用（3）；共 3 步；未点击开始，未创建任务/扣次 | 项目名有默认值；文件选择用 CDP 注入真实 PDF 路径 |
| A23 | PASS | Edge 158.0.4370.45 @1366×768：`scrollWidth=1366` 无横向溢出；气泡图 820×392，摘要区 241–1321，stepper 可见；Chrome for Testing 158.0.8127.88 @1366×768 第3步：无横向溢出、SVG 柱图/图例渲染、0 JS 异常；截图 `data/a23-chrome-1366.png` 实测 1366×768 | Chrome for Testing 为 Google 官方 Chrome 构建（非消费者自动更新通道）；Test 未独立启动该浏览器，复核主会话截图尺寸与内容；仍非 8GB 机器 |
| A24 | PASS | 新 job E3=0：UI「E3 待核实」标签存在、计数 0、面板空态，不混入 30 条 formal；历史 job E3-001 曾显示 `pending_verification`、`originalLevel=E2` 与降级原因「E2 需至少 2 篇…」 | 新 job 无 E3 样本，降级原因证据来自历史 job/单测；E3 区与分流逻辑已覆盖 |
| A25 | PASS | 新 job：N01 `exclusionCode=FILE_CID_GARBLED`、无卡片；11 页 CJK=0、异常字符比例 17.34%；其余已分析中文文件名文档最高 1.51%（<5%），无误伤；`m5-classify-unit` 18/18；A3 20/20 不受影响；10 篇抽检核心字段 10/10。字符准确率：独立 `pdfjs-dist` 第二提取器 10 篇×2 页=20 页，与库内 pages 归一化比较 min=1.0、avg=1.0、below95=0、Dice=1（20/20），extracted/stored 均含 CJK | 已修复并改判；CID 启发式仅覆盖「中文文件名 + 0 CJK + 异常字符≥5%」，未覆盖所有 CID 变体；字符准确率为第二提取器文本层对照，非人工逐字目检/视觉 OCR 真值 |
| A26 | PASS | 独立：刷新保留；关闭标签→重开→重输码恢复；多标签查看一致。服务重启：`A26重启恢复` 原 job `1350ef8f…` paused parse → `interrupted`、`pausedAtStage=null`、`retryable=true`、`canContinue=false`；retry 202 `b252e4fa…` succeeded（1/3/3/3，71,790ms）。断电/崩溃：`A26断电模拟` 原 job `42c7b4c9…` 在 stage=gaps 时 `Stop-Process -Force` 杀 Node，重启后 `interrupted`、`pausedAtStage=null`、`retryable=true`、`canContinue=false`、无 result；retry 202 `dc587410…`（复核时 running/topics 0.84） | 以强制杀进程模拟断电/崩溃，未做物理断电；运行中第二标签只读提示未独立点击（单 active job 守卫有单测/API 409 覆盖）；已完成项目多标签一致 |
| A27 | PASS | 独立临时 DB 多进程：5 进程不同 job 并发→used +5，5 个 `deducted:true`；5 进程同一 job 并发→used +1，仅 1 个 `deducted:true`；用尽后 consume→`AUTH_EXHAUSTED`，activate 可读 remaining 0；台账行数=50 | 临时 DB；未用两个浏览器标签同时点「开始分析」（避免创建真实 LLM 任务） |
| A28 | PASS | 独立 SQL（新 job）：30 条按 `E1=2,E2=1 × log2(1+docCount) × relevance` 复算，所有分数与 2 位小数一致；前 10 名 rank 1–10；同分按等级/文献数/ID 稳定排序 | 未逐条人工复算全部 30 条的因子，按组件值复算 |
| A29 | PASS | 新 job 5 个选题：创新增量/预期贡献/主要风险均非空；对比文献 5/5 可在 documents 中找到且 `hasPdf=true`；3/5 含相对表述（≥1）；历史 UI 选题卡字段与对比文献按钮存在 | 未逐个点击 5 个对比文献按钮；1 个 PDF 按钮在前次 M5 证据中已实取 200 |
| A30 | PASS | Pages HTTP 200（98,990 B）；固定标注「演示，不进行真实分析」；预载 60 样例；点击开始→模拟失败→「跳过」→完成（100%，maxStep 2），第2–6步可开；断网后第3步仍显示；无 LLM/真实分析请求 | 页面代码含可选 `localhost:3000/api/health` 探测（不是分析 API；本次未触发）；样例为前端模拟 |
| A31 | PASS（替代证据） | Release `v1.0.2` 最终包：`gapdesk-06-mvp-v1.0.zip` 368,332 B/35 项，无 `.env`/data/激活码/PDF/DB/日志；8GB Job Object 模拟（见 §7）：health 200、无效码 401、有效码 200/remaining 50、`/app` 248,511 B、峰值 73.5MB；用户 2026-12-01 21:55 确认作为替代证据 | **不是干净 Windows 11 整机 8GB 实测**；Job 上限不等于整机内存压力；该 PASS 依赖用户终裁，不得写成整机实测 |
| A32 | PASS | GitHub 当前树 220 项：无 `.env`/`data/`/`*.pdf`/`*.db`/`*.log`/`activation-codes.txt`；14 个提交/345 条文件记录扫描无上述路径；提交 patch 与本机 243 文件扫描无 `sk-`/`ghp_`/`github_pat_`/私钥/真实测试码；Release ZIP 39 项无敏感文件；根与 06 `.gitignore` 覆盖 `.env`、`data/`、`*.db`、`*.log`、`uploads/exports` | 历史检查基于 GitHub API 的提交文件列表/patch（13 次提交 + 初始提交 198 文件），非二进制全历史深度扫描；本机 `.env` 存在但未跟踪 |
| A33 | PASS | 根 README：Pages 演示链接 + 截图 `docs/demo.png`、Release 链接、Windows 安装步骤、`.env` 配置、首次启动生成 10 生产码+1 测试码的获取路径、已知限制、MIT 许可证；`06-mvp/README.md` 更详细 | 「激活码获取方式」写成本机首次启动生成/所有者单独交付，而非申请流程；语义可识别 |
| A34 | PASS | Pages 首次进入 500ms 内固定底部 banner：「演示，不进行真实分析；所有数据为样例。」`position:fixed,z-index:9999` 可见；登录卡也有「演示：所有内容为样例，不读取 PDF、不调用真实 API」；第1步静态边界说明同样标注 | 无 |

## 3. 残余未过项与限制

### 3.1 无实现缺陷

A25 修复后，本轮未发现 Blocker / Major / Minor 实现缺陷。A23 的 Chrome 证据为 Chrome for Testing（Google 官方构建），不是消费者自动更新版 Chrome；A31 为用户确认的 8GB Job Object 模拟替代证据，均不归为实现缺陷。

### 3.2 A26 PASS：断电/崩溃模拟与重启恢复

- 已独立通过：刷新、关闭标签重开、多标签查看已完成项目。
- 服务重启：`A26重启恢复` 原 job `1350ef8f-4470-46fe-ad0d-544f5bba0218` 在 paused parse 时服务重启 → status `interrupted`、`pausedAtStage=null`、`retryable=true`、`canContinue=false`、`canPause=false`、`canCancel=false`，error「服务重启，任务已中断；不支持跨重启继续」；retry 返回 202 新 job `b252e4fa-b2eb-472e-a707-127d28810be2`，随后 succeeded（1 文献/3 缺口/3 选题/3 可行性/3 证据，71,790ms）。
- 断电/崩溃：`A26断电模拟` 原 job `42c7b4c9-fe75-4bfb-8f71-8916340cb81c` 在 stage=gaps、progress 0.6 时对 Node 服务执行 `Stop-Process -Force`（模拟断电/崩溃）；重启 3001 后只读 GET：status=`interrupted`、stage=`gaps`、`pausedAtStage=null`、`retryable=true`、`canContinue=false`、`pausedAtStage=null`、`resultAvailable=false`、无 result；POST retry 返回 202 新 job `dc587410-224d-43ec-a92b-a3d754097ae9`（复核时 running/topics、progress 0.84，无 result）。应用层可观测行为与崩溃一致。
- 残余（非阻塞）：以强制杀进程模拟断电，未做物理断电；运行中第二标签只读提示未独立点击（单 active job 守卫由单测/API 409 覆盖）；已完成项目多标签一致已验。

### 3.3 A31 PASS（用户确认的替代证据）

- 最终包 `release/gapdesk-06-mvp-v1.0.zip`（v1.0.2，368,332 B，35 项）已存在且不含 `.env`/`data/`；本机 16GB，不是干净 Windows 11 8GB，无法执行 A31 的整机环境实测。
- 已做 8GB Job Object 模拟（见 §7）：发布包可启动、门禁生效、峰值 73.5MB；用户 2026-12-01 21:55 明确确认该模拟作为 A31 替代证据并确认通过，故按用户终裁记 PASS。该结论不是整机 8GB 实测，不得改写成整机 PASS。

### 3.4 观察（非缺陷）

- A21 严格按「含局限/future work 证据」计为 9/10（B4 漏抽 1 条明确局限），按核心 6 字段为 10/10；达到 ≥8/10 下限但无余量。
- A9 的 10m4.8s 为服务端/DB 计时，非 Test 独立秒表；固定操作时间未单独计时。
- A15 新导出未重新逐页目检，沿用同版本导出器的字段级/文本级核对。
- A11 六图截图来自 A25 修复前的同 UI 代码 job；新 job 仅统计变化，图表代码未改。

## 4. 证据文件

| 文件 | 内容 |
| --- | --- |
| `data/runtime-mvp-audit-db.json` | A1/A2/A3/A4/A5/A9/A12/A13/A16/A21/A24/A25/A28/A29 的 SQL 统计、缺口逐条校验、20 条 quote 匹配明细、10 篇抽检与 N01 乱码统计（旧 job；新 job 复核见 §1/§2 与临时复核脚本输出） |
| `data/runtime-mvp-audit-ui.json` | A6/A7/A11/A12/A20/A22/A23/A24/A26 的 CDP DOM、六图计数、筛选/钻取/证据抽屉、1366×768 布局、网络请求 |
| `data/runtime-mvp-audit-a6.json` | A6 无效/缺码/有效码 API 状态与配额（不含码） |
| `data/runtime-mvp-audit-activation.json` | A10/A27 临时 DB 50/51、幂等、5 进程并发唯一/同 job |
| `data/runtime-mvp-audit-a17.json` | A17 mock LLM 8 类错误、重试次数、Key 不泄漏 |
| `data/runtime-mvp-audit-a18.json` | A18 DOCX/PDF 重试、_2/_3、旧文件不覆盖、EXPORT_WRITE/EXPORT_DISK、文件名清洗 |
| `data/runtime-mvp-audit-a8-a15.json` | A8/A15 preview 7 章、DOCX/PDF 文本与图片/章节/文件名、导出耗时（旧 job） |
| `data/runtime-mvp-audit-a19.json` | A19 临时 DB 删除级联、p2 保留、code_usage 保留、守卫 |
| `data/runtime-mvp-audit-a21-a25.json` | A21 10 篇抽检、A25 旧 job N01 乱码证据 |
| `data/runtime-mvp-audit-a25-pdfjs.json` | A25 独立第二提取器 `pdfjs-dist` 20 页对照：docs=10/pages=20/min=avg=1.0/below95=0/Dice=1，逐页 stored/extracted 字符数 |
| `data/runtime-mvp-audit-a26-powerloss.json` | A26 断电模拟：`42c7b4c9…` interrupted/gaps、无 result、retryable=true；retry `dc587410…` 状态与 meta |
| `data/runtime-mvp-audit-pages.json` | A30/A34 Pages 固定标注、60 样例、模拟分析完成、2–6 步、断网、网络请求 |
| `data/runtime-mvp-audit-units.txt` | 独立单元：m5-classify **18/18**（A25 修复后重跑）、m5-dedup 21/21、m5-step 8/8、m4 17/17、m4-report 10/10、m4-feasibility 23/23、m3 21/21、m5 9/9 |
| `data/runtime-mvp-audit-github-commits.json`、`runtime-mvp-audit-github-initial.json` | A32 14 提交/345 文件记录扫描 |
| `data/a23-chrome-1366.png` | A23 Chrome for Testing 158 @1366×768 第3步截图（实测 1366×768） |
| `data/runtime-mvp-audit-*.png` | 门禁/无效码/项目列表/第2–6步/E3/证据抽屉/重开/1366×768/Pages 首次与第6步等 |
| `data/exports/proj-683718d1-e9b0-48f5-9b77-3a7fbaf338d4/` | 新 job 报告 DOCX 43,049 B、PDF 1,282,681 B |
| `data/exports/proj-fdc4b55c-be02-439d-8b59-3be7285a0326/` | A25 修复前 58 job 导出件（历史对照） |

## 5. 限制

- 未重跑 58/3 篇 LLM；不评价模型输出语义正确性，只按证据规则、页面呈现与文本抽取核对。
- A3 的 20 条 quote 匹配使用 DB 页文本独立规范化检索，未回到 PDF 阅读器目检；新 job 匹配率 20/20。
- A9 未做 Test 独立秒表全流程演示；10m4.8s 来自最终 job DB/服务端计时，固定操作时间未单独计时。
- A21 的「无明显错配」以文件名/首页主题/核心字段人工比对为主；B4 有 1 处局限未抽，仍达 ≥8/10 下限。
- A25 的字符准确率由独立第二提取器 `pdfjs-dist` 与库内页文本对照（20/20 Dice=1），提取器独立、归一化复用项目 `normalizeForMatch`（NFKC/去空白标点）；确认抽取与 PDF 文本层一致，但不是人工逐字目检，也不是视觉 OCR 真值，两者均读取文本层。
- A23 的 Chrome 证据为主会话 Chrome for Testing 截图 + Test 截图尺寸/内容复核；未由 Test 独立启动 Chrome。
- A26 以 `Stop-Process -Force` 模拟断电/崩溃，未做物理断电；运行中第二标签只读提示未独立点击；A31 以 8GB Job Object 模拟替代，未执行干净 Windows 11 整机 8GB 实测（用户已确认该替代证据）。
- 测试期间未删除任何真实项目；临时 DB 位于系统临时目录；未新增实现文件；未修改 01–05、PRD、验收标准。

## 6. 最终判定

**A1–A34（共 34 项）：34 PASS / 0 FAIL / 0 PARTIAL / 0 BLOCKED（用户终裁口径；A31 为 8GB Job Object 模拟替代证据 PASS）。0 Blocker / 0 Major / 0 Minor。**

A25/CID 已修复并改判 PASS，独立 `pdfjs-dist` 第二提取器 20 页字符准确率 min=avg=1.0、below95=0、Dice=1；A23 双浏览器 1366×768 已通过（Chrome for Testing 为官方 Chrome 构建）；A26 刷新/关闭重开/多标签、服务重启、断电/崩溃模拟（force-kill）均通过；A31 经用户 2026-12-01 21:55 明确确认，以 8GB Job Object 模拟作为替代证据并记 PASS。A31 的 PASS 不是干净 Windows 11 整机 8GB 实测，不得对外写成整机实测 PASS；其余 33 项均有独立实测/证据。

## 7. 附：A31 8GB Job Object 模拟替代证据（用户已确认，2026-12-01 21:55）

> 本节是用户要求「本机 16GB，模拟 8GB 环境测试」后的补充证据；由主会话执行，不是 Test 独立整机实测。用户 2026-12-01 21:55 明确输入「这次模拟作为替代证据并确认通过」，据此 A31 按用户终裁记 PASS（替代证据口径）。

- **环境**：Windows 11 Home China 10.0.22631，宿主可见内存 16,522,068 KB（约 15.76 GiB），Node v24.21.0。
- **被测包**：`release/gapdesk-06-mvp-v1.0.zip`，368,332 B，35 项，SHA-256 `92BC832271EA77C70D0F7A51B3B1192C2AF07FD69251349CDE635FAC01CDEC63`；无 `.env`、`data/`、PDF/DB/日志。该包为 v1.0.2 最终本地构建，与 GitHub Release `v1.0.2` 资产同名；本次未重新下载远端资产，故未复核远端资产哈希。
- **方法**：解压到全新临时目录 `%TEMP%\gapdesk-a31-8gb`，`npm install --no-audit --no-fund`；用 PowerShell + C# P/Invoke 创建 Windows Job Object，`LimitFlags=JOB_OBJECT_LIMIT_PROCESS_MEMORY(0x100)|JOB_OBJECT_LIMIT_JOB_MEMORY(0x200)`，`ProcessMemoryLimit=JobMemoryLimit=8 GiB`，将 `node server.js` 进程加入 Job；`PORT=3016`，无 `.env`、不调用 LLM。
- **结果**：

```json
{
  "health": true,
  "service": "06-mvp",
  "invalidStatus": 401,
  "validRemaining": 50,
  "projectCount": 0,
  "appBytes": 248511,
  "hasStepMode": true,
  "hasSixCharts": true,
  "peakWorkingSetMB": 73.5,
  "jobLimitGB": 8,
  "cleanDir": "C:\\Users\\hegua\\AppData\\Local\\Temp\\gapdesk-a31-8gb"
}
```

- **结论**：发布包在 8GB 进程/Job 内存上限下可启动；`/api/health` 正常；无效激活码 401；有效测试码 200 且剩余 50；`/api/projects` 可读；`/app` 248,511 B 且含逐步模式/六图标记；Node 峰值工作集 73.5MB，远低于 8GB 上限。
- **边界**：Job Object 只限制被测 Node 进程/Job 的提交内存，宿主仍是 16GB Windows，未模拟整机 8GB 的内存压力、系统缓存/分页/其他进程占用；因此这是「8GB 上限模拟」而不是「干净 Windows 11 8GB 整机实测」。A31 记 PASS 仅因用户 2026-12-01 21:55 明确确认其为替代证据；对外必须同时保留该限制，不得写成整机 8GB 实测。

## 8. v1.0.3 发布包修正与 smoke（2026-12-01 22:20）

> 用户 2026-12-01 22:10 批准交付补齐；本节记录发布包重建后的校验，不改产品代码、不重跑 58 篇 LLM。

- **修正原因**：v1.0.2 ZIP 内代码为最终版（含 CID 修复/app v0.14），但包内 README 仍是旧版（49 分析/9 排除/29 缺口，且称未完成验收/未发布），与当前 48 分析/10 排除/30 缺口/34 PASS 不一致。
- **重建**：从 `06-mvp` 当前源码复制 `server.js`、`package*.json`、`.env.example`、`.gitignore`、`README.md`、`LICENSE`、`src/`、`public/`、`tests/`、`docs/`，排除 `.env`、`data/`、`node_modules/`、PDF/DB/日志；用 `ZipFile.CreateFromDirectory` 重建 `release/gapdesk-06-mvp-v1.0.zip`。
- **包校验**：368,532 B、35 项；SHA-256 `9891380E5D3CF9898F7F133A1FDDEC2A6A885E3BDFE515CBE5D45C0E2D7F0D9E`；同目录 `gapdesk-06-mvp-v1.0.zip.sha256`；README 含 `34 PASS`/`48 分析`，不含旧 `49 分析`；无 `.env`/`data/`/`node_modules/`/PDF/DB/日志条目。
- **8GB smoke**：新 ZIP 解压到干净临时目录，`npm install` 后用 Windows Job Object 限制 Node/Job 为 8GB，`PORT=3017` 启动：`health=true`、`invalidStatus=401`、`validRemaining=50`、`projectCount=0`、`appBytes=248511`、`hasStepMode=true`、`hasSixCharts=true`、`peakWorkingSetMB=73.1`。
- **远端发布核验**：v1.0.3 tag `36ce5924c1641ed02a219421d1a92ccd47514fd6` 已推送；GitHub Release `v1.0.3` 已 published（2026-12-01T14:33:34Z），资产 `gapdesk-06-mvp-v1.0.zip` 368,532 B 与 `gapdesk-06-mvp-v1.0.zip.sha256` 90 B 均为 uploaded；checksum 资产内容为 `9891380E5D3CF9898F7F133A1FDDEC2A6A885E3BDFE515CBE5D45C0E2D7F0D9E  gapdesk-06-mvp-v1.0.zip`，与本地计算一致。因 HTTPS 到 GitHub 下载连接不稳定，远端 ZIP 全量重新下载在 294,912/368,532 B 超时，未独立重算远端 ZIP 哈希；已核对资产大小与 checksum 文本一致。
- **边界**：这是发布打包 smoke，不是完整 A1–A34 重测，也不是干净整机 8GB。A31 仍按 §7 的替代证据口径。
