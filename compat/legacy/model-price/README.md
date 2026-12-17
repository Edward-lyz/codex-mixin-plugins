# Model Price Matcher (`model-price`) — schema 1 compatibility package

The schema 1 package pinned in the market; a plain install uses it on every host. It exposes the same `match_model` action as `plugins/model-price`, backed by the unchanged `matcher.js` from [`magpie-models-price`](https://www.npmjs.com/package/magpie-models-price) 2.1.27 (MIT, author zrtzrt).

This package is frozen: a plain install keeps using it on every host, and the schema 2 package (`model-price` 2.0.0) is installed only when the host explicitly approves its `ui.action@1` grant (`codex-mixin plugin install model-price --grant ui.action@1`). The source is kept here so the pinned tarball `dist/model-price-1.0.0.tar.gz` can be rebuilt byte-for-byte.

MIT licensed; see `LICENSE`.
