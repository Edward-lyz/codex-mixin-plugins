// Session persistence helpers.
//
// Host contract (docs/plugin-api.md + stable-api reference): credentials are
// delivered per method only when manifest permissions.credentials maps that
// method to a declared secret slot, and auth.complete/auth.refresh persist by
// returning { credential_update: { key, value, expected_revision } } where
// key must be the declared purpose. There is no {variant} template
// substitution in the documented contract, so the plugin uses ONE slot
// ("session"); the Trae variant lives inside the session JSON. Legacy
// session_cn/session_solo slots and the API 1.1 auth projection are read as
// fallbacks so an already-stored login keeps working after upgrade.

export const SESSION_KEY = 'session';
const LEGACY_KEYS = ['session_cn', 'session_solo'];

function parseSession(raw) {
  if (!raw) return null;
  try {
    const session = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!session || typeof session !== 'object' || !session.accessToken) return null;
    return session;
  } catch {
    return null;
  }
}

// Returns { session, source } — source names the slot it came from
// (diagnostics only, never the value).
export function loadSessionWithSource(mixin) {
  const candidates = [];
  try { candidates.push(['session', mixin.credentials.get(SESSION_KEY)]); } catch { /* ignore */ }
  for (const key of LEGACY_KEYS) {
    try { candidates.push([key, mixin.credentials.get(key)]); } catch { /* ignore */ }
  }
  try {
    const values = mixin.credentials.values() || {};
    for (const [key, value] of Object.entries(values)) candidates.push([`credentials:${key}`, value]);
  } catch { /* ignore */ }
  try { candidates.push(['auth.get', mixin.auth?.get?.()]); } catch { /* ignore */ }
  for (const [source, raw] of candidates) {
    const session = parseSession(raw);
    if (session) return { session, source };
  }
  return { session: null, source: null };
}

export function loadSession(mixin) {
  return loadSessionWithSource(mixin).session;
}

// Slot names the host delivered to this call (keys only, for diagnostics).
export function deliveredSlots(mixin) {
  try {
    return Object.keys(mixin.credentials.values() || {});
  } catch {
    return [];
  }
}

export function credentialUpdate(input, session) {
  const update = {
    key: typeof input?.purpose === 'string' && input.purpose ? input.purpose : SESSION_KEY,
    value: JSON.stringify(session),
    expected_revision: input?.credential_revision,
  };
  if (session.expiresAt) update.expires_at_ms = session.expiresAt * 1000;
  return { credential_update: update };
}
