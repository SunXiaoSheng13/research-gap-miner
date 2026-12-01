# 研究缺口挖掘助手 · GapDesk

从一批中英文 PDF 文献中抽取研究要素，识别带原文证据的研究缺口，生成 3–5 个候选选题，并给出四维可行性评估与 Word/PDF《缺口研究报告》。

本仓库是课程/毕业论文项目，产品主体在 [`06-mvp/`](06-mvp/)；根目录同时保留需求、PRD、竞品分析、开发计划、测试报告与版本快照。

## 快速入口

- **静态演示（GitHub Pages，样例数据、不进行真实分析）**  
  <https://SunXiaoSheng13.github.io/research-gap-miner/>
  ![静态演示截图](docs/demo.png)
- **Windows 本地完整版 Release**  
  <https://github.com/SunXiaoSheng13/research-gap-miner/releases/latest>
- **产品说明与安装步骤**  
  [`06-mvp/README.md`](06-mvp/README.md)
- **10 分钟最终演示脚本**  
  [`06-MVP演示脚本.md`](06-MVP演示脚本.md)
- **需求与设计文档**  
  [`01-需求确认清单.md`](01-需求确认清单.md) · [`02-产品形态说明书.md`](02-产品形态说明书.md) · [`03-竞品分析报告.md`](03-竞品分析报告.md) · [`04-PRD.md`](04-PRD.md)
- **开发计划与决策台账**  
  [`06-MVP开发计划.md`](06-MVP开发计划.md) · [`dialog.md`](dialog.md) · [`CHANGELOG.md`](CHANGELOG.md)
- **测试报告**  
  [`tests/`](tests/)
- **课程/毕业论文提交材料包**：[`提交材料/README.md`](提交材料/README.md)

## 本地运行

环境：Windows 11、Node.js ≥20.16、本机浏览器。

```powershell
cd 06-mvp
npm install
Copy-Item .env.example .env
# 编辑 .env，填写 LLM_BASE_URL、LLM_API_KEY、LLM_MODEL
npm start
```

打开 <http://localhost:3001/app>。首次启动会在本机生成：

`06-mvp/data/activation-codes.txt`

该文件包含 10 个生产码与 1 个测试码，**只留在本机，不提交仓库**。原始 PDF、数据库、导出报告和激活码均由 `.gitignore` 排除。

## 演示与完整版的区别

- GitHub Pages：纯静态样例演示，预载 60 个样例文件，不读取 PDF、不调用真实 API，页面固定标注“演示，不进行真实分析”。
- Windows 本地完整版：真实 PDF 解析、真实 LLM 抽取/缺口/选题/可行性、真实 Word/PDF 导出；需要用户自备模型 API Key。

## 已知限制

- 当前实现覆盖 M0–M5 的核心产品能力（六图、D-11 去重、逐步模式、100 文件/3000 页、A28/A29 等）。
- A1–A34 按**用户终裁**为 **34 PASS / 0 FAIL / 0 BLOCKED**：A31 采用 8GB Job Object 模拟作为替代证据（用户 2026-12-01 确认），**不是干净 Windows 11 整机 8GB 实测**；A23 Chrome 158/1366×768、A30/A32–A34 Pages/Release/README/演示已完成。对外须同时保留 A31 的替代证据限制。
- A14 逐步控制不支持跨进程/重启继续；retry 只验码不扣次；详见产品 README。
- 本项目不承诺生产级并发、云端多用户或公网完整分析服务。

## 许可证

MIT，见 [`LICENSE`](06-mvp/LICENSE)。
