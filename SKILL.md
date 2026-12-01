---
name: mini-program-factory
description: 使用可移植的 Mini Program Factory 初始化微信原生小程序的无网络 startup，并核对资源选型和交付证据。适用于新项目最小启动和 startup 工程验证。
---

# Mini Program Factory

Factory 根目录是本文件所在目录。用户指定的目标小程序在单独目录中，生成与报告都写向目标目录。先确认两个目录，并将部署、账户和真实服务操作交给用户单独决策。

1. 读取 [Skill 清单](research/SKILL_INVENTORY.md) 和 [任务映射](research/SKILL_USAGE_MAP.md)，按 [上手教程](docs/使用教程.md) 运行 preflight。显式 Factory 路径有误时先报告路径问题。
2. 区分全新空目录的最小启动与已有项目的审查。公开启动版只登记 `page-template:startup`。按需查询 [资源目录](RESOURCE_CATALOG.json) 并运行 `node engineering/scripts/check-resource-catalog.js --json`。依据派生资格、验证等级和阻塞原因判断用途；A 阶段只支持本地演示。
3. 对空目标运行教程中的中央初始化命令。已有项目先核对现有结构与改动范围。第三方 Skill 只有在路径、来源、所需工具与许可有可核验证据时才登记为可用；安装另需用户明确同意。
4. 用 `npm run verify` 验证 Factory。检查目标目录的 `app.json` 和 startup 文件，明确 Node 冒烟、开发者工具和真机证据各自的范围。使用 [记录模板](template/docs/SKILL_USAGE_REPORT.md) 在目标项目记录实际执行、依据和限制。

[选型细节](skill/miniprogram-factory/references/registry-usage.md) · [流程](skill/miniprogram-factory/references/workflow.md) · [示例](skill/miniprogram-factory/references/scenarios.md)
