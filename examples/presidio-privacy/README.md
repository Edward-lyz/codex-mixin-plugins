# Presidio Privacy

This Mixin middleware calls a standalone, local [Presidio Analyzer](https://microsoft.github.io/presidio/analyzer/) service to detect personal data in text for selected providers. Mixin performs reversible masking and streaming restoration.

Run the analyzer at a numeric loopback origin:

```sh
docker run --rm -p 127.0.0.1:5002:3000 ghcr.io/data-privacy-stack/presidio-analyzer:latest
```

From the market checkout, install with an API 1.1 Mixin host and configure the provider IDs:

```sh
codex-mixin --no-tui plugin install ./examples/presidio-privacy --grant privacy.detect@1 --json
codex-mixin --no-tui plugin config set --id presidio-privacy \
  --values-json '{"providers_include":["example-provider"]}' --json
```

Options include `providers_include`, `analyzer_url` (default `http://127.0.0.1:5002`), `language` (default `en`) and `min_score` (default 0.5). The provider list starts empty. Analyzer errors block outgoing requests to selected providers. The adapter converts Presidio's Unicode code-point offsets to UTF-8 byte ranges and sends input only to the configured loopback analyzer.
