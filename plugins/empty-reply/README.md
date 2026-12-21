# 空回复检测 · Empty Reply Guard

适用于上游只返回推理、空白或空消息，却告诉客户端本轮已完成的情况。启用后，网关将这种完成事件改为带 `empty_reply` 类型的失败事件。非流式请求会收到失败响应。工具调用、明确拒答、有效正文和因长度限制而截断的回复会保留。

```sh
codex-mixin plugin plan empty-reply --json
codex-mixin plugin install empty-reply --grant gateway.on_event@1
```

默认检查所有供应商。只想检查 OneAPI 时，将 `oneapi` 换成你自己的供应商 ID。

```sh
codex-mixin plugin config set --id empty-reply --values-json '{"providers_include":["oneapi"]}'
```

插件按事件检查，在一轮内只记住是否已有有效输出。它不会主动重发请求。客户端是否重试取决于客户端策略。根据上游模型名在交付前重发，请使用模型指纹插件。

使用 [Magpie Community empty-reply 0.1.1](https://github.com/magpie-community/plugins/blob/93faba4957195665fac4b986369d57ec1d551708/packages/empty-reply/empty-reply.middleware.js) 的原版事件判断。Mixin 入口补充了独立拒答事件、完整文本事件和供应商筛选。上游版权见 [MIT 许可](LICENSE)。
