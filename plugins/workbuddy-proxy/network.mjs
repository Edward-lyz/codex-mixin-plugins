// The negotiated package checks its own management HTTP traffic too. Node is trusted,
// not a host sandbox. The old immutable 1.2.1 bundle is unchanged.
let allowed;
export function setGrants(grants) {
  allowed = { provider: new Set(grants.upstream_origins), auth: new Set(grants.auth_origins) };
}
export function authorizedFetch(scope, raw, init) {
  if (!allowed) return fetch(raw, init);
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || !allowed[scope]?.has(url.origin))
    throw new Error('Request origin is not granted.');
  return fetch(url, { ...init, redirect: 'error', credentials: 'omit' });
}
