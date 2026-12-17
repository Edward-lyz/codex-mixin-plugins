# Calc (`calc`)

Exact arithmetic, unit conversion and calendar date math as host-dispatched Mixin actions (`ui.action@1`). A port of [`@magpie-community/tools-calc`](https://github.com/magpie-community/plugins/tree/main/packages/calc) 0.1.0: the upstream `calc.mjs` evaluator is shipped unchanged, and its three tools are exposed as actions.

No network, credentials, file or body access. All three actions are pure functions of their inputs.

## Actions

| Action | Input | Result |
| --- | --- | --- |
| `eval` | `expression` (required), `places` (optional, default 20) | Exact fraction and decimal of an arithmetic expression (`+ - * / % ^ **`, parentheses, `1e9`, `0x/0b/0o` literals, `1_000`, `abs floor ceil round trunc min max gcd lcm fact`). `rounded` reports when the decimal was cut. |
| `convert` | `value`, `from`, `to` (required), `places` (optional) | Exact conversion between data, time, length, CSS, mass, angle and temperature units. `value` may be an expression. |
| `date` | `date`, `add`, `to`, `timeZone` (all optional) | Weekday, ISO week, day of year and unix time of a date (ISO 8601, unix seconds/ms, or `now`); optional duration arithmetic on the real calendar; optional interval to a second date. `timeZone` is an IANA zone. |

## Versioning

The market pins the schema 1 compatibility package (`calc` 1.0.0) for older hosts and lists this negotiated package (`calc` 2.0.0, plugin API 1.0–1.1) under `negotiated`. Both expose the same three actions and the same evaluator; the 2.0.0 entry negotiates `ui.action@1` through the Mixin SDK.

## Source

- `calc.mjs` — upstream evaluator, unchanged.
- `index.mjs` — upstream `CalcTools` definitions plus the Mixin action adapter.
- `mixin-sdk.mjs` — copy of [`sdk/mixin-sdk.mjs`](../../sdk/mixin-sdk.mjs).

MIT licensed; see `LICENSE`.
