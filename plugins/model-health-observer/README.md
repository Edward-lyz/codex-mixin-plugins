# Model Health & Stream Guard (`model-health-observer`)

Pure Rust declarative observer & stream guard plugin (`runtime: declarative`, zero child process).

## Features
- **Scoped Telemetry**: The detail view shows this installation's upstream attempts, failures, and empty replies. The gateway's health evaluator tracks failure streaks and TTFT separately by target.
- **Auto-Failover Degradation**: Marks targets hitting configurable consecutive failure or slow P95 TTFT thresholds as `degraded` in Mixin's `HealthStore`.
- **Stream Guards**: Optional empty reasoning-only reply guard (turns silent empty completions into clean retryable failures) and `<think>...</think>` tag stripping.

## Install the scoped version

Use a CLI and gateway that support `extensions.plan@1`. The stream guard requires body read/write access. The attempt subscription reads attempt count, failures, empty replies and TTFT; the health evaluator uses TTFT and failures to suggest degradation.

```sh
codex-mixin plugin plan model-health-observer --json
codex-mixin plugin install model-health-observer --approve-plan '<plan_digest>' \
  --grant extensions.plan@1 --grant declarative.rules@1 \
  --grant request.policy@1 --grant stream.policy@1 --grant observe.attempt@1 \
  --grant health.suggest@1 --grant metrics.own@1 --grant ui.view@1 --grant operation.bind@1 \
  --grant-scope guard --grant-scope attempts --grant-scope attempt-count \
  --grant-scope error-count --grant-scope empty-count --grant-scope health-detail \
  --grant-scope clear_health --grant-scope reset_telemetry
codex-mixin plugin view model-health-observer --json
codex-mixin plugin action --id model-health-observer --action clear_health --confirm
```

To upgrade a compatibility installation, use `plugin plan --update model-health-observer --json` and pass the same approval arguments to `plugin update model-health-observer`. The schema-1 archive remains available for older gateways.
