**它做什么**

- 自动把已配置的每个 `llm-pi-ai` 路由模型列表和服务商对齐：启动时、每 6 小时、失败后退避重试
- 新模型、改名、下线后下个请求就生效，不用重启；刷新失败时保留旧列表
- 多协议路由（如 OpenCode Go）按协议自动拆分组，Muse Ember 1.1 付费版、DeepSeek V4.1 Flash Fast 会自动出现
- 模型改名且上游 canonical 对得上时，默认模型和子 agent 白名单会自动迁移

**覆盖范围**：44 个服务商里 33 个走实时列表自动更新、6 个走 models.dev 目录、5 个订阅/OAuth 专有目录跟随 DSH 发版。完整矩阵见仓库文档。

随时手动刷新：让 agent 调用 `model_sync`（action=refresh）。不需要你跑任何命令。

**可选配置**（在 `model-sync` 行上改）：`enabled`、`intervalHours`（6）、`timeoutMs`（15000）、`retryMinutes`（10）、`routes`、`skipRoutes`、`customRows`、`modelsDev`、`userAgent`。

日志与缓存：`~/.dsh/dsh-model-sync/`（`plugin.log`、`cache.json`）。你的 API 密钥只留在 DSH 凭据库里，插件只在宿主内解析、从不写出明文。

安装与原理：[安装指南](https://github.com/songoao25/dsh-model-sync/blob/main/docs/INSTALL.md) · [设计](https://github.com/songoao25/dsh-model-sync/blob/main/docs/DESIGN.md) · [服务商覆盖矩阵](https://github.com/songoao25/dsh-model-sync/blob/main/docs/PROVIDER-COVERAGE.md)
