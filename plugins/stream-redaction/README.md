# Stream Redaction Guard (`stream-redaction`)

Pure Rust declarative middleware plugin (`runtime: declarative`, zero child process) for PII and secret redaction with lossless streaming restoration.

## Features
- **Zero External Runtime**: Runs natively inside `codex-mixin`'s Rust hot path with microsecond latency.
- **Prompt-Cache Safe**: Generates session-deterministic HMAC placeholders (`<<M:KEY:xxxxxxxx>>`) keyed by `session_id` so multi-turn prompt prefixes remain byte-identical.
- **Bounded 64B Lookahead Streaming Restoration**: Seamlessly restores placeholders split across arbitrary SSE chunks without buffering complete responses.
- **Granular Controls**: Toggle built-in rules (API keys, GitHub tokens, AWS keys, JWTs, RFC1918 private IPs, CN mobile numbers), add custom regexes, and scope by provider allow/exclude list.
- **Installation-Scoped Metrics**: The detail view reads this installation's mask and restore counters. Resetting them does not reset another plugin's counters.

## Install the scoped version

Use a CLI and gateway that support `extensions.plan@1`.

```sh
codex-mixin plugin plan stream-redaction --json
codex-mixin plugin install stream-redaction --approve-plan '<plan_digest>' \
  --grant extensions.plan@1 --grant declarative.rules@1 \
  --grant request.policy@1 --grant stream.policy@1 \
  --grant metrics.own@1 --grant ui.view@1 --grant operation.bind@1 \
  --grant-scope protect --grant-scope masked --grant-scope restored \
  --grant-scope redaction-detail --grant-scope reset_telemetry
codex-mixin plugin view stream-redaction --json
codex-mixin plugin action --id stream-redaction --action reset_telemetry --confirm
```

To upgrade a compatibility installation, use `plugin plan --update stream-redaction --json` and pass the same approval arguments to `plugin update stream-redaction`. The market's schema-1 archive remains available for older gateways. Legacy shared counters are not attributed to the new installation.
