# WorkBuddy Proxy (`workbuddy-proxy`)

Native provider plugin for **WorkBuddy China (CodeBuddy plan)** (`copilot.tencent.com/v2`) and **WorkBuddy International** (`www.workbuddy.ai/v2`).

## Features
- **Rust Native Fast-Path Streaming**: Plugin prepares auth & signing headers with TTL caching; all HTTP/2 + SSE streaming runs directly inside `codex-mixin`'s Rust `UpstreamAccess` with zero JS proxy overhead.
- **Credentials**: Configure an API key or OAuth access token in the plugin settings. For OAuth, provide the WorkBuddy user ID and, for enterprise accounts, the enterprise ID and domain. Secrets are supplied by Mixin. When no secret is configured, desktop sign-in is read by default; disable this with `use_desktop_auth`. Encrypted desktop files require an API key or OAuth token.
- **Enterprise Support**: Optional `X-Enterprise-Id`, `X-Tenant-Id`, and cloud enterprise host routing.
- **Native Quota Integration**: Surfaces WorkBuddy credit windows directly inside `codex-mixin quota --json`, GPUI Quota Cards, and Web Panel quota rings.

Node.js 18 or newer is required for the built-in Fetch API. OAuth tokens must be renewed in settings when they expire.

## Install
```sh
codex-mixin plugin install workbuddy-proxy
```
