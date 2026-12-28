# Codex Mixin Official Plugin Market

Official native plugin repository and marketplace index (`market.json`) for [codex-mixin](https://github.com/Edward-lyz/codex-mixin).

## Official Plugins

### 按使用场景选择

| 需求 | 插件 | 使用方式 |
| --- | --- | --- |
| 接入 WorkBuddy、领取每日积分 | [WorkBuddy Proxy](plugins/workbuddy-proxy/README.md) | 选择 2.5 版，登录个人账户，授予签到及对应凭据权限并打开自动签到。2.5 版新增官方客户端指纹与 Turing 设备风控令牌。网关运行即可，无需发起对话。 |
| 接入 Trae 国内版 / SOLO 国内版 | [Trae Proxy](plugins/trae-proxy/README.md) | 登录前先在设置里选版本（cn / solo），再用浏览器登录个人账户。会话由宿主加密托管，支持模型发现、额度查询和可选自动签到。 |
| 拦截上游返回的指定模型名 | [Model Fingerprint](plugins/model-fingerprint/README.md) | 2.3 版支持首次交付前重试一次、切换备用目标或拒绝。默认只记录和告警。 |
| 隐藏发往上游的敏感信息 | [Stream Redaction](plugins/stream-redaction/README.md) | 先核对正文读写权限与替换规则。 |
| 识别只有推理、没有答案的回复 | [Empty Reply Guard](plugins/empty-reply/README.md) | 将空回复标记为失败，保留工具调用、拒答和截断结果。 |
| 客户端保留原名，实际切换模型 | [Model Map](plugins/model-map/README.md) | 按名称或正则映射至同供应商已启用模型。默认不改写。 |
| 中转站拒绝没有 `required` 的工具 | [Tool Schema Compatibility](plugins/required-array/README.md) | 给对象参数补缺失的空数组，保留已有必填约束。 |
| 按供应商或模型管理加速档位 | [Service Tier Policy](plugins/service-tier/README.md) | 透传、移除、拦截或指定服务档位。默认透传。 |
| 在 Codex 桌面端输入框底部看实时速度、Token、缓存命中率与花费 | [Codex Status Line](plugins/codex-status-line/README.md) | 带 `--remote-debugging-port=9222` 启动 Codex 桌面端，安装后自动通过 CDP 注入状态栏。 |

**安装前先看版本。** 双版本插件直接按 ID 安装会选择兼容包。使用新版时，在桌面端预览权限并确认，或按各插件说明使用 CLI。已有安装可运行 `codex-mixin plugin plan --update <plugin-id> --json` 核对来源、版本和授权。仅提供新版的插件需要支持 `negotiated_plugins` 的宿主。

后四个插件移植自 [Magpie Community](https://github.com/magpie-community/plugins/tree/93faba4957195665fac4b986369d57ec1d551708/packages)。每个包都包含原版中间件、上游许可和 Mixin 入口。点击插件名称查看安装命令与授权范围。

## Quick Install

```sh
# Browse the market
codex-mixin plugin market

# Inspect the empty reply guard, then grant access to response events
codex-mixin plugin plan empty-reply --json
codex-mixin plugin install empty-reply --grant gateway.on_event@1
```

The legacy catalog keeps `workbuddy-proxy`, `model-fingerprint` and `stream-redaction`. The four Magpie ports use `negotiated_plugins` and require API 1.1. Check the CLI **and gateway** with `interface --json`. Review the exact package with `codex-mixin plugin plan <plugin-id> --json`, then approve its digest, capabilities and scopes.

When a newer manifest introduces credential methods that an older schema-2 host cannot parse, keep its working artifact in `negotiated` and provide a `capability_upgrade` with a nonempty list of required host features. The host selects the candidate before approval. This never grants any permission. WorkBuddy keeps 1.2.1 for legacy installs, 2.0.0 for older negotiated hosts, and 2.5.1 for hosts that support both `auth.checkin@1` and `provider.account_pool@1`.

Unlisted packages are available as [local examples](examples/). Installed copies keep working. The build preserves previously published archive links using [frozen digests](compat/archived-artifacts.json). Delisted IDs no longer resolve through market search or update.

## Submitting a Plugin

1. Add `plugins/<plugin-id>/mixin-plugin.json`. A schema-2 plugin with a verified schema-1 pin keeps the compatibility fields and publishes its modern package under `negotiated`. A new schema-2 plugin with no legacy pin goes in `negotiated_plugins` automatically. Keep unlisted examples in `examples/`.
2. When the schema 1 source is kept in the repo, put it in `compat/legacy/<plugin-id>/` (flat package root, no `extensions`). `scripts/build_market.py` rebuilds those packages into `dist/<plugin-id>-<legacy-version>.tar.gz` and fails if the result no longer matches the SHA-256 pinned in `compat/legacy-market.json`. Pins without a source stay frozen artifacts in `dist/`.
3. A package declaring `extensions` must use schema 2 and require `extensions.plan@1`. Validate the manifest without executing code using `codex-mixin plugin validate <directory>`.
4. Run `python3 scripts/build_market.py` to generate `dist/<plugin-id>-<version>.tar.gz`, validate legacy pins and update `market.json` SHA-256 digests. Run `python3 scripts/build_market.py --check` to verify the published files against the source without modifying them.
5. Open a pull request.

## Plugin Author SDK (Node.js)

For existing gateway modules, see the [Magpie, OpenCode and Pi adapter guide](sdk/COMPATIBILITY.md). The Magpie adapter runs reviewed JavaScript middleware and asynchronous request hooks within a Mixin package. The four upstream compatibility fixtures are pinned and exercised with a real gateway.

`sdk/mixin-sdk.mjs` is the public Node SDK for plugin API 1.0 and 1.1. Each Node package ships an identical copy in its plugin directory. Register handlers and call `serve(options)` from the package entry.

Use `serve({ mixin: { gateway: { onAttempt } } })` to register a callback. Inside the callback use `mixin.gateway.retry()` to ask the host to replay. The manifest lists `gateway.on_attempt@1` for approval. Exact method-to-grant mappings are available in the SDK's `pluginApi.callbacks` and the host's `interface --json` under `plugin_platform.callback_methods`. Old `handlers` entries work alongside the nested form. Register each method once.

```js
import { serve } from './mixin-sdk.mjs';

// mixin-plugin.json for this example:
//   "plugin_api": { "major": 1, "min_minor": 1, "max_minor": 1 }
//   "requires": ["ui.view@1", "host.read.usage_summary@1"]
//   "ui": { "slots": ["plugin_detail"] }
//   "settings_schema": [period select today|7d|30d]
const options = {
  capabilities: ['ui.view@1', 'host.read.usage_summary@1'],
  required: ['ui.view@1', 'host.read.usage_summary@1'],
  defaults: { period: 'today' },
  handlers: {
    'ui.render': async ({ mixin }) => {
      const period = mixin.option('period');
      const summary = await mixin.read('usage:summary', { period });
      return {
        title: `Usage (${period})`,
        blocks: [
          {
            type: 'summary_cards',
            cards: [
              { label: 'Calls', value: String(summary.calls) },
              { label: 'Cost', value: summary.cost === null ? 'Unpriced' : `$${summary.cost.toFixed(2)}` },
              { label: 'Unpriced calls', value: String(summary.unpricedRequests) },
            ],
          },
        ],
      };
    },
  },
};

serve(options);
```

- Handlers receive `{ mixin, input }`. Only the SDK adapter reads the wire `params.settings` / `params.credentials`; plugin code uses helpers.
- Helpers: `mixin.option(key)`, `mixin.option(provider, key)`, `mixin.options()`, `mixin.options(provider)`, `mixin.account([provider])`, `mixin.config.get()`, `mixin.credentials.get(key)` / `has(key)` / `values()`, `mixin.credentials.status(slot)`, `mixin.auth.get()` / `lock` / `set` / `remove`, `mixin.app.log(level, message)` / `mixin.app.log({ body: { level, message } })`, and `mixin.read('usage:summary', { period })`.
- `mixin.option` / `mixin.options` are snapshot copies per request. On plugin API 1.1 the host may send top-level `provider_id`; provider-scoped calls are bound to it, read flat effective settings for that provider, and reject any other provider with `permission_denied`.
- `mixin.account([provider])` returns the request's opaque `account_ref` string only when the call is bound to that provider through `provider_id`; an unbound request or a missing/blank reference returns `undefined`. Passing a provider other than the bound `provider_id` throws `permission_denied`. It is a host reference, not a user ID.
- `mixin.auth.get()` returns a deep-frozen copy of the JSON session named by the request's `auth_key`, and only when that key is present in the request's `credentials`. With no `auth_key`, or a key missing from `credentials`, it returns `undefined` and never guesses another key. A non-JSON or non-object session throws `invalid_input`. Outside a lock it is a read-only projection that never issues a reverse call or widens the credentials already sent to the plugin.
- `mixin.auth.lock({ path: { id } }, async stored => ...)` serializes read/modify/write of the bound auth session on plugin API 1.1. It requires an accepted `host.auth.lock@1` with both `host.auth.lock` and `host.auth.unlock` in `host_methods`, a request bound to a `provider_id` whose only credential is `auth_key` holding a JSON object, and `path.id === provider_id`; otherwise it fails closed (`missing_capability`, `permission_denied`, or `invalid_input`) without a reverse call. Wire `host.auth.lock` params are flat `{ call_id }` and return `{ lease_id, stored }`; the callback receives a mutable copy of `stored`. Inside the lock, `mixin.auth.get()` returns the deep-frozen projection of that re-read stored session (or `undefined` when absent), not the request's original credentials snapshot.
- Inside a lock callback, `mixin.auth.set({ path: { id }, body })` and `mixin.auth.remove({ path: { id } })` reuse the active lease via flat `host.auth.set` `{ call_id, lease_id, body }` and `host.auth.remove` `{ call_id, lease_id }`, both returning `{ data: true }`; `body` must be a plain JSON object. Outside a lock, `set`/`remove` acquire an authorized lock first and always release it. Lease state lives in `AsyncLocalStorage` for the lock callback's async context only: a nested `lock` in the same context reuses the outer lease without re-locking, concurrent contexts get distinct leases, and detached work left behind after the callback throws `call_expired` instead of borrowing the ended lease. `host.auth.unlock` `{ call_id, lease_id }` returns `null` and always runs in `finally`; an unlock failure never replaces the callback's own error.
- Auth host capabilities: `host.auth.lock@1` covers both lock and unlock. Writes additionally require `host.auth.set@1` or `host.auth.remove@1`. The host allows lock and set only during `provider.list_models`, `provider.fetch_quota`, or an explicitly confirmed `dangerous: true` action. Removal requires the confirmed action. Each handler must have a single credential grant matching the selected session.
- `mixin.app.log` and `mixin.credentials.status` use host reverse RPC and require negotiated `host.log@1` / `host.credentials.status@1` plus the matching `host_methods` entry on API 1.1 Node stdio connections. Wire `host.log` params are flat `{ call_id, level, message }`. The host maps `message` onto its fixed diagnostic-code whitelist and records `level` / `code` / parent method. Reverse failures surface as normalized `MixinError` (`code`, `retryable`) without raw host RPC messages; logging redacts wire credential values.
- `mixin.read('usage:summary', { period })` accepts only `usage:summary` and period `today` / `7d` / `30d` (default `today`); unsupported names or periods throw `invalid_input` locally without sending a reverse call. On the wire it sends `host.read` with `{ call_id, name: 'usage:summary', params: { period } }` and requires plugin API 1.1, negotiated `host.read.usage_summary@1`, and `host.read` in `host_methods`. The result's `cost` is `null` when nothing was priced and `unpricedRequests` counts unpriced calls: render `null` as unpriced rather than `$0`. It is only callable while the host call is active; an ended call surfaces as `call_expired`.
- Manifest declarations for reverse helpers belong in `optional` (`host.log@1`, `host.credentials.status@1`) or `requires` when the plugin cannot work without them (`host.read.usage_summary@1`). They are only available on API 1.1 connections.
- API 1.0 compatibility: a 1.0 handshake returns exactly `{ api, accepted }`; API 1.1 also returns `implemented_methods` and `implemented_actions`, and every handler call needs a non-empty `call_id`. `requireCallId` defaults to `false`; set it to `true` to enforce the same rule on 1.0 connections as `workbuddy-proxy` does. `extension.migrate` is advertised under `state.own@1`. On API 1.1 the default error message is the safe `code` (raw handler error text is kept only for API 1.0 connections or an explicit `publicErrorMessage`). Reverse-call errors pass through the safe-code whitelist including `call_expired`.
- `createPlugin(options)` returns a programmatic dispatcher; `serve(options)` is the generic stdio JSON-RPC entry with concurrent requests and reverse-call response routing.

### Gateway request hook (API 1.1)

The host can dispatch `gateway.on_request` to an enabled Node stdio middleware plugin before a provider request. Declare the capability in the manifest; the SDK accepts it only on an API 1.1 handshake and advertises it in `implemented_methods` when a handler is registered.

```json
{
  "schema_version": 2,
  "plugin_api": { "major": 1, "min_minor": 1, "max_minor": 1 },
  "id": "my-request-rewriter",
  "kinds": ["middleware"],
  "runtime": { "kind": "node_stdio", "entry": "index.mjs" },
  "capabilities": { "hooks": ["before_request"] },
  "permissions": { "secrets": "none", "read_body": true, "mutate_body": true, "fs_data": false },
  "requires": ["gateway.on_request@1"]
}
```

```js
serve({
  capabilities: ['gateway.on_request@1'],
  handlers: {
    'gateway.on_request': async ({ mixin, input }) => {
      const { body, provider_id: providerId, model_id: modelId } = input;
      if (providerId === 'blocked-provider') return { deny: true };
      if (!Array.isArray(body?.messages)) return {}; // no-op
      return { body: { ...body, messages: rewriteMessages(body.messages) } };
    },
  },
});
```

- Handler input is `{ body, provider_id, model_id }`. The host clears credential material for this call, so `mixin.option(...)` / `mixin.options()` expose effective non-secret settings only.
- Reply `{}` leaves the request untouched, `{ deny: true }` rejects it, and `{ body }` supplies the complete replacement. Only four top-level fields may change: `messages` (array), `input` (string or array), `instructions` (string), and `system` (string or array). Each also accepts `null`. The host rejects other top-level changes.
- The host calls the handler with a non-empty `call_id`, a 10-second timeout, and a 3 MiB request/replacement body limit. Plugins are invoked in plugin-id order.
- API 1.0 never enables this capability: a 1.0 handshake drops `gateway.on_request@1` from `accepted` (a plugin that lists it in `required` fails the handshake with `missing_capability`), and handler calls are refused with `permission_denied`. The SDK emits `implemented_methods: ['gateway.on_request']` only on API 1.1 when the capability is accepted and the handler is a function.

### Activation reporting (API 1.1)

After the gateway activates a provider it sends a JSON-RPC notification `plugin.activated` (no `id`) with `{ activation_id, provider_id, settings, load_ttl_ms }`. `load_ttl_ms` (default `300000`) is the host's per-load expiry for load entries, not an activation lifetime: the activation stays usable until the next `plugin.activated` or disconnect. Register `activate({ mixin, signal })` in `serve(options)` to receive a dedicated activation-scoped mixin:

```js
// Extend an existing provider with list_models and prepare_request handlers.
serve({
  ...providerOptions,
  capabilities: [...providerOptions.capabilities, 'host.models.load@1', 'host.models.tag@1', 'host.usage.report@1'],
  activate: async ({ mixin, signal }) => {
    await mixin.load('demo', { 'gpt-4o': 0.6 });
    await mixin.tag('demo', { 'gpt-4o': 'fast' });
    await mixin.usage('demo', { eventId: 'evt-1', model: 'gpt-4o', kind: 'request', input: 10, output: 5, status: 'ok' });
  },
});
```

- Reverse capabilities and host method names: `host.models.load@1` ↔ `host.models.load`, `host.models.tag@1` ↔ `host.models.tag`, `host.usage.report@1` ↔ `host.usage.report`. The SDK only offers/accepts these capabilities during `plugin.handshake` when `activate` is a function; declaring them without `activate` leaves them out of `accepted`. Each call requires plugin API 1.1, an accepted capability, and the matching `host_methods` entry.
- `mixin.load(provider, loads)` returns `{ accepted }`; `mixin.tag(provider, tags)` returns `{ accepted }`; `mixin.usage(provider, call)` returns `{ duplicate }`. Reverse params are `{ activation_id, provider, loads }`, `{ activation_id, provider, tags }`, and `{ activation_id, provider, call }` with no `call_id`.
- Use the manifest's provider ID and a synced, selected model. Inspect reports in `codex-mixin plugin status --json` under `plugin_reports`, separately from gateway usage. Generate a unique `eventId` per event and reuse it only when retrying that event. The host keeps up to 512 distinct IDs per installation and grant revision across process restarts. It rejects new events with `rate_limited` when full rather than risking duplicate billing by evicting old IDs.
- The activation facade exposes non-secret configuration and reporting. With `host.reports.accounts@1` and a separately approved credential slot, `mixin.accounts(provider)` enumerates opaque references and `mixin.account(provider)` gives the active one. Use `mixin.load(provider, loads, {account})`, `mixin.tag(provider, tags, {account})` or `mixin.usage(provider, {...call, account})` for account-specific reports.
- `loads` must be a plain object mapping model name to a non-negative finite number or `null`; `tags` must be a plain object mapping model name to a string or `null`. Arrays, non-plain objects, blank model names, and out-of-range values throw `invalid_input` locally.
- Reporting is bound to the notification's `provider_id`: another provider throws `permission_denied`, and a blank/non-string provider throws `invalid_input`, both locally without a reverse call. `usage` accepts only `{ eventId, model, kind, input?, output?, cacheRead?, cacheWrite?, ms?, status? }`; unknown fields, non-object calls, blank `eventId`/`model`/`kind`, counters that are not non-negative integers, and a `status` outside integer `0`–`65535` or `ok`/`error`/`cancelled` throw `invalid_input` locally.
- Re-activation or disconnect aborts the previous/current `signal` and ends that mixin (`call_expired`); the SDK sets no timer for `load_ttl_ms`. Ordinary handler helpers and the 1.0 handshake/1.1 handler semantics are unchanged.
- Run `MIXIN_TEST_HOST=/path/to/codex-mixin node --test scripts/test_*.mjs` with Node 22 or newer. Set `MIXIN_TEST_OLD_NODE` to a Node 18 executable for the older runtime checks. The [optional compatibility adapters](sdk/COMPATIBILITY.md) accept explicitly selected local OpenCode v1 and Pi modules.
