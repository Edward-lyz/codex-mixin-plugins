# Model Fingerprint & Degradation Detector (`model-fingerprint`)

Hybrid passive telemetry observer + salted active challenge probe plugin for detecting silent model substitution, quantization, and degradation.

## Features
- **Zero-Cost Passive Monitoring**: Continuously tracks per-`(provider, model)` TTFT, token/s speed, reasoning token ratio, empty-reply rate, and upstream `reported_model` drift.
- **Salted 3-Challenge Active Probes**: Runs budget-capped (`max_daily_probes: 30`) dynamic challenges (strict JSON math, stateful code trace trap, exact constraint compliance) through Mixin's own transport—the plugin never sees any provider API keys.
- **Closed-Loop Failover Integration**: Writes `suspected_substitution` / `degraded` health records directly into Mixin's `HealthStore`, automatically routing failover traffic around unhealthy primaries.
- **Local Evidence Ledger & Native UI**: Renders summary cards, probe evidence table, and passive baseline table natively in GPUI and Web Panel.

## Install
```sh
codex-mixin plugin native install model-fingerprint
codex-mixin plugin native probe --id=model-fingerprint --provider=<provider> --model=<model>
```
