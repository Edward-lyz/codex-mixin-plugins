import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { clientProfile, safeDeviceToken } from './client-fingerprint.mjs';

const require = createRequire(import.meta.url);
const PLUGIN_DIR = dirname(fileURLToPath(import.meta.url));

// Official WorkBuddy 5.12.5 international package. The bundled Turing SDK
// supports both the overseas and domestic channel configurations. Only these
// pinned native binaries are accepted; anything else is treated as unavailable.
const OFFICIAL_ARCHIVE =
  'https://download.codebuddy.ai/workbuddy/saas/darwin-arm64/WorkBuddy-darwin-arm64-5.12.5.46571376-fa32a818.zip';
const ARCHIVE_PREFIX = 'WorkBuddy AI.app/Contents/Resources/app.asar.unpacked/cli/vendor/turing/';
const ADDONS = Object.freeze({
  'darwin-arm64': Object.freeze({
    entry: `${ARCHIVE_PREFIX}darwin-arm64/turing_sdk.node`,
    bytes: 1046528,
    sha256: 'ce6cfe4d5593a1b0d83ac764c0b5453bf9b28cf149d99e8cd54d138dc8817b10',
  }),
  'darwin-x64': Object.freeze({
    entry: `${ARCHIVE_PREFIX}darwin-x64/turing_sdk.node`,
    bytes: 1019488,
    sha256: 'db34ff3ea9a74501874097094eedef2f7e8d1f54ebd7bb27f1662cd3685d2791',
  }),
  'win32-x64': Object.freeze({
    entry: `${ARCHIVE_PREFIX}win32-x64/turing_sdk.node`,
    bytes: 140288,
    sha256: '09558dd6107c1e42ae2fa4c10ad77469ba4fc862495dae90be94c9c9e67e9c37',
  }),
});
const REGION_CONFIG = Object.freeze({
  cn: Object.freeze({ channelId: 109144, productName: 'WorkBuddy', tmfServerUrl: null }),
  intl: Object.freeze({ channelId: 400111, productName: 'workbuddy-ai', tmfServerUrl: 'https://www.turingfraud.net' }),
});
const REFRESH_MS = 300000;
const RETRY_BASE_MS = 30000;
const RETRY_MAX_MS = 300000;
const MAX_ARCHIVE_DIRECTORY = 4 * 1024 * 1024;
const SDK_OPTIONS = Object.freeze({
  usingCachedMessage: true, includesOutdatedMessage: true, includesDeviceInfo: true,
});

const hostKey = `${process.platform}-${process.arch}`;
const state = {
  binding: null, bindingPromise: null, queue: Promise.resolve(),
  cn: newTokenState(), intl: newTokenState(),
};

function newTokenState() {
  return { token: null, error: null, fetchedAt: 0, nextRetryAt: 0, failures: 0, inFlight: null };
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function enabledFor(mixin) {
  if (mixin?.option?.('turing_device_token') !== true) return false;
  const flag = String(process.env.WORKBUDDY_TURING_ENABLED || '').trim().toLowerCase();
  return flag !== '0' && flag !== 'false';
}

function nativeTimeoutMs() {
  const value = Number(process.env.WORKBUDDY_TURING_TIMEOUT_MS);
  return Number.isFinite(value) && value >= 500 && value <= 60000 ? Math.trunc(value) : 15000;
}

function downloadTimeoutMs() {
  return AbortSignal.timeout(60000);
}

function cachedAddonPath() {
  return join(process.env.MIXIN_PLUGIN_DATA_DIR || '.', 'workbuddy-turing', hostKey, 'turing_sdk.node');
}

// Supported platforms ship the pinned official addon with the plugin so normal
// installs need no runtime download and no separately installed WorkBuddy app.
function bundledAddonPath() {
  return join(PLUGIN_DIR, 'vendor', 'turing', hostKey, 'turing_sdk.node');
}

function rangeFetch(url, start, end) {
  return fetch(url, {
    headers: { Range: `bytes=${start}-${end}`, 'Accept-Encoding': 'identity' },
    signal: downloadTimeoutMs(),
    redirect: 'error',
  }).then(async (response) => {
    if (response.status !== 206) {
      try { await response.body?.cancel(); } catch {}
      throw new Error('Turing SDK archive does not support byte ranges.');
    }
    const contentRange = response.headers.get('content-range') || '';
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange);
    if (!match || Number(match[1]) !== start || Number(match[2]) !== end) {
      try { await response.body?.cancel(); } catch {}
      throw new Error('Turing SDK archive returned an unexpected range.');
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length !== end - start + 1) throw new Error('Turing SDK archive range was truncated.');
    return { bytes, total: Number(match[3]) };
  });
}

