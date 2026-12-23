# WorkBuddy Proxy

插件包 **2.5.1** 支持官方客户端指纹与 Turing 设备风控令牌模拟、后台签到和按请求选择账号。直接按 ID 安装的兼容包 **1.2.1** 仅支持手动签到。旧版协商宿主继续使用 **2.0.0**。新宿主需要同时支持 `auth.checkin@1` 和 `provider.account_pool@1` 才会从市场选到 2.5.1。支持某项能力不会自动授予它。

## 开启自动签到

1. 在插件设置中选好地区并保存，使用 **Browser Sign-in** 登录个人账户。手动 OAuth 需填写用户 ID。仅有 API Key 时只能推理。
2. 安装时批准 `auth.checkin@1` 并授权该操作使用浏览器会话 `auth.checkin:browser_session_{region}` 或手动 OAuth `auth.checkin:access_token`。插件默认开启 **自动签到**；如需关闭或重新开启，可在设置中调整或运行以下命令。

   ```sh
   codex-mixin plugin config set --id workbuddy-proxy --values-json '{"auto_checkin":true}'
   ```

3. 网关运行时会检查签到活动，账户有资格且当天未领取才会提交。查看详情页的最近签到记录，或点击 **Daily Check-in** 立即核实。账户、地区和北京时间日期分别计数。

后台签到只使用 `auth.checkin` 获准读取的一个个人账户凭据。浏览器会话优先，手动 OAuth 可独立授权。请求准备、额度查询、刷新按钮和手动签到各自使用原有操作授权。推理可以继续使用 API Key。

签到失败后 5 分钟可再试。上游明确返回无活动或无资格后，自动签到将在北京时间次日继续。手动按钮可提前重试。API 1.1 上未授予 `auth.checkin@1` 或签到凭据时，普通推理、额度刷新不会自动领取，详情页会提示缺少权限。仅 API 1.0 的兼容调用保留旧触发路径。

## 最小安装（中国区，手动 API Key）

```sh
codex-mixin plugin install workbuddy-proxy \
  --grant provider.http@1 --grant provider.selected_credential@1 --grant ui.view@1 \
  --grant-origin https://copilot.tencent.com \
  --grant-credential provider.prepare_request:api_key \
  --grant-credential provider.list_models:api_key
```

通过插件设置保存自己的 API Key，再同步模型。中国区默认服务来源在清单中明确声明；使用国际版还须批准 `--grant-origin https://www.workbuddy.ai`，并将 `region` 设为 `intl`。新版不隐式读取 WorkBuddy Desktop 的本地登录。同时配置 API Key 和该地区浏览器账户时，推理优先使用已授权的 API Key；不会因为浏览器续期失败而阻断该请求。新版包要求宿主支持按请求识别所用凭据，不支持时会拒绝安装并保留已装包。API Key 模式不代表已授予查询个人额度、签到或网页登录的权限。

## 自选浏览器登录与续期

在上面同一安装命令中**合并**所需选项（重新安装使用完整授权集）：

```sh
--grant auth.browser@1 --grant auth.refresh@1 \
--grant-auth-origin https://www.workbuddy.cn \
--grant-origin https://www.workbuddy.cn \
--grant-credential 'auth.complete:browser_session_{region}' \
--grant-credential 'auth.refresh:browser_session_{region}' \
--grant auth.checkin@1 \
--grant-credential 'auth.checkin:browser_session_{region}' \
--grant-credential 'provider.prepare_request:browser_session_{region}' \
--grant-credential 'provider.list_models:browser_session_{region}' \
--grant-credential 'provider.fetch_quota:browser_session_{region}' \
--grant ui.action@1 \
--grant-credential 'action.run/refresh_quota:browser_session_{region}' \
--grant-credential 'action.run/daily_checkin:browser_session_{region}'
```

国际区使用对应的 `https://www.workbuddy.ai` 授权页和上游来源。宿主将 `{region}` 限定到清单枚举 `cn/intl` 和相应加密凭据键。浏览器动作是 `browser_login`，续期动作是 `refresh_session`，模型同步有显式宿主绑定。登录后若同步失败只重试同步，勿重复登录。

