# 模型映射 · Model Map

客户端继续用原名发请求，网关改用同一供应商的另一个已启用模型。适合旧模型下线前的平滑迁移。必须先在该供应商启用两个模型，目标模型价格可能不同。

```sh
codex-mixin plugin plan model-map --json
codex-mixin plugin install model-map --grant gateway.on_begin@1 --grant gateway.model_map@1
codex-mixin plugin config set --id model-map --values-json '{"mapping":["small-demo=large-demo"]}'
```

使用 Mixin 模型目录中的完整名称。每项为 `原名=目标名`，或 `/正则/=替换值`，例如 `/^old-(.*)-demo$/=new-$1-demo`。精确匹配优先，多条规则可连续映射。遇到重复目标时停止，最多映射 16 次。默认规则为空，设置 `{"mapping":[]}` 即可恢复透传。上游目标未启用或跨供应商时，网关会拒绝本次改写。需要在不同供应商间切换时请配置故障转移。

使用 [Magpie Community model-map 0.1.2](https://github.com/magpie-community/plugins/blob/93faba4957195665fac4b986369d57ec1d551708/packages/model-map/model-map.middleware.js) 的映射逻辑。Mixin 负责原名回显与目录校验。上游版权见 [MIT 许可](LICENSE)。
