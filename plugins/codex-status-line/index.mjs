import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './mixin-sdk.mjs';

const PLUGIN_ID = 'codex-status-line';
const EXTENSION_ID = 'status-line-attempt';
const DATA_DIR =
  process.env.MIXIN_PLUGIN_DATA_DIR ||
  process.env.CODEX_MIXIN_PLUGIN_DATA_DIR ||
  '.';
const STATE_PATH = join(DATA_DIR, 'status-line-state.json');
// Owner-only permission for persisted local cache files.
const STATE_FILE_MODE = 0o600;
// Default Chrome DevTools Protocol port for local Codex desktop debugging.
const DEFAULT_CDP_PORT = 9222;
// Valid user-space TCP port range for localhost CDP debugging.
const MIN_USER_PORT = 1024;
const MAX_TCP_PORT = 65535;
// Shared end-to-end budget for one refresh (SQLite + HTTP + WS), kept under gateway's 5000ms observer RPC timeout.
const TOTAL_REFRESH_BUDGET_MS = 3800;
// Upper bound for SQLite busy_timeout and subprocess fallback queries within a refresh.
const SQLITE_BUSY_TIMEOUT_MS = 500;
const SQLITE_CLI_MAX_TIMEOUT_MS = 1200;
// Timeout for macOS defaults / plutil bundle lookup commands.
const MACOS_LOOKUP_TIMEOUT_MS = 1500;
// Poll window after spawning Codex app to confirm the CDP port actually opens.
const LAUNCH_POLL_TIMEOUT_MS = 3000;
const LAUNCH_POLL_INTERVAL_MS = 250;
// Bump when DOM/observer structure changes to replace stale MutationObservers on live pages.
const INJECTOR_VERSION = 4;
// Maximum number of recent sessions cached in the page for instant per-conversation switching (older sessions beyond this window display empty/0 until active again).
const MAX_CACHED_SESSIONS = 120;
// Bound on recent completed rows scanned via token_usage_turns_at index to discover recent sessions without a full-table scan.
const RECENT_TURNS_SCAN_LIMIT = 20000;
// Bounds for walking React fiber ancestors and validating conversationId strings in the renderer.
const MAX_FIBER_DEPTH = 32;
const MIN_CONVERSATION_ID_LEN = 8;
const MAX_CONVERSATION_ID_LEN = 128;
// Maximum ancestor levels to walk from DATA_DIR when locating gateway's state home (e.g. <home>/native-plugins/data/<id>).
const DATA_DIR_ANCESTOR_DEPTH = 4;
// macOS bundle identifier for resolving the installed Codex app path.
const CODEX_BUNDLE_ID = 'com.openai.codex';
// DOM identifiers and selector prefix inside the Codex desktop renderer.
const STATUS_BAR_ID = 'codex-mixin-status-line';
const STATUS_STYLE_ID = 'codex-mixin-status-line-style';
const COMPOSER_SELECTOR = '[class*="ComposerLayoutRoot-"]';
// RFC 6455 WebSocket handshake GUID.
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
// Formatting thresholds for human-readable token, speed, and USD cost output.
const ONE_MILLION = 1_000_000;
const TEN_MILLION = 10_000_000;
const ONE_THOUSAND = 1_000;
const HUNDRED_THOUSAND = 100_000;
const HIGH_TPS_THRESHOLD = 100;
const SMALL_COST_THRESHOLD_USD = 0.01;
const MEDIUM_COST_THRESHOLD_USD = 1;

const CAPABILITIES = [
  'extensions.plan@1',
  'observe.attempt@1',
  'ui.view@1',
  'ui.action@1',
  'host.log@1',
];
const RPC_ACTIONS = ['inject_now', 'launch_with_cdp', 'remove_status_line', 'reset_stats'];

let sqliteModulePromise = null;
async function loadNodeSqlite() {
  if (!sqliteModulePromise) {
    sqliteModulePromise = import('node:sqlite').catch(() => null);
  }
  return sqliteModulePromise;
}

// Serialize all state-mutating operations to prevent concurrent load-modify-save races.
let stateQueue = Promise.resolve();
function withStateLock(fn) {
  const run = stateQueue.then(fn, fn);
  stateQueue = run.then(() => undefined, () => undefined);
  return run;
}

function loadState() {
  try {
    if (existsSync(STATE_PATH)) {
      return JSON.parse(readFileSync(STATE_PATH, 'utf8'));
    }
  } catch {}
  return {
    last_tps: 0,
    fallback_input_tokens: 0,
    fallback_cached_tokens: 0,
    fallback_output_tokens: 0,
    last_cdp_ok: false,
    last_cdp_error: null,
    last_injected_ms: 0,
    last_snapshot: null,
  };
}

function saveState(state) {
  const tmpPath = `${STATE_PATH}.tmp.${process.pid}.${Date.now()}.${randomBytes(4).toString('hex')}`;
  try {
    writeFileSync(tmpPath, JSON.stringify(state, null, 2), { mode: STATE_FILE_MODE });
    renameSync(tmpPath, STATE_PATH);
  } catch {
    try { unlinkSync(tmpPath); } catch {}
  }
}

function remainingBudgetMs(deadlineMs, floorMs = 0) {
  return Math.max(floorMs, deadlineMs - Date.now());
}

function readMigratedStateHome(defaultHomeDir) {
  const pointerPath = join(defaultHomeDir, 'state-home.json');
  if (!existsSync(pointerPath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(pointerPath, 'utf8'));
    const candidate =
      typeof parsed === 'string'
        ? parsed
        : parsed?.state_home || parsed?.path || parsed?.home || null;
    if (typeof candidate === 'string' && isAbsolute(candidate.trim())) {
      return candidate.trim();
    }
  } catch {}
  return null;
}

