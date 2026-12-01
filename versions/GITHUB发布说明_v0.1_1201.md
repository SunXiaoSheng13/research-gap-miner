# GitHub 发布说明（本地已准备，尚未实际发布）

当前机器没有 `git`、`gh` 或 `GITHUB_TOKEN`，因此本次没有创建仓库、没有 push、没有 Pages 链接。以下是可直接执行的两条路径。发布前请确认用户已书面接受 P-02/P-03，且不要把 `.env`、`data/`、激活码、PDF、数据库或日志提交。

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

- [ ] `git status` / 网页上传清单无 `.env`、`data/`、`node_modules/`、PDF、`*.db`、`*.log`
- [ ] 仓库无激活码明文（`data/activation-codes.txt` 被忽略）
- [ ] README 的 Pages 链接已替换为真实地址
- [ ] Release ZIP 在干净 Windows 解压后可 `npm install`、`npm start`、打开 `/api/health`
- [ ] 用户已对 P-02/P-03、60/3000 vs 100/500、retry 免费链作出书面决定
- [ ] 不要把本说明中的“未发布”状态改成“已发布”，直到实际完成
