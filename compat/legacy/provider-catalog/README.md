# Provider Model Catalogues (`provider-catalog`) — schema 1 compatibility package

The schema 1 package pinned in the market; a plain install uses it on every host. It exposes the same `list_channels` and `channel_catalog` actions as `plugins/provider-catalog`, serving the offline `fallbackModels` tables of [`magpie-providers-hub`](https://www.npmjs.com/package/magpie-providers-hub) 0.13.28 (MIT, DSH Providers Hub contributors; third-party adaptation of [iJetLi/dsh-providers-hub](https://github.com/iJetLi/dsh-providers-hub)) frozen in `catalog.mjs`.

This package is frozen: a plain install keeps using it on every host, and the schema 2 package (`provider-catalog` 2.0.0) is installed only when the host explicitly approves its `ui.action@1` grant (`codex-mixin plugin install provider-catalog --grant ui.action@1`). The source is kept here so the pinned tarball `dist/provider-catalog-1.0.0.tar.gz` can be rebuilt byte-for-byte.

MIT licensed; see `LICENSE`, `NOTICE.md` and `LICENSES/`.
