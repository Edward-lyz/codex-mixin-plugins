import http from 'node:http';
import { MixinError, serve } from './mixin-sdk.mjs';

// The local service must return one bounded Presidio analysis array per field.
const MAX_ANALYSIS_BYTES = 512 * 1024;
const MAX_SPANS = 512;
const ANALYZER_PATH = '/analyze';

function configuration(mixin) {
  let endpoint;
  try {
    endpoint = new URL(mixin.option('analyzer_url'));
  } catch {
    throw new MixinError('invalid_input', 'Invalid analyzer URL');
  }
  if (endpoint.protocol !== 'http:'
      || !['127.0.0.1', '[::1]'].includes(endpoint.hostname)
      || endpoint.username || endpoint.password || endpoint.search || endpoint.hash
      || endpoint.pathname !== '/') {
    throw new MixinError('invalid_input', 'Analyzer must be a numeric loopback HTTP origin');
  }
  const language = mixin.option('language');
  const threshold = mixin.option('min_score');
  if (typeof language !== 'string' || !/^[a-z]{2,3}(?:-[A-Za-z]{2,8})?$/.test(language)
      || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
    throw new MixinError('invalid_input', 'Invalid analyzer language or confidence threshold');
  }
  endpoint.pathname = ANALYZER_PATH;
  return { endpoint, language, threshold };
}

function analyze({endpoint, language, threshold}, text, signal) {
  const payload = JSON.stringify({ text, language, score_threshold: threshold });
  return new Promise((resolve, reject) => {
    // node:http contacts the numeric loopback address directly and does not follow redirects.
    const request = http.request(endpoint, {
      method: 'POST', signal, agent: false,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
    }, response => {
      if (response.statusCode !== 200) {
        response.destroy();
        reject(new MixinError('unavailable', 'Presidio analysis failed'));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > MAX_ANALYSIS_BYTES) {
          response.destroy(new MixinError('unavailable', 'Presidio response exceeds limit'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('error', reject);
      response.on('end', () => {
        try {
          const hits = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!Array.isArray(hits) || hits.length > MAX_SPANS) throw new Error();
          resolve(hits);
        } catch {
          reject(new MixinError('unavailable', 'Invalid Presidio response'));
        }
      });
    });
    request.on('error', reject);
    request.end(payload);
  });
}

async function detect({ mixin, input, signal }) {
  const options = configuration(mixin);
  const detections = [];
  for (const [index, text] of input.texts.entries()) {
    const results = await analyze(options, text, signal);
    // Presidio uses Python Unicode code-point offsets. Mixin validates UTF-8 byte offsets.
    const bytes = [0];
    for (const character of text) bytes.push(bytes.at(-1) + Buffer.byteLength(character));
    for (const hit of results) {
      if (!Number.isInteger(hit?.start) || !Number.isInteger(hit.end) || hit.start < 0
          || hit.end >= bytes.length || hit.start >= hit.end || !Number.isFinite(hit.score)
          || typeof hit.entity_type !== 'string' || !hit.entity_type) {
        throw new MixinError('unavailable', 'Invalid Presidio detection');
      }
      if (hit.score < options.threshold) continue;
      const label = /^[A-Z0-9_]{1,16}$/.test(hit.entity_type) ? hit.entity_type : 'PII';
      detections.push({ index, start: bytes[hit.start], end: bytes[hit.end], label });
      if (detections.length > MAX_SPANS) {
        throw new MixinError('unavailable', 'Too many Presidio detections');
      }
    }
  }
  return { detections };
}

serve({
  capabilities: ['privacy.detect@1'],
  required: ['privacy.detect@1'],
  handlers: { 'privacy.detect': detect },
});
