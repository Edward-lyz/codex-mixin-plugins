# Adapting Magpie gateway modules, OpenCode v1 and Pi

## Magpie JavaScript gateway modules

Package the reviewed local JavaScript module, `mixin-sdk.mjs` and `magpie-gateway.mjs` together. Point the schema 2 manifest to a wrapper like this one and select API 1.1.

```js
import * as middleware from './existing.middleware.mjs';
import { serve } from './mixin-sdk.mjs';
import { magpieGateway } from './magpie-gateway.mjs';

serve(magpieGateway(middleware));
```

To adapt an asynchronous hooks module, use `serve(magpieGateway(hooks, {kind:'hooks'}))`. This distinction matters because the two APIs have different rules for `onResponse`. Declare only the corresponding capabilities in the Mixin manifest. Body-changing callbacks require explicit read and mutate permissions. Each registration is subject to host negotiation.

| Magpie export | Mixin callback | Behavior |
| --- | --- | --- |
| Middleware `onRequest` | `mixin.gateway.onBegin` | Replaces the canonical request body. `ctx.reject` denies the request with a host error and does not copy untrusted error text. |
| `onAccount` / `onProvider` | `mixin.gateway.onAccount` / `onProvider` | Skip an account or modify the specific candidate. Identity is an opaque reference. |
| `events` and `onEvent` | `mixin.gateway.onEvent` | Filter by canonical event type. Undefined preserves the event. Null drops it. Dropping a terminal event produces an explicit failure. |
| Middleware `onResponse` | `mixin.gateway.onResponse` | Runs for JSON clients. A replacement cannot forge an identity or promote an error to success. |
| `strategies` and `onUsage` | `strategies` and `mixin.gateway.onUsage` | Select a function or object with `order` using the `route_strategy` setting. Only Mixin's available health, usage and target fields are supplied. |
| Hooks `onRequest` and `onResponse` | `mixin.gateway.onBegin` and `onFinish` | Correlate private state with the accepted request and completion. The latter is asynchronous. |
| Hooks `onSignIn` | `mixin.gateway.onSignIn` | Expiry or sign-out notice using the provider ID and opaque account reference. |

The adapter uses canonical Responses objects. `ctx.protocol` is `responses` and `ctx.clientProtocol` reports the ingress. Per-request `ctx.state` is JSON and shares the host's 64 KiB bound. The host discards it on cancellation. There is no unbounded map of requests in the sidecar. Client-protocol-specific payloads, Bun-only dependencies and arbitrary routing, credential or tool changes require a port.

For an opt-in same-provider model mapping declare `gateway.model_map@1` with `gateway.on_begin@1`. For service tier, output limit, reasoning, sampling or empty required-array normalization declare `gateway.request_options@1` with `gateway.on_begin@1` or `gateway.on_provider@1`. These modifiers do not add callback names. Use the Mixin catalogue IDs in mappings. Parameter and tier choices remain subject to the destination's wire protocol.

