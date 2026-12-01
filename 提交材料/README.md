# 课程/毕业论文提交材料包

| 项目 | 内容 |
| --- | --- |
| 生成时间 | 2026-12-01 22:50 |
| 产品 | GapDesk · 选题工作台 |
| 当前交付 | v1.0.3（GitHub Release） |
| 验收 | A1–A34 **34 PASS / 0 FAIL / 0 BLOCKED**（用户终裁；A31 为 8GB Job Object 模拟替代证据，非整机 8GB 实测） |
| 提交包用途 | 按课程要求整理 01–06、过程证据与公网链接；内容与 GitHub `main`/Release 对齐 |

## 目录

```text
提交材料/
├── README.md
├── 01-需求确认清单.md
├── 02-产品形态说明书.md                 # v0.2，已确认状态
├── 03-竞品分析报告.md
├── 04-PRD（含所有版本）.md              # 当前 v0.6 + 历史 v0.1–v0.5
├── 05-原型/
│   ├── README.md
│   ├── 05-prototype.html
│   ├── 05-prototype-server.js
│   ├── package.json
│   ├── package-lock.json
│   └── 05-试用脚本.md
├── 06-MVP/
│   ├── GITHUB链接.md                   # 仓库/Pages/Release/校验和/远程访问边界
│   ├── README.md                       # 产品安装、功能、限制
│   ├── 测试报告.md                     # A1–A34 验收报告 v1.7
│   ├── 演示脚本.md                     # 10 分钟最终演示
│   └── LICENSE
└── 过程证据/
    ├── README.md
    ├── 关键对话记录.md                 # 关键决策摘录
    ├── dialog-完整台账.md              # 完整决策台账
    └── CHANGELOG-版本记录.md           # 版本对照与变更记录
```

## 完整性检查（对照提交清单）

| 要求 | 状态 | 说明 |
| --- | --- | --- |
| 01-需求确认清单.md | 已提供 | v0.2，需求基线 |
| 02-产品形态说明书.md | 已提供并更新 | v0.2；状态由“待确认”改为“已确认”，补充最终交付状态 |
| 03-竞品分析报告.md | 已提供 | v0.2，用户已确认 |
| 04-PRD（含所有版本）.md | 已补齐 | 331 KB；当前 v0.6 + 历史 v0.1–v0.5 |
| 05-原型/（html 文件包） | 已补齐 | HTML + 本地解析服务 + 依赖 + 试用脚本 + 启动说明；已 smoke |
| 06-MVP/（公网链接 + README + 测试报告） | 已补齐 | 链接/README/测试报告/演示脚本/License；产品代码在 GitHub 仓库，不重复拷贝 |
| 过程证据/（关键对话记录） | 已补齐 | 关键摘录 + 完整台账 + 版本记录 |

## 额外补充的材料

- `06-MVP/演示脚本.md`：DoD 要求的最终演示脚本；10 分钟，含兜底方案。
- `06-MVP/GITHUB链接.md`：公网入口、Release 校验和、远程访问边界。
- `06-MVP/LICENSE`：MIT 许可证副本，便于单独提交 06 目录。
- `过程证据/CHANGELOG-版本记录.md`：版本快照与回滚依据。

## 重要说明：公网能访问到什么

- GitHub 仓库、Pages、Release 均可通过公网链接访问。
- **Pages 是纯静态样例演示，不读取 PDF、不调用真实 LLM**；完整产品必须在本地解压 Release、配置自己的 `.env` 后运行。
- 激活码只在本地 `data/activation-codes.txt` 生成，提交包与仓库均不含明文。
- 当前仓库最新主分支与 Release 以 `06-MVP/GITHUB链接.md` 给出的链接为准。

## 快速验收入口

1. 打开 `06-MVP/GITHUB链接.md`，访问 Pages 看静态演示，或下载 v1.0.3 Release。
2. 按 `06-MVP/README.md` 安装、配置 `.env`、启动 `http://localhost:3001/app`。
3. 按 `06-MVP/演示脚本.md` 走 10 分钟主流程。
4. 对照 `06-MVP/测试报告.md` 查看 A1–A34 证据与限制。