async function archiveSize(url) {
  const head = await fetch(url, { method: 'HEAD', signal: downloadTimeoutMs(), redirect: 'error' });
  if (head.ok) {
    const length = Number(head.headers.get('content-length'));
    if (Number.isSafeInteger(length) && length > 0) return length;
  }
  try { await head.body?.cancel(); } catch {}
  const probe = await rangeFetch(url, 0, 0);
  if (!Number.isSafeInteger(probe.total) || probe.total <= 0) throw new Error('Turing SDK archive size is unavailable.');
  return probe.total;
}

function findEndOfCentralDirectory(tail) {
  for (let offset = tail.length - 22; offset >= Math.max(0, tail.length - 65557); offset -= 1) {
    if (tail.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  return -1;
}

function centralDirectoryEntry(bytes, entryName) {
  let offset = 0;
  while (offset + 46 <= bytes.length) {
    if (bytes.readUInt32LE(offset) !== 0x02014b50) break;
    const flags = bytes.readUInt16LE(offset + 8);
    const method = bytes.readUInt16LE(offset + 10);
    const compressed = bytes.readUInt32LE(offset + 20);
    const uncompressed = bytes.readUInt32LE(offset + 24);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const commentLength = bytes.readUInt16LE(offset + 32);
    const localOffset = bytes.readUInt32LE(offset + 42);
    const nameEnd = offset + 46 + nameLength;
    if (nameEnd > bytes.length) break;
    if (bytes.toString('utf8', offset + 46, nameEnd) === entryName) {
      return { flags, method, compressed, uncompressed, localOffset };
    }
    offset = nameEnd + extraLength + commentLength;
  }
  return null;
}

async function downloadAddon(info) {
  const url = OFFICIAL_ARCHIVE;
  const size = await archiveSize(url);
  const tailStart = Math.max(0, size - 66000);
  const tail = await rangeFetch(url, tailStart, size - 1);
  const eocd = findEndOfCentralDirectory(tail.bytes);
  if (eocd < 0) throw new Error('Turing SDK archive has no end record.');
  if (tail.bytes.readUInt16LE(eocd + 4) !== 0 || tail.bytes.readUInt16LE(eocd + 6) !== 0) {
    throw new Error('Turing SDK archive spans multiple disks.');
  }
  const directorySize = tail.bytes.readUInt32LE(eocd + 12);
  const directoryOffset = tail.bytes.readUInt32LE(eocd + 16);
  if (!directorySize || directorySize > MAX_ARCHIVE_DIRECTORY || directoryOffset + directorySize > size) {
    throw new Error('Turing SDK archive directory is invalid.');
  }
  const directory = (await rangeFetch(url, directoryOffset, directoryOffset + directorySize - 1)).bytes;
  const entry = centralDirectoryEntry(directory, info.entry);
  if (!entry || (entry.flags & 1) || (entry.method !== 0 && entry.method !== 8) ||
      entry.uncompressed !== info.bytes || entry.compressed <= 0 || entry.compressed > info.bytes + 4096) {
    throw new Error('Turing SDK archive entry is invalid.');
  }
  const local = (await rangeFetch(url, entry.localOffset, entry.localOffset + 29)).bytes;
  if (local.readUInt32LE(0) !== 0x04034b50) throw new Error('Turing SDK archive local header is invalid.');
  const nameLength = local.readUInt16LE(26);
  const extraLength = local.readUInt16LE(28);
  const dataStart = entry.localOffset + 30 + nameLength + extraLength;
  const dataEnd = dataStart + entry.compressed - 1;
  if (dataEnd >= size) throw new Error('Turing SDK archive entry is truncated.');
  const compressed = (await rangeFetch(url, dataStart, dataEnd)).bytes;
  let addon;
  try {
    addon = entry.method === 8
      ? inflateRawSync(compressed, { maxOutputLength: info.bytes })
      : compressed;
  } catch {
    throw new Error('Turing SDK archive entry could not be decoded.');
  }
  if (addon.length !== info.bytes || sha256(addon) !== info.sha256) {
    throw new Error('Turing SDK archive checksum mismatch.');
  }
  return addon;
}

function writeCachedAddon(path, bytes, info) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(temporary, bytes, { mode: 0o600 });
    renameSync(temporary, path);
  } catch (error) {
    try { unlinkSync(temporary); } catch {}
    // Another sidecar may have installed the same verified addon first. On
    // Windows rename cannot replace an existing file, so accept that cache.
    if (validCachedAddon(path, info)) return;
    throw error;
  }
}

