# Trae Proxy — Codex Mixin 插件

把 Trae 国内版 / SOLO 国内版额度接入 [Codex Mixin](https://github.com/Edward-lyz/codex-mixin)，
在 Mixin 里和其它服务商一起统一选模型、看用量。非官方插件，与字节跳动/Trae 无关。

## 功能

- 浏览器登录（本地 127.0.0.1 回调，优先使用回调携带的 userJwt），会话由 Mixin 加密托管；
  登录后尝试设备绑定续期（proof 签名），失败不阻断登录
- 模型发现（batch 一次问全部 function，失败回落逐个查询；自动过滤内部/已下线/死模型，
  并按模型路由 function / `__dev` model_name / max_tokens 上限）
- 对话转发：OpenAI Chat / Responses 格式 → Trae v5 密封通道（`api5-normal.mchost.guru`
  `/api/agent/v5/generate`，AES-256-GCM 信封），流式 SSE、工具调用（ToolSearch →
  DeferExecuteTool 桥）、思考内容；v5 端点 404 时回落 v3 `llm_utils_chat`
- 额度查询、每日签到（手动 + 网关自动签到）
- token 自动续期（宿主 `auth.refresh`）

## 安装（Mac）

1. 解压本包，得到 `trae-proxy` 文件夹（放在任意位置，如 `~/trae-proxy`）。
2. 打开 Mixin 桌面版 → **插件 → 从来源安装**，粘贴 `trae-proxy` 文件夹的绝对路径。
3. 授权页勾选推荐权限（浏览器登录、续期、签到、凭据、上游来源），确认安装。
4. 在插件设置里选版本：`Trae CN` 或 `Trae SOLO CN`。注意：登录组合两者一致
   （client_id 恒为 IDE 客户端、auth_from=solo），该选项主要影响签到来源与显示。
5. 点 **Browser Sign-in**，在打开的浏览器页面登录 Trae 账号；看到「登录完成」后回到 Mixin，
   模型会自动同步。之后在 Agent 里就能选 Trae 的模型。

命令行安装（可选）：

```sh
codex-mixin --no-tui plugin install ~/trae-proxy \
  --grant provider.http@1 --grant provider.fetch@1 \
  --grant auth.browser@1 --grant auth.refresh@1 --grant auth.checkin@1 \
  --grant ui.view@1 --grant ui.action@1 \
  --grant-origin https://api5-normal.mchost.guru \
  --grant-origin https://trae-api-cn.mchost.guru \
  --grant-auth-origin https://www.trae.cn \
  --grant-credential 'provider.fetch:session' \
  --grant-credential 'provider.list_models:session' \
  --grant-credential 'provider.fetch_quota:session' \
  --grant-credential 'provider.prepare_request:session' \
  --grant-credential 'auth.complete:session' \
  --grant-credential 'auth.refresh:session' \
  --grant-credential 'auth.checkin:session' \
  --grant-credential 'action.run/daily_checkin:session' \
  --grant-credential 'action.run/test_auth:session' \
  --grant-credential 'action.run/refresh_quota:session' --json
```

## 已知限制

- 只支持国内版 / SOLO 国内版；国际版（trae.ai）协议不同，未实现。
- **测速（probe）仍走 v3**：宿主测速用 `provider.prepare_request` 自有 HTTP，
  插件无法在那条链路里做 v5 密封，测速可能仍被上游以 `4011` 拒绝而显示失败；
  这不代表对话不可用——实际调用走 provider.fetch 的 v5 通道，以实际调用为准。
- v5 通道把多轮历史压成一条 user message 发送（官方客户端同形态），超长上下文
  可能被上游以 `4026` 拒绝，请缩短历史。图片暂不上传，只以文本占位告知模型。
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
  `api.trae.cn`、`api.trae.com.cn`、`www.trae.cn`。v0.3.0 新增
  `api5-normal.mchost.guru`，宿主会就新域名重新要求授权，属预期行为。

## 维护

Trae 接口是未公开协议，上游改版可能导致登录/模型/对话失效，需要跟随社区
参考实现更新 `trae.mjs` 中的端点、版本号与请求头。

协议要点（端点、请求头、载荷形状）参考开源项目
[wangzheuser/cpa-multi-plugins](https://github.com/wangzheuser/cpa-multi-plugins)
的 Trae 插件与 Magpie 社区插件（@magpie-community/opencode-trae-auth）静态阅读后
独立重写，未复制其代码。`mixin-sdk.mjs` 为
[codex-mixin-plugins](https://github.com/Edward-lyz/codex-mixin-plugins) 官方 SDK 原样分发。

## v0.3.0 (2026-12-30)
改版：对话链路从 0.2.x 的官方 IDE 任务通道（`create_agent_task` + `agent-task.mjs`）
换成 Trae v5 密封通道（`POST https://api5-normal.mchost.guru/api/agent/v5/generate`，
AES-256-GCM 信封，见下方 v0.1.8 说明），v5 端点 404 时回落 v3 `llm_utils_chat`。

- 会话合并为单一 `session` 槽位（`credential_purpose: "session"`，variant 存在会话 JSON 内），
  旧 `session_cn` / `session_solo` 与 API 1.1 auth projection 作为只读迁移回退。
- 移除 `safety.mjs`（脱敏 / 审计）与 `agent-task.mjs`；`environment_context` 等宿主注入块
  在 v5 载荷里置空。
- 新增 `session.mjs`（会话读写与迁移）与 `v5.mjs`（密封通道）。
- 升级后宿主会就新出网域名 `api5-normal.mchost.guru` 重新要求授权，属预期行为。

## v0.1.8 (2026-12-29)
实现 Trae v5 密封通道，修复实际调用 429：v0.1.7 把上游 `4011 access_rejected`
映射成 429，宿主重试耗尽后只显示「429 Too Many Requests」，掩盖了真实原因
（v3 通道对非官方客户端关闭，不是限流）。本版 provider.fetch 优先走 v5
`POST https://api5-normal.mchost.guru/api/agent/v5/generate`：AES-256-GCM
信封（随机 salt XOR 客户端密钥前 8 字节、`x-request-pin`/`x-requested-at`
头、AAD 为请求秒）、agent-run 载荷（历史扁平为一条 user message、声明工具
走 deferred MCP 的 ToolSearch → DeferExecuteTool 桥并在流内续接）、
`5900000` 换 function 重试、v5 404 回落 v3。4011 不再映射为 429，改为
502 并说明不是限流；真实上游 429 仍为 429。manifest 新增
`api5-normal.mchost.guru` 出网/上游授权，升级时需重新批准。协议要点静态
参考 Magpie 社区插件 v5bridge 后独立重写。测速仍走宿主 prepare_request
的 v3 明文链路，可能显示失败，以实际调用为准。

## v0.1.7 (2026-12-29)
对照 Magpie 社区插件（@magpie-community/opencode-trae-auth 0.2.101）静态阅读结论修复，
全部为独立实现。**升级后请重新 Browser Sign-in 一次**，让新设备形状与设备绑定生效
（存量会话的旧形状 device/machine id 会先按哈希派生新形状用于请求头，下次续期时持久化，
但绑定本身需重新登录才按新形状建立）。

- 错误可读化：上游 `4011/access_rejected` 返回明确说明（疑似 v3 通道拒绝非官方客户端、
  需 v5 密封通道；**v5 本轮未实现**）并映射 429，不再裸透传；`1001`/HTTP 401 映射
  401 提示重登；`4001/4023/1005` 换 function 重试（最多试 3 个 function，先缓冲首个
  SSE 事件判断错误再决定，流已开始不重试）；429 不重试。
- 设备形状对齐 CN 官方：device_id 15 位数字（首位非 0）、machine_id 64 位 hex。
- 登录回调解析 `userJwt`（Token/RefreshToken/TokenExpireAt/ClientID）、userInfo 的
  ScreenName/Host、host/authHost/refreshExpireAt；authComplete 优先用 userJwt 的 token。
- 设备绑定续期：P-256 ECDSA-SHA256 proof 签名 + `ExchangeToken` 绑定交换
  （依次试 SOLO / IDE 客户端身份）；续期改为绑定优先、cloudide 回落；
  登录拿到 token 后尝试绑定，失败用原 token 不阻断登录。
- 登录 URL 对齐官方组合：client_id 恒 `ono9krqynydwx5`、auth_from=solo、
  plugin_version=2.3.24254、x_app_version=3.3.65、x_app_type=stable、x_env 为空、
  hide_saas_login=false、x_os_version=Windows 10 Pro、回调 URL 编码、去掉 PKCE 参数。
  variant 的 solo 设置项保留，但登录组合与 CN 一致。
- 模型发现改 `batch_get_detail_param` 一次问全部 function
  （chat_v3/solo_work_lite/solo_agent/solo_agent_lite/solo_coder/builder_v3/builder），
  失败/空回落逐个 `get_detail_param`；解析每模型路由
  {function, `__dev` model_name, maxTokens, contextWindow} 并缓存；模型去重优先
  靠前 function 且有 `__dev` 者。
- 对话体按路由表选 function/model_name（无路由默认 solo_work_lite、无 model_name）；
  max_tokens 缺省用路由上限或 8192、请求值封顶路由上限（删 1e6 默认）；
  带 session_id/conversation_id（首条 user 文本+uid 加盐哈希）与 request_id；
  同 role 连续合并、空 tool 结果填 `(no output)`、孤儿 tool 结果转 user 文本。
- 请求头对齐：ideVersion 0.1.69 / versionCode 20260917、X-App-Version 与 ide 同值、
  补 X-Request-Id / X-Device-Cpu: AMD / X-System-Type: Windows、X-OS-Version
  `Windows 10`，去掉自定义 UA/Accept/Request-Traffic-Type。
- SSE 转换补 content/message/delta/无名事件文本兜底、reasoning 字段兜底、
  queue 事件忽略、usage cache 字段（cached_tokens 等）透传。
- prepare_request 的 body_patch 同步路由 function/model_name/session_id/
  max_tokens 封顶值。

## v0.1.6 (2026-12-29)
- SSE 空流检测：上游无任何生成内容时返回 `empty_stream` 错误，不再假装成功。
- usage 修正：透传 reasoning_tokens 明细。

## v0.1.5 (2026-12-29)
- 新增 provider.prepare_request（对照官方 WorkBuddy 插件）：宿主测速/probe 与 fast-path 推理走宿主自有 HTTP，此前插件只实现 provider.fetch，测速链路无鉴权头与 Trae 必填字段而失败。prepare 返回上游 URL、鉴权头与 body_patch（function/config_name）；provider.fetch 自管传输保留。
- manifest 为 provider.prepare_request 映射 session 凭证。

## v0.1.4 (2026-12-29)
- Fix install rejection `v2 credentials must be declared secret settings
  scoped to a provider method`: the host validator only allows credential
  scopes on provider/auth/action methods, not `ui.render` or `auth.begin`
  (added in v0.1.3). Removed those two mappings, restoring the v0.1.2
  method set that installs. The plugin page therefore cannot read the
  session itself; use the Test Auth & Models action (credential-scoped)
  to verify sign-in. Note: host source shows `{variant}` in a purpose is
  a supported selector over a declared select setting, so the v0.1.3
  single-slot change was not strictly required; it is kept because it is
  simpler and the legacy slots remain readable for migration.

## v0.1.3 (2026-12-29)
- Fix login not persisting to UI/fetch: the documented host contract has no
  `{variant}` template substitution and delivers credentials per method via
  `permissions.credentials`. Use a single `session` secret slot
  (`credential_purpose: "session"`, variant stored inside the session JSON),
  map every method incl. `ui.render` to it, and read legacy
  `session_cn`/`session_solo` + the auth projection as fallbacks.
- Plugin page shows a diagnostics line (session source slot + delivered
  slot names, never values).

## v0.1.2 (2026-12-29)
- Fix real-call failure (`502 provider fetch failed` on `/v1/responses`):
  normalize Responses API bodies (`instructions` + `input[]`, incl.
  `function_call` / `function_call_output`, flat function tools,
  `max_output_tokens`, `reasoning.effort`) to chat messages before
  translating to Trae. Chat-format bodies are unchanged.
- `context_window` now tries several upstream field paths and falls back
  to 200000 instead of `undefined` (a missing window made the host
  truncate history when switching models mid-session).
- `provider.fetch` returns structured error responses (signed-out,
  empty conversation, upstream network/HTTP failures) instead of
  throwing into a bare gateway 502.

## v0.1.1 (2026-12-28)
- Fix auth-code exchange endpoint: `/trae/api/v3/oauth/ExchangeToken` (device-bound) instead of the refresh-only `/cloudide/...` path.
- Call GetLoginGuidance before building the authorization URL; state = login_trace_id.
- Surface upstream business error code/message in the UI instead of generic `unavailable`; short-circuit on business rejection.
- Parse callback `userInfo` identity and URL-encoded `authCodeInfo`.
