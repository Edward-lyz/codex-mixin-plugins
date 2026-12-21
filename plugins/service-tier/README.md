# 服务档位 · Service Tier Policy

适用于 Chat Completions 和 Responses 入口。默认透传 `service_tier`。下面的示例仅在 `oneapi` 供应商上移除该字段，适合不接受这个参数的中转站。

```sh
codex-mixin plugin plan service-tier --json
codex-mixin plugin install service-tier --grant gateway.on_begin@1 --grant gateway.on_provider@1 --grant gateway.request_options@1
codex-mixin plugin config set --id service-tier --values-json '{"policy":"filter","provider":"oneapi"}'
```

| `policy` | 行为 |
| --- | --- |
| `pass` | 保留客户端请求 |
| `filter` | 移除档位，让上游使用默认值 |
| `block` | 拒绝指定 `priority`、`fast`、`flex` 或 `ultrafast` 的请求 |
| `force_priority`、`force_flex`、`force_ultrafast` | 写入指定档位。需上游支持，价格可能改变 |

`model` 按客户端请求的完整名称匹配。`provider` 使用供应商 ID。两个筛选项均可留空。指定供应商时，每次尝试按实际候选判断。命中 `block` 会终止整轮请求。

使用 [Magpie Community service-tier 0.2.1](https://github.com/magpie-community/plugins/blob/93faba4957195665fac4b986369d57ec1d551708/packages/service-tier/service-tier.middleware.js) 的原版档位策略。Mixin 使用自己的设置界面，并支持在选定供应商后拒绝请求。上游版权见 [MIT 许可](LICENSE)。
