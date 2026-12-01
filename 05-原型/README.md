# 05-原型（HTML 文件包）

| 项目 | 内容 |
| --- | --- |
| 版本 | v0.3（原型 HTML）；提交包 v0.1 |
| 日期 | 2026-12-01 |
| 对应文档 | `02-产品形态说明书.md` v0.2；`04-PRD.md` v0.6 |
| 用途 | 课程/毕业论文提交：可交互的高保真原型，不是最终 MVP |
| 启动端口 | `http://localhost:3000` |

## 包含文件

- `05-prototype.html`：单文件高保真原型（六步流程、图表、证据抽屉、样例数据）。
- `05-prototype-server.js`：本地 PDF 解析服务（只解析页数/文本/扫描/加密，不调用 LLM）。
- `package.json`、`package-lock.json`：原型服务依赖。
- `05-试用脚本.md`：原型试用任务、观察点与记录表。

## 启动

```powershell
cd 05-原型
npm install
npm start
```

打开 <http://localhost:3000>。原型登录页的演示激活码见 HTML 内的「查看 10 个演示激活码」，不是最终产品的生产激活码。

也可以直接双击 `05-prototype.html` 查看界面；但自备 PDF 的真实解析需要先启动本地服务。

## 边界

- 本目录是**交互原型**：缺口、选题与可行性为样例数据，不调用真实 LLM。
- 真实 PDF 解析→LLM 抽取→证据缺口→选题→报告导出的完整产品在仓库 [`06-mvp/`](../06-mvp/)。
- 最终产品演示见 [`06-MVP演示脚本.md`](../06-MVP演示脚本.md)；验收证据见 [`tests/report-mvp-audit.md`](../tests/report-mvp-audit.md)。