支持账号命令的宿主可用 `codex-mixin plugin account list --id workbuddy-proxy` 查看当前地区的浏览器账号档案。用 `plugin account import NAME --id workbuddy-proxy --file PATH` 导入同地区的会话 JSON，再用 `plugin account use NAME --id workbuddy-proxy` 切换。手动 OAuth 档案使用 `--purpose access_token`，文件可包含原始令牌或带 `accessToken`、`userId` 的 JSON 对象。不同用户的档案应各自保存 `userId`。切换会保留原有账号，当前激活的账号参与后台签到。

要让路由插件对每个请求选择不同账号，安装时授予 `--grant provider.account_pool@1` 和 `--grant-credential 'provider.account_pool:browser_session_{region}'`，同时批准该槽用于 `provider.prepare_request`。手动 OAuth 也可分别批准 `provider.account_pool:access_token` 与 `provider.prepare_request:access_token`。路由未明确选中席位时继续使用当前激活档案。

普通插件动作另需 `--grant ui.action@1` 与对应作用域，例如只为查询额度批准 `--grant-credential 'action.run/refresh_quota:browser_session_{region}'`。不批准的凭据不会传给该动作。详情页只展示本地摘要，不因查看而发起网络查询。显式网络操作仅限批准来源且不自动跟随重定向。企业自定义端点须先审查精确来源和授权，不接收通配地址。独立 CLI 运行 Node 18+；Desktop 可使用自带 Node。

## 客户端请求头与指纹

插件按地区模拟官方 WorkBuddy / CodeBuddy CLI 的请求头，避免两个部署共用过期的客户端指纹：

- 中国区聊天 UA 为 `WorkBuddy/5.13.2 WorkBuddy/5.13.2 CLI/2.185.0`，`X-IDE-Version: 5.13.2`；国际区为 `WorkBuddy/5.12.5 workbuddy-ai/5.12.5 CLI/2.181.0`，`X-IDE-Version: 5.12.5`。两者都带 `X-Product: SaaS`、`X-IDE-Type/Name: WorkBuddy`、`X-Requested-With: XMLHttpRequest`、`X-Agent-Intent: craft`、`X-Agent-Purpose: conversation` 及对应凭据头。当前官方 CLI 不发送 `X-Product-Code`，插件不再添加该旧文档头。
- 模型聊天请求额外使用 OpenAI SDK / Electron 内置 Node 的 `X-Stainless-*` 指纹（SDK `7.39.0`、Node `v22.21.1`、超时 `1205` 秒，OS/Arch 按当前主机），并携带 `X-Agent-Type: main`、`X-Agent-Runtime: local-agent`、`X-Private-Data: true`。请求级 ID 使用官方形状：`X-Conversation-Message-ID`、`X-Request-ID` 和 `X-Conversation-Request-ID` 均为 32 位小写十六进制 UUIDv7（去掉连字符的标准形式），前两者共用同一个每次准备生成的 ID。每个模型请求还会生成一组互相关联的 `traceparent`、`b3`、`X-B3-TraceId`、`X-B3-ParentSpanId`、`X-B3-SpanId`、`X-B3-Sampled: 1` 和 `X-Trace-ID`（与 `X-B3-TraceId` 同值），其中 `traceparent` 的 span 与 `b3` 采用同一组采样 trace/span/parent ID。`custom:` / `custom-local:` 模型按官方路径去掉 `X-Private-Data`、`X-Agent-Intent` 和 `X-Stainless-*`，仍保留请求 ID 与 trace 头。
- 模型目录等签名接口只使用 CLI 签名头组，不携带 `X-Stainless-*`、`X-Trace-ID`、`traceparent`/`b3`/`X-B3-*` 或 `X-Private-Data`。额度查询使用精简的计费头组并按地区附带 `Accept-Language: zh/en`；签到请求使用 Electron 浏览器 UA。
- 浏览器登录请求的 UA 和登录 URL 的 `version` 参数按地区使用应用版本。若登录响应 JSON 含 `deviceToken` 或 `device_token`，会随浏览器会话保存并在请求中以 `X-Device-Token` 转发；手动 OAuth/会话 JSON 也可带该字段，提供时优先使用，不再生成或调用原生 SDK。
- 设置项 `turing_device_token` 默认开启，用于补齐官方桌面端的 `X-Device-Token` 设备风控头。插件包直接内置官方 WorkBuddy 国际版 5.12.5 发布包中的 Turing 厂商原生绑定（位于 `vendor/turing/<platform-arch>/turing_sdk.node`，仅支持 `darwin-arm64`、`darwin-x64`、`win32-x64`），每次加载前校验固定大小和 SHA-256，因此正常安装无需另外安装 WorkBuddy 桌面端，也无需运行时下载。若安装包被裁剪导致内置文件缺失或校验失败，则回退到插件数据目录的 `workbuddy-turing/<platform-arch>/turing_sdk.node` 缓存，再缺失时从同一官方发布包按 Range 下载、校验并缓存（权限 0600）。只加载一个原生实例；macOS 调用其 `pumpMainQueue` 驱动 Cocoa 主队列，Windows 使用官方三参数 `configure`。中国区通道 `109144`、国际区通道 `400111`（`www.turingfraud.net`）。插件进程仅在内存中缓存令牌并按官方节奏刷新（约 5 分钟，失败后 30 秒起指数退避至 5 分钟），不打印、不写入配置。Linux 或其他平台不加载原生绑定。
- 设备风控头的取用遵循官方预算：普通模型会话最多等 1 秒，超时发 `X-Device-Token-Error: TURING_LOOKUP_TIMEOUT`，原生查询失败发 `TURING_LOOKUP_FAILED`；签到、登录令牌申请/续期和刷新最多等 3 秒，超时发 `TIMEOUT`；其他接口最多等 2 秒且超时不发错误头，查询失败仍发 `TURING_LOOKUP_FAILED`。登录 state 请求只在令牌已就绪时附带，并发送 `X-Custom-Channel-Id: unknown`，不发送错误头。插件不会编造令牌；关闭 `turing_device_token` 后既不加载原生绑定，也不生成设备令牌和错误头。
- `X-Conversation-ID` 仍由宿主的会话亲和策略生成，并在 `cn/intl` 会话间保持稳定。清单不再把请求级 ID 交给宿主统一覆盖，而是由插件为每次聊天准备独立的官方形状 ID。插件不能读取或修改请求正文，宿主也不会把当前会话 ID 传给 `provider.prepare_request`，因此 `X-Conversation-Request-ID` 暂不能按“最后一条用户消息 / 同一轮工具调用”派生，跨重试的稳定性仍受宿主契约限制；官方随请求携带的 `baggage`（含 `codebuddy.session_id`、`codebuddy.conversation_request_id`）与 `tracestate` 也暂不伪造，避免与会话 ID 或真实链路状态不一致。