function resolveUsageDbPath() {
  const candidates = [];

  // 1. Walk up from DATA_DIR so migrated state homes (state-home.json) are honored automatically.
  let cur = resolve(DATA_DIR);
  for (let i = 0; i < DATA_DIR_ANCESTOR_DEPTH; i++) {
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
    candidates.push(join(cur, 'usage.sqlite3'));
  }

  // 2. Explicit env overrides if present.
  if (process.env.MIXIN_HOME) {
    candidates.push(join(process.env.MIXIN_HOME, 'usage.sqlite3'));
  }
  if (process.env.CODEX_MIXIN_HOME) {
    candidates.push(join(process.env.CODEX_MIXIN_HOME, 'usage.sqlite3'));
  }

  // 3. Default home directories and optional state-home.json pointer.
  for (const dirName of ['.mixin', '.codex-mixin']) {
    const defaultHome = join(homedir(), dirName);
    const migratedHome = readMigratedStateHome(defaultHome);
    if (migratedHome) {
      candidates.push(join(migratedHome, 'usage.sqlite3'));
    }
    candidates.push(join(defaultHome, 'usage.sqlite3'));
  }

  return candidates.find((p) => existsSync(p)) || null;
}

async function queryUsageSqliteAllOnce(dbPath, sql, budgetMs) {
  const busyMs = Math.max(50, Math.min(SQLITE_BUSY_TIMEOUT_MS, Math.floor(budgetMs / 2)));
  const mod = await loadNodeSqlite();
  if (mod?.DatabaseSync) {
    const db = new mod.DatabaseSync(dbPath, { readOnly: true });
    try {
      db.exec(`PRAGMA busy_timeout = ${busyMs};`);
      return db.prepare(sql).all() || [];
    } finally {
      db.close();
    }
  }

  // Fallback for Node runtimes without built-in node:sqlite.
  const cliTimeout = Math.max(200, Math.min(SQLITE_CLI_MAX_TIMEOUT_MS, budgetMs));
  const raw = execFileSync(
    'sqlite3',
    ['-cmd', `.timeout ${busyMs}`, '-json', '-readonly', dbPath, sql],
    {
      encoding: 'utf8',
      timeout: cliTimeout,
    }
  ).trim();
  if (!raw) return [];
  const rows = JSON.parse(raw);
  return Array.isArray(rows) ? rows : [];
}

async function queryUsageSqlite(dbPath, scope, deadlineMs) {
  const normalizedScope = scope === 'today' ? 'today' : 'session';
  const startOfTodayMs = new Date().setHours(0, 0, 0, 0);
  const sqlSessions = `
    WITH recent_sessions AS (
      SELECT session
      FROM (
        SELECT session, at_ms
        FROM token_usage_turns
        WHERE status = 'completed'
        ORDER BY at_ms DESC
        LIMIT ${RECENT_TURNS_SCAN_LIMIT}
      )
      GROUP BY session
      ORDER BY MAX(at_ms) DESC
      LIMIT ${MAX_CACHED_SESSIONS}
    )
    SELECT
      rs.session AS session_id,
      (
        SELECT t2.output_tps
        FROM token_usage_turns t2
        WHERE t2.session = rs.session
          AND t2.status = 'completed'
          AND t2.output_tps IS NOT NULL
          AND t2.output_tps > 0
        ORDER BY t2.at_ms DESC
        LIMIT 1
      ) AS latest_tps,
      COALESCE(SUM(COALESCE(t.input_tokens, 0)), 0) AS uncached_input,
      COALESCE(SUM(COALESCE(t.cache_read_tokens, 0)), 0) AS cache_read,
      COALESCE(SUM(COALESCE(t.cache_creation_tokens, 0)), 0) AS cache_creation,
      COALESCE(SUM(COALESCE(t.output_tokens, 0)), 0) AS output_tokens,
      COALESCE(SUM(COALESCE(t.estimated_cost_usd, 0.0)), 0.0) AS cost_usd,
      COUNT(*) AS turns,
      MAX(t.at_ms) AS last_at_ms
    FROM recent_sessions rs
    JOIN token_usage_turns t ON t.session = rs.session AND t.status = 'completed'
    GROUP BY rs.session
    ORDER BY last_at_ms DESC
  `;
  const sqlToday = `
    SELECT
      'today' AS session_id,
      (
        SELECT output_tps
        FROM token_usage_turns
        WHERE status = 'completed' AND at_ms >= ${Math.max(0, startOfTodayMs)} AND output_tps IS NOT NULL AND output_tps > 0
        ORDER BY at_ms DESC
        LIMIT 1
      ) AS latest_tps,
      COALESCE(SUM(COALESCE(input_tokens, 0)), 0) AS uncached_input,
      COALESCE(SUM(COALESCE(cache_read_tokens, 0)), 0) AS cache_read,
      COALESCE(SUM(COALESCE(cache_creation_tokens, 0)), 0) AS cache_creation,
      COALESCE(SUM(COALESCE(output_tokens, 0)), 0) AS output_tokens,
      COALESCE(SUM(COALESCE(estimated_cost_usd, 0.0)), 0.0) AS cost_usd,
      COUNT(*) AS turns
    FROM token_usage_turns
    WHERE status = 'completed' AND at_ms >= ${Math.max(0, startOfTodayMs)}
  `;
  const sql = normalizedScope === 'today' ? sqlToday : sqlSessions;

  for (let attempt = 0; attempt < 2; attempt++) {
    const budget = remainingBudgetMs(deadlineMs);
    if (budget < 150) return [];
    try {
      return await queryUsageSqliteAllOnce(dbPath, sql, budget);
    } catch (err) {
      const msg = String(err?.message || err);
      const isBusy = /SQLITE_BUSY|database is locked|locked/i.test(msg);
      if (!isBusy || attempt === 1) throw err;
    }
  }
  return [];
}

function computeTurnTps(turn) {
  if (!turn || !turn.output_tokens || turn.output_tokens <= 0) return 0;
  const decodeMs =
    turn.ttft_ms != null && turn.total_ms > turn.ttft_ms
      ? turn.total_ms - turn.ttft_ms
      : turn.total_ms;
  if (!decodeMs || decodeMs <= 0) return 0;
  return (turn.output_tokens * 1000) / decodeMs;
}

