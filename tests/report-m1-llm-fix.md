# Test M1 — LLM_EMPTY_CONTENT 修复复测

| 项目 | 内容 |
| --- | --- |
| 报告版本 | v1.0（Test 定向复测） |
| 复测日期 | 2026-11-29 21:43–21:45（+08:00） |
| 被测文件 | `06-mvp/src/llm.js`（mtime 21:40:43；DEFAULT_MAX_TOKENS/EMPTY_CONTENT_RETRY=16000） |
| 服务 | `http://localhost:3001`，主会话重启（Node 启动 21:41:32，晚于 llm.js 修改） |
| 输入 | B2、W07、N26 三篇 PDF（各 15 页；N26 881,654 字节） |
| 范围 | 仅 LLM_EMPTY_CONTENT 修复；未重跑全部 23 用例，未修改实现，未另起监听 |
| 结论 | **PASS**（本次同三篇输入未复现；不能证明所有文档/模型状态永久不再出现） |

## 1. 源码确认

- `src/llm.js:23` `DEFAULT_MAX_TOKENS = 16000`；
- `src/llm.js:24` `EMPTY_CONTENT_RETRY_TOKENS = 16000`；
- 空 content 重试逻辑在 `src/llm.js:413-419`，二次请求仍用 16000；
- 错误文案动态使用实际 `max_tokens`；全文件无 6000 旧常量/文案；
- 服务健康检查 200；本次无 `LLM_EMPTY_CONTENT`。

## 2. 真实 analyze

请求：`POST /api/m1/analyze`，multipart 字段 `files`，三篇同批。

| 项目 | 实测 |
| --- | --- |
| HTTP / ok | 200 / true |
| jobId | `2678928f-b504-4612-af18-88da15781bbb` |
| job 终态 | stage=done，status=succeeded，progress=1，error=null |
| 客户端耗时 | **77.85 秒** |
| 服务端 durationMs | 77,800 |
| `LLM_EMPTY_CONTENT` | 否 |
| warnings | 0 |

stats：

| 指标 | 值 |
| --- | --- |
| documents uploaded/parsed/analyzed | 3 / 3 / 3 |
| failed / excluded | 0 / 0 |
| pages / textLength | 45 / 86,473 |
| cards | 3 |
| candidates | 7 |
| gaps | 7 |
| E3 | 0 |
| topics | 4 |
| evidenceVerified | 10 |
| evidenceRejected | 0 |
| stageMs | parse 660；extract 17,567；gaps 32,150；topics 27,396 |

- 7 条正式缺口 = 4 条 E1 + 3 条 E2；
- E2 缺口 G-005/G-006/G-007 均各有 2 篇不同文献的已核验证据；
- 4 个选题均在 3–5 范围内，gapIds 均存在，各至少关联 1 条 E1，字段完整，证据已核验；
- 无失败 stage/code/message。

## 3. 证据独立抽查

用 `/api/parse-pages` 对同三篇 PDF 独立取页文本（200；3 篇各 15 页；B2 24,531、W07 34,481、N26 27,461 字符，均与 analyze 一致），逐条比对：

| 缺口 | 等级 | 页码 | 结果 |
| --- | --- | --- | --- |
| G-001 | E1 | B2 p.13 | 匹配 |
| G-002 | E1 | B2 p.13 | 匹配 |
| G-003 | E1 | B2 p.13 | 匹配 |
| G-004 | E1 | W07 p.12 | 匹配（含连字伪字符，M1-04 已知） |
| G-005 | E2 | B2 p.13 + N26 p.1 | 两页均匹配，跨 2 篇 |
| G-006 | E2 | W07 p.7 + B2 p.12 | 两页均匹配，跨 2 篇 |
| G-007 | E2 | B2 p.12 + N26 p.11 | 两页均匹配，跨 2 篇 |

合计 **10/10 条正式证据**在对应文件/页码解析文本中匹配；0 失败；无省略号；无需重定位；未核验证据未进入 formal。

## 4. 与主会话结果差异

主会话同三篇：65.2s、cards=3、gaps=6、topics=5、evidence=9；Test：77.85s、cards=3、gaps=7、topics=4、evidence=10。两者均 200/ok、gaps>0、topics 3–5、无空 content；差异属 LLM 非确定性与网络波动，不构成失败。

## 5. 限制

- 仅 1 次独立真实 analyze，未做重复运行统计；只能证明本次同三篇输入未复现；
- 未注入旧 6000 路径做失败复现；未读取服务 stdout 日志；
- 未做浏览器走查/A1–A34/完整 23 用例回归；
- G-004 连字伪字符（M1-04）仍存在；证据按解析文本核验通过，人工视觉可能不同；
- 未修改实现代码，未写文件；临时响应仅在 `%TEMP%`。