客户端版本与请求头常量集中在 `client-fingerprint.mjs`，设备风控令牌逻辑在 `turing.mjs`，官方客户端升级后应整体同步更新版本、SDK、Electron 与 Turing 指纹。插件清单新增了 `download.codebuddy.ai`（内置绑定缺失时的官方发布包回退下载）和 `www.turingfraud.net`（国际区风控服务）网络主机；原生 Turing 绑定会按官方逻辑自行连接风控服务。升级 2.5.0 时请重新核对这些主机及 `turing_device_token` 设置。这里模拟的是客户端应用层指纹；TLS/HTTP2 传输指纹由宿主发送栈决定，插件不控制。

## 更新、回退与兼容性核验

`codex-mixin plugin update workbuddy-proxy` 复用原有来源和权限；2.5.0 新增的网络主机与设置项会出现在更新计划中，需重新确认。稳定宿主用 `plugin install workbuddy-proxy --allow-legacy-downgrade` 才会把稳定版降回原实验包。如果宿主还不支持稳定 API，普通 `plugin install workbuddy-proxy` 仍用 1.2.1。请先合入/安装支持稳定 API 的宿主，再按需迁移；无需强制升级存量用户。

`node --test scripts/test_workbuddy_contract.mjs` 验证两个地区的签名/准备、只读视图和登录/续期契约。 `python3 scripts/check_workbuddy_hosts.py --legacy-host /path/legacy --host /path/new` 在隔离目录与仅回环的市场运行两个真实宿主，不使用任何账户或上游服务。另用 `python3 scripts/check_workbuddy_credentials.py --host /path/new` 通过实际网关验证中国区/国际区静态 Key + 失效浏览器续期、401 重试与仅浏览器凭据的场景。
