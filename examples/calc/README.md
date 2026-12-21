# Calc (`calc`)

Exact arithmetic, unit conversion and calendar date math as Mixin actions and tools. The package ports [`@magpie-community/tools-calc`](https://github.com/magpie-community/plugins/tree/main/packages/calc) 0.1.0 and ships its `calc.mjs` evaluator.

No network, credentials, file or body access. All three actions are pure functions of their inputs.

## Actions

| Action | Input | Result |
| --- | --- | --- |
| `eval` | `expression` (required), `places` (optional, default 20) | Exact fraction and decimal of an arithmetic expression (`+ - * / % ^ **`, parentheses, `1e9`, `0x/0b/0o` literals, `1_000`, `abs floor ceil round trunc min max gcd lcm fact`). `rounded` reports when the decimal was cut. |
| `convert` | `value`, `from`, `to` (required), `places` (optional) | Exact conversion between data, time, length, CSS, mass, angle and temperature units. `value` may be an expression. |
| `date` | `date`, `add`, `to`, `timeZone` (all optional) | Weekday, ISO week, day of year and unix time of a date (ISO 8601, unix seconds/ms, or `now`); optional duration arithmetic on the real calendar; optional interval to a second date. `timeZone` is an IANA zone. |

## Versioning

This example is available locally. From the repository root, run `codex-mixin plugin install ./examples/calc --grant ui.action@1 --grant tool.list@1 --grant tool.call@1` on an API 1.1 host.

## Source

- `calc.mjs` — upstream evaluator, unchanged.
- `index.mjs` — upstream `CalcTools` definitions plus the Mixin tool and action adapters.
- `mixin-sdk.mjs` — copy of [`sdk/mixin-sdk.mjs`](../../sdk/mixin-sdk.mjs).

MIT licensed; see `LICENSE`.
