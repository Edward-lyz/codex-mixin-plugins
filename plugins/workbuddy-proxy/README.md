# WorkBuddy Proxy (`workbuddy-proxy`)

Native provider plugin for **WorkBuddy China (CodeBuddy plan)** (`copilot.tencent.com/v2`) and **WorkBuddy International** (`www.workbuddy.ai/v2`).

## Features
- **Rust Native Fast-Path Streaming**: Plugin prepares auth & signing headers with TTL caching; all HTTP/2 + SSE streaming runs directly inside `codex-mixin`'s Rust `UpstreamAccess` with zero JS proxy overhead.
- **Credentials**: Configure an API key or OAuth access token in the plugin settings. For OAuth, provide the WorkBuddy user ID and, for enterprise accounts, the enterprise ID and domain. Secrets are supplied by Mixin. When no secret is configured, desktop sign-in is read by default; disable this with `use_desktop_auth`. Encrypted desktop files require an API key or OAuth token.
- **Enterprise Support**: Optional `X-Enterprise-Id`, `X-Tenant-Id`, and cloud enterprise host routing.
- **Credits and daily check-in**: The plugin details fetch current account credits and show the Beijing-day check-in status. **Daily Check-in** claims the active WorkBuddy China campaign for a personal account and refreshes the credit balance. An already-claimed day returns the upstream status. To run it from the CLI, use `codex-mixin plugin action --id=workbuddy-proxy --action=daily_checkin`.
- **Native Quota Integration**: Plan, extra and prepaid credits appear in `codex-mixin quota --json` and the native quota UI as reported by WorkBuddy. Account credit endpoints use OAuth or a readable desktop sign-in even when an API key is configured for inference.

Mixin Desktop bundles Node.js. The standalone Mixin CLI requires Node.js 18 or newer for this plugin. OAuth tokens must be renewed in settings when they expire.

## Install
```sh
codex-mixin plugin install workbuddy-proxy
```
