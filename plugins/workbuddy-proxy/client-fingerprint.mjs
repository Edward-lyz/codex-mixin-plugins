import { randomBytes } from 'node:crypto';

// Client versions and wire headers are aligned with the WorkBuddy / CodeBuddy
// CLI builds observed in December 2026. Keep the app/CLI/SDK/Electron values
// together: the gateway associates them with the same client release.
const CLIENT_PROFILES = Object.freeze({
  cn: Object.freeze({
    appVersion: '5.13.2',
    cliVersion: '2.185.0',
    appName: 'WorkBuddy',
    runtime: 'local-agent',
    sdkVersion: '7.39.0',
    nodeVersion: 'v22.21.1',
    electronName: 'WorkBuddy',
    chromeVersion: '138.0.7204.251',
    electronVersion: '37.10.3',
    billingLanguage: 'zh',
  }),
  intl: Object.freeze({
    appVersion: '5.12.5',
    cliVersion: '2.181.0',
    appName: 'workbuddy-ai',
    runtime: 'local-agent',
    sdkVersion: '7.39.0',
    nodeVersion: 'v22.21.1',
    electronName: 'WorkBuddyAI',
    chromeVersion: '138.0.7204.251',
    electronVersion: '37.10.3',
    billingLanguage: 'en',
  }),
});

const SDK_OS = Object.freeze({
  darwin: 'MacOS', win32: 'Windows', linux: 'Linux', freebsd: 'FreeBSD',
  openbsd: 'OpenBSD', android: 'Android',
});
const SDK_ARCH = Object.freeze({ x64: 'x64', arm64: 'arm64', arm: 'arm', ia32: 'x32', x32: 'x32' });

export function clientProfile(region) {
  return region === 'intl' ? CLIENT_PROFILES.intl : CLIENT_PROFILES.cn;
}

export function cliUserAgent(profile) {
  return `WorkBuddy/${profile.appVersion} ${profile.appName}/${profile.appVersion} CLI/${profile.cliVersion}`;
}

export function authUserAgent(profile) {
  return `WorkBuddy/${profile.appVersion}`;
}

// Check-in requests come from the Electron shell's browser stack rather than
// the bundled CLI. Only the two desktop platforms are part of the release.
export function electronUserAgent(profile, platform = process.platform) {
  const os = platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'Windows NT 10.0; Win64; x64';
  const names = profile.electronName.toLowerCase() === profile.appName.toLowerCase()
    ? `${profile.electronName}/${profile.appVersion}`
    : `${profile.electronName}/${profile.appVersion} ${profile.appName}/${profile.appVersion}`;
  return `Mozilla/5.0 (${os}) AppleWebKit/537.36 (KHTML, like Gecko) ${names} Chrome/${profile.chromeVersion} Electron/${profile.electronVersion} Safari/537.36`;
}

// These are the OpenAI SDK headers emitted by the official Electron/Node
// client. OS and architecture reflect this machine; the runtime version names
// the Node bundled in Electron, not the host running this plugin.
export function stainlessHeaders(profile, platform = process.platform, arch = process.arch) {
  return {
    'X-Stainless-Retry-Count': '0',
    // Official buildOpenAIClientOptions adds 5000ms to the default 1200s
    // first-token timeout before the SDK divides it by 1000.
    'X-Stainless-Timeout': '1205',
    'X-Stainless-Lang': 'js',
    'X-Stainless-Package-Version': profile.sdkVersion,
    'X-Stainless-OS': SDK_OS[platform] ?? (platform ? `Other:${platform}` : 'Unknown'),
    'X-Stainless-Arch': SDK_ARCH[arch] ?? (arch ? `other:${arch}` : 'unknown'),
    'X-Stainless-Runtime': 'node',
    'X-Stainless-Runtime-Version': profile.nodeVersion,
  };
}

export function requestTraceId() {
  return randomBytes(16).toString('hex');
}

function requestSpanId() {
  return randomBytes(8).toString('hex');
}

// Official CLI request IDs are UUIDv7 values encoded as 32 lowercase hex
// characters (the dashed canonical form without the hyphens).
export function requestUuidV7() {
  const bytes = randomBytes(16);
  const timestamp = BigInt(Date.now()) & 0xffffffffffffn;
  bytes[0] = Number(timestamp >> 40n) & 0xff;
  bytes[1] = Number(timestamp >> 32n) & 0xff;
  bytes[2] = Number(timestamp >> 24n) & 0xff;
  bytes[3] = Number(timestamp >> 16n) & 0xff;
  bytes[4] = Number(timestamp >> 8n) & 0xff;
  bytes[5] = Number(timestamp) & 0xff;
  bytes[6] = 0x70 | (bytes[6] & 0x0f);
  bytes[8] = 0x80 | (bytes[8] & 0x3f);
  return bytes.toString('hex');
}

// The official CLI injects a model-request OTel span before every model call.
// Its injectOtelSpanHeaders() writes a correlated W3C traceparent, Zipkin B3
// (including the parent span), and the X-B3-* / X-Trace-ID mirror headers.
export function requestTraceHeaders() {
  const traceId = requestTraceId();
  const parentSpanId = requestSpanId();
  const spanId = requestSpanId();
  return {
    traceparent: `00-${traceId}-${spanId}-01`,
    b3: `${traceId}-${spanId}-1-${parentSpanId}`,
    'X-B3-TraceId': traceId,
    'X-B3-ParentSpanId': parentSpanId,
    'X-B3-SpanId': spanId,
    'X-B3-Sampled': '1',
    'X-Trace-ID': traceId,
  };
}

// A device token is an opaque server-issued credential. Forward it only when
// it came with the account/session; never derive or invent one.
export function safeDeviceToken(value) {
  const token = typeof value === 'string' ? value.trim() : '';
  return /^[\x21-\x7e]{1,8192}$/.test(token) ? token : null;
}
