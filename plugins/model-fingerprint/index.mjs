import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const DATA_DIR = process.env.MIXIN_PLUGIN_DATA_DIR || '.';
const DB_PATH = join(DATA_DIR, 'fingerprint-db.json');
const MAX_EVIDENCE = 100;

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
      summary: `Passive fingerprint anomaly: ${signals.join(', ')}`,
      fingerprint_score: null,
      signals,
      updated_at_ms: now,
      expires_at_ms: now + ttlMs,
    }],
  };
}

function handleProbePlan({ payload }) {
  const db = loadDb();
  const key = targetKey(payload.provider_id, payload.model_id);
  const salt = randomBytes(3).toString('hex');
  const a = 37 + (parseInt(salt.slice(0, 2), 16) % 41);
  const b = 19 + (parseInt(salt.slice(2, 4), 16) % 37);
  const product = a * b;
  const parity = product % 2 === 0 ? 'even' : 'odd';
  const expectedTrace = ((a + 7) * 3) - (b % 5);

  db.pending_salts[key] = { salt, a, b, product, parity, expectedTrace };
  saveDb(db);

  return {
    challenges: [
      {
        id: 'strict_json_math',
        system: 'Return ONLY raw compact JSON with no markdown code fences and no extra prose.',
        prompt: `Compute ${a} * ${b}. Return JSON with exact keys {"salt":"${salt}","product":<int>,"parity":"odd"|"even"}.`,
        max_tokens: 120,
        temperature: 0,
      },
      {
        id: 'code_trace_trap',
        system: 'Output ONLY the final integer value and nothing else.',
        prompt: `Trace carefully:\nlet x = ${a};\nx = x + 7;\nlet y = ${b} % 5;\nlet z = (x * 3) - y;\nPrint z:`,
        max_tokens: 48,
        temperature: 0,
      },
      {
        id: 'boundary_format_check',
        system: 'Follow every constraint literally.',
        prompt: `Write exactly 2 lines. Line 1 must equal "TOKEN:${salt}". Line 2 must be a 4-word English sentence containing NO letter "e" or "E".`,
        max_tokens: 96,
        temperature: 0,
      },
    ],
  };
}

function extractFirstJson(text) {
  const trimmed = String(text || '').trim();
  try { return JSON.parse(trimmed); } catch {}
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(trimmed.slice(start, end + 1)); } catch {}
  }
  return null;
}

function scoreProbe(plan, observations, requestedModel, strictMatch) {
  const signals = [];
  let score = 0;
  let reportedModel = null;
  const fingerprintParts = [];

  for (const obs of observations) {
    if (obs.reported_model && !reportedModel) reportedModel = obs.reported_model;
    if (!obs.ok) {
      signals.push(`${obs.challenge_id}:failed(${obs.error || obs.http_status})`);
      continue;
    }
    const text = String(obs.output_text || '').trim();
    fingerprintParts.push(`${obs.challenge_id}:${text.length}:${obs.finish_reason || ''}:${obs.reported_model || ''}`);

    if (obs.challenge_id === 'strict_json_math') {
      const hasFence = text.includes('```');
      const parsed = extractFirstJson(text);
      if (parsed && Number(parsed.product) === plan.product && parsed.parity === plan.parity && parsed.salt === plan.salt) {
        score += hasFence ? 30 : 40;
        if (hasFence) signals.push('json_wrapped_in_fence');
      } else {
        signals.push(`json_math_mismatch(got=${text.slice(0, 60)})`);
      }
    } else if (obs.challenge_id === 'code_trace_trap') {
      const match = text.match(/-?\d+/);
      if (match && Number(match[0]) === plan.expectedTrace) {
        score += text === String(plan.expectedTrace) ? 35 : 28;
      } else {
        signals.push(`trace_wrong(expected=${plan.expectedTrace},got=${text.slice(0, 32)})`);
      }
    } else if (obs.challenge_id === 'boundary_format_check') {
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      let part = 0;
      if (lines.length === 2) part += 8; else signals.push(`line_count=${lines.length}`);
      if (lines[0] === `TOKEN:${plan.salt}`) part += 7; else signals.push('token_line_mismatch');
      if (lines[1]) {
        const words = lines[1].split(/\s+/).filter(Boolean);
        if (words.length === 4) part += 5; else signals.push(`word_count=${words.length}`);
        if (!/[eE]/.test(lines[1])) part += 5; else signals.push('forbidden_letter_e');
      }
      score += part;
    }
  }

  let mismatch = false;
  if (strictMatch && familyMismatch(requestedModel, reportedModel)) {
    mismatch = true;
    score = Math.min(score, 35);
    signals.push(`reported_model_mismatch:${reportedModel}`);
  }

  const fpHash = 'fp:' + createHash('sha256').update(fingerprintParts.join('|')).digest('hex').slice(0, 12);
  return { score, reportedModel, fpHash, signals, mismatch };
}

