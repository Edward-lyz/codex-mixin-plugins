# WorkBuddy Proxy

插件包 **2.3.0** 支持后台签到和按请求选择账号。直接按 ID 安装的兼容包 **1.2.1** 仅支持手动签到。旧版协商宿主继续使用 **2.0.0**。新宿主需要同时支持 `auth.checkin@1` 和 `provider.account_pool@1` 才会从市场选到 2.3.0。支持某项能力不会自动授予它。

## 开启自动签到

1. 在插件设置中选好地区并保存，使用 **Browser Sign-in** 登录个人账户。手动 OAuth 需填写用户 ID。仅有 API Key 时只能推理。
2. 安装时批准 `auth.checkin@1` 并授权该操作使用浏览器会话 `auth.checkin:browser_session_{region}` 或手动 OAuth `auth.checkin:access_token`。打开 **自动签到** 并保存。默认关闭，已有授权的用户也可以运行以下命令。

   ```sh
   codex-mixin plugin config set --id workbuddy-proxy --values-json '{"auto_checkin":true}'
   ```

3. 网关运行时会检查签到活动，账户有资格且当天未领取才会提交。查看详情页的最近签到记录，或点击 **Daily Check-in** 立即核实。账户、地区和北京时间日期分别计数。

后台签到只使用 `auth.checkin` 获准读取的一个个人账户凭据。浏览器会话优先，手动 OAuth 可独立授权。请求准备、额度查询、刷新按钮和手动签到各自使用原有操作授权。推理可以继续使用 API Key。

签到失败后 5 分钟可再试。上游明确返回无活动或无资格后，自动签到将在北京时间次日继续。手动按钮可提前重试。API 1.1 上撤销签到授权后，普通推理、额度刷新不会自动领取。仅 API 1.0 的兼容调用保留旧触发路径。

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

## 更新、回退与兼容性核验

`codex-mixin plugin update workbuddy-proxy` 复用原有来源和权限；稳定宿主用 `plugin install workbuddy-proxy --allow-legacy-downgrade` 才会把稳定版降回原实验包。如果宿主还不支持稳定 API，普通 `plugin install workbuddy-proxy` 仍用 1.2.1。请先合入/安装支持稳定 API 的宿主，再按需迁移；无需强制升级存量用户。

`node --test scripts/test_workbuddy_contract.mjs` 验证两个地区的签名/准备、只读视图和登录/续期契约。 `python3 scripts/check_workbuddy_hosts.py --legacy-host /path/legacy --host /path/new` 在隔离目录与仅回环的市场运行两个真实宿主，不使用任何账户或上游服务。另用 `python3 scripts/check_workbuddy_credentials.py --host /path/new` 通过实际网关验证中国区/国际区静态 Key + 失效浏览器续期、401 重试与仅浏览器凭据的场景。
