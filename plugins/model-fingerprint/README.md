# Model Fingerprint & Degradation Detector (`model-fingerprint`)

A manual probe asks the selected provider/model three fresh [Dubias](https://lm.ikale.io/docs/sdk/) number-sequence challenges. Mixin validates the selected target, enforces the daily budget (30 rounds by default), and dispatches the three requests using that provider's credentials. The plugin receives the observations and scores their **visible replies** locally. It does not connect to the gateway, receive provider credentials, or send anything to Dubias.

On a negotiating host, review the plugin's permissions in the market before installing. Use **Run Probe** in the plugin panel, or run:

```sh
codex-mixin plugin probe --id=model-fingerprint --provider=<provider> --model=<model>
```

The market still offers the pinned 1.2.1 package to older hosts. When migrating to 2.0.0, Mixin copies the existing ledger into the negotiated plugin's private data directory. The plugin preserves the original bytes in `fingerprint-db.before-stable-api-1.0.json` before replacing a ledger for the first time. **Export Evidence JSON** shows all local evidence; **Export Model Evidence JSON** limits the output to the selected provider/model. **Reset Baselines** clears the current ledger after confirmation.

Active probing requires Node.js 22+. If Mixin selects an older Node, set `CODEX_MIXIN_NODE` to the absolute path of a Node 22+ binary and restart Mixin. An unsupported runtime or missing reference fails before any challenge is sent. Passive monitoring, UI, export and reset still work on Node 18+ without loading the SDK. The former ModelTrace engine is available in the [pinned 1.1.0 archive](https://raw.githubusercontent.com/Edward-lyz/codex-mixin-plugins/d01788377644b07011e9735777052dc6e3a8bb88/dist/model-fingerprint-1.1.0.tar.gz).

## Reading the evidence

- **Ranked:** three distinct challenges with normally completed, SDK-accepted numeric replies. Dubias accepts the longest valid run of at least `max(80, ceil(requested × 0.55))` integers in 1–355, scoring at most the requested count. `top_candidate` and `target_rank` compare against **83 pinned references**, not every possible model. `probability` is calibrated **within this bank**; there is no open-set acceptance threshold or “unknown” probability.
- **Inconclusive:** partial, malformed, truncated or non-model-like replies cannot establish a result. The same is true for an uncalibrated ranking or a requested ID outside the bank (including private aliases; no fuzzy mapping). Export includes the SDK `decision` and a `reject_reason`. A full ranking for an unknown ID can still show a top reference; it says nothing about substitution.
- New rows use method `Dubias`, status `ranked`/`inconclusive`, and leave the old `attributed_model`/`unknown_probability` fields null. Historical rows keep their original fields. The latest 100 probe records remain local; raw probe answers are not retained.
- **No active rank changes routing**, including a different top candidate. The passive observer receives only approved attempt fields: provider/model IDs, the reported model ID, token counts, timings, and error/empty-reply flags. Reported-model mismatch, speed/reasoning changes and latency spikes can still produce time-limited health suggestions bound by Mixin to the observed target.

The TypeScript SDK and reference data are bundled once per plugin version. There is no runtime npm install, website lookup, cache refresh or background probe. Cold UI and passive traffic load neither the SDK nor the detector; the first active plan loads the reference, and subsequent probes in that sidecar reuse it. See [pinned sources, licenses and reproduction](vendor/dubias/README.md).
