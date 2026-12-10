# Model Fingerprint & Degradation Detector (`model-fingerprint`)

A manual probe asks the selected provider/model three fresh [Dubias](https://lm.ikale.io/docs/sdk/) number-sequence challenges. The plugin resolves the exact provider-qualified model from the local Mixin catalog and streams the three challenges in parallel through the gateway. It requests disabled thinking on native Messages routes and low effort on translated reasoning routes, with a 1,536-token output cap. It closes a stream once the requested numeric sequence is available or the 24-second round deadline is reached. Only the **visible replies to those challenges** are scored on-device; nothing is sent to Dubias.

Use **Run Probe** in the plugin panel, or run these commands on hosts with the native-plugin CLI:

```sh
codex-mixin plugin install model-fingerprint
codex-mixin plugin probe --id=model-fingerprint --provider=<provider> --model=<model>
```

Mixin still applies its daily budget (30 rounds by default) before planning. Its current probe protocol requires one host-dispatched challenge, so a gateway round uses three samples plus one 16-token acknowledgement whose reply is ignored. The gateway supplies provider credentials; the plugin only connects over loopback. When the loopback catalog is unavailable, requires gateway authentication, or does not list the selected target, Mixin dispatches the three samples itself using its legacy transport. The sidecar discovers the gateway from the default `runtime.json` beside Mixin's config.

Active probing requires Node.js 22+. If Mixin selects an older Node, set `CODEX_MIXIN_NODE` to the absolute path of a Node 22+ binary and restart Mixin. An unsupported runtime or missing reference fails before any challenge is sent. Passive monitoring, UI, export and reset still work on Node 18+ without loading the SDK. The former ModelTrace engine is available in the [pinned 1.1.0 archive](https://raw.githubusercontent.com/Edward-lyz/codex-mixin-plugins/d01788377644b07011e9735777052dc6e3a8bb88/dist/model-fingerprint-1.1.0.tar.gz).

## Reading the evidence

- **Ranked:** three distinct challenges with SDK-accepted numeric replies. A reply is eligible if it ended normally or the plugin collected the full requested sequence before closing its stream. Dubias accepts the longest valid run of at least `max(80, ceil(requested × 0.55))` integers in 1–355, scoring at most the requested count. `top_candidate` and `target_rank` compare against **83 pinned references**, not every possible model. `probability` is calibrated **within this bank**; there is no open-set acceptance threshold or “unknown” probability.
- **Inconclusive:** partial, malformed, truncated or non-model-like replies cannot establish a result. The same is true for an uncalibrated ranking or a requested ID outside the bank (including private aliases; no fuzzy mapping). Export includes the SDK `decision` and a `reject_reason`. A full ranking for an unknown ID can still show a top reference; it says nothing about substitution.
- New rows use method `Dubias`, status `ranked`/`inconclusive`, and leave the old `attributed_model`/`unknown_probability` fields null. Gateway evidence also records each sample's outcome (for example, `sample_collected`, `timeout` or `http_429`). Historical ModelTrace rows keep their original fields. The latest 100 probe records remain local; raw probe answers are not retained.
- **No active rank changes routing**, including a different top candidate. The separate passive observer is unchanged: configured reported-model mismatch, speed/reasoning changes and latency spikes can still produce time-limited health signals. Its dashboard, settings, evidence export and reset actions work as before.

The TypeScript SDK and reference data are bundled once per plugin version. There is no runtime npm install, website lookup, cache refresh or background probe. Cold UI and passive traffic load neither the SDK nor the detector; the first active plan loads the reference, and subsequent probes in that sidecar reuse it. See [pinned sources, licenses and reproduction](vendor/dubias/README.md).
