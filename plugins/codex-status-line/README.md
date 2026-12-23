# Codex Status Line

通过本地 Chrome DevTools Protocol (CDP) 在 Codex 桌面端输入框底部挂载一条轻量状态栏，实时显示：

- **输出速度**（`tok/s`）
- **总 Token 与缓存命中率**（如 `2.8M tok · 缓存命中 92%`）
- **预估花费**（如 `$0.42`，直接复用 `codex-mixin` 网关 `usage.sqlite3` 的实时计费结果）

## 前置条件

以带 `--remote-debugging-port=9222` 参数的方式启动 Codex 桌面端（也可安装插件后直接在插件面板点击 **带 CDP 端口启动 App**）：

```sh
APP_PATH=$(defaults read com.openai.codex LastRunAppBundlePath)
BIN_NAME=$(plutil -extract CFBundleExecutable raw "$APP_PATH/Contents/Info.plist")
"$APP_PATH/Contents/MacOS/$BIN_NAME" --remote-debugging-port=9222 >/dev/null 2>&1 &
```

## 安装与使用

```sh
codex-mixin --no-tui plugin plan codex-status-line --json
# 将上面输出的 approval_digest 填入 --approve-plan
codex-mixin --no-tui plugin install codex-status-line \
  --approve-plan <APPROVAL_DIGEST> \
  --grant extensions.plan@1 \
  --grant observe.attempt@1 \
  --grant ui.view@1 \
  --grant ui.action@1 \
  --grant-scope status-line-attempt
# 立即向当前已打开的 Codex 窗口注入并刷新一次
codex-mixin --no-tui plugin action --id codex-status-line --action inject_now --json
# 需要清理页面注入的 DOM 与 Observer 时可执行
codex-mixin --no-tui plugin action --id codex-status-line --action remove_status_line --json
```

## 配置项

| 配置键 | 默认值 | 说明 |
| --- | --- | --- |
| `cdp_port` | `9222` | 本地 CDP 监听端口（仅连接 `127.0.0.1`） |
| `scope` | `session` | 统计口径：`session`（按当前打开的会话实时切换，缓存最近 120 个活跃会话）或 `today`（今日全部会话累计） |
| `enabled_injection` | `true` | 每次请求完成后是否自动刷新状态栏 |
