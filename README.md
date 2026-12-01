# Mini Program Factory

用于 Codex 的微信原生小程序 Skill。公开启动版包含资源选型规则、可复跑的检查器和一个无网络 startup 脚手架。

1. 将仓库放到任意可读目录，在仓库工作区打开 Codex。
2. 调用 `$mini-program-factory`，给出一个已存在的空目标目录。
3. 按 [上手教程](docs/使用教程.md) 运行预检和初始化。

示例提示词

> 使用 $mini-program-factory，在我指定的空目录生成原生微信小程序的无网络 startup。先检查 Factory 和目标路径，再记录生成结果和验证边界。

运行环境为 Node.js 22 或 24、npm 和 Python 3.10 或更新版本。通过 `npm run verify` 运行静态检查、目录校验、Skill 清单可读性检查和初始化冒烟。微信开发者工具可用于进一步导入验证。

[主 Skill](SKILL.md) · [资源目录](RESOURCE_CATALOG.json) · [启动验证](docs/startup-verification.md) · [MIT 许可证](LICENSE)