function validCachedAddon(path, info) {
  try {
    if (!existsSync(path)) return false;
    const bytes = readFileSync(path);
    return bytes.length === info.bytes && sha256(bytes) === info.sha256;
  } catch {
    return false;
  }
}

async function ensureBinding() {
  if (state.binding) return state.binding;
  if (state.bindingPromise) return state.bindingPromise;
  state.bindingPromise = (async () => {
    const info = ADDONS[hostKey];
    if (!info) throw new Error('Turing SDK is not available on this platform.');
    let path = bundledAddonPath();
    if (!validCachedAddon(path, info)) {
      path = cachedAddonPath();
      if (!validCachedAddon(path, info)) {
        const bytes = await downloadAddon(info);
        writeCachedAddon(path, bytes, info);
      }
    }
    const binding = require(path);
    if (!binding || typeof binding.configure !== 'function' ||
        typeof binding.fetchDeviceToken !== 'function' ||
        (process.platform === 'darwin' && typeof binding.pumpMainQueue !== 'function')) {
      throw new Error('Turing SDK binding is incomplete.');
    }
    state.binding = binding;
    return binding;
  })().catch((error) => {
    state.bindingPromise = null;
    throw error;
  });
  return state.bindingPromise;
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Turing SDK native call timed out.')), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

// The native SDK completes on the Cocoa run loop even when loaded by Node.
// Its official vendor build exports pumpMainQueue for this purpose. Exactly one
// addon instance is loaded per process; Objective-C classes cannot be loaded
// twice from different paths. Configuration and fetches are therefore serialized.
function nativeFetch(region, timeoutMs) {
  const run = state.queue.then(async () => {
    const binding = await ensureBinding();
    const profile = clientProfile(region);
    const config = REGION_CONFIG[region];
    if (process.platform === 'darwin') {
      binding.configure(config.channelId, config.productName, profile.appVersion, false, config.tmfServerUrl ?? undefined);
    } else {
      binding.configure(config.channelId, config.productName, profile.appVersion);
    }
    // Only the Cocoa build exports pumpMainQueue (Windows does not).
    const pump = typeof binding.pumpMainQueue === 'function'
      ? setInterval(() => {
          try { binding.pumpMainQueue(); } catch {}
        }, 10)
      : null;
    pump?.unref?.();
    try {
      const raw = await withTimeout(
        Promise.resolve().then(() => binding.fetchDeviceToken({ ...SDK_OPTIONS, timeoutMs })),
        timeoutMs + 5000,
      );
      const token = safeDeviceToken(raw);
      if (!token) throw new Error('Turing SDK returned an empty device token.');
      return token;
    } finally {
      if (pump) clearInterval(pump);
    }
  });
  state.queue = run.then(() => undefined, () => undefined);
  return run;
}

function startFetch(region) {
  const current = state[region];
  if (current.inFlight) return current.inFlight;
  const timeoutMs = nativeTimeoutMs();
  const task = nativeFetch(region, timeoutMs).then((token) => {
    current.token = token;
    current.error = null;
    current.fetchedAt = Date.now();
    current.nextRetryAt = 0;
    current.failures = 0;
    return token;
  }, () => {
    // Missing/failed risk tokens are reported with an error code, never with
    // native diagnostics or a fabricated token. Retain an existing token for
    // the current request if only its background refresh failed.
    current.error = 'TURING_LOOKUP_FAILED';
    current.failures = Math.min(current.failures + 1, 8);
    current.nextRetryAt = Date.now() + Math.min(RETRY_BASE_MS * 2 ** (current.failures - 1), RETRY_MAX_MS);
    throw new Error('Turing device token lookup failed.');
  }).finally(() => {
    if (current.inFlight === task) current.inFlight = null;
  });
  current.inFlight = task;
  return task;
}

function waitForBudget(promise, budgetMs, signal) {
  return new Promise((resolve) => {
    let timer;
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', onAbort);
      resolve(result);
    };
    const onAbort = () => finish('timeout');
    if (signal?.aborted) {
      finish('timeout');
      return;
    }
    timer = setTimeout(() => finish('timeout'), Math.max(0, budgetMs));
    signal?.addEventListener?.('abort', onAbort, { once: true });
    promise.then(() => finish('value'), () => finish('error'));
  });
}

