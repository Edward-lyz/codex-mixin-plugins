# Cache Usage Observer

This pure Rust example subscribes to `attempt.finished` and sums only `usage.input_tokens` and `usage.cached_tokens`. It displays both counts and the share of input tokens served from cache. The ratio remains unavailable until input usage is reported. The package has no sidecar, body access, credentials, network access, or health write permission.

From the plugin repository root, with an extensions-capable CLI and gateway:

```sh
codex-mixin plugin plan ./examples/cache-observer --json
codex-mixin plugin install ./examples/cache-observer --approve-plan '<plan_digest>' \
  --grant extensions.plan@1 --grant observe.attempt@1 --grant metrics.own@1 --grant ui.view@1 \
  --grant-scope usage --grant-scope input --grant-scope cached \
  --grant-scope cache-ratio --grant-scope cache-detail
codex-mixin plugin view cache-observer --json
```

The market build also produces `dist/cache-observer-1.0.0.tar.gz`. There is no schema-1 variant, so the example has no entry in `market.json`.
