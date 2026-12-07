# Model Health & Stream Guard (`model-health-observer`)

Pure Rust declarative observer & stream guard plugin (`runtime: declarative`, zero child process).

## Features
- **Zero-Blocking Telemetry Aggregation**: Tracks per-`(provider, model)` TTFT, P95 latency, tokens/s, cache hit ratio, empty replies, and consecutive failures via a bounded non-blocking channel.
- **Auto-Failover Degradation**: Marks targets hitting configurable consecutive failure or slow P95 TTFT thresholds as `degraded` in Mixin's `HealthStore`.
- **Stream Guards**: Optional empty reasoning-only reply guard (turns silent empty completions into clean retryable failures) and `<think>...</think>` tag stripping.

## Install
```sh
codex-mixin plugin native install model-health-observer
```
