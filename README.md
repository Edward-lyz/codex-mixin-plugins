# Codex Mixin Official Plugin Market

Official native plugin repository and marketplace index (`market.json`) for [codex-mixin](https://github.com/Edward-lyz/codex-mixin).

## Official Plugins

| Plugin ID | Name | Runtime | Kinds | Description |
| --- | --- | --- | --- | --- |
| `workbuddy-proxy` | WorkBuddy Proxy | `node_stdio` | `provider` | WorkBuddy China (CodeBuddy) & International reverse-proxy provider with Rust native HTTP/SSE fast-path, live model discovery, and quota reporting. |
| `model-fingerprint` | Model Fingerprint & Degradation Detector | `node_stdio` | `observer`, `probe` | Host-dispatched manual probes with local Dubias rankings and per-model evidence; only passive attempt anomalies can affect failover. |
| `stream-redaction` | Stream Redaction Guard | `declarative` (Pure Rust) | `middleware` | Zero-process PII & secret redaction with session-deterministic placeholders (prompt-cache safe) and bounded 64B streaming restoration. |
| `model-health-observer` | Model Health & Stream Guard | `declarative` (Pure Rust) | `observer`, `middleware` | Zero-process TTFT/TPOT/cache telemetry observer with auto-failover degradation, empty-reply guard, and `<think>` tag stripping. |
| `calc` | Calc | `node_stdio` | `tools` | Exact arithmetic, unit conversion and calendar date math as `ui.action@1` actions, ported from `@magpie-community/tools-calc` 0.1.0. |
| `model-price` | Model Price Matcher | `node_stdio` | `tools` | Offline model-name matching and Beijing-time peak/off-peak classification, ported from `magpie-models-price` 2.1.27 `matcher.js`. |
| `provider-catalog` | Provider Model Catalogues | `node_stdio` | `tools` | Offline provider model catalogues (`fallbackModels`) of 16 channels, ported from `magpie-providers-hub` 0.13.28; no network, credentials or local stores. |

## Quick Install

```sh
# Browse the market
codex-mixin plugin market

# Install compatibility artifacts (no schema-2 plan approval)
codex-mixin plugin install workbuddy-proxy
codex-mixin plugin install model-fingerprint
codex-mixin plugin install stream-redaction
codex-mixin plugin install model-health-observer
codex-mixin plugin install calc
codex-mixin plugin install model-price
codex-mixin plugin install provider-catalog
```

The market keeps the compatibility package in its standard fields, so older hosts keep installing schema 1. For the negotiated versions of [Model Fingerprint](plugins/model-fingerprint/README.md), [Stream Redaction Guard](plugins/stream-redaction/README.md) and [Model Health & Stream Guard](plugins/model-health-observer/README.md), update the CLI **and gateway** to a host that supports `extensions.plan@1`. Preview the exact candidate with `codex-mixin plugin plan <plugin-id> --json`, then approve its digest, capabilities and scope IDs on install (or update). The Desktop and Web plugin tabs can also present the approval before installing.

[Calc](plugins/calc/README.md), [Model Price Matcher](plugins/model-price/README.md) and [Provider Model Catalogues](plugins/provider-catalog/README.md) are `ui.action@1` tools with no extension plan. A plain `codex-mixin plugin install <plugin-id>` installs the pinned schema 1 package (1.0.0) on every host; to install the negotiated 2.0.0 package, approve its single `ui.action@1` grant explicitly: `codex-mixin plugin install <plugin-id> --grant ui.action@1`. Both versions expose the same actions.

[Cache Usage Observer](examples/cache-observer/README.md) is an installable, read-only example. It is not listed in the legacy market index because it has no schema-1 implementation.

## Submitting a Plugin

1. Add `plugins/<plugin-id>/mixin-plugin.json`. A schema-2 market entry needs a previously vetted schema-1 artifact pinned in `compat/legacy-market.json`; the market preserves that artifact and lists the schema-2 artifact under `negotiated`. Put compatibility-free schema-2 examples in `examples/<plugin-id>/`.
2. When the schema 1 source is kept in the repo, put it in `compat/legacy/<plugin-id>/` (flat package root, no `extensions`). `scripts/build_market.py` rebuilds those packages into `dist/<plugin-id>-<legacy-version>.tar.gz` and fails if the result no longer matches the SHA-256 pinned in `compat/legacy-market.json`. Pins without a source stay frozen artifacts in `dist/`.
3. A package declaring `extensions` must use schema 2 and require `extensions.plan@1`. Validate the manifest without executing code using `codex-mixin plugin validate <directory>`.
4. Run `python3 scripts/build_market.py` to generate `dist/<plugin-id>-<version>.tar.gz`, validate legacy pins and update `market.json` SHA-256 digests.
5. Open a pull request.

## Plugin Author SDK (Node.js)

`sdk/mixin-sdk.mjs` is the public Node SDK for plugin API 1.0 and 1.1. The Node packages (`workbuddy-proxy`, `model-fingerprint`, `calc`, `model-price`, `provider-catalog`) ship an identical copy of `mixin-sdk.mjs` inside their plugin directory because release archives contain only `plugins/<plugin-id>/`. New Node plugins can reuse the same generic stdio entry: copy or import `sdk/mixin-sdk.mjs`, register handlers, and call `serve(options)` as the package entry.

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
- The activation mixin is frozen and exposes only `option`, `options`, `config.get` (read-only snapshot built from `settings` plus `defaults`), `load`, `tag`, and `usage`. It does not expose credentials, account, auth, read, log, or handler status helpers.
- `loads` must be a plain object mapping model name to a non-negative finite number or `null`; `tags` must be a plain object mapping model name to a string or `null`. Arrays, non-plain objects, blank model names, and out-of-range values throw `invalid_input` locally.
- Reporting is bound to the notification's `provider_id`: another provider throws `permission_denied`, and a blank/non-string provider throws `invalid_input`, both locally without a reverse call. `usage` accepts only `{ eventId, model, kind, input?, output?, cacheRead?, cacheWrite?, ms?, status? }`; unknown fields, non-object calls, blank `eventId`/`model`/`kind`, counters that are not non-negative integers, and a `status` outside integer `0`–`65535` or `ok`/`error`/`cancelled` throw `invalid_input` locally.
- Re-activation or disconnect aborts the previous/current `signal` and ends that mixin (`call_expired`); the SDK sets no timer for `load_ttl_ms`. Ordinary handler helpers and the 1.0 handshake/1.1 handler semantics are unchanged.
- Existing package checks: `node scripts/test_mixin_sdk.mjs` and `node scripts/test_workbuddy_contract.mjs`.
