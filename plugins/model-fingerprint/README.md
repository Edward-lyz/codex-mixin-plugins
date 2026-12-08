# Model Fingerprint & Degradation Detector (`model-fingerprint`)

Runs ModelTrace v6 attribution locally and keeps a separate passive traffic baseline.

## Features
- **Zero-Cost Passive Monitoring**: Continuously tracks per-`(provider, model)` TTFT, token/s speed, reasoning token ratio, empty-reply rate, and upstream `reported_model` drift.
- **ModelTrace v6**: Runs three independently generated number-sequence challenges through Mixin's own transport and scores three usable responses with the upstream open-set inference engine. The pinned bank covers 22 GPT and Claude variants. Incomplete or low-confidence measurements are reported as inconclusive. Active measurements are evidence for review and do not change routing.
- **Closed-Loop Failover Integration**: Writes `suspected_substitution` / `degraded` health records directly into Mixin's `HealthStore`, automatically routing failover traffic around unhealthy primaries.
- **Local Evidence Ledger & Native UI**: Renders summary cards, probe evidence table, and passive baseline table natively in GPUI and Web Panel.

## Install
```sh
codex-mixin plugin install model-fingerprint
codex-mixin plugin probe --id=model-fingerprint --provider=<provider> --model=<model>
```

Use a Mixin build with the 4,096-token probe limit to collect complete sequences. The vendored challenge generator, inference engine and unified bank are byte-for-byte copies from [xqy2006/ModelTrace at 09a0ae5](https://github.com/xqy2006/ModelTrace/tree/09a0ae5009d943aa6cb5dd3c914b83b7e70826ac), under its [MIT license](vendor/modeltrace/LICENSE).
