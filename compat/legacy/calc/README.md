# Calc (`calc`) — schema 1 compatibility package

The schema 1 package pinned in the market; a plain install uses it on every host. It exposes the same three `ui.action@1` actions (`eval`, `convert`, `date`) as `plugins/calc`, backed by the unchanged upstream `calc.mjs` evaluator from [`@magpie-community/tools-calc`](https://github.com/magpie-community/plugins/tree/main/packages/calc) 0.1.0.

This package is frozen: a plain install keeps using it on every host, and the schema 2 package (`calc` 2.0.0) is installed only when the host explicitly approves its `ui.action@1` grant (`codex-mixin plugin install calc --grant ui.action@1`). The source is kept here so the pinned tarball `dist/calc-1.0.0.tar.gz` can be rebuilt byte-for-byte.

MIT licensed; see `LICENSE`.
