# Frozen Dubias snapshot

These are the unmodified [`lmfpd-sdk@0.2.2`](https://www.npmjs.com/package/lmfpd-sdk/v/0.2.2) JavaScript bundle (`index.js` renamed to `sdk.mjs`; [source revision](https://github.com/Ikaleio/dubias/tree/f5eab0c409da9a8253b311f84d742cb5b993cd48/sdk/ts)), and the detector from [`lmfpd-data@0.0.1796749542592`](https://www.npmjs.com/package/lmfpd-data/v/0.0.1796749542592), built 2026-12-08T16:48:54.050Z. Both packages specify MIT and ship [the same license](LICENSE). The SDK bundles [fzstd 0.1.1](https://www.npmjs.com/package/fzstd/v/0.1.1), also [MIT](LICENSE.fzstd).

The [SDK's local-directory mode](https://lm.ikale.io/docs/sdk/data/) reads two files and does not use a cache or the network. The published `bundle.json` contains the exact metadata needed by the scorer and is copied verbatim as `unified_bank.json` (no training samples shipped). The binary is the decompressed concatenation of the chunks in manifest order. The package-level and published per-file hashes below allow auditing independently of the market digest.

To reproduce in a scratch directory with npm, tar, sha256sum and zstd:

```sh
npm pack --ignore-scripts lmfpd-sdk@0.2.2 lmfpd-data@0.0.1796749542592 fzstd@0.1.1
sha256sum -c <<'DIGESTS'
e74fff35a47fb664df888662606b20b0ee25a7cc5c55f842e6df7424ba70cfc1  lmfpd-sdk-0.2.2.tgz
280f7506a59af627f05c2c06292f6caa85c26042e204d078778ce8c447b963a0  lmfpd-data-0.0.1796749542592.tgz
5ed2ee2d3439067be211d0093292c708a831045372342c897437e5a4997c45c5  fzstd-0.1.1.tgz
DIGESTS
mkdir sdk reference data
tar -xzf lmfpd-sdk-0.2.2.tgz -C sdk
tar -xzf lmfpd-data-0.0.1796749542592.tgz -C reference
cp sdk/package/index.js sdk.mjs
cp sdk/package/LICENSE LICENSE
cmp LICENSE reference/package/LICENSE
tar -xOzf fzstd-0.1.1.tgz package/LICENSE > LICENSE.fzstd
cp reference/package/bundle.json data/unified_bank.json
cat reference/package/chunks/shared_detector.bin.fa0688b020fc6af8.{0,1}.zst | zstd -dc > data/shared_detector.bin
sha256sum -c <<'DIGESTS'
8295a66031f296b729f40fba59af2d7ccaaa55e3e29e77229a725edba936a474  sdk.mjs
fdbbae39f73cb86b28f30cbc7568106ac07b497060800b9fefd094945fdc1d92  data/unified_bank.json
0dff1986e7b528e88d5674f4d05c8861cff05c0dabc1a6948966077f6e01a524  data/shared_detector.bin
DIGESTS
```

In the plugin repository run `python3 scripts/build_market.py` then `node --test scripts/test_model_fingerprint.mjs`. Set `MIXIN_TEST_HOST` to the Mixin CLI path for the loopback transport test and `MIXIN_TEST_OLD_NODE` to a Node 18 binary for the legacy-runtime checks.
