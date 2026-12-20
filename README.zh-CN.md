# dsh-model-sync

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/stargazers)
[![GitHub forks](https://img.shields.io/github/forks/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/forks)
[![Last commit](https://img.shields.io/github/last-commit/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/commits)
[![Issues](https://img.shields.io/github/issues/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/issues)

[English](README.md) | **简体中文**

**自动把 `llm-pi-ai` 路由的模型表刷到和服务商一致，不用你手工维护。**

为什么需要它：`llm-pi-ai` 路由只认自己配置里写了什么模型表。手写的
`models` 表写下那天就是最新，之后新模型进不来、已下线模型删不掉。
这个插件从各家服务商的实时列表（或 models.dev 目录）重新同步这些表，
经宿主配置编辑器写回，下一个请求立刻用新表。无需重启，不用改表。

英文文档：[README.md](README.md)。

## 什么时候刷新

- **启动时** — 插件加载约 2 秒后。同步完成前旧表继续服务，启动从不
  等网络。
- **默认每 6 小时**（`intervalHours`），外加：
- **凭据变更** — 凭据引用更新后约 5 秒（防抖）再同步一轮。
- **失败重试** — 失败路由按 10、20、40、80、160、240 分钟退避重试（`retryMinutes` 可配，0 关闭）。没有自动来源的路由记为跳过，不算失败。

立即刷新：让 agent 调用 `model_sync` 工具（action=refresh）；或在插件页关开本插件。服务商覆盖在运行时从当前 DSH 目录推导，DSH 升级后不需要你跑任何命令。

写回走 `configEditor`（`editRow` / `insert` / `remove`）。Loader 按 volatile
更新热生效，下个请求就用新表。写入是原子的：失败整笔回滚，旧表继续用。

## 模型从哪来

每条路由按这个优先级：

1. **服务商实时列表** — 路由自己的端点，协议、base URL、凭据都能解析到时。
2. **models.dev** — 只用于没有 live 来源的路由，且不含 apiGroup，不驱动自定义行删除；有 live 来源的路由失败时绝不整表回退，保留旧表。
3. **你已配置的条目** — 拿不到可用列表时原样保留。

护栏（防一次坏响应毁掉整张表）：

- 只收聊天模型（embedding、图片、语音等类型过滤掉）。
- 空列表绝不改写路由；列表不足已配置条数 40% 视为残缺列表，拒绝。
- 合并结果和已配置表相等时，不写盘。
- 逐路由隔离：一家失败保留旧表、不挡其他家。同一路由连续失败只记首次。

## 新模型怎么入表

上游的新 id 在路由能推断出线缆协议时可直接入表：目录已知 id、单协议
路由、手写路由都可直接进。

多协议目录路由（比如 `opencode-go`）不同：`models` 条目没有 `api` 字段，
新 id 没法直接放进主表。这时插件按协议建独立 provider 行，id 形如
`model-sync-<provider>-<协议slug>`（例如 `model-sync-opencode-go-openai`）。
上游下线后自动删行；你手动删行，下轮同步重建。

一个例外：只有 models.dev 知道、又没有任何 `api` 信息的新 id 会跳过，
等 pi-ai 发版进内置目录再入表。

## HMR 嵌套坑（仅首次安装）

在 HMR 事务内安装插件时注册的定时器会继承事务上下文，定时器里的配置
写入会报 `HMR transactions cannot be nested`。插件用 HMR 服务自身的
store 以干净上下文运行写操作（`runOutsideTransaction`）加短重试，找
不到服务时直调回退。即便如此，首次安装那一轮启动同步仍可能要等回合
结束或下一轮间隔；重启后 apply 不在事务内，这个问题就没了。

## 凭据怎么处理

- 密钥只在宿主进程内经 `ctx.credentials.resolve(apiKeyEnv)` 解析，明文
  不落配置、不落日志、不落缓存文件。
- 路由命名了 `apiKeyEnv` 却解析不到，就跳过该路由实时拉取，绝不回落
  到其他环境键（与 `llm-pi-ai` 同策略）。
- 路由没命名时，才按目录 nativeAuth 名单加表内 envHints 逐个尝试。
- models.dev 用浏览器 UA（其 Cloudflare 层挡脚本 UA，实测事实）。服务商
  listing 用插件自有 UA；opencode 系额外带 `x-opencode-session` 头。

## 覆盖范围（据实分级）

pi-ai 目录共 44 个 provider：

- **28 个**按协议实时拉取 — 整条路由一个 listing 协议。
- **5 个**走手动清单端点：`opencode`、`opencode-go`、`openrouter`、
  `fireworks`、`vercel-ai-gateway`。
- **11 个**不支持实时拉取：纯 OAuth 订阅（`openai-codex`、
  `google-ai-ultra`）、账号过滤（`github-copilot`）、模板端点
  （Azure、Cloudflare）、非 listable 协议（Bedrock、Vertex、Mistral、
  Radius 等）。有 models.dev 镜像的仍可走目录源刷新；没有镜像的只跟
  随 DSH 发版。

DeepSeek 原生两条路由（`deepseek-official`、`deepseek-account`）本插件不
碰。那两条官方适配器自带列表跟随。

## 配置项

默认值都在 `cordis.patch.yml`。在 Plugins 页覆盖 `model-sync` 行，或在
自己的 profile patch 里按 id 覆盖整行 config：

| 字段 | 默认 | 含义 |
|---|---|---|
| `enabled` | `true` | 设为 `false` 关闭插件 |
| `intervalHours` | `6` | 刷新间隔（小时）；`0` = 仅启动同步 |
| `timeoutMs` | `15000` | 单请求超时 |
| `routes` | `[]` | 空 = 全部已配置 `llm-pi-ai` 路由 |
| `skipRoutes` | `[]` | 永不碰的路由键 |
| `customRows` | `true` | 多协议目录路由新模型走独立 provider 行 |
| `modelsDev` | `true` | 用 models.dev 作目录兜底来源 |
| `userAgent` | `dsh-model-sync/1.0 (+https://github.com/songoao25/dsh-model-sync)` | 实时 listing 请求的 User-Agent |

## 安装

要求 DSH `>=0.3.0-rc.2 <0.4`（`engines.dsh: ^0.3.0-rc.2`）。

在 DSH 的 Plugins 页添加这个 GitHub 地址：

```text
https://github.com/songoao25/dsh-model-sync
```

`lib/` 已提交仓库，GitHub 安装免构建。本地目录安装和其他细节见
[docs/INSTALL.md](docs/INSTALL.md)。

## 运行时文件与卸载

- `~/.dsh/dsh-model-sync/cache.json` — models.dev ETag、目录子集、逐路由
  摘要。权限 `0600`，目录 `0700`，不含任何密钥。
- `~/.dsh/dsh-model-sync/plugin.log` — 追加式日志镜像。

卸载：在 Plugins 页移除 bundle。注意：插件建的自定义行（`model-sync-*`）
会留在你的 profile patch 里，仍可独立工作；想清干净可手动删这些行。

## 验证状态

- 作者本机 DSH 0.3.0-rc.2 真实环境跑通：`opencode-go` 启动同步（主表
  刷新 + Fast 自定义行激活）。
- 单元测试覆盖解析、合并与策略。

## 更多文档

- [docs/DESIGN.md](docs/DESIGN.md) — 详细设计
- [docs/INSTALL.md](docs/INSTALL.md) — 安装与配置
- [CONTRIBUTING.md](CONTRIBUTING.md) — 构建与数据再生
- [SECURITY.md](SECURITY.md) — 密钥处理与漏洞报告
- English: [README.md](README.md)

License：MITNC-1.0 (MIT + No Claude)。

## 许可证

本项目及作者个人全部开源项目均采用 [MITNC-1.0（MIT + No Claude）](LICENSE) 许可证。
