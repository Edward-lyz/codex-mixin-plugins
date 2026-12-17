# Model Price Matcher (`model-price`)

Offline model-name matching and Beijing-time peak/off-peak classification, ported from [`magpie-models-price`](https://www.npmjs.com/package/magpie-models-price) 2.1.27 `matcher.js`. The upstream `matcher.js` is shipped unchanged; its pure functions are exposed through one host-dispatched action (`ui.action@1`).

No network, credentials, file or body access. The action is a pure function of its inputs; `matcher.js` only derives path constants from the environment at load time and performs no I/O.

## Action

| Action | Input | Result |
| --- | --- | --- |
| `match_model` | `target` (required string), `catalog` (required JSON string of price entries `[{provider, model, name, cost:{input, output, cache_read, cache_write}}]`; the schema 2 host caps every string field at 4096 bytes, so keep the catalog to a few dozen entries or compact it — the schema 1 package has no such cap), `providerId` (optional string), `at` (optional unix ms number) | `target`, `cleaned` model name, the selected catalog entry or `null`, `confidence` and `reason`, the `peak` rule for the matched model, and — when the rule is hourly and `at` is given — the Beijing-time `offPeak` status at that timestamp. |

## Versioning

The market pins the schema 1 compatibility package (`model-price` 1.0.0) for older hosts and lists this negotiated package (`model-price` 2.0.0, plugin API 1.0–1.1) under `negotiated`. Both expose the same `match_model` action backed by the same `matcher.js`.

## Source

- `matcher.js` — upstream matcher, unchanged (MIT, author zrtzrt).
- `index.mjs` — the Mixin action adapter.
- `mixin-sdk.mjs` — copy of [`sdk/mixin-sdk.mjs`](../../sdk/mixin-sdk.mjs).

MIT licensed; see `LICENSE`.
