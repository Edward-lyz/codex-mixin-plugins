# Model Fingerprint & Degradation Detector (`model-fingerprint`)

A manual probe asks the selected provider/model three fresh [Dubias](https://lm.ikale.io/docs/sdk/) number-sequence challenges. Mixin sends the requests using its existing transport, credentials and daily probe budget (30 rounds by default; three requests per round). The plugin scores only the **visible replies to those challenges** on-device. Normal conversations, reasoning text and credentials are never sent to Dubias or used for scoring. A probe may consume the selected provider's tokens.

```sh
codex-mixin plugin install model-fingerprint
codex-mixin plugin probe --id=model-fingerprint --provider=<provider> --model=<model>
```

Active probing requires Node.js 22+ and a host with a 4,096-token probe allowance. If Mixin picks an older system Node, set `CODEX_MIXIN_NODE` to the absolute path of a Node 22+ binary and restart Mixin. The plugin fails during planning **before sending challenges** on an unsupported runtime or a missing reference. The host counts the *attempt* before planning; the plugin cannot refund it. Passive monitoring, UI, export and reset still work on the host's Node 18+ baseline without loading the SDK. If you need the former ModelTrace engine, the [pinned 1.1.0 archive](https://raw.githubusercontent.com/Edward-lyz/codex-mixin-plugins/d01788377644b07011e9735777052dc6e3a8bb88/dist/model-fingerprint-1.1.0.tar.gz) remains available at the prior revision.

## Reading the evidence

- **Ranked:** three distinct challenges, normal completion, and SDK-accepted numeric replies. Dubias accepts the longest valid run of at least `max(80, ceil(requested × 0.55))` integers in 1–355, scoring at most the requested count. `top_candidate` and `target_rank` compare against **83 pinned references**, not every possible model. `probability` is calibrated **within this bank**; there is no open-set acceptance threshold or “unknown” probability.
- **Inconclusive:** partial, malformed, truncated or non-model-like replies cannot establish a result. The same is true for an uncalibrated ranking or a requested ID outside the bank (including private aliases; no fuzzy mapping). Export includes the SDK `decision` and a `reject_reason`. A full ranking for an unknown ID can still show a top reference; it says nothing about substitution.
- New rows use method `Dubias`, status `ranked`/`inconclusive`, and leave the old `attributed_model`/`unknown_probability` fields null. Historical ModelTrace rows keep their original labels, probabilities and export fields. The latest 100 probe records remain local; raw probe answers are not retained.
- **No active rank changes routing**, including a different top candidate. The separate passive observer is unchanged: configured reported-model mismatch, speed/reasoning changes and latency spikes can still produce time-limited health signals. Its dashboard, settings, evidence export and reset actions work as before.

The TypeScript SDK and reference data are bundled once per plugin version. No runtime npm install, website lookup, cache refresh, background probe or extra permission is needed. Cold UI and passive traffic load neither the SDK nor the detector; the first active plan loads the reference, and subsequent probes in that sidecar reuse it. See [pinned sources, licenses and reproduction](vendor/dubias/README.md).
