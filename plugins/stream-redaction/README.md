# Stream Redaction Guard (`stream-redaction`)

Pure Rust declarative middleware plugin (`runtime: declarative`, zero child process) for PII and secret redaction with lossless streaming restoration.

## Features
- **Zero External Runtime**: Runs natively inside `codex-mixin`'s Rust hot path with microsecond latency.
- **Prompt-Cache Safe**: Generates session-deterministic HMAC placeholders (`<<M:KEY:xxxxxxxx>>`) keyed by `session_id` so multi-turn prompt prefixes remain byte-identical.
- **Bounded 64B Lookahead Streaming Restoration**: Seamlessly restores placeholders split across arbitrary SSE chunks without buffering complete responses.
- **Granular Controls**: Toggle built-in rules (API keys, GitHub tokens, AWS keys, JWTs, RFC1918 private IPs, CN mobile numbers), add custom regexes, and scope by provider allow/exclude list.

## Install
```sh
codex-mixin plugin native install stream-redaction
```