function rowToFormattedMetrics(row, fallbackTps) {
  const uncached = Number(row.uncached_input || 0);
  const cacheRead = Number(row.cache_read || 0);
  const cacheCreation = Number(row.cache_creation || 0);
  const output = Number(row.output_tokens || 0);
  const promptTokens = uncached + cacheRead + cacheCreation;
  const totalTokens = promptTokens + output;
  const cacheHitPct = promptTokens > 0 ? (cacheRead / promptTokens) * 100 : null;
  const dbTps = Number(row.latest_tps || 0);
  const tps = dbTps > 0 ? dbTps : Number(fallbackTps || 0);
  const costUsd = Number(row.cost_usd || 0);
  return {
    session_id: row.session_id || null,
    tps,
    total_tokens: totalTokens,
    cache_hit_pct: cacheHitPct,
    cost_usd: costUsd,
    tpsText: formatTps(tps),
    tokensText: formatTokens(totalTokens),
    cacheText: cacheHitPct == null ? null : `缓存命中 ${Math.round(cacheHitPct)}%`,
    costText: formatCost(costUsd),
  };
}

async function collectMetrics(state, settings, deadlineMs) {
  const scope = settings?.scope === 'today' ? 'today' : 'session';
  const dbPath = resolveUsageDbPath();
  if (dbPath) {
    try {
      const rows = await queryUsageSqlite(dbPath, scope, deadlineMs);
      const validRows = rows.filter((r) => r && Number(r.turns || 0) > 0);
      if (validRows.length > 0) {
        const sessions = {};
        for (const r of validRows) {
          if (r.session_id) {
            sessions[r.session_id] = rowToFormattedMetrics(r, 0);
          }
        }
        const latest = rowToFormattedMetrics(validRows[0], state.last_tps);
        return {
          source: 'usage_sqlite',
          scope,
          session_id: latest.session_id,
          tps: latest.tps,
          total_tokens: latest.total_tokens,
          cache_hit_pct: latest.cache_hit_pct,
          cost_usd: latest.cost_usd,
          sessions,
          updated_at_ms: Date.now(),
        };
      }
    } catch {
      // Fall back to in-memory telemetry counters if sqlite is locked or unavailable.
    }
  }

  const promptTokens = Number(state.fallback_input_tokens || 0);
  const cacheRead = Number(state.fallback_cached_tokens || 0);
  const output = Number(state.fallback_output_tokens || 0);
  return {
    source: 'telemetry_fallback',
    scope,
    session_id: null,
    tps: Number(state.last_tps || 0),
    total_tokens: promptTokens + output,
    cache_hit_pct: promptTokens > 0 ? (cacheRead / promptTokens) * 100 : null,
    cost_usd: null,
    sessions: {},
    updated_at_ms: Date.now(),
  };
}

function formatTokens(n) {
  if (!Number.isFinite(n) || n <= 0) return '0 tok';
  if (n >= ONE_MILLION) {
    return `${(n / ONE_MILLION).toFixed(n >= TEN_MILLION ? 1 : 2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')}M tok`;
  }
  if (n >= ONE_THOUSAND) {
    return `${(n / ONE_THOUSAND).toFixed(n >= HUNDRED_THOUSAND ? 0 : 1).replace(/\.0$/, '')}K tok`;
  }
  return `${Math.round(n)} tok`;
}

function formatTps(tps) {
  if (!Number.isFinite(tps) || tps <= 0) return '-- tok/s';
  return `${tps >= HIGH_TPS_THRESHOLD ? Math.round(tps) : tps.toFixed(1)} tok/s`;
}

function formatCost(usd) {
  if (usd == null || !Number.isFinite(usd)) return '--';
  if (usd === 0) return '$0.00';
  if (usd < SMALL_COST_THRESHOLD_USD) return `$${usd.toFixed(4)}`;
  if (usd < MEDIUM_COST_THRESHOLD_USD) return `$${usd.toFixed(3)}`;
  return `$${usd.toFixed(2)}`;
}