function handleProbeAnalyze({ settings, payload }) {
  const db = loadDb();
  const key = targetKey(payload.provider_id, payload.model_id);
  const plan = db.pending_salts[key] || { salt: '', product: 0, parity: 'even', expectedTrace: 0 };
  delete db.pending_salts[key];

  const strictMatch = settings?.strict_model_match !== false;
  const degradedCutoff = Number(settings?.degraded_score_threshold ?? 75);
  const subCutoff = Number(settings?.substitution_score_threshold ?? 45);
  const { score, reportedModel, fpHash, signals, mismatch } = scoreProbe(
    plan,
    payload.observations || [],
    payload.model_id,
    strictMatch,
  );

  let status = 'healthy';
  if (mismatch || score < subCutoff) {
    status = 'suspected_substitution';
  } else if (score < degradedCutoff) {
    status = 'degraded';
  }

  const now = payload.timestamp_ms || Date.now();
  const ttlMs = Number(settings?.health_ttl_secs || 1800) * 1000;
  const summary =
    status === 'healthy'
      ? `Fingerprint verified (${fpHash}, score ${score}/100)`
      : `Probe score ${score}/100 (${fpHash}): ${signals.join('; ') || 'capability drop'}`;

  const evidenceItem = {
    timestamp_ms: now,
    provider_id: payload.provider_id,
    model_id: payload.model_id,
    reported_model: reportedModel,
    status,
    score,
    fingerprint: fpHash,
    signals,
  };
  db.evidence.unshift(evidenceItem);
  db.evidence = db.evidence.slice(0, MAX_EVIDENCE);
  saveDb(db);

  const healthRecord = {
    plugin_id: 'model-fingerprint',
    provider_id: payload.provider_id,
    model_id: payload.model_id,
    status,
    confidence: mismatch ? 0.95 : 0.85,
    summary,
    fingerprint_score: score,
    signals,
    updated_at_ms: now,
    expires_at_ms: now + ttlMs,
  };

  return {
    plugin_id: 'model-fingerprint',
    action_id: 'run_probe',
    ok: true,
    message: summary,
    data: evidenceItem,
    view: buildUiView(db, payload.budget_used || 0, payload.budget_limit || 30),
    health_updates: [healthRecord],
  };
}

function buildUiView(db, budgetUsed, budgetLimit) {
  const baselines = Object.values(db.baselines || {});
  const evidence = db.evidence || [];
  const suspects = evidence.filter((e) => e.status === 'suspected_substitution').length;
  const degraded = evidence.filter((e) => e.status === 'degraded').length;

  const blocks = [
    {
      type: 'summary_cards',
      cards: [
        { label: 'Tracked Models', value: String(baselines.length), sublabel: 'Passive zero-cost', tone: 'primary' },
        { label: 'Probe Evidence', value: String(evidence.length), sublabel: `${budgetUsed}/${budgetLimit} daily budget`, tone: 'neutral' },
        { label: 'Suspected / Degraded', value: `${suspects} / ${degraded}`, sublabel: 'Feeds failover routing', tone: suspects > 0 ? 'danger' : degraded > 0 ? 'warning' : 'success' },
      ],
    },
  ];

  if (evidence.length > 0) {
    blocks.push({
      type: 'table',
      title: 'Recent Fingerprint Probes',
      columns: ['Target', 'Verdict', 'Score', 'Fingerprint', 'Reported Model', 'Signals'],
      rows: evidence.slice(0, 12).map((e) => [
        `${e.provider_id}/${e.model_id}`,
        e.status,
        `${e.score}/100`,
        e.fingerprint,
        e.reported_model || '-',
        (e.signals || []).join(', ') || 'all passed',
      ]),
    });
  } else {
    blocks.push({
      type: 'notice',
      title: 'Ready to Probe',
      message: 'Pick any enabled model below to run a 3-challenge salted fingerprint check. Passive traffic is also monitored automatically.',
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
    subtitle: 'Passive zero-token baseline tracking + budgeted active challenge probes',
    badges: [
      { label: `${evidence.length} probes`, tone: 'primary' },
      { label: suspects > 0 ? `${suspects} suspected` : 'No substitution', tone: suspects > 0 ? 'danger' : 'success' },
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
