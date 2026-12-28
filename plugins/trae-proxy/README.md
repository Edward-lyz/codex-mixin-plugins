# Trae Proxy — Codex Mixin 插件

把 Trae 国内版 / SOLO 国内版额度接入 [Codex Mixin](https://github.com/Edward-lyz/codex-mixin)，
在 Mixin 里和其它服务商一起统一选模型、看用量。非官方插件，与字节跳动/Trae 无关。

## 功能

- 浏览器登录（OAuth + PKCE，本地 127.0.0.1 回调），会话由 Mixin 加密托管
- 模型发现（自动过滤内部/已下线/死模型）
- 对话转发：OpenAI Chat 格式 ↔ Trae 官方 IDE 同款 `create_agent_task`，流式 SSE、工具调用、思考内容
- 额度查询、每日签到（手动 + 网关自动签到）
- token 自动续期（宿主 `auth.refresh`）

## 安装

从市场安装：在桌面端插件页找到 **Trae Proxy**，预览权限后确认；或先运行
`codex-mixin plugin plan trae-proxy --json` 核对来源、权限和计划摘要，再按摘要安装。

手动安装（Mac）：

1. 解压本包，得到 `trae-proxy` 文件夹（放在任意位置，如 `~/trae-proxy`）。
2. 打开 Mixin 桌面版 → **插件 → 从来源安装**，粘贴 `trae-proxy` 文件夹的绝对路径。
3. 授权页勾选推荐权限（浏览器登录、续期、签到、凭据、上游来源），确认安装。
4. 在插件设置里选版本：`Trae CN` 或 `Trae SOLO CN`（与你账号实际使用的客户端一致，登录前选好）。
5. 点 **Browser Sign-in**，在打开的浏览器页面登录 Trae 账号；看到「登录完成」后回到 Mixin，
   模型会自动同步。之后在 Agent 里就能选 Trae 的模型。

命令行安装（可选）：

```sh
codex-mixin --no-tui plugin install ~/trae-proxy \
  --grant provider.http@1 --grant provider.fetch@1 \
  --grant auth.browser@1 --grant auth.refresh@1 --grant auth.checkin@1 \
  --grant ui.view@1 --grant ui.action@1 \
  --grant-origin https://trae-api-cn.mchost.guru \
  --grant-auth-origin https://www.trae.cn \
  --grant-credential 'provider.fetch:session_{variant}' \
  --grant-credential 'provider.list_models:session_{variant}' \
  --grant-credential 'provider.fetch_quota:session_{variant}' \
  --grant-credential 'auth.complete:session_{variant}' \
  --grant-credential 'auth.refresh:session_{variant}' \
  --grant-credential 'auth.checkin:session_{variant}' \
  --grant-credential 'action.run/daily_checkin:session_{variant}' \
  --grant-credential 'action.run/test_auth:session_{variant}' \
  --grant-credential 'action.run/refresh_quota:session_{variant}' --json
```

## 已知限制

- 只支持国内版 / SOLO 国内版；国际版（trae.ai）协议不同，未实现。
- 签到走普通续期 token，个别账号可能被上游以 9074 拒绝（设备绑定校验）；
  遇到时在 Trae 官方客户端手动签到即可，不影响对话。
- 额度接口字段随上游变化，查询失败时显示不可用，不影响对话。
- 多模态（图片）内容透传，未实测。

## 风险提示

- 这是非官方反代：Trae 用户协议禁止第三方工具/自动化接入，官方有权限流或封号。
  社区实测自己单号低频使用多为限流（429），但不保证。
- **请用小号登录**。Trae CN 账号已与豆包/飞书账号合并，主号被封可能连带影响。
- 不要多账号轮换、拼车分发或出售额度，那是封号高风险行为。
- 插件以当前系统用户权限运行（Mixin Node 插件的通用模型），只安装你信任的来源。
  本插件出网域名仅 Trae 官方：`api5-normal.mchost.guru`、`trae-api-cn.mchost.guru`、
  `api.trae.cn`、`api.trae.com.cn`、`www.trae.cn`。

## 安全防护（v0.2.1）

发往 Trae 的请求会经过 `safety.mjs` 清洗，Trae 侧「消耗明细」中的任务标题不再暴露本机环境上下文：

- 剥离 `<environment_context>`、`<system-reminder>`、`<availability_info>`、`<collaboration_tools>` 等宿主注入块。
- 自动脱敏本机家目录路径（`/Users/...`、`C:\Users\...`）、私钥、常见 API key / OAuth token / `cmc1_` 客户端密钥（含工具调用参数）。
- 系统提示词上限 2400 字符、单条消息 12000 字符、整段对话 32000 字符、加密前载荷上限 512 KB，避免长上下文反复计费。
- 业务拒绝（如 4011、1005）不再换盐重试，仅保留网络层域名回退；本地最小请求间隔 1200 ms、每小时上限 120 次。
- 每次请求在 `~/.codex-mixin/native-plugins/data/trae-proxy/audit.jsonl` 留一条脱敏审计（时间、模型、字符数、清洗统计、状态、耗时），不含正文，便于核对积分消耗。

可通过环境变量调整阈值：`TRAE_SYSTEM_CHARS`、`TRAE_SEGMENT_CHARS`、`TRAE_PROMPT_CHARS`、`TRAE_MAX_PLAIN_BYTES`、`TRAE_MIN_INTERVAL_MS`、`TRAE_MAX_REQ_PER_HOUR`。

## 维护

Trae 接口是未公开协议，上游改版可能导致登录/模型/对话失效，需要跟随社区
参考实现更新 `trae.mjs` 中的端点、版本号与请求头。

协议要点（端点、请求头、载荷形状）参考开源项目
[wangzheuser/cpa-multi-plugins](https://github.com/wangzheuser/cpa-multi-plugins)
的 Trae 插件静态阅读后独立重写，未复制其代码。`mixin-sdk.mjs` 为
[codex-mixin-plugins](https://github.com/Edward-lyz/codex-mixin-plugins) 官方 SDK 原样分发。

## v0.1.1 (2026-12-28)
- Fix auth-code exchange endpoint: `/trae/api/v3/oauth/ExchangeToken` (device-bound) instead of the refresh-only `/cloudide/...` path.
- Call GetLoginGuidance before building the authorization URL; state = login_trace_id.
- Surface upstream business error code/message in the UI instead of generic `unavailable`; short-circuit on business rejection.
- Parse callback `userInfo` identity and URL-encoded `authCodeInfo`.

## v0.2.0 (2026-12-28)
- Switch `provider.fetch` from the blocked `llm_utils_chat` to the official IDE's `create_agent_task` channel (`https://api5-normal.mchost.guru`, with fallback to `https://trae-api-cn.mchost.guru`), AES-256-GCM sealed payload, streaming text/reasoning/tool calls translated back to OpenAI chat SSE.
- Requires extra upstream grant `--grant-origin https://api5-normal.mchost.guru` when (re)installing.
- Inline image data URLs are not uploaded in this version; they are replaced with a placeholder in the flattened prompt.

## v0.2.1 (2026-12-28)
- Add `safety.mjs`: scrub Codex `<environment_context>` / `<system-reminder>` blocks, redact local home paths and tokens/private keys (including tool arguments), cap system/history/payload sizes.
- Remove the 4011 re-salt retry to avoid duplicate billing; add local pacing (1.2s / 120 req/h) and a redacted audit log at `~/.codex-mixin/native-plugins/data/trae-proxy/audit.jsonl`.
- Align device fingerprint headers with macOS instead of spoofing Windows.

## v0.2.2 (2026-12-28)
- Tighten default budgets: system prompt 1800 chars, conversation 24000 chars; cap tools at 16 with schema/description truncation to stop Codex's injected MCP tool list from inflating every request.
- Record per-request raw message sizes (system/user/assistant/tool) and upstream token usage in the audit log for accurate credit reconciliation.
- Note: the `create_agent_task` channel carries a fixed ~5000-token agent template base (`render_context.variables` + 16 tool slots) that the upstream validates strictly — this cannot be trimmed and is the reason a one-line question still costs a noticeable amount of credits.
