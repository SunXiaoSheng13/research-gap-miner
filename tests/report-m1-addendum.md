# Test M1-01 复测附录

| 项目 | 内容 |
| --- | --- |
| 报告版本 | v1.0（Test 定向复测附录） |
| 复测日期 | 2026-11-29 21:24–21:26（+08:00） |
| 被测文件 | `06-mvp/public/m1.html`（mtime 2026-11-29 21:23:55） |
| 服务 | `http://localhost:3001`（主会话启动，未重启） |
| 范围 | 仅 M1-01；未重跑 `/api/m1/analyze`，未新增 LLM 调用，未修改实现 |
| 方法 | 源码核对 + `GET /m1` 服务端返回页核对 + 内联 JS 语法静态检查；未做浏览器动态成功路径走查，本项为源码级复测 |
| 落盘 | Test 子代理不能写文件，主会话按 Test 返回内容落盘；结论属 Test |

## 结果：M1-01 PASS

证据：

1. **成功路径解除隐藏**：`renderResult()` 第 613 行首段为 `summarySection.hidden = false;`；`renderResult(payload)` 仅在第 596 行被调用，且位于 `if (!response.ok || !payload.ok) { ... return; }` 之后，即仅成功分支调用。
2. **失败分支保持隐藏**：`resetResults()` 第 468 行仍为 `summarySection.hidden = true;`；提交开始时先调用 `resetResults()`（第 559 行）；失败分支执行 `showError(...); return;`（第 592–594 行），不调用 `renderResult()`；网络/异常 catch（第 597–601 行）只调用 `showError()`；`finally` 不解除隐藏。
3. **重置路径保持隐藏**：选择文件 `applySelection()` 第 514 行、清空按钮第 539 行、每次提交第 559 行均调用 `resetResults()`，仍设 `true`。
4. **服务端返回页已更新**：`GET /m1` 返回 200，返回页含 `summarySection.hidden = true` 与 `summarySection.hidden = false`；页面长度 30,825 字符；文件 mtime 21:23:55；`res.sendFile` 读取当前磁盘文件，无需重启。
5. **内联脚本语法通过**：抽取 `<script>` 内容执行 `new Function` 解析成功，`JS_SYNTAX_OK length=18954`。
6. **可见性静态判定**：CSS 第 260 行 `[hidden] { display: none !important; }`；成功路径将 `hidden` 置为 `false` 后移除隐藏属性，`#summary-section`（含 job ID、统计与 warnings）按源码/CSS 判定可见。

## 限制

- 未做真实浏览器成功渲染走查，也未重跑真实 analyze；本项为源码级 + 服务端返回页复测。
- `warning-list` 位于 `summary-section` 内，面板解除隐藏后随同可见；未单独验证 warnings 内容。
- 未修改实现、测试其他用例或验收标准。
