import { existsSync, linkSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './mixin-sdk.mjs';
import { activeProbeAvailable, analyze, plan } from './dubias.mjs';

const DATA_DIR = process.env.MIXIN_PLUGIN_DATA_DIR || '.';
const DB_PATH = join(DATA_DIR, 'fingerprint-db.json');
const BACKUP_PATH = join(DATA_DIR, 'fingerprint-db.before-stable-api-1.0.json');
const MAX_EVIDENCE = 100;

function loadDb() {
  if (!existsSync(DB_PATH)) return { baselines: {}, evidence: [], pending_salts: {} };
  const db = JSON.parse(readFileSync(DB_PATH, 'utf8'));
  if (!db?.baselines || typeof db.baselines !== 'object' || Array.isArray(db.baselines) || !Array.isArray(db.evidence)) {
    throw new Error('Invalid fingerprint ledger; original retained.');
  }
  return db;
}

function saveDb(db) {
  const temp = `${DB_PATH}.${randomUUID()}.tmp`;
  try {
    if (existsSync(DB_PATH) && !existsSync(BACKUP_PATH)) {
      writeFileSync(temp, readFileSync(DB_PATH), { flag: 'wx', mode: 0o600 });
      try { linkSync(temp, BACKUP_PATH); } catch (err) { if (err.code !== 'EEXIST') throw err; }
      unlinkSync(temp);
    }
    writeFileSync(temp, JSON.stringify(db, null, 2), { flag: 'wx', mode: 0o600 });
    renameSync(temp, DB_PATH);
  } finally {
    if (existsSync(temp)) unlinkSync(temp);
  }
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

function matchesReport(mixin, key, model) {
  if (!model) return false;
  const reported = model.toLowerCase();
  for (const rule of String(mixin.option('reported_model_rules') || '').split(',')) {
    const separator = rule.indexOf('=');
    if (separator <= 0 || rule.slice(0, separator).trim() !== key) continue;
    const fragment = rule.slice(separator + 1).trim().toLowerCase();
    if (fragment && reported.includes(fragment)) return true;
  }
  return false;
}

function handleAttempt({ mixin, input }) {
  if (input?.id !== 'fingerprint-attempt') return {};
  const fields = input.fields;
  const turn = {
    provider_id: fields?.['target.provider_id'],
    upstream_model_id: fields?.['target.model_id'],
    reported_model: fields?.reported_model,
    output_tokens: fields?.['usage.output_tokens'] ?? 0,
    reasoning_tokens: fields?.['usage.reasoning_tokens'] ?? 0,
    total_ms: fields?.['timings.total_ms'] ?? 0,
    ttft_ms: fields?.['timings.ttft_ms'],
    empty_reply: fields?.['outcome.empty_reply'] === 1,
    error: fields?.['outcome.error'] === 1,
  };
  if (!turn.provider_id || !turn.upstream_model_id) return {};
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

  // Match literal fragments only, scoped to the requested provider/model.
  // A legitimate alias change alone should never penalize a route.
  const flagged = matchesReport(mixin, key, turn.reported_model);
  if (flagged || (mixin.option('strict_model_match') !== false && familyMismatch(turn.upstream_model_id, turn.reported_model))) {
    status = 'suspected_substitution';
    confidence = 0.92;
    signals.push(flagged ? 'reported_model_rule' : 'reported_model_mismatch');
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
  if (turn.reported_model) {
    if (b.last_reported_model && b.last_reported_model !== turn.reported_model) {
      b.previous_reported_model = b.last_reported_model;
      b.reported_model_changes = (b.reported_model_changes ?? 0) + 1;
    }
    b.last_reported_model = turn.reported_model;
  }
  b.last_updated_ms = Date.now();
  db.baselines[key] = b;
  saveDb(db);

  if (status === 'healthy') return {};
  const ttl = Math.floor(Number(mixin.option('health_ttl_secs')));
  return { health_suggestion: { status, confidence, ttl_secs: ttl > 0 ? ttl : 1800, signals } };
}

async function handleProbeAnalyze({ input }) {
  const { provider_id, model_id } = input.target;
  const observations = Array.isArray(input.observations) ? input.observations : [];
  const { summary, fields, reported_model } = await analyze({ model_id, observations });
  const evidenceItem = {
    timestamp_ms: Date.now(),
    provider_id,
    model_id,
    reported_model,
    ...fields,
  };
  // Re-read after awaiting the engine so overlapping probes/observer events retain their latest ledger entries.
  const db = loadDb();
  db.evidence.unshift(evidenceItem);
  db.evidence = db.evidence.slice(0, MAX_EVIDENCE);
  saveDb(db);

  return {
    summary,
    data: evidenceItem,
    view: buildUiView(db, input.budget),
  };
}

function buildUiView(db, budget) {
  const baselines = Object.values(db.baselines || {});
  const evidence = db.evidence || [];
  const ranked = evidence.filter((entry) => entry.method === 'Dubias' && entry.status === 'ranked').length;

  const blocks = [
    {
      type: 'summary_cards',
      cards: [
        { label: 'Tracked Models', value: String(baselines.length), sublabel: 'Passive zero-cost', tone: 'primary' },
        { label: 'Probe Evidence', value: String(evidence.length), ...(budget && { sublabel: `${budget.used}/${budget.limit} daily budget` }), tone: 'neutral' },
        { label: 'Dubias rankings', value: String(ranked), sublabel: 'Closed-set, not identity', tone: 'neutral' },
      ],
    },
  ];

  if (!activeProbeAvailable) {
    blocks.push({
      type: 'notice', tone: 'warning', title: '主动探测需要 Node.js 22 或更高版本',
      message: '将 CODEX_MIXIN_NODE 设置为新版 Node 的绝对路径后重启 Mixin。被动观察和历史记录仍可使用。',
    });
  }
  if (evidence.length > 0) {
    blocks.push({
      type: 'table',
      title: 'Recent Fingerprint Probes',
      columns: ['Target', 'Result', 'Top candidate', 'Probability¹', 'Usable responses', 'Method'],
      rows: evidence.slice(0, 12).map((e) => [
        `${e.provider_id}/${e.model_id}`,
        e.status,
        e.top_candidate || e.attributed_model || '-',
        e.probability == null ? '-' : `${(e.probability * 100).toFixed(1)}%`,
        e.usable_responses == null ? '-' : `${e.usable_responses}/3`,
        e.method || 'Legacy probe',
      ]),
    });
    blocks.push({ type: 'notice', title: 'Reading the rankings', message: '¹ Dubias probabilities compare only models in its reference bank, not their identity. Older rows retain their original method and probabilities.', tone: 'neutral' });
  } else if (activeProbeAvailable) {
    blocks.push({
      type: 'notice',
      title: 'Ready to Probe',
      message: 'Run three Dubias challenges against the selected provider/model. Rankings compare only the bundled references, not model identity.',
      tone: 'primary',
    });
  }

  if (baselines.length > 0) {
    blocks.push({
      type: 'table',
      title: 'Passive Traffic Baselines',
      columns: ['Target', 'Turns', 'Avg TTFT', 'Avg Speed', 'Reasoning Ratio', 'Reported model (changes)'],
      rows: baselines.slice(0, 15).map((b) => [
        `${b.provider_id}/${b.model_id}`,
        String(b.turns),
        b.avg_ttft_ms ? `${Math.round(b.avg_ttft_ms)}ms` : '-',
        b.avg_tps ? `${b.avg_tps.toFixed(1)} tok/s` : '-',
        `${Math.round((b.avg_reasoning_ratio || 0) * 100)}%`,
        b.previous_reported_model
          ? `${b.previous_reported_model} → ${b.last_reported_model} (${b.reported_model_changes})`
          : b.last_reported_model || '-',
      ]),
    });
  }

  return {
    plugin_id: 'model-fingerprint',
    title: 'Model Fingerprint & Degradation Detector',
    subtitle: 'Offline Dubias reference rankings and passive traffic monitoring',
    badges: [
      { label: `${evidence.length} probes`, tone: 'primary' },
      { label: 'Dubias', tone: 'neutral' },
    ],
    blocks,
  };
}

function scopedDb(db, target) {
  if (!target?.provider_id || !target?.model_id) throw new Error('Select a provider and model.');
  const { provider_id, model_id } = target;
  const key = targetKey(provider_id, model_id);
  const baseline = db.baselines[key];
  return {
    baselines: baseline?.provider_id === provider_id && baseline.model_id === model_id ? { [key]: baseline } : {},
    evidence: db.evidence.filter((e) => e.provider_id === provider_id && e.model_id === model_id),
  };
}

function handleAction({ input }) {
  const db = loadDb();
  if (input?.action_id === 'export_evidence' || input?.action_id === 'export_target_evidence') {
    const selected = input.action_id === 'export_target_evidence' ? scopedDb(db, input.target) : db;
    return {
      ok: true,
      message: `Exported ${selected.evidence.length} evidence record(s).`,
      data: { baselines: selected.baselines, evidence: selected.evidence },
      view: buildUiView(selected),
    };
  }
  if (input?.action_id === 'reset_baselines') {
    const clean = { ...db, baselines: {}, evidence: [], pending_salts: {} };
    saveDb(clean);
    return {
      ok: true,
      message: 'Cleared all passive baselines and probe evidence.',
      view: buildUiView(clean),
    };
  }
  throw new Error(`Unknown action: ${input?.action_id}`);
}

const CAPABILITIES = [
  'extensions.plan@1', 'observe.attempt@1', 'observe.reported_model@1', 'health.suggest@1',
  'probe.active@1', 'ui.view@1', 'ui.action@1', 'ui.target@1',
  'host.log@1', 'host.credentials.status@1', 'gateway.on_attempt@1',
];
const RPC_ACTIONS = ['export_evidence', 'export_target_evidence', 'reset_baselines'];
const handlers = {
  'extension.attempt': handleAttempt,
  'probe.plan': plan,
  'probe.analyze': handleProbeAnalyze,
  'ui.render': ({ mixin, input }) => {
    const db = loadDb();
    const view = buildUiView(input?.slot === 'model_row' ? scopedDb(db, input.target) : db);
    if (mixin.option('reported_model_action') && mixin.option('reported_model_action') !== 'observe' && !canIntercept) {
      view.blocks.unshift({type:'notice',tone:'warning',title:'拦截未启用',message:'宿主未授权 gateway.on_attempt，目前仅在请求结束后告警。'});
    }
    return view;
  },
  'action.run': handleAction,
};

let canIntercept = false;
const SDK_OPTIONS = {
  onHandshake({ accepted }) { canIntercept = accepted.includes('gateway.on_attempt@1'); },
  mixin: {
    gateway: {
      onAttempt({ mixin, input }) {
        const key = targetKey(input.provider_id, input.model_id);
        if (!matchesReport(mixin, key, input.reported_model)) return mixin.gateway.accept();
        switch (mixin.option('reported_model_action')) {
          case 'retry': return mixin.gateway.retry();
          case 'failover': return mixin.gateway.failover();
          case 'reject': return mixin.gateway.reject();
          default: return mixin.gateway.accept();
        }
      },
    },
  },
  handlers,
  capabilities: CAPABILITIES,
  actions: RPC_ACTIONS,
};

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  serve(SDK_OPTIONS);
}
