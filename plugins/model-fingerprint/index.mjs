import { webcrypto } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { generateChallenges } from './vendor/modeltrace/challenge-browser.mjs';
import { analyzeGlobalOutputs, parseNumbers } from './vendor/modeltrace/fingerprint-core.mjs';

globalThis.crypto ??= webcrypto;
const DATA_DIR = process.env.MIXIN_PLUGIN_DATA_DIR || '.';
const DB_PATH = join(DATA_DIR, 'fingerprint-db.json');
const MAX_EVIDENCE = 100;
const MODELTRACE_REVISION = '09a0ae5009d943aa6cb5dd3c914b83b7e70826ac';
const MODELTRACE_BANK = new URL('./vendor/modeltrace/unified_bank.json', import.meta.url);
let modelTraceBank;

function loadDb() {
  try {
    if (existsSync(DB_PATH)) {
      return JSON.parse(readFileSync(DB_PATH, 'utf8'));
    }
  } catch {}
  return { baselines: {}, evidence: [], pending_salts: {} };
}

function saveDb(db) {
  try {
    writeFileSync(DB_PATH, JSON.stringify(db, null, 2), { mode: 0o600 });
  } catch {}
}

function targetKey(providerId, modelId) {
  return `${providerId}/${modelId}`;
}

function familyMismatch(requested, reported) {
  if (!requested || !reported) return false;
  const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const req = norm(requested);
  const rep = norm(reported);
  if (!req || !rep) return false;
  if (rep.includes(req) || req.includes(rep)) return false;
  const families = ['opus', 'sonnet', 'haiku', 'gpt5', 'gpt4', 'gpt6', 'gemini', 'deepseek', 'qwen', 'glm', 'kimi', 'minimax'];
  const reqFam = families.find((f) => req.includes(f));
  const repFam = families.find((f) => rep.includes(f));
  return Boolean(reqFam && repFam && reqFam !== repFam);
}

function handleTurnFinished({ settings, payload }) {
  const turn = payload?.turn;
  if (!turn || !turn.provider_id || !turn.upstream_model_id) {
    return { health_updates: [] };
  }
  const db = loadDb();
  const key = targetKey(turn.provider_id, turn.upstream_model_id);
  const b = db.baselines[key] || {
    provider_id: turn.provider_id,
    model_id: turn.upstream_model_id,
    turns: 0,
    avg_ttft_ms: 0,
    avg_tps: 0,
    avg_reasoning_ratio: 0,
    empty_replies: 0,
    errors: 0,
    last_reported_model: null,
    last_updated_ms: 0,
  };

  const tps = turn.output_tokens > 0 && turn.total_ms > 0
    ? (turn.output_tokens * 1000) / turn.total_ms
    : 0;
  const reasoningRatio = turn.output_tokens > 0
    ? turn.reasoning_tokens / turn.output_tokens
    : 0;

  const signals = [];
  let status = 'healthy';
  let confidence = 0.8;

  if (settings?.strict_model_match !== false && familyMismatch(turn.upstream_model_id, turn.reported_model)) {
    status = 'suspected_substitution';
    confidence = 0.92;
    signals.push(`reported_model_mismatch:${turn.reported_model}`);
  } else if (b.turns >= 5 && tps > 0 && b.avg_tps > 0) {
    if (tps > b.avg_tps * 2.5 && b.avg_reasoning_ratio > 0.25 && reasoningRatio < b.avg_reasoning_ratio * 0.25) {
      status = 'suspected_substitution';
      confidence = 0.78;
      signals.push(`speed_jump:${tps.toFixed(1)}vs${b.avg_tps.toFixed(1)}`, `reasoning_drop:${reasoningRatio.toFixed(2)}`);
    } else if (turn.ttft_ms && b.avg_ttft_ms > 0 && turn.ttft_ms > b.avg_ttft_ms * 3.5 && turn.ttft_ms > 8000) {
      status = 'degraded';
      confidence = 0.72;
      signals.push(`ttft_spike:${turn.ttft_ms}ms`);
    }
  }

  const alpha = b.turns < 5 ? 1 / (b.turns + 1) : 0.15;
  b.turns += 1;
  if (typeof turn.ttft_ms === 'number') {
    b.avg_ttft_ms = b.turns === 1 ? turn.ttft_ms : b.avg_ttft_ms * (1 - alpha) + turn.ttft_ms * alpha;
  }
  if (tps > 0) {
    b.avg_tps = b.avg_tps === 0 ? tps : b.avg_tps * (1 - alpha) + tps * alpha;
  }
  if (turn.output_tokens > 0) {
    b.avg_reasoning_ratio = b.avg_reasoning_ratio * (1 - alpha) + reasoningRatio * alpha;
  }
  if (turn.empty_reply) b.empty_replies += 1;
  if (turn.error) b.errors += 1;
  if (turn.reported_model) b.last_reported_model = turn.reported_model;
  b.last_updated_ms = turn.timestamp_ms || Date.now();
  db.baselines[key] = b;
  saveDb(db);

  if (status === 'healthy') {
    return { health_updates: [] };
  }
  const ttlMs = Number(settings?.health_ttl_secs || 1800) * 1000;
  const now = Date.now();
  return {
    health_updates: [{
      plugin_id: 'model-fingerprint',
      provider_id: turn.provider_id,
      model_id: turn.upstream_model_id,
      status,
      confidence,
    summary: `Passive traffic anomaly: ${signals.join(', ')}`,
      fingerprint_score: null,
      signals,
      updated_at_ms: now,
      expires_at_ms: now + ttlMs,
    }],
  };
}

