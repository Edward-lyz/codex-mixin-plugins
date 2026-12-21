# 工具参数兼容 · Tool Schema Compatibility

当中转站因函数参数中缺少 `required` 数组而拒绝请求时启用。会给带 `properties` 且缺少 `required` 的对象补 `required: []`，包括嵌套参数和无参数函数。保留已有必填字段、工具名称和工具选择。

```sh
codex-mixin plugin plan required-array --json
codex-mixin plugin install required-array --grant gateway.on_begin@1 --grant gateway.request_options@1
```

安装后直接生效。没有工具或无需修复的请求会原样通过。宿主在发送请求前验证工具结构，禁止插件通过该权限改变现有必填约束。

使用 [Magpie Community required-array 0.1.1](https://github.com/magpie-community/plugins/blob/93faba4957195665fac4b986369d57ec1d551708/packages/required-array/required-array.middleware.js) 的原版修复逻辑。上游版权见 [MIT 许可](LICENSE)。
