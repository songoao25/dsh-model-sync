# @songoao25/dsh-model-sync

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/stargazers)
[![GitHub forks](https://img.shields.io/github/forks/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/forks)
[![Last commit](https://img.shields.io/github/last-commit/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/commits)
[![Issues](https://img.shields.io/github/issues/songoao25/dsh-model-sync)](https://github.com/songoao25/dsh-model-sync/issues)

[English](README.md) | **简体中文**

**自动把 `llm-pi-ai` 路由的模型表刷到和服务商一致，不用你手工维护；并在 DSH 客户端提供一张精简的状态/更新卡片。**

为什么需要它：`llm-pi-ai` 路由只认自己配置里写了什么模型表。手写的 `models` 表写下那天就是最新，之后新模型进不来、已下线模型删不掉。这个插件从各家服务商的实时列表（或 models.dev 目录）重新同步这些表，经宿主配置编辑器写回，下一个请求立刻用新表。无需重启，不用改表。

English: [README.md](README.md)。

## 什么时候刷新

- **启动时** — 插件加载约 2 秒后。同步完成前旧表继续服务，启动从不等网络。
- **默认每 6 小时**（`intervalHours`），外加：
- **凭据变更** — 凭据引用更新后约 5 秒（防抖）再同步一轮。
- **失败重试** — 失败路由按 10、20、40、80、160、240 分钟退避重试（`retryMinutes` 可配，0 关闭）。没有自动来源的路由记为跳过，不算失败。

立即刷新：在插件设置卡点 **立即刷新**、让 agent 调用 `model_sync` 工具（action=refresh），或在插件页关开本插件。可配置服务商目录和目录 id 在运行时从当前 DSH 读取，普通 DSH 升级不需要你跑任何命令；pi-ai 若新增了内置表之外的服务商，会等插件更新内置表后再同步（路由自己写了 `api` 和 `baseURL` 的仍可实时拉取）。

写回走 `configEditor`（`editRow` / `insert` / `remove`）。Loader 按 volatile 更新热生效，下个请求就用新表。写入是原子的：失败整笔回滚，旧表继续用。完整覆盖矩阵见 [docs/PROVIDER-COVERAGE.md](docs/PROVIDER-COVERAGE.md)（44 个 pi-ai provider）。插件只同步 profile 里配置过的路由；纯订阅/OAuth 目录（openai-codex、github-copilot 等）按设计跟随 DSH 发版。

## 设置卡片：同步状态、立即刷新与更新

包内带一个精简的 DSH 客户端卡片（`dsh.client`，注册在 `plugins.bundle.config` slot，key 为 `@songoao25/dsh-model-sync`），显示在插件 bundle 配置页：

- **同步状态** — 上次同步时间、路由数量（刷新/跳过/失败）、最多 5 条路由错误摘要，以及 **立即刷新** 按钮（走与 `model_sync` 工具相同的同步逻辑）。
- **当前参数（只读）** — 刷新间隔、超时、重试、路由过滤、`customRows`、`modelsDev`。同步参数仍来自 profile YAML 的 `model-sync` 行；这个页面不编辑、不回写配置，也不是模型浏览器。
- **版本与更新** — 运行中/磁盘/最新版本、上次更新失败或待重启提示、更新来源、检查状态，以及手动的 **检查更新**、**安装更新** 和来源/自动方式切换。

### 自动更新怎么选引擎

策略与 update-kit v0.4.0 的推荐一致（详见 [docs/UPDATE-KIT.md](docs/UPDATE-KIT.md)）：

1. **宿主可管理的 registry 安装**（DSH 0.2.2-rc.1+，有 `pluginManager`）：本插件调度器调用 DSH 官方的 `listVersions` + `updateBundle`。依赖、profile `package.json`、lockfile、兼容性校验和失败恢复都由 DSH 负责。**这是默认自动路径。**
2. **宿主无法管理的安装**（没有宿主更新 API 的旧 DSH、GitHub 分支安装等）：回退到随包附带的 update-kit 自更新引擎，只替换插件包目录内文件。它的 **install-owner 闸门** 在 profile spec 被包管理器钉死时拒绝写盘（`github:`、`git+`、`link:`、精确版本、`beta` 之类 dist-tag）；范围 spec、`latest` 和没有声明清单的副本才允许自更新。更新记录写入 `update-log.jsonl`，卡片上可见。
3. **仅官方手动**（只有宿主能管理当前安装时才可选）：把更新来源切到官方手动后，本插件调度器不再自动检查/安装；可在卡片里手动检查/安装，或到 DSH Plugins 页更新。切回自动会很快重排一次检查。
4. `link:` / `file:` 等其他安装形态不会被自动改写。

**pnpm 还原风险的实测（2026-12-26）**：在 registry 安装、profile 依赖钉在 `1.46.0` 的环境里，旧式原地自更新把 `1.47.0` 写进 `node_modules`，但 profile 依赖和 `pnpm-lock.yaml` 仍是 `1.46.0`；随后执行 `dsh plugin --profile web add dsh-gitgit@0.2.3` 触发 pnpm，**插件文件被静默还原回 `1.46.0`**，而 update state/log 仍声称 `1.47.0`。所以 registry 安装默认改由 DSH 官方桥落盘。GitHub 分支/Git spec 同样受 pnpm 重算影响（registry 精确 pin 已实测；分支安装请在目标 profile 验证后再开启自更新）；install-owner 闸门对所有钉死 spec 一律跳过。

**npm 首次发布说明**：`@songoao25/dsh-model-sync` 是全新的 scoped 包，撰写时 npm 上为 404。OIDC 可信发布不能创建全新包，所以首个版本需要 `@songoao25` 账号所有者手动发布一次，并在 npmjs.com 配置 Trusted Publisher，之后 tag 才能自动发布。工作流在包不存在时会提前失败并打印步骤，不会伪造成功。完整步骤与命令见 [docs/RELEASE.md](docs/RELEASE.md)。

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

上游的新 id 在路由能推断出线缆协议时可直接入表：目录已知 id、单协议路由、手写路由都可直接进。

多协议目录路由（比如 `opencode-go`）不同：`models` 条目没有 `api` 字段，新 id 没法直接放进主表。这时插件按协议建独立 provider 行，id 形如 `model-sync-<provider>-<协议slug>`（例如 `model-sync-opencode-go-openai`）。上游下线后自动删行；你手动删行，下轮同步重建。

一个例外：只有 models.dev 知道、又没有任何 `api` 信息的新 id 会跳过，等 pi-ai 发版进内置目录再入表。

## HMR 嵌套坑（仅首次安装）

在 HMR 事务内安装插件时注册的定时器会继承事务上下文，定时器里的配置写入会报 `HMR transactions cannot be nested`。插件用 HMR 服务自身的 store 以干净上下文运行写操作（`runOutsideTransaction`）加短重试，找不到服务时直调回退。即便如此，首次安装那一轮启动同步仍可能要等回合结束或下一轮间隔；重启后 apply 不在事务内，这个问题就没了。

## 凭据怎么处理

- 密钥只在宿主进程内经 `ctx.credentials.resolve(apiKeyEnv)` 解析，明文不落配置、不落日志、不落缓存文件。
- 路由命名了 `apiKeyEnv` 却解析不到，就跳过该路由实时拉取，绝不回落到其他环境键（与 `llm-pi-ai` 同策略）。
- 路由没命名时，才按目录 nativeAuth 名单加表内 envHints 逐个尝试。
- models.dev 用浏览器 UA（其 Cloudflare 层挡脚本 UA，实测事实）。服务商 listing 用插件自有 UA；opencode 系额外带 `x-opencode-session` 头。

## 覆盖范围（据实分级）

pi-ai 目录共 44 个 provider：

- **28 个**按协议实时拉取 — 整条路由一个 listing 协议。
- **5 个**走手动清单端点：`opencode`、`opencode-go`、`openrouter`、`fireworks`、`vercel-ai-gateway`。
- **11 个**不支持实时拉取：纯 OAuth 订阅（`openai-codex`、`google-ai-ultra`）、账号过滤（`github-copilot`）、模板端点（Azure、Cloudflare）、非 listable 协议（Bedrock、Vertex、Mistral、Radius 等）。有 models.dev 镜像的仍可走目录源刷新；没有镜像的只跟随 DSH 发版。

DeepSeek 原生两条路由（`deepseek-official`、`deepseek-account`）本插件不碰。那两条官方适配器自带列表跟随。

## 配置项

默认值都在 `cordis.patch.yml`。在 Plugins 页覆盖 `model-sync` 行，或在 profile patch 里按 id 覆盖整行 config：

| 字段 | 默认 | 含义 |
|---|---|---|
| `enabled` | `true` | 设为 `false` 关闭插件（客户端卡片接口也会停用） |
| `intervalHours` | `6` | 刷新间隔（小时）；`0` = 仅启动同步 |
| `timeoutMs` | `15000` | 单请求超时 |
| `retryMinutes` | `10` | 失败路由首次重试延迟（指数退避；0 关闭） |
| `routes` | `[]` | 空 = 全部已配置 `llm-pi-ai` 路由 |
| `skipRoutes` | `[]` | 永不碰的路由键 |
| `customRows` | `true` | 多协议目录路由新模型走独立 provider 行 |
| `modelsDev` | `true` | 用 models.dev 作目录兜底来源 |
| `userAgent` | `dsh-model-sync/1.0 (+https://github.com/songoao25/dsh-model-sync)` | 实时 listing 请求的 User-Agent |

更新来源与自动/手动方式保存在插件数据目录的 `update-state.json`，由卡片或 RPC 控制，不放在 YAML。更新调优环境变量：`DSH_MODEL_SYNC_UPDATE_DELAY_MS`（首次延迟，默认 30 秒 + 0–5 秒抖动）、`DSH_MODEL_SYNC_UPDATE_INTERVAL_MS`（默认 6 小时 + 0–5 分钟抖动；`0` 关闭周期检查）、`DSH_MODEL_SYNC_SELF_UPDATE=off`（关闭整个更新控制器）。

## 安装

要求 DSH `>=0.4.0-rc.2 <0.5`（`engines.dsh: ^0.4.0-rc.2`）以及 Node `>=22.13.0`（随包的 update-kit 声明同一底线）。不再支持 DSH 0.3.x：0.4 把 timer 服务移到 `std:timer`，路由鉴权也改由 WebServer 统一处理。

从 npm 安装（需完成首次发布，见 [docs/RELEASE.md](docs/RELEASE.md)）：

```sh
dsh plugin --profile desktop add @songoao25/dsh-model-sync@latest
```

也可以在 DSH Plugins 页添加 scoped 包名 `@songoao25/dsh-model-sync`，或添加这个 GitHub 地址：

```text
https://github.com/songoao25/dsh-model-sync
```

`lib/` 已提交仓库，GitHub 安装免构建。本地目录安装与卡片说明见 [docs/INSTALL.md](docs/INSTALL.md)。

### 从旧的非 scoped 安装迁移

- npm 上的 `dsh-model-sync@0.1.6` 属于另一位维护者，不要装错；本项目发布为 `@songoao25/dsh-model-sync`。
- 之前从本仓库安装时用的是非 scoped 包名 `dsh-model-sync`。请先在 Plugins 页移除旧 bundle，再添加 `@songoao25/dsh-model-sync`（npm 发布后或 GitHub 地址）。保留两份会让同一个 `model-sync` 行互相竞争。
- 改名后保持稳定的部分：工具名 `model_sync`、插件行 id `model-sync`、自定义行 id `model-sync-*`、数据目录 `~/.dsh/dsh-model-sync`（非 desktop profile 为 `~/.dsh/dsh-model-sync-<profile>`）、缓存/日志格式。按行 id `model-sync` 写的 profile patch 覆盖继续生效；如果覆盖里引用过旧包名，请复查。

## 运行时文件与卸载

- `~/.dsh/dsh-model-sync/cache.json` — models.dev ETag、目录子集、逐路由摘要。权限 `0600`，目录 `0700`，不含任何密钥。
- `~/.dsh/dsh-model-sync/plugin.log` — 追加式日志镜像。
- `~/.dsh/dsh-model-sync/update-state.json`、`update-log.jsonl`、`update-backup/<version>/`、`update.lock`、`update-journal.json` — 随包 update-kit 使用的更新偏好、审计日志、回滚备份、跨进程锁和崩溃 journal。备份里只有插件自己旧版的包文件（不含凭据）。
- 非 desktop profile 的以上文件都在 `~/.dsh/dsh-model-sync-<profile>/`（包括更新状态）。

卸载：在 Plugins 页移除 bundle。注意：插件建的自定义行（`model-sync-*`）会留在你的 profile patch 里，仍可独立工作；想清干净可手动删这些行。数据目录不会自动删除；确认不需要日志/缓存/更新状态后可手动移除。

## 验证状态

- 作者本机 DSH 0.4.0-rc.2 桌面 profile 真实环境跑通：新的 `engines.dsh` 下插件正常加载，启动同步把 `opencode-go` 刷到 29 个模型（+2，3 个新 id 走自定义行），`model_sync` 工具能返回状态，卡片 RPC 路由在未登录请求下返回 401。
- 单元测试覆盖解析、合并、同步策略、状态摘要、宿主 RPC/配置读取、更新路由/install-owner 闸门/调度器，以及客户端卡片注册。`npm test` 当前共 186 个测试。
- 本次未验证：客户端卡片在 DSH 桌面/Go 界面的实际渲染（只核对了 0.4 的 slot 契约与打包产物）、针对 scoped 包的真实宿主 `updateBundle` 更新（当前 profile 是 GitHub/link 安装，官方桥不管理这类来源）、以及首次 npm 发布（包是新的，见 [docs/RELEASE.md](docs/RELEASE.md)）。更新路由用桩宿主管理器和桩 registry/自更新器测试。

## 更多文档

- [docs/DESIGN.md](docs/DESIGN.md) — 详细设计
- [docs/INSTALL.md](docs/INSTALL.md) — 安装、迁移与卡片说明
- [docs/UPDATE-KIT.md](docs/UPDATE-KIT.md) — 更新引擎、install-owner 闸门、实测 pnpm 风险、环境变量/状态文件
- [docs/RELEASE.md](docs/RELEASE.md) — release-please、npm 可信发布与首次发布引导
- [docs/DETAIL.md](docs/DETAIL.md) / [docs/DETAIL.zh.md](docs/DETAIL.zh.md) — 插件页摘要
- [CONTRIBUTING.md](CONTRIBUTING.md) — 构建与数据再生
- [SECURITY.md](SECURITY.md) — 密钥处理与漏洞报告
- English: [README.md](README.md)

## 社区贡献与致谢

<!-- COMMUNITY-CREDITS:START -->

感谢每一位通过代码、报告、测试、建议和有价值的问题帮助项目的人。未直接合并的 PR 也可以获得如实致谢；这不是 Git 提交作者统计。

目前尚无核实的外部贡献记录。欢迎通过 Issue 或 PR 分享你的发现。

[贡献依据与记录](CONTRIBUTORS.md) · [贡献指南](CONTRIBUTING.md)

<!-- COMMUNITY-CREDITS:END -->

## 许可证

采用 [MITNC-1.0](LICENSE)（MIT + No Claude）许可：除 Anthropic, PBC 及其关联方外，任何人均可按 MIT 式条款使用。
