# WorkBuddy Proxy (`workbuddy-proxy`)

Native provider plugin for **WorkBuddy China (CodeBuddy plan)** (`copilot.tencent.com/v2`) and **WorkBuddy International** (`www.workbuddy.ai/v2`).

## Features
- **Rust Native Fast-Path Streaming**: Plugin prepares auth & signing headers with TTL caching; all HTTP/2 + SSE streaming runs directly inside `codex-mixin`'s Rust `UpstreamAccess` with zero JS proxy overhead.
- **3 Credential Modes**: API Key (`X-API-Key` + `Authorization: Bearer` + `X-User-Id`), OAuth Access Token, or local unencrypted WorkBuddy Desktop sign-in.
- **Enterprise Support**: Optional `X-Enterprise-Id`, `X-Tenant-Id`, and cloud enterprise host routing.
- **Native Quota Integration**: Surfaces WorkBuddy credit windows directly inside `codex-mixin quota --json`, GPUI Quota Cards, and Web Panel quota rings.

## Install
```sh
codex-mixin plugin native install workbuddy-proxy
```