function buildInjectorExpression(metrics) {
  const compactSessions = {};
  if (metrics.sessions && typeof metrics.sessions === 'object') {
    for (const [tag, m] of Object.entries(metrics.sessions)) {
      compactSessions[tag] = {
        tpsText: m.tpsText,
        tokensText: m.tokensText,
        cacheText: m.cacheText,
        costText: m.costText,
      };
    }
  }
  const payload = JSON.stringify({
    version: INJECTOR_VERSION,
    tpsText: formatTps(metrics.tps),
    tokensText: formatTokens(metrics.total_tokens),
    cacheText:
      metrics.cache_hit_pct == null
        ? null
        : `缓存命中 ${Math.round(metrics.cache_hit_pct)}%`,
    costText: formatCost(metrics.cost_usd),
    scope: metrics.scope,
    sessions: compactSessions,
    emptyEntry: {
      tpsText: '-- tok/s',
      tokensText: '0 tok',
      cacheText: null,
      costText: '$0.00',
    },
    barId: STATUS_BAR_ID,
    styleId: STATUS_STYLE_ID,
    composerSelector: COMPOSER_SELECTOR,
    maxFiberDepth: MAX_FIBER_DEPTH,
    minConvIdLen: MIN_CONVERSATION_ID_LEN,
    maxConvIdLen: MAX_CONVERSATION_ID_LEN,
  });

  return `(() => {
    const data = ${payload};
    const BAR_ID = data.barId;
    const STYLE_ID = data.styleId;
    const COMPOSER_SEL = data.composerSelector;

    // Replicates gateway usage.rs session_tag(): Rust DefaultHasher (64-bit SipHash-1-3, k0=0, k1=0, finalization v2 ^= 0xff)
    // over utf8(id) + 0xff (Rust str::hash terminator), truncated to low 32 bits as 8-char hex (hasher.finish() as u32).
    const MASK64 = 0xffffffffffffffffn;
    function rotl64(x, b) { return ((x << b) | (x >> (64n - b))) & MASK64; }
    function sipRound(s) {
      s[0] = (s[0] + s[1]) & MASK64; s[1] = rotl64(s[1], 13n) ^ s[0]; s[0] = rotl64(s[0], 32n);
      s[2] = (s[2] + s[3]) & MASK64; s[3] = rotl64(s[3], 16n) ^ s[2];
      s[0] = (s[0] + s[3]) & MASK64; s[3] = rotl64(s[3], 21n) ^ s[0];
      s[2] = (s[2] + s[1]) & MASK64; s[1] = rotl64(s[1], 17n) ^ s[2]; s[2] = rotl64(s[2], 32n);
    }
    let cachedConvId = null;
    let cachedConvTag = null;
    function computeSessionTag(sessionId) {
      if (sessionId === cachedConvId && cachedConvTag) return cachedConvTag;
      const enc = new TextEncoder().encode(sessionId);
      const bytes = new Uint8Array(enc.length + 1);
      bytes.set(enc, 0);
      bytes[enc.length] = 0xff;
      const s = [
        0x736f6d6570736575n,
        0x646f72616e646f6dn,
        0x6c7967656e657261n,
        0x7465646279746573n,
      ];
      const fullBlocks = Math.floor(bytes.length / 8);
      for (let i = 0; i < fullBlocks; i++) {
        let m = 0n;
        const base = i * 8;
        for (let j = 0; j < 8; j++) m |= BigInt(bytes[base + j]) << BigInt(j * 8);
        s[3] ^= m;
        sipRound(s);
        s[0] ^= m;
      }
      let b = BigInt(bytes.length & 0xff) << 56n;
      const rem = bytes.length % 8;
      const tail = fullBlocks * 8;
      for (let i = 0; i < rem; i++) b |= BigInt(bytes[tail + i]) << BigInt(i * 8);
      s[3] ^= b;
      sipRound(s);
      s[0] ^= b;
      s[2] ^= 0xffn;
      sipRound(s); sipRound(s); sipRound(s);
      const tag = Number((s[0] ^ s[1] ^ s[2] ^ s[3]) & 0xffffffffn).toString(16).padStart(8, '0');
      cachedConvId = sessionId;
      cachedConvTag = tag;
      return tag;
    }

    function isValidConvId(val) {
      return typeof val === 'string' && val.length >= data.minConvIdLen && val.length <= data.maxConvIdLen;
    }

    function getActiveConversationCandidates(composer) {
      let fiberId = null;
      if (composer) {
        const fKey = Object.keys(composer).find((k) => k.startsWith('__reactFiber$'));
        if (fKey) {
          let f = composer[fKey];
          for (let step = 0; step < data.maxFiberDepth && f; step++) {
            const pending = f.pendingProps?.conversationId;
            const memoized = f.memoizedProps?.conversationId;
            if (isValidConvId(pending)) {
              fiberId = pending;
              break;
            }
            if (isValidConvId(memoized)) {
              fiberId = memoized;
              break;
            }
            f = f.return;
          }
        }
      }
      let sidebarId = null;
      const activeRow = document.querySelector('[data-app-action-sidebar-thread-active="true"]');
      if (activeRow) {
        const archiveId = activeRow.getAttribute('data-sidebar-archive-thread-id');
        if (isValidConvId(archiveId)) {
          sidebarId = archiveId;
        } else {
          const rawId = activeRow.getAttribute('data-app-action-sidebar-thread-id') || '';
          const colonIdx = rawId.indexOf(':');
          const stripped = colonIdx >= 0 ? rawId.slice(colonIdx + 1) : '';
          if (isValidConvId(stripped)) sidebarId = stripped;
        }
      }
      return { fiberId, sidebarId, mismatch: Boolean(fiberId && sidebarId && fiberId !== sidebarId) };
    }

    function resolveDisplayEntry(d, composer) {
      if (d.scope === 'today') {
        return { tag: 'today', entry: d, mismatch: false };
      }
      const { fiberId, sidebarId, mismatch } = getActiveConversationCandidates(composer);
      const convId = mismatch ? sidebarId : (fiberId || sidebarId);
      if (!convId) {
        return { tag: 'unknown', entry: d.emptyEntry, mismatch: false };
      }
      const tag = computeSessionTag(convId);
      const matched = d.sessions && d.sessions[tag];
      return { tag, entry: matched || d.emptyEntry, mismatch };
    }

    function isElementVisible(el) {
      if (!el || !el.isConnected) return false;
      const rects = el.getClientRects();
      if (!rects || rects.length === 0) return false;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return false;
      const cs = window.getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && cs.opacity !== '0';
    }

    function findVisibleComposer() {
      const nodes = document.querySelectorAll(COMPOSER_SEL);
      for (const node of nodes) {
        if (isElementVisible(node)) return node;
      }
      return null;
    }

    const initialComposer = findVisibleComposer();
    if (!initialComposer || !initialComposer.parentElement) {
      return { mounted: false, hasComposer: false };
    }

    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = \`
        #\${BAR_ID} {
          display: flex;
          align-items: center;
          justify-content: center;
          flex-wrap: wrap;
          gap: 16px;
          padding: 5px 12px 2px;
          font-size: 12px;
          line-height: 1.4;
          font-variant-numeric: tabular-nums;
          color: var(--text-tertiary, rgba(128, 128, 128, 0.88));
          user-select: none;
          pointer-events: none;
          letter-spacing: 0.01em;
        }
        #\${BAR_ID} .cm-sl-item {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          white-space: nowrap;
        }
        #\${BAR_ID} .cm-sl-icon {
          width: 13px;
          height: 13px;
          flex: 0 0 auto;
          opacity: 0.85;
        }
        #\${BAR_ID} .cm-sl-dot {
          opacity: 0.55;
          margin: 0 2px;
        }
      \`;
      document.head.appendChild(style);
    }

    const svgGauge = '<svg class="cm-sl-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M2.75 11.5a6 6 0 1 1 10.5 0"/><path d="M8 9.25 10.75 6.5"/><circle cx="8" cy="9.5" r="0.9" fill="currentColor" stroke="none"/></svg>';
    const svgDb = '<svg class="cm-sl-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="8" cy="4" rx="4.75" ry="1.85"/><path d="M3.25 4v4c0 1.02 2.13 1.85 4.75 1.85S12.75 9.02 12.75 8V4"/><path d="M3.25 8v4c0 1.02 2.13 1.85 4.75 1.85s4.75-.83 4.75-1.85V8"/></svg>';
    const svgCoin = '<svg class="cm-sl-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="5.75"/><path d="M8 4.75v6.5M9.8 6.35c0-.72-.8-1.2-1.8-1.2s-1.8.48-1.8 1.2c0 .75.7 1.05 1.8 1.3 1.1.25 1.8.55 1.8 1.3 0 .75-.8 1.25-1.8 1.25s-1.8-.5-1.8-1.25"/></svg>';

    function createBar(composer) {
      let bar = document.getElementById(BAR_ID);
      if (!bar) {
        bar = document.createElement('div');
        bar.id = BAR_ID;
      }
      const d = window.__codexMixinStatusLineData || data;
      const resolved = resolveDisplayEntry(d, composer);
      const entry = resolved.entry;
      bar.dataset.sessionTag = resolved.tag;
      bar.textContent = '';

      const makeItem = (iconSvg, parts) => {
        const span = document.createElement('span');
        span.className = 'cm-sl-item';
        span.innerHTML = iconSvg;
        parts.forEach((part, idx) => {
          if (idx > 0) {
            const dot = document.createElement('span');
            dot.className = 'cm-sl-dot';
            dot.textContent = '·';
            span.appendChild(dot);
          }
          const txt = document.createElement('span');
          txt.textContent = part;
          span.appendChild(txt);
        });
        return span;
      };

      bar.appendChild(makeItem(svgGauge, [entry.tpsText]));
      bar.appendChild(makeItem(svgDb, entry.cacheText ? [entry.tokensText, entry.cacheText] : [entry.tokensText]));
      bar.appendChild(makeItem(svgCoin, [entry.costText]));
      return { bar, tag: resolved.tag };
    }

    function mount() {
      const composer = findVisibleComposer();
      if (!composer || !composer.parentElement) return false;
      const { bar, tag } = createBar(composer);
      if (bar.previousElementSibling !== composer || bar.parentElement !== composer.parentElement) {
        composer.insertAdjacentElement('afterend', bar);
      }
      return tag;
    }

    function cleanup() {
      if (window.__codexMixinStatusLineObserver) {
        try { window.__codexMixinStatusLineObserver.disconnect(); } catch {}
        window.__codexMixinStatusLineObserver = null;
      }
      if (window.__codexMixinStatusLineResizeObserver) {
        try { window.__codexMixinStatusLineResizeObserver.disconnect(); } catch {}
        window.__codexMixinStatusLineResizeObserver = null;
      }
      const existingBar = document.getElementById(BAR_ID);
      if (existingBar) existingBar.remove();
      const existingStyle = document.getElementById(STYLE_ID);
      if (existingStyle) existingStyle.remove();
      delete window.__codexMixinStatusLineData;
      delete window.__codexMixinStatusLineVersion;
      delete window.__codexMixinStatusLineCleanup;
    }

    window.__codexMixinStatusLineData = data;
    window.__codexMixinStatusLineCleanup = cleanup;
    const activeTag = mount();
    const mounted = Boolean(activeTag);

    if (!window.__codexMixinStatusLineObserver || window.__codexMixinStatusLineVersion !== data.version) {
      if (window.__codexMixinStatusLineObserver) {
        try { window.__codexMixinStatusLineObserver.disconnect(); } catch {}
      }
      if (window.__codexMixinStatusLineResizeObserver) {
        try { window.__codexMixinStatusLineResizeObserver.disconnect(); } catch {}
      }
      let raf = 0;
      const scheduleCheck = () => {
        if (raf) return;
        const existing = document.getElementById(BAR_ID);
        const visibleComposer = findVisibleComposer();
        const d = window.__codexMixinStatusLineData || data;
        const resolved = visibleComposer ? resolveDisplayEntry(d, visibleComposer) : null;
        if (
          visibleComposer &&
          existing &&
          existing.previousElementSibling === visibleComposer &&
          existing.dataset.sessionTag === resolved?.tag &&
          !resolved?.mismatch
        ) {
          return;
        }
        raf = requestAnimationFrame(() => {
          raf = 0;
          mount();
        });
      };
      const rootContainer = document.getElementById('root') || document.body;
      const observer = new MutationObserver(scheduleCheck);
      observer.observe(rootContainer, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'style', 'hidden'],
      });
      window.__codexMixinStatusLineObserver = observer;
      if (typeof ResizeObserver === 'function') {
        const ro = new ResizeObserver(scheduleCheck);
        ro.observe(rootContainer);
        window.__codexMixinStatusLineResizeObserver = ro;
      }
      window.__codexMixinStatusLineVersion = data.version;
    }

    return { mounted, hasComposer: true, activeTag };
  })()`;
}

