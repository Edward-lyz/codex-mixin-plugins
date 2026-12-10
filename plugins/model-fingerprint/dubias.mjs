// Only explicit active probes load the SDK and its frozen local reference data.
import { fileURLToPath } from 'node:url';

const DATA = fileURLToPath(new URL('./vendor/dubias/data/', import.meta.url));
const VERSION = '0.2.2';
const REVISION = '0dff1986e7b528e88d5674f4d05c8861cff05c0dabc1a6948966077f6e01a524';
const SUCCESS = new Set(['stop', 'end_turn', 'stop_sequence', 'completed']); // STOP is Gemini.
const GATEWAY_RESULT = 'dubias-gateway:';
let loading;

function engine() {
  if (Number(process.versions.node.split('.')[0]) < 22) {
    throw new Error('Dubias active probes require Node.js 22 or newer. Set CODEX_MIXIN_NODE to a supported Node binary and restart Mixin. Passive monitoring and saved evidence are still available.');
  }
  return loading ??= import('./vendor/dubias/sdk.mjs').then(async ({ generateChallenges, loadDetector, parseNumbers }) =>
    ({ generateChallenges, parseNumbers, detector: await loadDetector({ source: DATA }) })
  ).catch(() => {
    loading = undefined;
    throw new Error('Cannot load the bundled Dubias reference data. Reinstall model-fingerprint; no remote download is attempted.');
  });
}

export async function plan({ payload } = {}, dataDir) {
  // Fail before incurring any upstream requests if the active engine cannot run.
  const { generateChallenges, parseNumbers } = await engine();
  const challenges = generateChallenges(3).map(({ id, expected_count, prompt }) => ({
    id: `dubias:${expected_count}:${id}`, prompt, expectedCount: expected_count,
  }));
  if (dataDir && payload?.provider_id && payload.model_id &&
      Number.isSafeInteger(payload.budget_used) && payload.budget_used > 0 &&
      Number.isSafeInteger(payload.budget_limit) && payload.budget_used <= payload.budget_limit) {
    const { gatewayTarget, sampleGateway, SAMPLE_TIMEOUT_MS } = await import('./gateway.mjs');
    const deadline = AbortSignal.timeout(SAMPLE_TIMEOUT_MS);
    const target = await gatewayTarget(dataDir, payload, deadline);
    if (target) {
      const samples = await sampleGateway(target, challenges, parseNumbers, deadline);
      const result = await score(payload.model_id, samples, true);
      const reported = [...new Set(samples.filter((obs) => obs.ok).map((obs) => obs.reported_model).filter(Boolean))];
      const id = Buffer.from(JSON.stringify({
        provider: payload.provider_id, model: payload.model_id, ...result,
        reported_model: reported.length === 1 ? reported[0] : null,
      })).toString('base64url');
      // Legacy hosts require one dispatched challenge. Its ID is only echoed to analyze,
      // so the scored result survives sidecar eviction without saving raw replies or relying on memory.
      return { challenges: [{ id: GATEWAY_RESULT + id, prompt: 'Reply with OK only.', max_tokens: 16 }] };
    }
  }
  return { challenges: challenges.map(({ id, prompt }) => ({ id, prompt, max_tokens: 4096 })) };
}

// Unknown finish reasons, duplicate challenges and stale pre-upgrade IDs are not evidence.
function inputs(observations, gateway) {
  if (!Array.isArray(observations) || observations.length > 3) return [];
  const slots = new Set();
  const lengths = new Set();
  const outputs = [];
  for (const obs of observations) {
    const id = /^dubias:(\d{3}):probe-([1-3])-[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.exec(obs?.challenge_id);
    if (!id) return [];
    const count = Number(id[1]);
    if (count < 292 || count > 332 || slots.has(id[2]) || lengths.has(count)) return [];
    slots.add(id[2]); lengths.add(count);
    const finish = String(obs.finish_reason).toLowerCase();
    if (obs.ok === true && (SUCCESS.has(finish) || (gateway && finish === 'sample_collected')) &&
        typeof obs.output_text === 'string') {
      outputs.push({ expected_count: count, text: obs.output_text });
    }
  }
  return outputs;
}

export async function score(target, observations, gateway = false) {
  const outputs = inputs(observations, gateway);
  const result = outputs.length ? (await engine()).detector.analyze(outputs) : null;
  const scored = result?.decision === 'scored';
  const rows = scored ? result.results : [];
  const rank = rows.findIndex(({ model }) => model === String(target).trim().toLowerCase()) + 1;
  const calibrated = scored && result.probability_status === 'reference_calibrated' && Number.isFinite(result.probability);
  const usable = result?.used_outputs ?? 0;
  const reason = !scored ? (result?.decision ?? 'unscorable') : !rank ? 'target_not_in_reference' : !calibrated ? 'uncalibrated' : null;
  const messages = {
    unscorable: 'No usable ranking; check that the provider returned complete numeric replies.',
    partial: 'Too few usable replies for a calibrated ranking.',
    not_model: 'Sequence shape is outside the model reference; no ranking.',
    target_not_in_reference: `${rows[0]?.model} ranks first in the reference bank; the requested model ID is not in it.`,
    uncalibrated: 'No calibrated probability is available for this reference ranking.',
  };
  return {
    summary: reason ? `Dubias: ${messages[reason]} (${usable}/3 usable replies).` +
      (gateway && !scored ? ` Gateway samples: ${observations.map((obs) => obs.outcome).join(', ')}.` : '') :
      `Dubias: ${rows[0].model} ranks first in this reference bank; requested model ranks #${rank}. This is not an identity check.`,
    fields: {
      method: 'Dubias', sdk_version: VERSION, bank_revision: REVISION,
      status: reason ? 'inconclusive' : 'ranked', decision: result?.decision ?? 'unscorable',
      top_candidate: rows[0]?.model ?? null, target_rank: rank || null,
      probability: calibrated ? result.probability : null, probability_scope: result?.probability_scope ?? null,
      usable_responses: usable, reject_reason: reason,
      candidates: rows.slice(0, 3).map(({ model, probability }) => ({ model, probability })),
      attributed_model: null, unknown_probability: null, // Old open-set fields; Dubias does not establish identity.
      ...(gateway ? { transport: 'gateway_stream', sample_outcomes: observations.map((obs) => obs.outcome) } : {}),
    },
  };
}

export async function analyze({ provider_id, model_id, observations }) {
  const id = observations.length === 1 && observations[0]?.challenge_id;
  if (typeof id === 'string' && id.startsWith(GATEWAY_RESULT)) {
    const { provider, model, summary, fields, reported_model } = JSON.parse(Buffer.from(id.slice(GATEWAY_RESULT.length), 'base64url'));
    if (provider !== provider_id || model !== model_id) throw new Error('Gateway probe result does not match the selected target.');
    return { summary, fields, reported_model };
  }
  return { ...await score(model_id, observations),
    reported_model: observations.find((obs) => obs?.reported_model)?.reported_model ?? null };
}
