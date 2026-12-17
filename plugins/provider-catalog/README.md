# Provider Model Catalogues (`provider-catalog`)

Offline provider model catalogues ported from [`magpie-providers-hub`](https://www.npmjs.com/package/magpie-providers-hub) 0.13.28 (a third-party Magpie adaptation of [iJetLi/dsh-providers-hub](https://github.com/iJetLi/dsh-providers-hub)). The upstream package ships 16 provider channel modules whose static `fallbackModels` tables list the models each channel knows without signing in. This plugin freezes those tables into `catalog.mjs` and exposes them through two host-dispatched actions (`ui.action@1`).

No network, credentials, file or body access: only the bundled data is read. The upstream login, quota and request-forwarding code is not shipped.

## Actions

| Action | Input | Result |
| --- | --- | --- |
| `list_channels` | none | `channels[]` (`id`, `displayName`, `modelCount`, `models`), `errors`, `channelCount`, `totalModels`. |
| `channel_catalog` | `channel` (required string, e.g. `qiniu`, `astudio`, `today`) | One channel's `id`, `displayName`, `modelCount` and `models` table. |

## Bundled channels

`qiniu` (91), `astudio` (2), `accio` (15), `loomy` (8), `marvis` (1), `lobsterai` (19), `monkeycode` (9), `monkeycode-intl` (9), `coze` (14), `magicrew` (0), `magicrew-intl` (0), `autoclaw` (6), `autoclaw-cn` (6), `qwenwork-intl` (3), `today` (3), `today-intl` (3) — 189 model entries in total. `magicrew` and `magicrew-intl` ship no offline fallback table upstream, so their `models` is empty.

## Versioning

The market pins the schema 1 compatibility package (`provider-catalog` 1.0.0) for older hosts and lists this negotiated package (`provider-catalog` 2.0.0, plugin API 1.0–1.1) under `negotiated`. Both ship the same `catalog.mjs` and actions.

## Source and attribution

- `catalog.mjs` — generated from the upstream channel modules' `fallbackModels` tables.
- `index.mjs` — the Mixin action adapter.
- `mixin-sdk.mjs` — copy of [`sdk/mixin-sdk.mjs`](../../sdk/mixin-sdk.mjs).
- `LICENSE`, `NOTICE.md`, `LICENSES/` — upstream MIT license, attribution notice and third-party licenses.

MIT licensed; see `LICENSE` and `NOTICE.md`.