function buildCleanupExpression() {
  return `(() => {
    if (typeof window.__codexMixinStatusLineCleanup === 'function') {
      window.__codexMixinStatusLineCleanup();
      return { removed: true };
    }
    const bar = document.getElementById(${JSON.stringify(STATUS_BAR_ID)});
    const style = document.getElementById(${JSON.stringify(STATUS_STYLE_ID)});
    if (bar) bar.remove();
    if (style) style.remove();
    return { removed: Boolean(bar || style) };
  })()`;
}

function validateCdpWebSocketUrl(rawUrl, expectedPort) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid CDP webSocketDebuggerUrl');
  }
  if (parsed.protocol !== 'ws:') {
    throw new Error(`Rejected non-ws CDP URL protocol: ${parsed.protocol}`);
  }
  if (parsed.hostname !== '127.0.0.1') {
    throw new Error(`Rejected non-loopback CDP host: ${parsed.hostname}`);
  }
  if (Number(parsed.port) !== expectedPort) {
    throw new Error(`Rejected CDP URL port mismatch: ${parsed.port}`);
  }
  if (!parsed.pathname.startsWith('/devtools/')) {
    throw new Error(`Rejected unexpected CDP path: ${parsed.pathname}`);
  }
  return parsed;
}

function buildMaskedClientFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let headerLen = 2;
  if (len >= 126 && len <= 65535) headerLen += 2;
  else if (len > 65535) headerLen += 8;
  const maskKey = randomBytes(4);
  const frame = Buffer.alloc(headerLen + 4 + len);
  frame[0] = 0x80 | (opcode & 0x0f);
  let offset = 2;
  if (len < 126) {
    frame[1] = 0x80 | len;
  } else if (len <= 65535) {
    frame[1] = 0x80 | 126;
    frame.writeUInt16BE(len, 2);
    offset = 4;
  } else {
    frame[1] = 0x80 | 127;
    frame.writeBigUInt64BE(BigInt(len), 2);
    offset = 10;
  }
  maskKey.copy(frame, offset);
  offset += 4;
  for (let i = 0; i < len; i++) {
    frame[offset + i] = payloadBuf[i] ^ maskKey[i & 3];
  }
  return frame;
}

