# Codex Mixin Official Plugin Market

Official native plugin repository and marketplace index (`market.json`) for [codex-mixin](https://github.com/Edward-lyz/codex-mixin).

## Official Plugins

| Plugin ID | Name | Runtime | Kinds | Description |
| --- | --- | --- | --- | --- |
| `workbuddy-proxy` | WorkBuddy Proxy | `node_stdio` | `provider` | WorkBuddy China (CodeBuddy) & International reverse-proxy provider with Rust native HTTP/SSE fast-path, live model discovery, and quota reporting. |
| `model-fingerprint` | Model Fingerprint & Degradation Detector | `node_stdio` | `observer`, `probe` | Hybrid passive baseline monitor + salted active challenge probes to detect model substitution / degradation and drive automatic failover. |
| `stream-redaction` | Stream Redaction Guard | `declarative` (Pure Rust) | `middleware` | Zero-process PII & secret redaction with session-deterministic placeholders (prompt-cache safe) and bounded 64B streaming restoration. |
| `model-health-observer` | Model Health & Stream Guard | `declarative` (Pure Rust) | `observer`, `middleware` | Zero-process TTFT/TPOT/cache telemetry observer with auto-failover degradation, empty-reply guard, and `<think>` tag stripping. |

## Quick Install

```sh
# Browse the market
codex-mixin plugin native market

# Install official plugins
codex-mixin plugin native install workbuddy-proxy
codex-mixin plugin native install model-fingerprint
codex-mixin plugin native install stream-redaction
codex-mixin plugin native install model-health-observer
```

Or open the **Plugins → Mixin Plugins** tab in the GPUI Desktop App or Web Control Panel for one-click install, settings forms, quota cards, and fingerprint probes.

## Submitting a Plugin

1. Add a directory under `plugins/<plugin-id>/` with a valid `mixin-plugin.json` (`schema_version: 1`).
2. Run `python3 scripts/build_market.py` to generate `dist/<plugin-id>-<version>.tar.gz` and update `market.json` SHA-256 digests.
3. Open a pull request.
