# WorkBuddy Proxy (`workbuddy-proxy`)

Native provider plugin for **WorkBuddy China (CodeBuddy plan)** (`copilot.tencent.com/v2`) and **WorkBuddy International** (`www.workbuddy.ai/v2`).

## Features
- **Rust Native Fast-Path Streaming**: Plugin prepares auth & signing headers with TTL caching; all HTTP/2 + SSE streaming runs directly inside `codex-mixin`'s Rust `UpstreamAccess` with zero JS proxy overhead.
- **Account sign-in**: Select the region, save it, then choose **Browser Sign-in** in the plugin details. Mixin opens the official WorkBuddy login page and stores the resulting session in its encrypted plugin credential store. The CLI equivalent is `codex-mixin plugin action --id=workbuddy-proxy --action=browser_login` on a machine with a default browser. Without browser or manually configured account credentials, the plugin reuses a readable local WorkBuddy Desktop session by default. For encrypted WorkBuddy Desktop sessions, use **Browser Sign-in**.
- **Manual credentials**: An API key can serve inference alongside a signed-in account for credits. A manually configured OAuth access token needs the WorkBuddy user ID and, for enterprise accounts, the enterprise ID and domain.
- **Enterprise Support**: Optional `X-Enterprise-Id`, `X-Tenant-Id`, and cloud enterprise host routing.
- **Credits and daily check-in**: The plugin details fetch current account credits and show the Beijing-day check-in status. **Daily Check-in** claims the active WorkBuddy China campaign for a personal account and refreshes the credit balance. An already-claimed day returns the upstream status. To run it from the CLI, use `codex-mixin plugin action --id=workbuddy-proxy --action=daily_checkin`.
- **Native Quota Integration**: Plan, extra and prepaid credits appear in `codex-mixin quota --json` and the native quota UI as reported by WorkBuddy. Account credit endpoints use OAuth or a readable desktop sign-in even when an API key is configured for inference.

Mixin Desktop bundles Node.js. The standalone Mixin CLI requires Node.js 18 or newer for this plugin. Browser sessions renew automatically while WorkBuddy accepts their refresh tokens. WorkBuddy Desktop manages renewal of its own local session, which Mixin re-reads for each request. Manually configured OAuth tokens can be replaced in settings.

## Install
```sh
codex-mixin plugin install workbuddy-proxy
```