// Minimal RFC 6455 localhost client fallback for Node 18/20 (where globalThis.WebSocket is absent).
function rawWebSocketEval(wsUrl, requestPayload, timeoutMs) {
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    let socket = null;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (socket && !socket.destroyed) {
        try { socket.end(buildMaskedClientFrame(0x8, Buffer.alloc(0))); } catch {}
        socket.destroy();
      }
      if (err) rejectPromise(err);
      else resolvePromise(value);
    };

    const timer = setTimeout(() => {
      finish(new Error('CDP WebSocket evaluation timed out'));
    }, Math.max(100, timeoutMs));

    const key = randomBytes(16).toString('base64');
    const expectedAccept = createHash('sha1').update(key + WS_GUID).digest('base64');

    const req = http.request({
      hostname: wsUrl.hostname,
      port: Number(wsUrl.port),
      path: `${wsUrl.pathname}${wsUrl.search}`,
      method: 'GET',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': key,
      },
    });

    req.on('error', (err) => finish(new Error(`CDP WebSocket connection failed: ${err.message}`)));
    req.on('response', (res) => finish(new Error(`CDP WebSocket upgrade rejected with HTTP ${res.statusCode}`)));

    req.on('upgrade', (res, sock, head) => {
      socket = sock;
      if (res.headers['sec-websocket-accept'] !== expectedAccept) {
        finish(new Error('CDP WebSocket handshake accept mismatch'));
        return;
      }

      let buf = head && head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);
      let fragmented = [];

      const processFrames = () => {
        while (buf.length >= 2) {
          const fin = (buf[0] & 0x80) !== 0;
          const opcode = buf[0] & 0x0f;
          const masked = (buf[1] & 0x80) !== 0;
          let payloadLen = buf[1] & 0x7f;
          let offset = 2;
          if (payloadLen === 126) {
            if (buf.length < 4) return;
            payloadLen = buf.readUInt16BE(2);
            offset = 4;
          } else if (payloadLen === 127) {
            if (buf.length < 10) return;
            payloadLen = Number(buf.readBigUInt64BE(2));
            offset = 10;
          }
          const maskBytes = masked ? 4 : 0;
          if (buf.length < offset + maskBytes + payloadLen) return;

          let payload = buf.subarray(offset + maskBytes, offset + maskBytes + payloadLen);
          if (masked) {
            const mask = buf.subarray(offset, offset + 4);
            const unmasked = Buffer.alloc(payloadLen);
            for (let i = 0; i < payloadLen; i++) unmasked[i] = payload[i] ^ mask[i & 3];
            payload = unmasked;
          }
          buf = buf.subarray(offset + maskBytes + payloadLen);

          if (opcode === 0x9) {
            sock.write(buildMaskedClientFrame(0xa, payload));
            continue;
          }
          if (opcode === 0x8) {
            finish(new Error('CDP WebSocket closed before evaluation response'));
            return;
          }
          if (opcode === 0x1 || opcode === 0x0) {
            fragmented.push(payload);
            if (!fin) continue;
            const text = Buffer.concat(fragmented).toString('utf8');
            fragmented = [];
            try {
              const msg = JSON.parse(text);
              if (msg.id !== requestPayload.id) continue;
              if (msg.error) {
                finish(new Error(msg.error.message || 'CDP Runtime.evaluate error'));
              } else if (msg.result?.exceptionDetails) {
                finish(new Error(msg.result.exceptionDetails.text || 'Page script exception'));
              } else {
                finish(null, msg.result?.result?.value ?? null);
              }
              return;
            } catch (err) {
              finish(err);
              return;
            }
          }
        }
      };

      sock.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        processFrames();
      });
      sock.on('error', (err) => finish(err));
      sock.on('close', () => finish(new Error('CDP WebSocket closed unexpectedly')));

      sock.write(buildMaskedClientFrame(0x1, Buffer.from(JSON.stringify(requestPayload), 'utf8')));
      processFrames();
    });

    req.end();
  });
}

function nativeWebSocketEval(wsUrl, requestPayload, timeoutMs) {
  return new Promise((resolvePromise, rejectPromise) => {
    const ws = new WebSocket(wsUrl.toString());
    let settled = false;
    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(wsTimer);
      try { ws.close(); } catch {}
      if (err) rejectPromise(err);
      else resolvePromise(value);
    };

    const wsTimer = setTimeout(() => {
      finish(new Error('CDP WebSocket evaluation timed out'));
    }, Math.max(100, timeoutMs));

    ws.onopen = () => {
      ws.send(JSON.stringify(requestPayload));
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.id !== requestPayload.id) return;
        if (msg.error) {
          finish(new Error(msg.error.message || 'CDP Runtime.evaluate error'));
        } else if (msg.result?.exceptionDetails) {
          finish(new Error(msg.result.exceptionDetails.text || 'Page script exception'));
        } else {
          finish(null, msg.result?.result?.value ?? null);
        }
      } catch (err) {
        finish(err);
      }
    };
    ws.onerror = () => {
      finish(new Error(`Failed to connect to CDP WebSocket on port ${wsUrl.port}`));
    };
  });
}

