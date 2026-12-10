import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export const SAMPLE_TIMEOUT_MS = 24_000; // Leave room for local setup and scoring within the host's 30s RPC.
const MAX_TOKENS = 1536;
const MAX_STREAM_CHARS = 128 * 1024;

export async function gatewayTarget(dataDir, { provider_id, model_id }, deadline) {
  // The host locates native-plugins/data/<id> beside its config and runtime metadata.
  let runtime;
  try {
    runtime = JSON.parse(await readFile(resolve(dataDir, '../../../runtime.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null; // A standalone CLI can still use host sampling.
    throw new Error('Cannot read the Mixin gateway runtime metadata.');
  }
  const bind = /^(127\.0\.0\.1|0\.0\.0\.0|\[::1\]|\[::\]):([1-9]\d{0,4})$/.exec(runtime?.bind);
  if (!bind || Number(bind[2]) > 65535) return null;
  const host = bind[1].startsWith('[') ? '[::1]' : '127.0.0.1';
  const origin = new URL(`http://${host}:${bind[2]}`);
  let response;
  let models;
  try {
    response = await fetch(new URL('/v1/models', origin), {
      signal: AbortSignal.any([deadline, AbortSignal.timeout(2_000)]), redirect: 'error',
    });
    if (response.ok) models = (await response.json()).data;
    else await response.body?.cancel();
  } catch { return null; } // An exited gateway may have left stale runtime metadata.
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error(`The local Mixin gateway catalog returned HTTP ${response.status}.`);
  const alias = `${model_id}-${provider_id}`;
  if (!Array.isArray(models)) throw new Error('Invalid local Mixin gateway catalog.');
  const model = models.find((model) => model?.id === alias && model.owned_by === provider_id);
  if (!model) return null; // The desktop picker also offers cached models not selected for the gateway.
  return {
    url: new URL('/v1/messages', origin), alias,
    // The Messages compatibility layer reads output_config.effort when translating to other protocols.
    thinkingControl: model.protocol && model.protocol !== 'anthropic_messages'
      ? (model.supports_thinking === true ? { output_config: { effort: 'low' } } : {})
      : { thinking: { type: 'disabled' } },
  };
}

async function gatewaySample(target, challenge, parseNumbers, deadline) {
  const controller = new AbortController();
  const signal = AbortSignal.any([controller.signal, deadline]);
  let output_text = '';
  let reported_model = null;
  let finish_reason = null;
  let outcome = 'missing_stop';
  let ok = false;
  try {
    const response = await fetch(target.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01', accept: 'text/event-stream' },
      body: JSON.stringify({
        model: target.alias,
        messages: [{ role: 'user', content: challenge.prompt }],
        max_tokens: MAX_TOKENS,
        ...target.thinkingControl,
        stream: true,
      }),
      redirect: 'error',
      signal,
    });
    if (!response.ok) outcome = `http_${response.status}`;
    else if (!response.body || !response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
      outcome = 'not_event_stream';
    } else {
      let buffer = '';
      let chars = 0;
      stream: for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        chars += chunk.length;
        if (chars > MAX_STREAM_CHARS) {
          outcome = 'stream_too_large';
          break;
        }
        buffer += chunk;
        let boundary;
        while ((boundary = /(?:\r\n|\r(?!\n)|(?<!\r)\n){2}/.exec(buffer))) {
          const data = buffer.slice(0, boundary.index).split(/\r\n|\r|\n/)
            .filter((line) => line.startsWith('data:')).map((line) => line.slice(5).replace(/^ /, '')).join('\n');
          buffer = buffer.slice(boundary.index + boundary[0].length);
          if (!data) continue;
          const event = JSON.parse(data);
          if (event.type === 'error') {
            outcome = 'stream_error';
            break stream;
          }
          if (event.type === 'message_start' && typeof event.message?.model === 'string' &&
              event.message.model !== target.alias && event.message.model.length <= 256) {
            reported_model = event.message.model;
          }
          if (event.type === 'message_delta') finish_reason = event.delta?.stop_reason ?? finish_reason;
          if (event.type === 'message_stop') {
            ok = true;
            outcome = ['end_turn', 'stop_sequence', 'max_tokens', 'refusal', 'tool_use'].includes(finish_reason)
              ? finish_reason : 'unexpected_finish_reason';
            break stream;
          }
          const text = event.type === 'content_block_start' && event.content_block?.type === 'text'
            ? event.content_block.text
            : event.type === 'content_block_delta' && event.delta?.type === 'text_delta' ? event.delta.text : null;
          if (typeof text !== 'string' || !text) continue;
          output_text += text;
          // A final digit can still be part of the next chunk; count only delimited numbers.
          const numbers = parseNumbers(output_text.replace(/\d+$/, ''));
          if (numbers.length >= challenge.expectedCount) {
            output_text = numbers.slice(0, challenge.expectedCount).join(', ');
            finish_reason = outcome = 'sample_collected';
            ok = true;
            controller.abort();
            break stream;
          }
        }
      }
    }
  } catch {
    if (!ok) outcome = deadline.aborted ? 'timeout' : 'stream_error';
  } finally {
    controller.abort();
  }
  return { challenge_id: challenge.id, ok, output_text, finish_reason, outcome, reported_model };
}

export async function sampleGateway(target, challenges, parseNumbers, deadline) {
  return Promise.all(challenges.map((challenge) => gatewaySample(target, challenge, parseNumbers, deadline)));
}
