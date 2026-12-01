# GitHub 发布说明（已发布）

已发布状态：

- 仓库：<https://github.com/SunXiaoSheng13/research-gap-miner>
- 分支：`main`，最新提交以仓库为准
- Pages：<https://SunXiaoSheng13.github.io/research-gap-miner/>（`main` `/docs`，纯静态样例演示）
- Release：<https://github.com/SunXiaoSheng13/research-gap-miner/releases/latest>（`gapdesk-06-mvp-v1.0.zip`；v1.0.0 首次发布，v1.0.1 链接/包更新，v1.0.2 为 A25 CID 修复包，v1.0.3 为最终验收/文档一致的交付包）
- **最终验收**：A1–A34 **34 PASS / 0 FAIL / 0 BLOCKED**（用户终裁）；A31 为 8GB Job Object 模拟替代证据，**不是整机 8GB 实测**，对外须保留该限制。
- **演示脚本**：[`../06-MVP演示脚本.md`](../06-MVP演示脚本.md)（10 分钟，含兜底方案）。

## v1.0.3 交付包

- 文件：`gapdesk-06-mvp-v1.0.zip`，368,532 B，35 项。
- SHA-256：`9891380E5D3CF9898F7F133A1FDDEC2A6A885E3BDFE515CBE5D45C0E2D7F0D9E`。
- 校验和资产：`gapdesk-06-mvp-v1.0.zip.sha256`。
- 包内 README 已同步 v0.17：48 分析/10 排除/30 缺口/34 PASS；含安装、激活码获取、限制与许可证。
- 打包 smoke：8GB Job Object 下 health 200、无效码 401、有效测试码 200/remaining 50、`/app` 248,511 B、峰值工作集 73.1MB。
- 限制：包内不含 `.env`、`data/`、激活码、PDF、DB、日志；A31 为模拟替代证据，不是整机 8GB 实测。

本文保留为后续发布/复现步骤；以下“路径 A/B”是首次发布前的操作记录。不要提交 `.env`、`data/`、激活码、PDF、数据库或日志。

## 需要上传的目录

推荐把 `C:\Users\hegua\Documents\paper\06-mvp` 作为 GitHub 仓库根（README/LICENSE 已在根）：

- 需要：`server.js`、`package.json`、`package-lock.json`、`.env.example`、`.gitignore`、`README.md`、`LICENSE`、`src/`、`public/`、`tests/`、`docs/`
- 禁止：`.env`、`data/`（含 activation-codes.txt、app.db、uploads、exports）、`node_modules/`、任何 PDF/日志

## 路径 A：网页上传（无需安装 git）

1. GitHub 新建 public 仓库（例如 `gapdesk`），不要勾选自动生成 README。
2. 把 `06-mvp` 中上述“需要”文件/目录上传（网页拖拽）。
3. Settings → Pages → Build and deployment：Source 选 `Deploy from a branch`，Branch 选 `main`，目录选 `/docs`，保存。
4. 页面地址为 `https://<用户名>.github.io/gapdesk/`；把此地址补到 README 的 GitHub Pages 一节（当前是占位说明，未虚构链接）。
5. Releases → Draft a new release，上传 `release/gapdesk-06-mvp-v1.0.zip`；Release 说明写“Windows 11 本地完整版；首次启动生成 data/activation-codes.txt；需要自备 LLM Key”。
6. 激活码不要上传；首次启动后从本机 `data/activation-codes.txt` 单独交付。

## 路径 B：安装 Git 后推送

```powershell
winget install --id Git.Git -e --accept-source-agreements --accept-package-agreements
cd C:\Users\hegua\Documents\paper\06-mvp
git init
git add .
git status   # 确认没有 .env/data/node_modules
git commit -m "GapDesk M4 local complete build"
git branch -M main
git remote add origin https://github.com/<用户名>/<仓库>.git
git push -u origin main
```

然后按路径 A 的 Step 3–5 设置 Pages/Release。

## 发布前检查

- [x] `git status` / 网页上传清单无 `.env`、`data/`、`node_modules/`、PDF、`*.db`、`*.log`
- [x] 仓库无激活码明文（`data/activation-codes.txt` 被忽略）
- [x] README 的 Pages 链接已替换为真实地址
- [x] Release ZIP 在干净 Windows 解压后可 `npm install`、`npm start`、打开 `/api/health`
- [x] 用户已对 P-02/P-03、60/3000 vs 100/500、retry 免费链作出书面决定
- [x] 不要把本说明中的“未发布”状态改成“已发布”，直到实际完成（v1.0.3 已实际发布后更新）