async function cdpEval(port, expression, deadlineMs) {
  const httpBudget = remainingBudgetMs(deadlineMs);
  if (httpBudget < 150) {
    throw new Error('Refresh timeout budget exhausted before CDP discovery');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), httpBudget);
  let pages;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/list`, {
      signal: controller.signal,
      redirect: 'error',
    });
    if (!res.ok) throw new Error(`CDP HTTP ${res.status}`);
    pages = await res.json();
  } finally {
    clearTimeout(timer);
  }

  if (!Array.isArray(pages)) {
    throw new Error('Unexpected CDP /json/list response');
  }
  const target = pages.find(
    (p) => p && p.type === 'page' && typeof p.url === 'string' && p.url.startsWith('app://')
  );
  if (!target?.webSocketDebuggerUrl) {
    throw new Error('No Codex app:// page target found on CDP port');
  }

  const wsUrl = validateCdpWebSocketUrl(target.webSocketDebuggerUrl, port);
  const wsBudget = remainingBudgetMs(deadlineMs);
  if (wsBudget < 150) {
    throw new Error('Refresh timeout budget exhausted before CDP evaluation');
  }
  const requestPayload = {
    id: 1,
    method: 'Runtime.evaluate',
    params: { expression, returnByValue: true },
  };
  if (typeof globalThis.WebSocket === 'function') {
    return nativeWebSocketEval(wsUrl, requestPayload, wsBudget);
  }
  return rawWebSocketEval(wsUrl, requestPayload, wsBudget);
}

function resolveCdpPort(settings) {
  const port = Number(settings?.cdp_port);
  if (Number.isInteger(port) && port >= MIN_USER_PORT && port <= MAX_TCP_PORT) return port;
  return DEFAULT_CDP_PORT;
}

async function pushToCodex(state, settings) {
  const port = resolveCdpPort(settings);
  const deadlineMs = Date.now() + TOTAL_REFRESH_BUDGET_MS;
  const metrics = await collectMetrics(state, settings, deadlineMs);
  const { sessions: _sessions, ...summarySnapshot } = metrics;
  state.last_snapshot = summarySnapshot;
  try {
    const res = await cdpEval(port, buildInjectorExpression(metrics), deadlineMs);
    if (metrics.scope !== 'today' && res?.activeTag) {
      const active = metrics.sessions && metrics.sessions[res.activeTag];
      if (active) {
        state.last_snapshot = {
          ...summarySnapshot,
          session_id: active.session_id,
          tps: active.tps,
          total_tokens: active.total_tokens,
          cache_hit_pct: active.cache_hit_pct,
          cost_usd: active.cost_usd,
        };
      } else {
        state.last_snapshot = {
          ...summarySnapshot,
          session_id: res.activeTag,
          tps: 0,
          total_tokens: 0,
          cache_hit_pct: null,
          cost_usd: 0,
        };
      }
    }
    state.last_cdp_ok = true;
    state.last_cdp_error = null;
    state.last_injected_ms = Date.now();
    saveState(state);
    return { ok: true, port, metrics: state.last_snapshot, dom: res };
  } catch (err) {
    state.last_cdp_ok = false;
    state.last_cdp_error = err?.message || String(err);
    saveState(state);
    return { ok: false, port, metrics: summarySnapshot, error: state.last_cdp_error };
  }
}

async function probeCdpVersion(port, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(100, timeoutMs));
  try {
    const res = await fetch(`http://127.0.0.1:${port}/json/version`, {
      signal: controller.signal,
      redirect: 'error',
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function launchCodexWithCdp(port) {
  if (process.platform !== 'darwin') {
    return { ok: false, message: 'Auto-launch currently supports macOS only. Start the app with --remote-debugging-port manually.' };
  }

  const existing = await probeCdpVersion(port, 400);
  if (existing) {
    return { ok: true, message: `CDP port ${port} is already listening (${existing.Browser || 'ready'}).` };
  }

  let appPath;
  try {
    appPath = execFileSync('defaults', ['read', CODEX_BUNDLE_ID, 'LastRunAppBundlePath'], {
      encoding: 'utf8',
      timeout: MACOS_LOOKUP_TIMEOUT_MS,
    }).trim();
  } catch {
    return { ok: false, message: `Could not resolve Codex app path from defaults (${CODEX_BUNDLE_ID} LastRunAppBundlePath).` };
  }
  if (!isAbsolute(appPath) || !appPath.endsWith('.app') || !existsSync(appPath)) {
    return { ok: false, message: `Invalid or missing app bundle path: ${appPath}` };
  }

  let binName;
  try {
    binName = execFileSync('plutil', ['-extract', 'CFBundleExecutable', 'raw', join(appPath, 'Contents', 'Info.plist')], {
      encoding: 'utf8',
      timeout: MACOS_LOOKUP_TIMEOUT_MS,
    }).trim();
  } catch {
    return { ok: false, message: `Could not read CFBundleExecutable from ${appPath}.` };
  }
  if (!binName || binName.includes('/') || binName.includes('\\') || binName.includes('..')) {
    return { ok: false, message: `Invalid CFBundleExecutable name: ${binName}` };
  }

  const macOsDir = resolve(appPath, 'Contents', 'MacOS');
  const binPath = resolve(macOsDir, binName);
  if (!binPath.startsWith(`${macOsDir}/`) || !existsSync(binPath)) {
    return { ok: false, message: `App executable not found: ${binPath}` };
  }

  const spawnResult = await new Promise((resolveSpawn) => {
    const child = spawn(binPath, [`--remote-debugging-port=${port}`], {
      detached: true,
      stdio: 'ignore',
    });
    child.once('error', (err) => resolveSpawn({ ok: false, error: err?.message || String(err) }));
    child.once('spawn', () => {
      child.unref();
      resolveSpawn({ ok: true });
    });
  });
  if (!spawnResult.ok) {
    return { ok: false, message: `Failed to launch ${binName}: ${spawnResult.error}` };
  }

  const pollDeadline = Date.now() + LAUNCH_POLL_TIMEOUT_MS;
  while (Date.now() < pollDeadline) {
    await sleep(LAUNCH_POLL_INTERVAL_MS);
    const ver = await probeCdpVersion(port, Math.min(400, remainingBudgetMs(pollDeadline, 100)));
    if (ver) {
      return { ok: true, message: `Launched ${binName} with --remote-debugging-port=${port} (CDP ready).` };
    }
  }
  return {
    ok: false,
    message: `Spawned ${binName}, but CDP port ${port} did not open within ${LAUNCH_POLL_TIMEOUT_MS}ms. Quit the existing app (Cmd+Q) first and retry.`,
  };
}