function handleProbePlan() {
  return {
    challenges: generateChallenges().map(({ id, expected_count, prompt }) => ({
      id: `${expected_count}:${id}`,
      prompt,
      max_tokens: 4096,
    })),
  };
}

function handleProbeAnalyze({ payload }) {
  const db = loadDb();
  const outputs = (payload.observations || []).filter((obs) =>
    obs.ok && !['length', 'max_tokens', 'MAX_TOKENS', 'incomplete', 'content_filter', 'SAFETY'].includes(obs.finish_reason)
  ).map((obs) => ({
    expected_count: Number(obs.challenge_id.split(':', 1)[0]),
    text: obs.output_text || '',
  }));
  const usable = outputs.filter(({ expected_count, text }) =>
    parseNumbers(text).length >= Math.max(80, Math.ceil(expected_count * 0.55))
  );
  const result = usable.length === 3
    ? analyzeGlobalOutputs(usable, modelTraceBank ??= JSON.parse(readFileSync(MODELTRACE_BANK, 'utf8')))
    : null;
  const expected = String(payload.model_id).toLowerCase();
  const covered = result?.results.some(({ model }) => model === expected);
  const attributed = result?.accepted_model ?? null;
  const status = !attributed ? 'inconclusive' : !covered ? 'attributed' :
    attributed === expected ? 'match' : 'different_candidate';
  const summary = !result
    ? `ModelTrace needs three usable responses (${usable.length}/3 received).`
    : !attributed
      ? `ModelTrace declined attribution: ${result.reject_reason_zh || result.reject_reason || 'confidence below threshold'}.`
      : `ModelTrace attributed ${attributed} (${(result.probability * 100).toFixed(1)}% model probability).`;

  const evidenceItem = {
    timestamp_ms: payload.timestamp_ms || Date.now(),
    provider_id: payload.provider_id,
    model_id: payload.model_id,
    reported_model: (payload.observations || []).find(({ reported_model }) => reported_model)?.reported_model ?? null,
    status,
    method: 'ModelTrace v6',
    bank_revision: MODELTRACE_REVISION,
    attributed_model: attributed,
    probability: result?.probability ?? null,
    unknown_probability: result?.unknown_probability ?? null,
    usable_responses: usable.length,
    reject_reason: result?.reject_reason ?? null,
    candidates: result?.results.slice(0, 3).map(({ model, probability }) => ({ model, probability })) ?? [],
  };
  db.evidence.unshift(evidenceItem);
  db.evidence = db.evidence.slice(0, MAX_EVIDENCE);
  saveDb(db);

  return {
    plugin_id: 'model-fingerprint',
    action_id: 'run_probe',
    ok: true,
    message: summary,
    data: evidenceItem,
    view: buildUiView(db, payload.budget_used || 0, payload.budget_limit || 30),
    health_updates: [],
  };
}