async function tokenResult(region, budgetMs, signal) {
  const current = state[region];
  const now = Date.now();
  if (!current.inFlight && now >= current.nextRetryAt && (!current.token || now - current.fetchedAt >= REFRESH_MS)) {
    // Refresh in the background; an existing token stays usable while it runs.
    startFetch(region).catch(() => {});
  }
  if (current.token) return { token: current.token };
  if (current.error && !current.inFlight) return { error: current.error };
  if (current.inFlight) {
    const outcome = await waitForBudget(current.inFlight, budgetMs, signal);
    if (outcome === 'value') return current.token ? { token: current.token } : { error: current.error || 'TURING_LOOKUP_FAILED' };
    if (outcome === 'error') return { error: current.error || 'TURING_LOOKUP_FAILED' };
  }
  return { pending: true };
}

function safeErrorCode(code, fallback = 'TURING_LOOKUP_FAILED') {
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : fallback;
}

function headersFromResult(result, timeoutPolicy) {
  if (result.token) return { 'X-Device-Token': result.token };
  if (result.error) return { 'X-Device-Token-Error': safeErrorCode(result.error) };
  if (result.pending && timeoutPolicy === 'emit-timeout-header') return { 'X-Device-Token-Error': 'TIMEOUT' };
  if (result.pending && timeoutPolicy === 'emit-lookup-timeout') {
    return { 'X-Device-Token-Error': 'TURING_LOOKUP_TIMEOUT' };
  }
  return {};
}

function existingHeader(token) {
  const value = safeDeviceToken(token);
  return value ? { 'X-Device-Token': value } : null;
}

function regionKey(region) {
  return region === 'intl' ? 'intl' : 'cn';
}

export function egressPolicyForPath(path) {
  const pathname = String(path || '').split(/[?#]/, 1)[0];
  // Check-in, browser token polling, token refresh and token issue use a
  // longer 3s budget and emit TIMEOUT; other egress calls use 2s and omit it.
  if (/\/(?:billing\/meter\/(?:daily-checkin|checkin-activity-status)|auth\/token\/refresh|auth\/token(?:\/wxide)?)$/.test(pathname)) {
    return { budgetMs: 3000, timeoutPolicy: 'emit-timeout-header' };
  }
  return { budgetMs: 2000, timeoutPolicy: 'omit' };
}

export async function conversationDeviceRiskHeaders(mixin, region, { existingToken, signal } = {}) {
  const existing = existingHeader(existingToken);
  if (existing) return existing;
  if (!enabledFor(mixin) || !ADDONS[hostKey]) return {};
  const result = await tokenResult(regionKey(region), 1000, signal);
  return headersFromResult(result, 'emit-lookup-timeout');
}

export async function egressDeviceRiskHeaders(mixin, region, path, { existingToken, signal } = {}) {
  const existing = existingHeader(existingToken);
  if (existing) return existing;
  if (!enabledFor(mixin) || !ADDONS[hostKey]) return {};
  const policy = egressPolicyForPath(path);
  const result = await tokenResult(regionKey(region), policy.budgetMs, signal);
  return headersFromResult(result, policy.timeoutPolicy);
}

export async function authStateDeviceRiskHeaders(mixin, region, { existingToken, signal } = {}) {
  const existing = existingHeader(existingToken);
  if (existing) return existing;
  if (!enabledFor(mixin) || !ADDONS[hostKey]) return {};
  const result = await tokenResult(regionKey(region), 1000, signal);
  // The sign-in state endpoint only carries a token when one is ready; lookup
  // errors are omitted rather than sent as X-Device-Token-Error.
  return result.token ? { 'X-Device-Token': result.token } : {};
}