function readSettings(mixin) {
  return {
    cdp_port: mixin.option('cdp_port'),
    scope: mixin.option('scope'),
    enabled_injection: mixin.option('enabled_injection'),
  };
}

async function handleAttempt({ mixin, input }) {
  if (input?.id !== EXTENSION_ID) return {};
  const settings = readSettings(mixin);
  const fields = input.fields || {};
  const turn = {
    input_tokens: Number(fields['usage.input_tokens'] ?? 0),
    cached_tokens: Number(fields['usage.cached_tokens'] ?? 0),
    output_tokens: Number(fields['usage.output_tokens'] ?? 0),
    ttft_ms: fields['timings.ttft_ms'] ?? null,
    total_ms: Number(fields['timings.total_ms'] ?? 0),
  };
  await withStateLock(async () => {
    const state = loadState();
    const tps = computeTurnTps(turn);
    if (tps > 0) state.last_tps = tps;
    state.fallback_input_tokens = Number(state.fallback_input_tokens || 0) + turn.input_tokens;
    state.fallback_cached_tokens = Number(state.fallback_cached_tokens || 0) + turn.cached_tokens;
    state.fallback_output_tokens = Number(state.fallback_output_tokens || 0) + turn.output_tokens;
    if (settings.enabled_injection !== false) {
      await pushToCodex(state, settings);
    } else {
      saveState(state);
    }
  });
  return {};
}

function buildUiView(state, settings) {
  const port = resolveCdpPort(settings);
  const snap = state.last_snapshot;
  const blocks = [];

  if (snap) {
    blocks.push({
      type: 'key_values',
      title: 'Current Status Line Snapshot',
      items: [
        { key: 'Speed', value: formatTps(snap.tps) },
        { key: 'Total Tokens', value: formatTokens(snap.total_tokens) },
        {
          key: 'Cache Hit',
          value: snap.cache_hit_pct == null ? '-' : `${Math.round(snap.cache_hit_pct)}%`,
        },
        { key: 'Estimated Cost', value: formatCost(snap.cost_usd) },
        { key: 'Scope', value: snap.scope === 'today' ? 'Today' : `Session (${snap.session_id || 'latest'})` },
      ],
    });
  }

  blocks.push({
    type: 'notice',
    title: state.last_cdp_ok ? `CDP Connected (127.0.0.1:${port})` : `CDP Not Connected (127.0.0.1:${port})`,
    message: state.last_cdp_ok
      ? `Last injected ${state.last_injected_ms ? new Date(state.last_injected_ms).toLocaleTimeString() : 'just now'}.`
      : state.last_cdp_error || 'Start the Codex desktop app with --remote-debugging-port=9222, then click "立即注入 / 刷新状态栏".',
    tone: state.last_cdp_ok ? 'primary' : 'warning',
  });

  return {
    plugin_id: PLUGIN_ID,
    title: 'Codex Status Line',
    subtitle: 'Live tok/s, tokens, cache hit rate & cost below the Codex composer',
    badges: [
      { label: state.last_cdp_ok ? 'CDP Connected' : 'CDP Idle', tone: state.last_cdp_ok ? 'primary' : 'neutral' },
      { label: `Port ${port}`, tone: 'neutral' },
    ],
    blocks,
  };
}

async function handleAction({ mixin, input }) {
  const actionId = input?.action_id;
  const settings = readSettings(mixin);
  const port = resolveCdpPort(settings);

  return withStateLock(async () => {
    const state = loadState();

    if (actionId === 'inject_now') {
      const res = await pushToCodex(state, settings);
      return {
        ok: res.ok,
        message: res.ok
          ? `Injected status line (${formatTps(res.metrics.tps)} | ${formatTokens(res.metrics.total_tokens)} | ${formatCost(res.metrics.cost_usd)}).`
          : `CDP injection failed on port ${port}: ${res.error}`,
        data: res,
        view: buildUiView(state, settings),
      };
    }

    if (actionId === 'launch_with_cdp') {
      const launched = await launchCodexWithCdp(port);
      return {
        ok: launched.ok,
        message: launched.message,
        view: buildUiView(state, settings),
      };
    }

    if (actionId === 'remove_status_line') {
      const deadlineMs = Date.now() + TOTAL_REFRESH_BUDGET_MS;
      try {
        const res = await cdpEval(port, buildCleanupExpression(), deadlineMs);
        return {
          ok: true,
          message: res?.removed ? 'Removed status line from active Codex window.' : 'No injected status line found.',
          view: buildUiView(state, settings),
        };
      } catch (err) {
        return {
          ok: false,
          message: `Failed to remove status line on port ${port}: ${err?.message || String(err)}`,
          view: buildUiView(state, settings),
        };
      }
    }

    if (actionId === 'reset_stats') {
      const clean = {
        last_tps: 0,
        fallback_input_tokens: 0,
        fallback_cached_tokens: 0,
        fallback_output_tokens: 0,
        last_cdp_ok: state.last_cdp_ok,
        last_cdp_error: state.last_cdp_error,
        last_injected_ms: state.last_injected_ms,
        last_snapshot: null,
      };
      saveState(clean);
      return {
        ok: true,
        message: 'Cleared cached fallback stats.',
        view: buildUiView(clean, settings),
      };
    }

    throw new Error(`Unknown action: ${actionId}`);
  });
}

const handlers = {
  'extension.attempt': handleAttempt,
  'ui.render': async ({ mixin }) => {
    const settings = readSettings(mixin);
    return withStateLock(async () => {
      const state = loadState();
      state.last_snapshot = await collectMetrics(state, settings, Date.now() + TOTAL_REFRESH_BUDGET_MS);
      return buildUiView(state, settings);
    });
  },
  'action.run': handleAction,
};

const SDK_OPTIONS = {
  capabilities: CAPABILITIES,
  required: CAPABILITIES.filter((c) => c !== 'host.log@1'),
  defaults: {
    cdp_port: DEFAULT_CDP_PORT,
    scope: 'session',
    enabled_injection: true,
  },
  actions: RPC_ACTIONS,
  handlers,
};

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  serve(SDK_OPTIONS);
}