function buildUiView(db, budgetUsed, budgetLimit) {
  const baselines = Object.values(db.baselines || {});
  const evidence = db.evidence || [];
  const attributed = evidence.filter((entry) => entry.attributed_model).length;

  const blocks = [
    {
      type: 'summary_cards',
      cards: [
        { label: 'Tracked Models', value: String(baselines.length), sublabel: 'Passive zero-cost', tone: 'primary' },
        { label: 'Probe Evidence', value: String(evidence.length), sublabel: `${budgetUsed}/${budgetLimit} daily budget`, tone: 'neutral' },
        { label: 'ModelTrace attributions', value: String(attributed), sublabel: 'GPT / Claude reference bank', tone: 'neutral' },
      ],
    },
  ];

  if (evidence.length > 0) {
    blocks.push({
      type: 'table',
      title: 'Recent Fingerprint Probes',
      columns: ['Target', 'Result', 'Attribution', 'Probability', 'Usable responses', 'Method'],
      rows: evidence.slice(0, 12).map((e) => [
        `${e.provider_id}/${e.model_id}`,
        e.status,
        e.attributed_model || '-',
        e.probability == null ? '-' : `${(e.probability * 100).toFixed(1)}%`,
        e.usable_responses == null ? '-' : `${e.usable_responses}/3`,
        e.method || 'Legacy probe',
      ]),
    });
  } else {
    blocks.push({
      type: 'notice',
      title: 'Ready to Probe',
      message: 'Run three ModelTrace v6 challenges against a selected model. The reference bank covers GPT and Claude and can decline attribution.',
      tone: 'primary',
    });
  }

  if (baselines.length > 0) {
    blocks.push({
      type: 'table',
      title: 'Passive Traffic Baselines',
      columns: ['Target', 'Turns', 'Avg TTFT', 'Avg Speed', 'Reasoning Ratio', 'Last Model'],
      rows: baselines.slice(0, 15).map((b) => [
        `${b.provider_id}/${b.model_id}`,
        String(b.turns),
        b.avg_ttft_ms ? `${Math.round(b.avg_ttft_ms)}ms` : '-',
        b.avg_tps ? `${b.avg_tps.toFixed(1)} tok/s` : '-',
        `${Math.round((b.avg_reasoning_ratio || 0) * 100)}%`,
        b.last_reported_model || '-',
      ]),
    });
  }

  return {
    plugin_id: 'model-fingerprint',
    title: 'Model Fingerprint & Degradation Detector',
    subtitle: 'Local ModelTrace v6 attribution and passive traffic monitoring',
    badges: [
      { label: `${evidence.length} probes`, tone: 'primary' },
      { label: 'ModelTrace v6', tone: 'neutral' },
    ],
    blocks,
  };
}

function handleAction({ payload }) {
  const db = loadDb();
  if (payload?.action_id === 'export_evidence') {
    return {
      plugin_id: 'model-fingerprint',
      action_id: 'export_evidence',
      ok: true,
      message: `Exported ${db.evidence.length} evidence record(s).`,
      data: { baselines: db.baselines, evidence: db.evidence },
      view: buildUiView(db, 0, 30),
      health_updates: [],
    };
  }
  if (payload?.action_id === 'reset_baselines') {
    const clean = { baselines: {}, evidence: [], pending_salts: {} };
    saveDb(clean);
    return {
      plugin_id: 'model-fingerprint',
      action_id: 'reset_baselines',
      ok: true,
      message: 'Cleared all passive baselines and probe evidence.',
      view: buildUiView(clean, 0, 30),
      health_updates: [],
    };
  }
  throw new Error(`Unknown action: ${payload?.action_id}`);
}

const handlers = {
  'observer.on_turn_finished': async (params) => handleTurnFinished(params),
  'probe.plan': async (params) => handleProbePlan(params),
  'probe.analyze': async (params) => handleProbeAnalyze(params),
  'ui.render': async ({ payload }) => buildUiView(loadDb(), payload?.probe_budget_used || 0, 30),
  'action.run': async (params) => handleAction(params),
};

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let req;
  try { req = JSON.parse(line); } catch { return; }
  const id = req.id;
  const handler = handlers[req.method];
  if (!handler) {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${req.method}` } })}\n`);
    return;
  }
  try {
    const result = await handler(req.params || {});
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
  } catch (err) {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: err?.message || String(err) } })}\n`);
  }
});