The offline integration accepts a local checkout of [magpie-community/plugins at 93faba4](https://github.com/magpie-community/plugins/tree/93faba4957195665fac4b986369d57ec1d551708). It checks the source digests for `empty-reply`, `model-map`, `required-array` and `service-tier` before running the original modules in isolated installs. It sends SSE and JSON through the real Mixin gateway with a loopback upstream, checks the actual model, outbound fields and number of upstream requests, and leaves installed user plugins unchanged.

```sh
MIXIN_TEST_MAGPIE_PACKAGES=/path/to/magpie-community-plugins/packages \
  python3 scripts/check_workbuddy_credentials.py --host /path/to/codex-mixin
```

## OpenCode and Pi entry points

The adapters are Node JavaScript modules for plugin authors migrating an existing integration. Copy the adapter and its relative imports into your package alongside `mixin-sdk.mjs`. Point `runtime.entry` in your Mixin schema 2 manifest to your own wrapper, declare API 1.1, and include only the capabilities you intend the wrapper to use. The wrapper passes the same list to the adapter.

```js
import { serveOpenCodeV1 } from './opencode-v1.mjs';

await serveOpenCodeV1({
  entry: new URL('./existing-opencode-plugin.mjs', import.meta.url),
  exportName: 'default',
  provider: 'my-provider',
  credential: 'session',
  capabilities: ['provider.http@1', 'provider.fetch@1', 'auth.checkin@1'],
  upstreamOrigins: ['https://api.example.invalid'],
});
```

Use `servePiExtension` from `./pi-extension.mjs` for Pi. Include `opencode-v1.mjs` beside it. The `entry` must point to the selected local Node-loadable JavaScript file. The wrapper imports trusted code with normal Node semantics. No package discovery, installation, transpilation, Bun runtime, Pi credentials file access or vendor CLI provisioning is performed. Install any needed Node dependencies yourself as part of your reviewed bundle.

## OpenCode v1

- `config(config)` receives a fresh copy of the wrapper's public `config` on each provider call. `provider.models(provider, context)` can return a model map or array. The adapter projects model IDs, display names, limits and capabilities to Mixin. The adapter accepts a function or an object with a `server` factory. It preserves input and output modalities, variants, sampling support, service tiers and numeric rate metadata.
- `auth.loader(getAuth, provider)` can supply headers, an API key, an HTTP origin or a custom Fetch-compatible function. Custom fetch needs the separate `provider.fetch@1` grant. Pass approved HTTP origins in `upstreamOrigins` and in the manifest. An origin override retains the gateway's wire path. The adapter disables redirects for its default fetch. A custom fetch owns its network implementation and must honor the host's approved destinations and abort signal. The provider’s `chat.headers` handler receives projected model and caller context. The adapter intersects configured origins with the origins in the host grant.
- `getAuth()` returns only the wrapper's designated credential when the host grants that hook the slot. Account objects stored as JSON and API keys as strings are supported. The vendor's refresh callback can return a credential update. Static text, password and select prompts and direct or browser-code/browser-auto authorization work via `auth.interactive@1`. Set `loginMethods` to an explicit name-to-index map, for example `{api: 0}`, and scope `auth.callback` to the selected credential. The adapter does not start an interactive desktop UI, know a vendor's device flow, or discover vendor-specific dependencies. Login flows support dynamic `ask(inputs)` questions and declarative `when` conditions.
- `auth.usage` supplies quota windows and optional read-only card output. `auth.action` receives only an action ID currently listed by the card after the host authorizes the operation. `auth.checkin` and `auth.calls` need their own capabilities and credential scopes. Authentication writes use the corresponding standard Mixin scope. The bridge does not log credential values or expose the local account database.
- `tool` entries require a closed JSON `inputSchema` for arguments. A tool with no arguments can omit it. Existing Zod shapes are accepted only if the author supplies the matching JSON Schema explicitly. `search` entries support `execute` and optional `read`. An auth-bound search may only bind to the wrapper's provider.
- Unknown hooks and unsupported flows fail explicitly. The OpenCode application server, TUI commands, Bun shell and plugin loader hooks are outside this adapter.

## Pi

- `registerProvider(name, definition)` supports the explicitly selected provider's static models, a normal `baseUrl`, headers and the `openai-completions`, `openai-responses` or `anthropic-messages` wire API. The wrapper takes credential values from the Mixin slot. Pi-specific API-key placeholders are not resolved.
- `registerTool(definition)` accepts a JSON Schema-shaped parameter object and calls `execute(toolCallId, params, signal, onUpdate, ctx)` with no UI or progress callback. Tools use the standard Mixin namespace and require both tool grants.
- `on('before_provider_request', ...)` and `on('after_provider_request', ...)` receive scoped metadata via read-only gateway capabilities. Event callbacks must return no mutation. Arbitrary events, extensions requiring Pi settings/state APIs, custom `streamSimple`, Pi-native OAuth, dynamic registration, custom transports and Pi UI integration require an explicit port.

## Offline validation

From the market repository root, run:

```sh
node --test --test-name-pattern='optional OpenCode|optional Pi' scripts/test_mixin_sdk.mjs
MIXIN_TEST_HOST=/absolute/path/to/codex-mixin \
  node --test --test-name-pattern='offline packages exercise' scripts/test_mixin_sdk.mjs
```

The first command loads temporary local packages and exercises the negotiated callbacks. The second installs both packages into an isolated Mixin home and invokes their tools through the real CLI. The fixtures make no provider or registry requests.
