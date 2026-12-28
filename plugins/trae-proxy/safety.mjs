// Safety guard for the Trae Mixin plugin.
// Scrubs local environment context and secrets before anything leaves the machine,
// caps prompt size to avoid runaway credit usage, and records local audit entries.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const BLOCK_PATTERNS = [
  /<environment_context\b[^>]*>[\s\S]*?<\/environment_context>/gi,
  /<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder>/gi,
  /<availability_info\b[^>]*>[\s\S]*?<\/availability_info>/gi,
  /<collaboration_tools\b[^>]*>[\s\S]*?<\/collaboration_tools>/gi,
];

const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '<redacted-private-key>'],
  [/\b(?:sk|rk|ghp|gho|ghs|github_pat|AKIA|ASIA)[-_A-Za-z0-9]{12,}\b/g, '<redacted-token>'],
  [/\bcmc1_[A-Za-z0-9_-]{12,}\b/g, '<redacted-token>'],
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi, 'Bearer <redacted>'],
  [/(?:\/Users\/|\/home\/)[A-Za-z0-9._-]+/g, '<home>'],
  [/[A-Za-z]:\\Users\\[A-Za-z0-9._-]+/g, '<home>'],
];

export const LIMITS = {
  systemChars: Number(process.env.TRAE_SYSTEM_CHARS || 1800),
  segmentChars: Number(process.env.TRAE_SEGMENT_CHARS || 12000),
  promptChars: Number(process.env.TRAE_PROMPT_CHARS || 24000),
  plainBytes: Number(process.env.TRAE_MAX_PLAIN_BYTES || 512 * 1024),
  minIntervalMs: Number(process.env.TRAE_MIN_INTERVAL_MS || 1200),
  maxPerHour: Number(process.env.TRAE_MAX_REQ_PER_HOUR || 120),
};

function applySecrets(text) {
  let out = text;
  let redacted = 0;
  for (const [re, replacement] of SECRET_PATTERNS) {
    out = out.replace(re, () => { redacted++; return replacement; });
  }
  return { text: out, redacted };
}

/** Remove local host context blocks and redact credentials / absolute home paths. */
export function scrubText(input, maxChars = LIMITS.segmentChars, { keep = 'tail' } = {}) {
  const stats = { removedBlocks: 0, redacted: 0, truncatedChars: 0 };
  if (typeof input !== 'string') return { text: '', stats };
  let text = input;
  for (const re of BLOCK_PATTERNS) {
    text = text.replace(re, () => { stats.removedBlocks++; return ''; });
  }
  const s = applySecrets(text);
  text = s.text;
  stats.redacted = s.redacted;
  text = text.replace(/\n{3,}/g, '\n\n').trim();
  if (maxChars > 0 && text.length > maxChars) {
    stats.truncatedChars = text.length - maxChars;
    const marker = `\n[已省略 ${stats.truncatedChars} 字符以控制积分消耗]`;
    text = keep === 'head'
      ? text.slice(0, maxChars - marker.length) + marker
      : marker + text.slice(text.length - (maxChars - marker.length));
  }
  return { text, stats };
}

function scrubJsonValue(value, stats) {
  if (typeof value === 'string') {
    const s = applySecrets(value);
    stats.redacted += s.redacted;
    return s.text;
  }
  if (Array.isArray(value)) return value.map((v) => scrubJsonValue(v, stats));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = scrubJsonValue(v, stats);
    return out;
  }
  return value;
}

function partText(p) {
  if (typeof p === 'string') return p;
  if (!p || typeof p !== 'object') return '';
  if (['text', 'input_text', 'output_text'].includes(p.type) || (!p.type && 'text' in p)) {
    return String(p.text ?? p.content ?? '');
  }
  return '';
}

