# Model Fingerprint & Degradation Detector (`model-fingerprint`)

## 排查同一入口的返回模型名变化

在 **2.3.0** 的模型详情中查看最近两个不同的返回名和累计变化次数。没有返回模型名的请求不计变化。先通过 **Export Model Evidence JSON** 确认实际的 `provider_id`、`model_id` 与 `last_reported_model`。

例如目标为 `oneapi/opus-5.5`，希望标记返回名含 `channel-b` 的请求，可在 **返回模型名告警** 中填写 `oneapi/opus-5.5=channel-b`。也可以执行以下命令，示例名称需换成实际值。

```sh
codex-mixin plugin config set --id model-fingerprint --values-json '{"reported_model_rules":"oneapi/opus-5.5=channel-b"}'
codex-mixin plugin health --json
```

目标精确匹配，名称片段忽略大小写，按字面匹配，多条规则用英文逗号分隔。清空设置可停止新增此类告警。命中后产生 `reported_model_rule` 健康信号，默认持续 30 分钟。仅有名称变化时只计数，原有跨模型家族检查仍独立生效。

## 交付前拦截与重发

2.3.0 默认处于 **仅告警**。要拦截当前回复，请在 CLI 和网关都支持 `gateway.on_attempt@1` 时批准该项权限。桌面与面板可以在安装或更新时勾选。旧宿主仍可观察名称，插件详情会标明拦截未启用。

首次安装时，在市场仓库根目录预览并核对摘要。下面的命令会安装本地源码包。已有安装用 `plugin plan --update model-fingerprint --json` 和 `plugin update model-fingerprint` 保持原来源。

```sh
codex-mixin plugin plan ./plugins/model-fingerprint --json
codex-mixin plugin install ./plugins/model-fingerprint --approve-plan '<plan_digest>' \
  --grant extensions.plan@1 --grant observe.attempt@1 --grant observe.reported_model@1 \
  --grant health.suggest@1 --grant probe.active@1 --grant ui.view@1 --grant ui.action@1 \
  --grant ui.target@1 --grant gateway.on_attempt@1 --grant-scope fingerprint-attempt
codex-mixin plugin config set --id model-fingerprint \
  --values-json '{"reported_model_rules":"oneapi/opus-5.5=channel-b","reported_model_action":"retry"}'
```

| 选项 | 命中时的行为 |
| --- | --- |
| `observe` | 照常交付，按请求结束时的报告更新基线与告警 |
| `retry` | 丢弃当前流，在同一目标上额外请求一次。再次命中则该目标失败 |
| `failover` | 跳到下一个已配置候选。没有候选时返回失败 |
| `reject` | 拒绝当前响应，不继续故障转移 |

重发可能再次计费，供应商内部已执行的动作也可能重复。网关只在向客户端交付前检查首次有效名称，报告缺失、名称过晚或两个渠道同名时无法靠名称区分。OneAPI 选择哪个实际渠道由 OneAPI 决定。

## Manual probes

A manual probe asks the selected provider/model three fresh [Dubias](https://lm.ikale.io/docs/sdk/) number-sequence challenges. Mixin validates the selected target, enforces the daily budget (30 rounds by default), and dispatches the three requests using that provider's credentials. The plugin receives the observations and scores their **visible replies** locally. It does not connect to the gateway, receive provider credentials, or send anything to Dubias.

On a negotiating host, review the plugin's permissions in the market before installing. Use **Run Probe** in the plugin panel, or run:

```sh
codex-mixin plugin probe --id=model-fingerprint --provider=<provider> --model=<model>
```

The market still offers the pinned 1.2.1 package to older hosts. On a verified same-source migration, Mixin copies the existing ledger into the negotiated plugin's private data directory. The plugin preserves the original bytes in `fingerprint-db.before-stable-api-1.0.json` before replacing a ledger for the first time. **Export Evidence JSON** shows all local evidence. **Export Model Evidence JSON** limits the output to the selected provider/model. **Reset Baselines** clears the current ledger after confirmation.

Active probing requires Node.js 22+. If Mixin selects an older Node, set `CODEX_MIXIN_NODE` to the absolute path of a Node 22+ binary and restart Mixin. An unsupported runtime or missing reference fails before any challenge is sent. Passive monitoring, UI, export and reset still work on Node 18+ without loading the SDK. The former ModelTrace engine is available in the [pinned 1.1.0 archive](https://raw.githubusercontent.com/Edward-lyz/codex-mixin-plugins/d01788377644b07011e9735777052dc6e3a8bb88/dist/model-fingerprint-1.1.0.tar.gz).

## Reading the evidence

- **Ranked:** three distinct challenges with normally completed, SDK-accepted numeric replies. Dubias accepts the longest valid run of at least `max(80, ceil(requested × 0.55))` integers in 1–355, scoring at most the requested count. `top_candidate` and `target_rank` compare against **83 pinned references**, not every possible model. `probability` is calibrated **within this bank**; there is no open-set acceptance threshold or “unknown” probability.
- **Inconclusive:** partial, malformed, truncated or non-model-like replies cannot establish a result. The same is true for an uncalibrated ranking or a requested ID outside the bank (including private aliases; no fuzzy mapping). Export includes the SDK `decision` and a `reject_reason`. A full ranking for an unknown ID can still show a top reference; it says nothing about substitution.
- New rows use method `Dubias`, status `ranked`/`inconclusive`, and leave the old `attributed_model`/`unknown_probability` fields null. Historical rows keep their original fields. The latest 100 probe records remain local; raw probe answers are not retained.
- **No active rank changes routing**, including a different top candidate. The passive observer receives only approved attempt fields: provider/model IDs, the reported model ID, token counts, timings, and error/empty-reply flags. Reported-model mismatch, speed/reasoning changes and latency spikes can still produce time-limited health suggestions bound by Mixin to the observed target.

The TypeScript SDK and reference data are bundled once per plugin version. There is no runtime npm install, website lookup, cache refresh or background probe. Cold UI and passive traffic load neither the SDK nor the detector; the first active plan loads the reference, and subsequent probes in that sidecar reuse it. See [pinned sources, licenses and reproduction](vendor/dubias/README.md).
