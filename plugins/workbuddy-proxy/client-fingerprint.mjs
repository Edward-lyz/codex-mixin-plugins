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
    'X-Stainless-Timeout': '1200',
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

// A device token is an opaque server-issued credential. Forward it only when
// it came with the account/session; never derive or invent one.
export function safeDeviceToken(value) {
  const token = typeof value === 'string' ? value.trim() : '';
  return /^[\x21-\x7e]{1,8192}$/.test(token) ? token : null;
}