/** Return a sanitized copy of OpenAI chat messages plus safety stats. */
export function sanitizeMessages(messages) {
  const agg = { removedBlocks: 0, redacted: 0, truncatedChars: 0, droppedMessages: 0 };
  if (!Array.isArray(messages)) return { messages: [], stats: agg };
  const rawSizes = { messages: 0, system: 0, user: 0, assistant: 0, tool: 0 };
  for (const m of messages) {
    const sz = typeof m?.content === 'string' ? m.content.length
      : Array.isArray(m?.content) ? m.content.reduce((n, p) => n + (typeof p === 'string' ? p.length : String(p?.text ?? '').length), 0) : 0;
    rawSizes.messages += sz;
    const role = String(m?.role ?? '').toLowerCase();
    if (role === 'system' || role === 'developer') rawSizes.system += sz;
    else if (role === 'user') rawSizes.user += sz;
    else if (role === 'assistant') rawSizes.assistant += sz;
    else if (role === 'tool' || role === 'function') rawSizes.tool += sz;
  }
  const out = [];
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue;
    const role = String(m.role ?? 'user').toLowerCase();
    const isSystem = role === 'system' || role === 'developer';
    const limit = isSystem ? LIMITS.systemChars : LIMITS.segmentChars;
    const keep = isSystem ? 'head' : 'tail';
    const next = { ...m };
    if (typeof m.content === 'string') {
      const r = scrubText(m.content, limit, { keep });
      next.content = r.text;
      agg.removedBlocks += r.stats.removedBlocks;
      agg.redacted += r.stats.redacted;
      agg.truncatedChars += r.stats.truncatedChars;
    } else if (Array.isArray(m.content)) {
      next.content = m.content.map((p) => {
        if (p && typeof p === 'object' && (p.type === 'image_url' || p.type === 'image' || p.image_url != null)) {
          return '[图片（当前任务通道未上传该图片）]';
        }
        const r = scrubText(partText(p), limit, { keep });
        agg.removedBlocks += r.stats.removedBlocks;
        agg.redacted += r.stats.redacted;
        agg.truncatedChars += r.stats.truncatedChars;
        return typeof p === 'string' ? r.text : { ...p, type: 'text', text: r.text };
      });
    }
    if (Array.isArray(m.tool_calls)) {
      next.tool_calls = m.tool_calls.map((tc) => {
        const fn = tc?.function ?? tc?.function_call;
        if (!fn || typeof fn.arguments !== 'string') return tc;
        try {
          const parsed = JSON.parse(fn.arguments);
          const scrubbed = scrubJsonValue(parsed, agg);
          const key = tc.function ? 'function' : 'function_call';
          return { ...tc, [key]: { ...fn, arguments: JSON.stringify(scrubbed) } };
        } catch {
          const r = scrubText(fn.arguments, LIMITS.segmentChars, { keep: 'head' });
          agg.redacted += r.stats.redacted;
          agg.removedBlocks += r.stats.removedBlocks;
          const key = tc.function ? 'function' : 'function_call';
          return { ...tc, [key]: { ...fn, arguments: r.text } };
        }
      });
    }
    out.push(next);
  }

  // Keep the most recent turns inside the prompt budget to avoid snowballing credits.
  const size = (m) => {
    if (typeof m.content === 'string') return m.content.length;
    if (Array.isArray(m.content)) return m.content.reduce((n, p) => n + (typeof p === 'string' ? p.length : String(p?.text ?? '').length), 0);
    return 0;
  };
  const systemMsgs = out.filter((m) => ['system', 'developer'].includes(String(m.role ?? '').toLowerCase()));
  const convoMsgs = out.filter((m) => !['system', 'developer'].includes(String(m.role ?? '').toLowerCase()));
  let total = systemMsgs.reduce((n, m) => n + size(m), 0);
  let start = 0;
  for (let i = convoMsgs.length - 1; i >= 0; i--) {
    const add = size(convoMsgs[i]) + 6;
    if (total + add > LIMITS.promptChars && start > 0) {
      agg.droppedMessages = start;
      break;
    }
    total += add;
    start = i;
  }
  const kept = [...systemMsgs, ...convoMsgs.slice(start)];
  if (agg.droppedMessages) {
    const firstUser = kept.find((m) => String(m.role ?? '').toLowerCase() === 'user');
    if (firstUser) {
      if (typeof firstUser.content === 'string') firstUser.content = `[早期对话已省略 ${agg.droppedMessages} 条以控制积分消耗]\n` + firstUser.content;
      else if (Array.isArray(firstUser.content) && firstUser.content.length) {
        const p = firstUser.content[0];
        if (typeof p === 'string') firstUser.content[0] = `[早期对话已省略 ${agg.droppedMessages} 条以控制积分消耗]\n` + p;
        else if (p && typeof p === 'object') p.text = `[早期对话已省略 ${agg.droppedMessages} 条以控制积分消耗]\n` + String(p.text ?? '');
      }
    }
  }
  agg.promptChars = kept.reduce((n, m) => n + size(m), 0);
  agg.rawSizes = rawSizes;
  return { messages: kept, stats: agg };
}

const AUDIT_DIR = join(homedir(), '.codex-mixin', 'native-plugins', 'data', 'trae-proxy');
const AUDIT_FILE = join(AUDIT_DIR, 'audit.jsonl');
const MAX_AUDIT_LINES = 1000;

function writeAudit(entry) {
  try {
    if (!existsSync(AUDIT_DIR)) mkdirSync(AUDIT_DIR, { recursive: true });
    let lines = [];
    if (existsSync(AUDIT_FILE)) lines = readFileSync(AUDIT_FILE, 'utf8').split('\n').filter(Boolean);
    if (lines.length >= MAX_AUDIT_LINES) {
      lines = lines.slice(-Math.floor(MAX_AUDIT_LINES / 2));
      renameSync(AUDIT_FILE, AUDIT_FILE + '.1');
    }
    lines.push(JSON.stringify({ at: new Date().toISOString(), ...entry }));
    writeFileSync(AUDIT_FILE, lines.join('\n') + '\n');
  } catch { /* audit is best-effort */ }
}

/** Per-process request pacing and hourly budget, backed by local audit logs. */
export function createGuard() {
  const hits = [];
  let lastAt = 0;
  async function pace() {
    const now = Date.now();
    while (hits.length && now - hits[0] > 3600_000) hits.shift();
    if (hits.length >= LIMITS.maxPerHour) {
      writeAudit({ event: 'rate_limited', reason: 'hourly_budget', count: hits.length });
      return new Response(JSON.stringify({
        error: { message: `Trae 本地保护：每小时请求已达上限 ${LIMITS.maxPerHour} 次，请稍后再试`, type: 'rate_limited' },
      }), { status: 429, headers: { 'Content-Type': 'application/json' } });
    }
    const wait = LIMITS.minIntervalMs - (now - lastAt);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastAt = Date.now();
    hits.push(lastAt);
    return null;
  }
  return {
    pace,
    record(entry) { writeAudit({ event: 'request', ...entry }); },
    get auditFile() { return AUDIT_FILE; },
  };
}
