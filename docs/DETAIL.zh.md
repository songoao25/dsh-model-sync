**它做什么**

- 自动把已配置的每个 `llm-pi-ai` 路由模型列表和服务商对齐：启动时、每 6 小时、失败后退避重试
- 新模型、改名、下线后下个请求就生效，不用重启；刷新失败时保留旧列表
- 多协议路由（如 OpenCode Go）按协议自动拆分组，Muse Ember 1.1 付费版、DeepSeek V4.1 Flash Fast 会自动出现
- 模型改名且上游 canonical 对得上时，默认模型和子 agent 白名单会自动迁移
- 在 DSH 插件 bundle 页提供精简配置卡片：同步状态（上次同步、成功/跳过/失败路由数与错误摘要）、**立即刷新**、当前 YAML 参数只读展示，以及版本/更新状态、更新来源、自动/仅检查模式、**检查更新** 与 **安装更新** 按钮

**更新方式**：宿主可管理的 registry 安装走 DSH 官方 `updateBundle`（由本插件定时调度，profile/lockfile 保持一致）；宿主无法管理的安装回退到随包自更新引擎，并受 install-owner 闸门约束（被钉死的 `github:`/`git+`/`link:`/精确版本/dist-tag 来源会跳过）。宿主可管理时可选「仅官方手动」。同步参数仍在 profile YAML 中，卡片对它们只读。

**包名**：`@songoao25/dsh-model-sync`（npm，首次发布引导见 docs/RELEASE.md）或 [GitHub](https://github.com/songoao25/dsh-model-sync)。

**覆盖范围**：44 个服务商里 33 个走实时列表自动更新、6 个走 models.dev 目录、5 个订阅/OAuth 专有目录跟随 DSH 发版。完整矩阵见仓库文档。

随时手动刷新：点插件卡片的 **立即刷新**，或让 agent 调用 `model_sync`（action=refresh）。

**可选配置**（在 `model-sync` 行上改）：`enabled`、`intervalHours`（6）、`timeoutMs`（15000）、`retryMinutes`（10）、`routes`、`skipRoutes`、`customRows`、`modelsDev`、`userAgent`。

日志、缓存与更新状态：`~/.dsh/dsh-model-sync/`（`plugin.log`、`cache.json`、`update-state.json`、`update-log.jsonl`、`update-backup/`）。更新备份只包含本插件旧版包文件。你的 API 密钥只留在 DSH 凭据库里，插件只在宿主内解析、从不写出明文。

安装与原理：[安装指南](https://github.com/songoao25/dsh-model-sync/blob/main/docs/INSTALL.md) · [更新套件](https://github.com/songoao25/dsh-model-sync/blob/main/docs/UPDATE-KIT.md) · [发布流程](https://github.com/songoao25/dsh-model-sync/blob/main/docs/RELEASE.md) · [设计](https://github.com/songoao25/dsh-model-sync/blob/main/docs/DESIGN.md)
