# Codex Mixin Official Plugin Market

Official native plugin repository and marketplace index (`market.json`) for [codex-mixin](https://github.com/Edward-lyz/codex-mixin).

## Official Plugins

| Plugin ID | Name | Runtime | Kinds | Description |
| --- | --- | --- | --- | --- |
| `workbuddy-proxy` | WorkBuddy Proxy | `node_stdio` | `provider` | WorkBuddy China (CodeBuddy) & International reverse-proxy provider with Rust native HTTP/SSE fast-path, live model discovery, and quota reporting. |
| `model-fingerprint` | Model Fingerprint & Degradation Detector | `node_stdio` | `observer`, `probe` | Host-dispatched manual probes with local Dubias rankings and per-model evidence; only passive attempt anomalies can affect failover. |
| `stream-redaction` | Stream Redaction Guard | `declarative` (Pure Rust) | `middleware` | Zero-process PII & secret redaction with session-deterministic placeholders (prompt-cache safe) and bounded 64B streaming restoration. |
| `model-health-observer` | Model Health & Stream Guard | `declarative` (Pure Rust) | `observer`, `middleware` | Zero-process TTFT/TPOT/cache telemetry observer with auto-failover degradation, empty-reply guard, and `<think>` tag stripping. |

## Quick Install

```sh
# Browse the market
codex-mixin plugin market

# Install compatibility artifacts (no schema-2 plan approval)
codex-mixin plugin install workbuddy-proxy
codex-mixin plugin install model-fingerprint
codex-mixin plugin install stream-redaction
codex-mixin plugin install model-health-observer
```

The market keeps the compatibility package in its standard fields, so older hosts keep installing schema 1. For the negotiated versions of [Model Fingerprint](plugins/model-fingerprint/README.md), [Stream Redaction Guard](plugins/stream-redaction/README.md) and [Model Health & Stream Guard](plugins/model-health-observer/README.md), update the CLI **and gateway** to a host that supports `extensions.plan@1`. Preview the exact candidate with `codex-mixin plugin plan <plugin-id> --json`, then approve its digest, capabilities and scope IDs on install (or update). The Desktop and Web plugin tabs can also present the approval before installing.

[Cache Usage Observer](examples/cache-observer/README.md) is an installable, read-only example. It is not listed in the legacy market index because it has no schema-1 implementation.

## Submitting a Plugin

1. Add `plugins/<plugin-id>/mixin-plugin.json`. A schema-2 market entry needs a previously vetted schema-1 artifact pinned in `compat/legacy-market.json`; the market preserves that artifact and lists the schema-2 artifact under `negotiated`. Put compatibility-free schema-2 examples in `examples/<plugin-id>/`.
2. A package declaring `extensions` must use schema 2 and require `extensions.plan@1`. Validate the manifest without executing code using `codex-mixin plugin validate <directory>`.
3. Run `python3 scripts/build_market.py` to generate `dist/<plugin-id>-<version>.tar.gz`, validate legacy pins and update `market.json` SHA-256 digests.
4. Open a pull request.
