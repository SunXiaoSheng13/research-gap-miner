# 06-MVP GitHub 公网链接与远程访问说明

| 项目 | 内容 |
| --- | --- |
| 更新时间 | 2026-12-01 23:05 |
| 当前主分支 | `main`（最新提交以 GitHub 仓库为准） |
| 当前交付 Release | `v1.0.3` |
| 产品名称 | GapDesk · 选题工作台 |
| 验收口径 | A1–A34 34 PASS / 0 FAIL / 0 BLOCKED（用户终裁；A31 为 8GB Job Object 模拟替代证据，非整机 8GB 实测） |

## 公网链接

- **GitHub 仓库（代码/文档/测试）**  
  <https://github.com/SunXiaoSheng13/research-gap-miner>
- **GitHub Pages 静态演示（样例数据，不调用真实 API）**  
  <https://SunXiaoSheng13.github.io/research-gap-miner/>
- **Release 最新下载页（v1.0.3）**  
  <https://github.com/SunXiaoSheng13/research-gap-miner/releases/latest>
- **v1.0.3 固定发布页**  
  <https://github.com/SunXiaoSheng13/research-gap-miner/releases/tag/v1.0.3>

## 远程访问边界（重要）

- **GitHub Pages 不是完整产品**：它是纯静态样例演示，预载样例流程，不读取 PDF、不调用真实 LLM；页面固定标注“演示，不进行真实分析”。
- **完整产品需要在本机运行 Release 包**：解压 ZIP、`npm install`、配置自己的 `.env`（LLM Key 不上传）、`npm start`，打开 `http://localhost:3001/app`。
- 因此“通过 GitHub 链接远程访问”可完成：查看代码/文档、打开 Pages 静态演示、下载 Release；**不能**在公网直接执行真实 PDF 分析。这是 PRD D-28 的既定部署形态，不是遗漏。
- 激活码只在本地 `data/activation-codes.txt` 生成；仓库和 Release 包均不包含激活码明文。

## Release v1.0.3 校验

- 资产：`gapdesk-06-mvp-v1.0.zip`（368,532 B）
- SHA-256：`9891380E5D3CF9898F7F133A1FDDEC2A6A885E3BDFE515CBE5D45C0E2D7F0D9E`
- 校验和资产：`gapdesk-06-mvp-v1.0.zip.sha256`

```powershell
Get-FileHash .\gapdesk-06-mvp-v1.0.zip -Algorithm SHA256
```

## 配套材料

- **收件人本机安装说明（不含激活码）**：[`../使用说明（收件人版）.md`](../使用说明（收件人版）.md)
- 产品安装与限制：[`README.md`](README.md)
- 验收测试报告：[`测试报告.md`](测试报告.md)
- 10 分钟演示脚本：[`演示脚本.md`](演示脚本.md)
- 根仓库演示脚本：[`../../06-MVP演示脚本.md`](../../06-MVP演示脚本.md)
