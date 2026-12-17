import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPlugin, MixinError } from '../sdk/mixin-sdk.mjs';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SDK_URL = pathToFileURL(join(ROOT, 'sdk', 'mixin-sdk.mjs')).href;

function startHarness(args, { env = {}, hooks = {} } = {}) {
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });
  const pending = new Map();
  const reverse = [];
  let seq = 0;
  const write = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  const rl = createInterface({ input: child.stdout });
  rl.on('line', (line) => {
    const message = JSON.parse(line);
    if (typeof message.id === 'string' && message.id.startsWith('p:')) {
      reverse.push(message);
      Promise.resolve(hooks.onReverse?.(message, write)).then((reply) => {
        if (reply === undefined) return;
        if (reply.error) write({ jsonrpc: '2.0', id: message.id, error: reply.error });
        else write({ jsonrpc: '2.0', id: message.id, result: reply.result === undefined ? null : reply.result });
      }).catch((err) => {
        write({ jsonrpc: '2.0', id: message.id, error: { code: -32000, message: String(err), data: { code: 'unavailable', retryable: false } } });
      });
      return;
    }
    const entry = pending.get(message.id);
    if (entry) {
      pending.delete(message.id);
      clearTimeout(entry.timer);
      entry.resolve(message);
    }
  });
  function request(method, params) {
    seq += 1;
    const id = `host-${seq}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`timeout waiting for ${method}: ${stderr}`));
      }, 2000);
      pending.set(id, { resolve, timer });
      write({ jsonrpc: '2.0', id, method, params });
    });
  }
  async function close() {
    rl.close();
    child.kill();
  }
  function endInput() {
    child.stdin.end();
  }
  return { request, write, close, endInput, reverse, stderr: () => stderr };
}

async function waitFor(predicate, label, timeoutMs = 1500) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pollUi(harness, providerId, action, predicate, label) {
  const start = Date.now();
  let seq = 0;
  while (Date.now() - start < 1500) {
    seq += 1;
    const res = await harness.request('ui.render', {
      call_id: `poll-${Date.now()}-${seq}`,
      provider_id: providerId,
      input: { action },
    });
    if (predicate(res.result)) return res.result;
    await sleep(10);
  }
  throw new Error(`timed out waiting for ${label}`);
}

test('createPlugin adapters expose mixin helpers, provider binding and safe reverse calls', async () => {
  const calls = [];
  const plugin = createPlugin({
    manifest: {
      requires: ['ui.view@1', 'ui.action@1'],
      optional: ['host.log@1', 'host.credentials.status@1', 'host.read.usage_summary@1'],
      capabilities: { probe: { enabled: true } },
    },
    actions: ['go'],
    requireCallId: true,
    transport: {
      async call(method, params, options) {
        calls.push({ method, params, options });
        if (method === 'host.log' && params.message === 'fail') {
          throw { code: -32000, message: 'raw host rpc detail', data: { code: 'rate_limited', retryable: true } };
        }
        if (method === 'host.log' && params.message === 'expired') {
          throw { code: -32000, message: 'plugin call has ended', data: { code: 'call_expired', retryable: false } };
        }
        if (method === 'host.credentials.status') return { configured: false };
        if (method === 'host.read') {
          return { period: params.params.period, calls: 1, cost: null, unpricedRequests: 1, models: [] };
        }
        return null;
      },
    },
    handlers: {
      'ui.render': ({ mixin }) => {
        const result = {
          region: mixin.option('region'),
          providerRegion: mixin.option('demo', 'region'),
          options: mixin.options('demo'),
          config: mixin.config.get(),
          account: mixin.account('demo'),
          accountBare: mixin.account(),
          auth: mixin.auth.get(),
          secret: mixin.credentials.get('api_key'),
          hasSecret: mixin.credentials.has('api_key'),
          allSecrets: mixin.credentials.values(),
        };
        result.options.region = 'mutated';
        return result;
      },
      'action.run': async ({ mixin, input }) => {
        if (input.action_id === 'bad-provider') return mixin.option('other', 'region');
        if (input.action_id === 'account-other') return mixin.account('other');
        if (input.action_id === 'account-unbound') return { byProvider: mixin.account('demo'), bare: mixin.account() };
        if (input.action_id === 'auth-get') return mixin.auth.get();
        if (input.action_id === 'log') return mixin.app.log({ body: { level: 'info', message: `key ${mixin.credentials.get('api_key')}` } });
        if (input.action_id === 'log2') return mixin.app.log('warn', 'second');
        if (input.action_id === 'status') return mixin.credentials.status('slot');
        if (input.action_id === 'fail') return mixin.app.log('info', 'fail');
        if (input.action_id === 'expired') return mixin.app.log('info', 'expired');
        if (input.action_id === 'read-usage') return mixin.read('usage:summary', { period: input.period });
        if (input.action_id === 'read-default') return mixin.read('usage:summary');
        if (input.action_id === 'read-unknown') return mixin.read('other:thing', {});
        if (input.action_id === 'read-bad-period') return mixin.read('usage:summary', { period: '1y' });
        return null;
      },
    },
  });

  await assert.rejects(plugin('ui.render', { call_id: 'early' }), (err) => err.code === 'permission_denied');
  const caps = ['ui.view@1', 'ui.action@1', 'host.log@1', 'host.credentials.status@1', 'host.read.usage_summary@1'];
  const handshake = await plugin('plugin.handshake', {
    api: { major: 1, minor: 1 },
    offered: caps,
    host_methods: ['host.credentials.status', 'host.log', 'host.read'],
  });
  assert.deepEqual(handshake, {
    api: { major: 1, minor: 1 },
    accepted: caps,
    implemented_methods: ['ui.render', 'action.run'],
    implemented_actions: ['go'],
  });

  const render = await plugin('ui.render', {
    call_id: 'c-render',
    provider_id: 'demo',
    settings: { region: 'cn', demo: { region: 'nested' } },
    credentials: {
      api_key: 'top-secret',
      demo_session: JSON.stringify({ token: 'session-secret', user: { id: 'u-1' } }),
    },
    account_ref: 'opaque-ref-1',
    auth_key: 'demo_session',
    input: { slot: 'provider_badge' },
  });
  assert.deepEqual(render, {
    region: 'cn',
    providerRegion: 'cn',
    options: { region: 'mutated', demo: { region: 'nested' } },
    config: { region: 'cn', demo: { region: 'nested' } },
    account: 'opaque-ref-1',
    accountBare: 'opaque-ref-1',
    auth: { token: 'session-secret', user: { id: 'u-1' } },
    secret: 'top-secret',
    hasSecret: true,
    allSecrets: {
      api_key: 'top-secret',
      demo_session: JSON.stringify({ token: 'session-secret', user: { id: 'u-1' } }),
    },
  });
  assert(Object.isFrozen(render.config));
  assert(Object.isFrozen(render.auth));
  assert(Object.isFrozen(render.auth.user));
  const unbound = await plugin('ui.render', {
    call_id: 'c-unbound',
    settings: { demo: { region: 'nested' } },
    input: {},
  });
  assert.equal(unbound.providerRegion, 'nested');
  assert.deepEqual(unbound.options, { region: 'mutated' });
  assert.equal(unbound.account, undefined);
  assert.equal(unbound.accountBare, undefined);
  assert.equal(unbound.auth, undefined);
  await assert.rejects(plugin('ui.render', { provider_id: 'demo', input: {} }), (err) => err.code === 'permission_denied');
  await assert.rejects(
    plugin('action.run', { call_id: 'c-bad', provider_id: 'demo', input: { action_id: 'bad-provider' } }),
    (err) => err instanceof MixinError && err.code === 'permission_denied',
  );
  await assert.rejects(
    plugin('action.run', {
      call_id: 'c-account-other', provider_id: 'demo', account_ref: 'opaque-ref-1',
      input: { action_id: 'account-other' },
    }),
    (err) => err instanceof MixinError && err.code === 'permission_denied',
  );
  const beforeReadOnlyCalls = calls.length;
  // No auth_key: never guess another credential key.
  assert.equal(await plugin('action.run', {
    call_id: 'c-auth-nokey', provider_id: 'demo',
    credentials: { demo_session: JSON.stringify({ token: 'session-secret' }) },
    input: { action_id: 'auth-get' },
  }), undefined);
  // auth_key naming a credential absent from this request: no projection.
  assert.equal(await plugin('action.run', {
    call_id: 'c-auth-missing', provider_id: 'demo',
    credentials: { other_session: JSON.stringify({ token: 'other-secret' }) },
    auth_key: 'demo_session', input: { action_id: 'auth-get' },
  }), undefined);
  // Malformed or non-object sessions are rejected explicitly.
  await assert.rejects(
    plugin('action.run', {
      call_id: 'c-auth-badjson', provider_id: 'demo',
      credentials: { demo_session: 'not-json{' }, auth_key: 'demo_session',
      input: { action_id: 'auth-get' },
    }),
    (err) => err instanceof MixinError && err.code === 'invalid_input' && /not valid JSON/.test(err.message),
  );
  await assert.rejects(
    plugin('action.run', {
      call_id: 'c-auth-array', provider_id: 'demo',
      credentials: { demo_session: '["a"]' }, auth_key: 'demo_session',
      input: { action_id: 'auth-get' },
    }),
    (err) => err instanceof MixinError && err.code === 'invalid_input' && /JSON object/.test(err.message),
  );
  // account_ref without a bound provider is ambiguous: return nothing.
  assert.deepEqual(await plugin('action.run', {
    call_id: 'c-account-unbound', account_ref: 'opaque-ref-1',
    input: { action_id: 'account-unbound' },
  }), { byProvider: undefined, bare: undefined });
  // None of the projections issue a reverse call.
  assert.equal(calls.length, beforeReadOnlyCalls);

  assert.equal(await plugin('action.run', {
    call_id: 'c-log', provider_id: 'demo', settings: { region: 'cn' },
    credentials: { api_key: 'top-secret' }, input: { action_id: 'log' },
  }), null);
  assert.deepEqual(calls.at(-1), {
    method: 'host.log',
    params: { level: 'info', message: 'key [redacted]', call_id: 'c-log' },
    options: { timeoutMs: 10000 },
  });
  await plugin('action.run', { call_id: 'c-log2', provider_id: 'demo', input: { action_id: 'log2' } });
  assert.deepEqual(calls.at(-1).params, { level: 'warn', message: 'second', call_id: 'c-log2' });
  assert.deepEqual(
    await plugin('action.run', { call_id: 'c-status', provider_id: 'demo', input: { action_id: 'status' } }),
    { configured: false },
  );
  assert.deepEqual(calls.at(-1), {
    method: 'host.credentials.status',
    params: { slot: 'slot', call_id: 'c-status' },
    options: { timeoutMs: 10000 },
  });
  assert.deepEqual(
    await plugin('action.run', { call_id: 'c-read', provider_id: 'demo', input: { action_id: 'read-usage', period: '7d' } }),
    { period: '7d', calls: 1, cost: null, unpricedRequests: 1, models: [] },
  );
  assert.deepEqual(calls.at(-1), {
    method: 'host.read',
    params: { name: 'usage:summary', params: { period: '7d' }, call_id: 'c-read' },
    options: { timeoutMs: 10000 },
  });
  await plugin('action.run', { call_id: 'c-read-default', provider_id: 'demo', input: { action_id: 'read-default' } });
  assert.deepEqual(calls.at(-1).params, { name: 'usage:summary', params: { period: 'today' }, call_id: 'c-read-default' });
  const beforeLocalRejects = calls.length;
  await assert.rejects(
    plugin('action.run', { call_id: 'c-read-unknown', provider_id: 'demo', input: { action_id: 'read-unknown' } }),
    (err) => err instanceof MixinError && err.code === 'invalid_input',
  );
  await assert.rejects(
    plugin('action.run', { call_id: 'c-read-period', provider_id: 'demo', input: { action_id: 'read-bad-period' } }),
    (err) => err instanceof MixinError && err.code === 'invalid_input',
  );
  assert.equal(calls.length, beforeLocalRejects);
  await assert.rejects(
    plugin('action.run', { call_id: 'c-expired', provider_id: 'demo', input: { action_id: 'expired' } }),
    (err) => err.code === 'call_expired' && err.message === 'Host request failed: call_expired' && err.retryable === false,
  );
  await assert.rejects(
    plugin('ui.render', { call_id: '   ', provider_id: 'demo', input: {} }),
    (err) => err.code === 'permission_denied',
  );
  await assert.rejects(
    plugin('action.run', { call_id: 'c-fail', provider_id: 'demo', input: { action_id: 'fail' } }),
    (err) => {
      assert.equal(err.code, 'rate_limited');
      assert.equal(err.message, 'Host request failed: rate_limited');
      assert.equal(err.retryable, true);
      assert(!err.message.includes('raw host rpc detail'));
      return true;
    },
  );
});

test('createPlugin keeps API 1.0 handshake shape and refuses reverse calls without 1.1', async () => {
  const plugin = createPlugin({
    manifest: { requires: ['ui.view@1'], optional: ['host.log@1'] },
    transport: { async call() { throw new Error('transport should not be called'); } },
    handlers: { 'ui.render': ({ mixin, input }) => (input.read ? mixin.read('usage:summary') : mixin.app.log('info', 'nope')) },
  });
  const handshake = await plugin('plugin.handshake', {
    api: { major: 1, minor: 0 },
    offered: ['ui.view@1', 'host.log@1', 'host.read.usage_summary@1'],
  });
  assert.deepEqual(Object.keys(handshake), ['api', 'accepted']);
  assert.deepEqual(handshake.accepted, ['ui.view@1', 'host.log@1']);
  await assert.rejects(
    plugin('ui.render', { call_id: 'c1', input: {} }),
    (err) => err.code === 'missing_capability' && /requires plugin API 1\.1/.test(err.message),
  );
  await assert.rejects(
    plugin('ui.render', { call_id: 'c2', input: { read: true } }),
    (err) => err.code === 'missing_capability' && /host\.read\.usage_summary@1 requires plugin API 1\.1/.test(err.message),
  );

  const strict = createPlugin({ capabilities: ['ui.view@1'], required: ['ui.view@1'], handlers: {} });
  await assert.rejects(strict('plugin.handshake', { api: { major: 2, minor: 0 }, offered: [] }), (err) => err.code === 'unsupported_version');
  await assert.rejects(strict('plugin.handshake', { api: { major: 1, minor: 1 }, offered: [] }), (err) => err.code === 'missing_capability');
});

test('plugin API 1.1 requires call_id, gates host.read on negotiation and advertises extension.migrate', async () => {
  const seen = [];
  const plugin = createPlugin({
    capabilities: ['state.own@1', 'host.read.usage_summary@1'],
    required: ['state.own@1'],
    transport: { async call() { throw new Error('transport should not be called'); } },
    handlers: {
      'extension.migrate': async ({ mixin, input }) => {
        seen.push(input);
        return { state_update: { operation_id: input.operation_id }, read: await mixin.read('usage:summary', { period: '30d' }) };
      },
    },
  });
  const handshake = await plugin('plugin.handshake', {
    api: { major: 1, minor: 1 },
    offered: ['state.own@1', 'host.read.usage_summary@1'],
    host_methods: [],
  });
  assert.deepEqual(handshake.implemented_methods, ['extension.migrate']);
  await assert.rejects(plugin('extension.migrate', { input: {} }), (err) => err.code === 'permission_denied');
  await assert.rejects(plugin('extension.migrate', { call_id: '   ', input: {} }), (err) => err.code === 'permission_denied');
  await assert.rejects(
    plugin('extension.migrate', { call_id: 'm1', input: { operation_id: 'op-1' } }),
    (err) => err.code === 'missing_capability' && /host\.read\.usage_summary@1 was not negotiated/.test(err.message),
  );
  assert.deepEqual(seen, [{ operation_id: 'op-1' }]);

  const granted = createPlugin({
    capabilities: ['state.own@1', 'host.read.usage_summary@1'],
    transport: { async call(method, params) { return { echo: { method, name: params.name, period: params.params.period } }; } },
    handlers: {
      'extension.migrate': async ({ mixin, input }) => ({ state_update: { operation_id: input.operation_id }, read: await mixin.read('usage:summary') }),
    },
  });
  await granted('plugin.handshake', {
    api: { major: 1, minor: 1 },
    offered: ['state.own@1', 'host.read.usage_summary@1'],
    host_methods: ['host.read'],
  });
  assert.deepEqual(
    await granted('extension.migrate', { call_id: 'm2', input: { operation_id: 'op-2' } }),
    { state_update: { operation_id: 'op-2' }, read: { echo: { method: 'host.read', name: 'usage:summary', period: 'today' } } },
  );
});

test('gateway.on_request handler is API 1.1 only, advertised in implemented_methods and receives hook input', async () => {
  const seen = [];
  const makePlugin = () => createPlugin({
    manifest: {
      requires: ['gateway.on_request@1'],
      capabilities: { hooks: ['before_request'] },
    },
    defaults: { aggressiveness: 'safe' },
    handlers: {
      'gateway.on_request': async ({ mixin, input }) => {
        seen.push({ input, option: mixin.option('aggressiveness') });
        if (input.provider_id === 'deny-me') return { deny: true };
        if (!input.body || !Array.isArray(input.body.messages)) return {};
        const body = structuredClone(input.body);
        body.messages = body.messages.map((message) => (
          message.role === 'user' && typeof message.content === 'string'
            ? { ...message, content: message.content.trim() }
            : message
        ));
        return { body };
      },
    },
  });
  const input = {
    body: { model: 'm1', messages: [{ role: 'user', content: '  hi  ' }, { role: 'tool', content: 'x' }] },
    provider_id: 'openai',
    model_id: 'm1',
  };

  const legacy = makePlugin();
  const hs10 = await legacy('plugin.handshake', {
    api: { major: 1, minor: 0 },
    offered: ['gateway.on_request@1'],
  });
  assert.deepEqual(Object.keys(hs10), ['api', 'accepted']);
  assert.deepEqual(hs10.accepted, []);
  await assert.rejects(
    legacy('gateway.on_request', { call_id: 'gw-10', input }),
    (err) => err instanceof MixinError && err.code === 'permission_denied',
  );
  const strict = createPlugin({
    capabilities: ['gateway.on_request@1'],
    required: ['gateway.on_request@1'],
    handlers: {},
  });
  await assert.rejects(
    strict('plugin.handshake', { api: { major: 1, minor: 0 }, offered: ['gateway.on_request@1'] }),
    (err) => err.code === 'missing_capability',
  );

  const plugin = makePlugin();
  const hs11 = await plugin('plugin.handshake', {
    api: { major: 1, minor: 1 },
    offered: ['gateway.on_request@1'],
    host_methods: [],
  });
  assert.deepEqual(hs11.accepted, ['gateway.on_request@1']);
  assert.deepEqual(hs11.implemented_methods, ['gateway.on_request']);
  assert.deepEqual(hs11.implemented_actions, []);

  await assert.rejects(
    plugin('gateway.on_request', { input }),
    (err) => err.code === 'permission_denied',
  );
  assert.deepEqual(
    await plugin('gateway.on_request', { call_id: 'gw-1', input }),
    { body: { model: 'm1', messages: [{ role: 'user', content: 'hi' }, { role: 'tool', content: 'x' }] } },
  );
  assert.deepEqual(
    await plugin('gateway.on_request', {
      call_id: 'gw-2',
      input: { body: { input: 'hello', instructions: 'keep' }, provider_id: 'openai', model_id: 'm2' },
    }),
    {},
  );
  assert.deepEqual(
    await plugin('gateway.on_request', {
      call_id: 'gw-3',
      input: { body: { messages: [] }, provider_id: 'deny-me', model_id: 'm3' },
    }),
    { deny: true },
  );
  assert.deepEqual(seen, [
    { input, option: 'safe' },
    { input: { body: { input: 'hello', instructions: 'keep' }, provider_id: 'openai', model_id: 'm2' }, option: 'safe' },
    { input: { body: { messages: [] }, provider_id: 'deny-me', model_id: 'm3' }, option: 'safe' },
  ]);
});

test('serve stdio dispatches gateway.on_request on 1.1 and refuses it on a 1.0 handshake', async (t) => {
  const pluginCode = `
    import { serve } from ${JSON.stringify(SDK_URL)};
    serve({
      manifest: { requires: ['gateway.on_request@1'] },
      handlers: {
        'gateway.on_request': async ({ input }) => {
          if (input.provider_id === 'blocked') return { deny: true };
          const body = input.body;
          if (!body || !Array.isArray(body.messages)) return {};
          return {
            body: {
              ...body,
              messages: body.messages.map((message) => (
                typeof message.content === 'string' ? { ...message, content: message.content.trim() } : message
              )),
            },
          };
        },
      },
    });
  `;
  const modern = startHarness(['--input-type=module', '-e', pluginCode]);
  t.after(() => modern.close());
  const handshake = await modern.request('plugin.handshake', {
    api: { major: 1, minor: 1 },
    offered: ['gateway.on_request@1'],
    host_methods: [],
  });
  assert.deepEqual(handshake.result, {
    api: { major: 1, minor: 1 },
    accepted: ['gateway.on_request@1'],
    implemented_methods: ['gateway.on_request'],
    implemented_actions: [],
  });
  const input = {
    body: { model: 'm1', messages: [{ role: 'user', content: '  hi  ' }], stream: true },
    provider_id: 'openai',
    model_id: 'm1',
  };
  const reply = await modern.request('gateway.on_request', { call_id: 'gw-stdio-1', input });
  assert.deepEqual(reply.result, {
    body: { model: 'm1', messages: [{ role: 'user', content: 'hi' }], stream: true },
  });
  const noop = await modern.request('gateway.on_request', {
    call_id: 'gw-stdio-2',
    input: { body: { input: 'plain', instructions: 'keep' }, provider_id: 'openai', model_id: 'm2' },
  });
  assert.deepEqual(noop.result, {});
  const denied = await modern.request('gateway.on_request', {
    call_id: 'gw-stdio-3',
    input: { body: { messages: [] }, provider_id: 'blocked', model_id: 'm3' },
  });
  assert.deepEqual(denied.result, { deny: true });
  const noCallId = await modern.request('gateway.on_request', { input });
  assert.deepEqual(noCallId.error.data, { code: 'permission_denied', retryable: false });

  const legacy = startHarness(['--input-type=module', '-e', pluginCode]);
  t.after(() => legacy.close());
  const legacyHandshake = await legacy.request('plugin.handshake', {
    api: { major: 1, minor: 0 },
    offered: ['gateway.on_request@1'],
  });
  assert.deepEqual(legacyHandshake.result, { api: { major: 1, minor: 0 }, accepted: [] });
  const refused = await legacy.request('gateway.on_request', { call_id: 'gw-legacy-1', input });
  assert.deepEqual(refused.error.data, { code: 'permission_denied', retryable: false });
});

test('serve stdio forwards explicit boolean committed only in API 1.1 error data', async (t) => {
  const pluginCode = `
    import { serve, MixinError } from ${JSON.stringify(SDK_URL)};
    serve({
      capabilities: ['provider.http@1'],
      handlers: {
        'provider.prepare_request': async ({ input }) => {
          if (input.kind === 'true') throw new MixinError('conflict', 'conflict', { committed: true });
          if (input.kind === 'false') throw new MixinError('conflict', 'conflict', { committed: false });
          if (input.kind === 'nonboolean') throw new MixinError('conflict', 'conflict', { committed: 'yes' });
          throw new MixinError('conflict', 'conflict');
        },
      },
    });
  `;
  const modern = startHarness(['--input-type=module', '-e', pluginCode]);
  t.after(() => modern.close());
  await modern.request('plugin.handshake', {
    api: { major: 1, minor: 1 },
    offered: ['provider.http@1'],
    host_methods: [],
  });
  const modernError = async (kind) => {
    const reply = await modern.request('provider.prepare_request', {
      call_id: `c-${kind}`, input: { kind },
    });
    return reply.error.data;
  };
  assert.deepEqual(await modernError('true'), { code: 'conflict', retryable: false, committed: true });
  assert.deepEqual(await modernError('false'), { code: 'conflict', retryable: false, committed: false });
  assert.deepEqual(await modernError('nonboolean'), { code: 'conflict', retryable: false });
  assert.deepEqual(await modernError('plain'), { code: 'conflict', retryable: false });

  const legacy = startHarness(['--input-type=module', '-e', pluginCode]);
  t.after(() => legacy.close());
  await legacy.request('plugin.handshake', { api: { major: 1, minor: 0 }, offered: ['provider.http@1'] });
  const legacyReply = await legacy.request('provider.prepare_request', { input: { kind: 'true' } });
  assert.deepEqual(legacyReply.error.data, { code: 'conflict', retryable: false });
});

test('serve stdio supports reverse log/status, concurrency, timeout and no raw host RPC errors', async (t) => {
  const pluginCode = `
    import { serve } from ${JSON.stringify(SDK_URL)};
    serve({
      capabilities: ['ui.view@1', 'ui.action@1', 'host.log@1', 'host.credentials.status@1'],
      actions: ['parallel', 'timeout', 'rate', 'bad-provider', 'expired', 'crash'],
      requireCallId: true,
      reverseTimeoutMs: 150,
      handlers: {
        'ui.render': async ({ mixin }) => {
          const status = await mixin.credentials.status('account_cn');
          await mixin.app.log({ body: { level: 'info', message: 'token=' + mixin.credentials.get('api_key') } });
          return {
            status,
            region: mixin.option('demo', 'region'),
            options: mixin.options('demo'),
            account: mixin.account('demo'),
          };
        },
        'action.run': async ({ mixin, input }) => {
          if (input.action_id === 'parallel') {
            await Promise.all([mixin.app.log('warn', 'one'), mixin.app.log('warn', 'two')]);
            return { ok: true };
          }
          if (input.action_id === 'timeout') {
            await mixin.app.log('info', 'no-reply');
            return { ok: true };
          }
          if (input.action_id === 'rate') {
            try { await mixin.app.log('info', 'rate'); return {}; }
            catch (err) { return { code: err.code, message: err.message, retryable: err.retryable }; }
          }
          if (input.action_id === 'expired') {
            try { await mixin.app.log('info', 'expired'); return {}; }
            catch (err) { return { code: err.code, message: err.message, retryable: err.retryable }; }
          }
          if (input.action_id === 'crash') throw new Error('raw handler secret detail');
          if (input.action_id === 'bad-provider') {
            try { mixin.option('other', 'region'); return {}; }
            catch (err) { return { code: err.code }; }
          }
          return {};
        },
      },
    });
  `;
  const held = [];
  const releaseHeld = () => {
    for (const entry of held.splice(0)) entry.resolve();
  };
  const harness = startHarness(['--input-type=module', '-e', pluginCode], {
    hooks: {
      async onReverse(message) {
        if (message.method === 'host.credentials.status') {
          assert.deepEqual(message.params, { call_id: 'c-render', slot: 'account_cn' });
          return { result: { configured: true, expires_at_ms: 123 } };
        }
        assert.equal(message.method, 'host.log');
        assert.equal('body' in message.params, false);
        const expectedCallId = ['one', 'two'].includes(message.params.message) ? 'c-par'
          : message.params.message === 'rate' ? 'c-rate'
            : message.params.message === 'expired' ? 'c-expired'
              : message.params.message === 'no-reply' ? 'c-timeout' : 'c-render';
        assert.equal(message.params.call_id, expectedCallId);
        if (message.params.message === 'no-reply') return undefined;
        if (message.params.message === 'rate') {
          return { error: { code: -32000, message: 'raw host rpc detail', data: { code: 'rate_limited', retryable: true } } };
        }
        if (message.params.message === 'expired') {
          return { error: { code: -32000, message: 'plugin call has ended', data: { code: 'call_expired', retryable: false } } };
        }
        if (message.params.message === 'one' || message.params.message === 'two') {
          await new Promise((resolve) => {
            held.push({ resolve });
          });
        }
        return { result: null };
      },
    },
  });
  t.after(() => harness.close());

  const caps = ['ui.view@1', 'ui.action@1', 'host.log@1', 'host.credentials.status@1'];
  const handshake = await harness.request('plugin.handshake', {
    api: { major: 1, minor: 1 }, offered: caps, host_methods: ['host.credentials.status', 'host.log'],
  });
  assert.deepEqual(handshake.result.implemented_methods, ['ui.render', 'action.run']);
  assert.deepEqual(handshake.result.implemented_actions, ['parallel', 'timeout', 'rate', 'bad-provider', 'expired', 'crash']);

  const render = await harness.request('ui.render', {
    call_id: 'c-render',
    provider_id: 'demo',
    settings: { region: 'cn', demo: { region: 'nested' } },
    credentials: { api_key: 'top-secret' },
    account_ref: 'opaque-ref-stdio',
    input: { slot: 'provider_badge' },
  });
  assert.deepEqual(render.result, {
    status: { configured: true, expires_at_ms: 123 },
    region: 'cn',
    options: { region: 'cn', demo: { region: 'nested' } },
    account: 'opaque-ref-stdio',
  });
  const log = harness.reverse.find((message) => message.method === 'host.log');
  assert.equal(log.params.message, 'token=[redacted]');
  assert(!log.params.message.includes('top-secret'));
  assert.equal('body' in log.params, false);
  assert.equal(log.params.call_id, 'c-render');

  const parallelPromise = harness.request('action.run', {
    call_id: 'c-par', provider_id: 'demo', input: { action_id: 'parallel' },
  });
  await waitFor(() => held.length === 2, 'two concurrent reverse logs');
  const other = await harness.request('action.run', {
    call_id: 'c-bad', provider_id: 'demo', input: { action_id: 'bad-provider' },
  });
  assert.deepEqual(other.result, { code: 'permission_denied' });
  let parallelSettled = false;
  parallelPromise.then(() => { parallelSettled = true; });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(parallelSettled, false);
  releaseHeld();
  assert.deepEqual((await parallelPromise).result, { ok: true });

  const rate = await harness.request('action.run', {
    call_id: 'c-rate', provider_id: 'demo', input: { action_id: 'rate' },
  });
  assert.deepEqual(rate.result, { code: 'rate_limited', message: 'Host request failed: rate_limited', retryable: true });

  const expired = await harness.request('action.run', {
    call_id: 'c-expired', provider_id: 'demo', input: { action_id: 'expired' },
  });
  assert.deepEqual(expired.result, { code: 'call_expired', message: 'Host request failed: call_expired', retryable: false });

  const crash = await harness.request('action.run', {
    call_id: 'c-crash', provider_id: 'demo', input: { action_id: 'crash' },
  });
  assert.equal(crash.error.code, -32000);
  assert.equal(crash.error.message, 'unavailable');
  assert.equal(crash.error.data.code, 'unavailable');
  assert(!JSON.stringify(crash).includes('raw handler secret detail'));

  const timeout = await harness.request('action.run', {
    call_id: 'c-timeout', provider_id: 'demo', input: { action_id: 'timeout' },
  });
  assert.equal(timeout.error.code, -32000);
  assert.deepEqual(timeout.error.data, { code: 'unavailable', retryable: true });
});

test('serve defaults to safe error text on API 1.1 and keeps raw handler errors only for legacy 1.0', async (t) => {
  const pluginCode = `
    import { serve } from ${JSON.stringify(SDK_URL)};
    serve({
      capabilities: ['ui.view@1'],
      handlers: { 'ui.render': () => { throw new Error('Legacy detail'); } },
    });
  `;
  const legacy = startHarness(['--input-type=module', '-e', pluginCode]);
  t.after(() => legacy.close());
  await legacy.request('plugin.handshake', { api: { major: 1, minor: 0 }, offered: ['ui.view@1'] });
  const legacyResult = await legacy.request('ui.render', { input: {} });
  assert.equal(legacyResult.error.message, 'Legacy detail');
  assert.equal(legacyResult.error.data.code, 'unavailable');

  const modern = startHarness(['--input-type=module', '-e', pluginCode]);
  t.after(() => modern.close());
  await modern.request('plugin.handshake', { api: { major: 1, minor: 1 }, offered: ['ui.view@1'], host_methods: [] });
  const modernResult = await modern.request('ui.render', { call_id: 'ui-1', input: {} });
  assert.equal(modernResult.error.message, 'unavailable');
  assert.equal(modernResult.error.data.code, 'unavailable');
  assert(!JSON.stringify(modernResult).includes('Legacy detail'));
});

test('workbuddy-proxy stdio uses mixin.option/credentials and preserves 1.0 compatibility', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'mixin-workbuddy-'));
  const harness = startHarness(['plugins/workbuddy-proxy/negotiated.mjs'], { env: { MIXIN_PLUGIN_DATA_DIR: dataDir } });
  t.after(() => {
    harness.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const caps = [
    'provider.http@1', 'provider.selected_credential@1', 'auth.browser@1', 'auth.refresh@1',
    'ui.view@1', 'ui.action@1', 'host.log@1', 'host.credentials.status@1',
  ];
  const grants = {
    upstream_origins: ['https://copilot.tencent.com', 'https://www.workbuddy.ai'],
    auth_origins: ['https://copilot.tencent.com', 'https://www.workbuddy.ai', 'https://www.workbuddy.cn'],
  };
  const handshake = await harness.request('plugin.handshake', {
    api: { major: 1, minor: 1 }, offered: caps, grants, host_methods: ['host.log', 'host.credentials.status'],
  });
  assert.deepEqual(handshake.result.accepted, caps);
  assert.deepEqual(handshake.result.implemented_methods, [
    'provider.prepare_request', 'provider.list_models', 'provider.fetch_quota',
    'auth.begin', 'auth.complete', 'auth.refresh', 'ui.render', 'action.run',
  ]);
  assert.deepEqual(handshake.result.implemented_actions, ['daily_checkin', 'test_auth', 'refresh_quota']);

  const view = await harness.request('ui.render', {
    call_id: 'ui-1', provider_id: 'workbuddy', input: { slot: 'provider_badge' }, settings: { region: 'intl' },
  });
  assert.equal(view.result.title, 'WorkBuddy');
  assert.equal(view.result.blocks[0].items[0].value, 'intl');
  assert.equal(view.result.blocks[0].items[1].value, 'Not synced');

  const prepared = await harness.request('provider.prepare_request', {
    call_id: 'req-1', provider_id: 'workbuddy', input: { reason: 'request' },
    settings: { region: 'cn' }, credentials: { api_key: 'ck_fixture_only' },
  });
  assert.equal(prepared.result.url, 'https://copilot.tencent.com/v2/chat/completions');
  assert.equal(prepared.result.headers.Authorization, 'Bearer ck_fixture_only');
  assert.equal(prepared.result.headers['X-API-Key'], 'ck_fixture_only');

  const expired = await harness.request('provider.prepare_request', {
    call_id: 'req-2', provider_id: 'workbuddy', input: { reason: 'request' },
    settings: { region: 'cn' },
    credentials: { browser_session_cn: JSON.stringify({ accessToken: 'expired', userId: 'u', expiresAt: Date.now() - 1000 }) },
  });
  assert.equal(expired.error.code, -32000);
  assert.equal(expired.error.message, 'WorkBuddy operation failed');
  assert.equal(expired.error.data.code, 'credential_expired');

  const invalidAction = await harness.request('action.run', {
    call_id: 'act-1', provider_id: 'workbuddy', input: { action_id: 'browser_login' }, settings: {},
  });
  assert.equal(invalidAction.error.message, 'WorkBuddy operation failed');
  assert.equal(invalidAction.error.data.code, 'invalid_input');

  const legacy = startHarness(['plugins/workbuddy-proxy/negotiated.mjs'], { env: { MIXIN_PLUGIN_DATA_DIR: dataDir } });
  t.after(() => legacy.close());
  const legacyCaps = ['provider.http@1', 'provider.selected_credential@1', 'auth.browser@1', 'auth.refresh@1', 'ui.view@1', 'ui.action@1'];
  const legacyHandshake = await legacy.request('plugin.handshake', {
    api: { major: 1, minor: 0 }, offered: legacyCaps, grants,
  });
  assert.deepEqual(Object.keys(legacyHandshake.result), ['api', 'accepted']);
  assert.deepEqual(legacyHandshake.result.accepted, legacyCaps);
  const legacyNoCallId = await legacy.request('provider.prepare_request', {
    provider_id: 'workbuddy', input: { reason: 'request' }, settings: { region: 'cn' }, credentials: { api_key: 'ck_fixture_only' },
  });
  assert.equal(legacyNoCallId.error.message, 'WorkBuddy operation failed');
  assert.equal(legacyNoCallId.error.data.code, 'permission_denied');
});

test('model-fingerprint stdio reads settings via mixin.option and hides raw handler errors at 1.1', async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'mixin-fingerprint-'));
  const harness = startHarness(['plugins/model-fingerprint/index.mjs'], { env: { MIXIN_PLUGIN_DATA_DIR: dataDir } });
  t.after(() => {
    harness.close();
    rmSync(dataDir, { recursive: true, force: true });
  });
  const caps = [
    'extensions.plan@1', 'observe.attempt@1', 'observe.reported_model@1', 'health.suggest@1',
    'probe.active@1', 'ui.view@1', 'ui.action@1', 'ui.target@1', 'host.log@1', 'host.credentials.status@1',
  ];
  const handshake = await harness.request('plugin.handshake', {
    api: { major: 1, minor: 1 }, offered: caps, host_methods: ['host.log', 'host.credentials.status'],
  });
  assert.deepEqual(handshake.result.accepted, caps);
  assert.deepEqual(handshake.result.implemented_actions, ['export_evidence', 'export_target_evidence', 'reset_baselines']);

  const fields = {
    id: 'fingerprint-attempt',
    fields: {
      'target.provider_id': 'provider-a', 'target.model_id': 'claude-opus-4-1', reported_model: 'gpt-5',
      'usage.output_tokens': 100, 'usage.reasoning_tokens': 5,
      'timings.ttft_ms': 100, 'timings.total_ms': 1000,
      'outcome.empty_reply': 0, 'outcome.error': 0,
    },
  };
  const suppressed = await harness.request('extension.attempt', {
    call_id: 'attempt-1', provider_id: 'provider-a', settings: { strict_model_match: false }, input: fields,
  });
  assert.deepEqual(suppressed.result, {});
  const flagged = await harness.request('extension.attempt', {
    call_id: 'attempt-2', provider_id: 'provider-a',
    settings: { strict_model_match: true, health_ttl_secs: 123 },
    input: { ...fields, fields: { ...fields.fields, 'target.model_id': 'claude-opus-4-2' } },
  });
  assert.deepEqual(flagged.result, {
    health_suggestion: {
      status: 'suspected_substitution', confidence: 0.92, ttl_secs: 123, signals: ['reported_model_mismatch'],
    },
  });
  assert.equal(existsSync(join(dataDir, 'fingerprint-db.json')), true);

  const view = await harness.request('ui.render', { call_id: 'ui-1', provider_id: 'provider-a', input: { slot: 'plugin_detail' }, settings: {} });
  assert.equal(view.result.plugin_id, 'model-fingerprint');
  const unknown = await harness.request('action.run', {
    call_id: 'act-1', provider_id: 'provider-a', input: { action_id: 'nope' }, settings: {},
  });
  assert.equal(unknown.error.message, 'unavailable');
  assert.equal(unknown.error.data.code, 'unavailable');
});

test('serve withholds activation reporting capabilities until activate is implemented', async (t) => {
  const withoutActivate = `
    import { serve } from ${JSON.stringify(SDK_URL)};
    serve({
      capabilities: ['ui.view@1', 'host.models.load@1', 'host.models.tag@1', 'host.usage.report@1'],
      handlers: { 'ui.render': () => ({ ok: true }) },
    });
  `;
  const harness = startHarness(['--input-type=module', '-e', withoutActivate]);
  t.after(() => harness.close());
  const caps = ['ui.view@1', 'host.models.load@1', 'host.models.tag@1', 'host.usage.report@1'];
  const handshake = await harness.request('plugin.handshake', {
    api: { major: 1, minor: 1 },
    offered: caps,
    host_methods: ['host.models.load', 'host.models.tag', 'host.usage.report'],
  });
  assert.deepEqual(handshake.result.accepted, ['ui.view@1']);
  assert.deepEqual(handshake.result.implemented_methods, ['ui.render']);

  const withActivate = `
    import { serve } from ${JSON.stringify(SDK_URL)};
    serve({
      capabilities: ['ui.view@1', 'host.models.load@1'],
      handlers: { 'ui.render': () => ({ ok: true }) },
      activate: () => {},
    });
  `;
  const legacyHarness = startHarness(['--input-type=module', '-e', withActivate]);
  t.after(() => legacyHarness.close());
  const legacy = await legacyHarness.request('plugin.handshake', {
    api: { major: 1, minor: 0 },
    offered: ['ui.view@1'],
  });
  assert.deepEqual(Object.keys(legacy.result), ['api', 'accepted']);
  assert.deepEqual(legacy.result.accepted, ['ui.view@1']);
});

test('serve plugin.activated runs activate with frozen read-only config and provider-bound reporting', async (t) => {
  const pluginCode = `
    import { serve } from ${JSON.stringify(SDK_URL)};
    let current = null;
    const results = {};
    serve({
      capabilities: ['ui.view@1', 'host.models.load@1', 'host.models.tag@1', 'host.usage.report@1'],
      defaults: { source: 'default' },
      handlers: {
        'ui.render': async ({ input }) => {
          if (!current) return { ready: false };
          if (input.action !== 'report') return { ready: true };
          const mixin = current.mixin;
          const out = {};
          const capture = async (label, fn) => {
            try { out[label] = await fn(); }
            catch (err) { out[label] = { code: err.code }; }
          };
          await capture('load', () => mixin.load('demo', { m1: 42, m2: null }));
          await capture('tag', () => mixin.tag('demo', { m1: 'fast', m2: null }));
          await capture('usage', () => mixin.usage('demo', {
            eventId: 'evt-1', model: 'm1', kind: 'request', input: 10, output: 5,
            cacheRead: 1, cacheWrite: 2, ms: 100, status: 'ok',
          }));
          await capture('wrong-provider', () => mixin.load('other', { m1: 1 }));
          await capture('missing-provider', () => mixin.load(undefined, { m1: 1 }));
          await capture('account-call', () => mixin.usage('demo', {
            eventId: 'e', model: 'm', kind: 'request', account: 'global',
          }));
          await capture('bad-number', () => mixin.usage('demo', {
            eventId: 'e', model: 'm', kind: 'request', input: -1,
          }));
          await capture('bad-tags', () => mixin.tag('demo', null));
          await capture('array-loads', () => mixin.load('demo', [{ model: 'm1', loaded: true }]));
          await capture('map-loads', () => mixin.load('demo', new Map([['m1', 1]])));
          await capture('array-tags', () => mixin.tag('demo', ['fast']));
          await capture('bad-load-value', () => mixin.load('demo', { m1: 'high' }));
          await capture('bad-load-negative', () => mixin.load('demo', { m1: -1 }));
          await capture('bad-load-nan', () => mixin.load('demo', { m1: Number.NaN }));
          await capture('bad-tag-value', () => mixin.tag('demo', { m1: 5 }));
          await capture('bad-usage-float', () => mixin.usage('demo', {
            eventId: 'e', model: 'm', kind: 'request', output: 1.5,
          }));
          await capture('bad-usage-status', () => mixin.usage('demo', {
            eventId: 'e', model: 'm', kind: 'request', status: 'fine',
          }));
          return {
            ready: true,
            snapshot: results.snapshot,
            frozen: results.frozen,
            methods: results.methods,
            out,
          };
        },
      },
      activate: ({ mixin, signal }) => {
        current = { mixin, signal };
        results.frozen = Object.isFrozen(mixin) && Object.isFrozen(mixin.config.get());
        results.methods = {
          credentials: typeof mixin.credentials,
          account: typeof mixin.account,
          auth: typeof mixin.auth,
          read: typeof mixin.read,
          app: typeof mixin.app,
          log: typeof mixin.log,
          status: typeof mixin.status,
        };
        results.snapshot = {
          region: mixin.option('region'),
          providerRegion: mixin.option('demo', 'region'),
          source: mixin.option('source'),
          options: mixin.options('demo'),
          config: mixin.config.get(),
        };
      },
    });
  `;
  const harness = startHarness(['--input-type=module', '-e', pluginCode], {
    hooks: {
      async onReverse(message) {
        if (message.method === 'host.models.load') return { result: { accepted: Object.keys(message.params.loads).length } };
        if (message.method === 'host.models.tag') return { result: { accepted: Object.keys(message.params.tags).length } };
        if (message.method === 'host.usage.report') return { result: { duplicate: false } };
        throw new Error(`unexpected reverse method ${message.method}`);
      },
    },
  });
  t.after(() => harness.close());
  const caps = ['ui.view@1', 'host.models.load@1', 'host.models.tag@1', 'host.usage.report@1'];
  const handshake = await harness.request('plugin.handshake', {
    api: { major: 1, minor: 1 },
    offered: caps,
    host_methods: ['host.models.load', 'host.models.tag', 'host.usage.report'],
  });
  assert.deepEqual(handshake.result.accepted, caps);
  harness.write({
    jsonrpc: '2.0',
    method: 'plugin.activated',
    params: {
      activation_id: 'act-1',
      provider_id: 'demo',
      settings: { region: 'cn', demo: { region: 'nested' } },
      load_ttl_ms: 300000,
    },
  });
  const state = await pollUi(harness, 'demo', 'report', (result) => result && result.ready, 'activation report');
  assert.equal(state.frozen, true);
  assert.deepEqual(state.methods, {
    credentials: 'undefined',
    account: 'undefined',
    auth: 'undefined',
    read: 'undefined',
    app: 'undefined',
    log: 'undefined',
    status: 'undefined',
  });
  assert.deepEqual(state.snapshot, {
    region: 'cn',
    providerRegion: 'cn',
    source: 'default',
    options: { region: 'cn', demo: { region: 'nested' }, source: 'default' },
    config: { region: 'cn', demo: { region: 'nested' }, source: 'default' },
  });
  assert.deepEqual(state.out, {
    load: { accepted: 2 },
    tag: { accepted: 2 },
    usage: { duplicate: false },
    'wrong-provider': { code: 'permission_denied' },
    'missing-provider': { code: 'invalid_input' },
    'account-call': { code: 'invalid_input' },
    'bad-number': { code: 'invalid_input' },
    'bad-tags': { code: 'invalid_input' },
    'array-loads': { code: 'invalid_input' },
    'map-loads': { code: 'invalid_input' },
    'array-tags': { code: 'invalid_input' },
    'bad-load-value': { code: 'invalid_input' },
    'bad-load-negative': { code: 'invalid_input' },
    'bad-load-nan': { code: 'invalid_input' },
    'bad-tag-value': { code: 'invalid_input' },
    'bad-usage-float': { code: 'invalid_input' },
    'bad-usage-status': { code: 'invalid_input' },
  });
  assert.equal(harness.reverse.length, 3);
  const byMethod = Object.fromEntries(harness.reverse.map((message) => [message.method, message.params]));
  assert.deepEqual(byMethod['host.models.load'], {
    activation_id: 'act-1',
    provider: 'demo',
    loads: { m1: 42, m2: null },
  });
  assert.deepEqual(byMethod['host.models.tag'], {
    activation_id: 'act-1',
    provider: 'demo',
    tags: { m1: 'fast', m2: null },
  });
  assert.deepEqual(byMethod['host.usage.report'], {
    activation_id: 'act-1',
    provider: 'demo',
    call: {
      eventId: 'evt-1', model: 'm1', kind: 'request', input: 10, output: 5,
      cacheRead: 1, cacheWrite: 2, ms: 100, status: 'ok',
    },
  });
  for (const message of harness.reverse) {
    assert.equal('call_id' in message.params, false);
  }
});

test('serve activation rejects unnegotiated reporting and outlives load_ttl_ms', async (t) => {
  const pluginCode = `
    import { serve } from ${JSON.stringify(SDK_URL)};
    let current = null;
    serve({
      capabilities: ['ui.view@1', 'host.models.load@1'],
      handlers: {
        'ui.render': async ({ input }) => {
          if (!current) return { ready: false };
          if (input.action === 'call') {
            try {
              return { ready: true, aborted: current.signal.aborted, result: await current.mixin.load('demo', {}) };
            } catch (err) {
              return { ready: true, aborted: current.signal.aborted, code: err.code };
            }
          }
          return { ready: true, aborted: current.signal.aborted };
        },
      },
      activate: ({ mixin, signal }) => {
        current = { mixin, signal };
      },
    });
  `;
  const signalReady = (result) => Boolean(result && result.ready);
  const hook = {
    async onReverse(message) {
      return { result: { accepted: Object.keys(message.params.loads).length } };
    },
  };

  const noHostMethods = startHarness(['--input-type=module', '-e', pluginCode], { hooks: hook });
  t.after(() => noHostMethods.close());
  const hsA = await noHostMethods.request('plugin.handshake', {
    api: { major: 1, minor: 1 },
    offered: ['ui.view@1', 'host.models.load@1'],
    host_methods: [],
  });
  assert.deepEqual(hsA.result.accepted, ['ui.view@1', 'host.models.load@1']);
  noHostMethods.write({
    jsonrpc: '2.0',
    method: 'plugin.activated',
    params: { activation_id: 'act-a', provider_id: 'demo', settings: {}, load_ttl_ms: 300000 },
  });
  await pollUi(noHostMethods, 'demo', 'ready', signalReady, 'activation A');
  const callA = await pollUi(noHostMethods, 'demo', 'call', (result) => result && (result.code || result.result), 'call A');
  assert.equal(callA.code, 'missing_capability');
  assert.equal(noHostMethods.reverse.length, 0);

  const unoffered = startHarness(['--input-type=module', '-e', pluginCode], { hooks: hook });
  t.after(() => unoffered.close());
  const hsB = await unoffered.request('plugin.handshake', {
    api: { major: 1, minor: 1 },
    offered: ['ui.view@1'],
    host_methods: ['host.models.load'],
  });
  assert.deepEqual(hsB.result.accepted, ['ui.view@1']);
  unoffered.write({
    jsonrpc: '2.0',
    method: 'plugin.activated',
    params: { activation_id: 'act-b', provider_id: 'demo', settings: {}, load_ttl_ms: 300000 },
  });
  await pollUi(unoffered, 'demo', 'ready', signalReady, 'activation B');
  const callB = await pollUi(unoffered, 'demo', 'call', (result) => result && (result.code || result.result), 'call B');
  assert.equal(callB.code, 'missing_capability');
  assert.equal(unoffered.reverse.length, 0);

  const expiring = startHarness(['--input-type=module', '-e', pluginCode], { hooks: hook });
  t.after(() => expiring.close());
  await expiring.request('plugin.handshake', {
    api: { major: 1, minor: 1 },
    offered: ['ui.view@1', 'host.models.load@1'],
    host_methods: ['host.models.load'],
  });
  expiring.write({
    jsonrpc: '2.0',
    method: 'plugin.activated',
    params: { activation_id: 'act-c', provider_id: 'demo', settings: {}, load_ttl_ms: 60 },
  });
  await pollUi(expiring, 'demo', 'ready', signalReady, 'activation C');
  await sleep(120);
  const callC = await pollUi(expiring, 'demo', 'call', (result) => result && (result.code || result.result), 'call C');
  assert.deepEqual(callC.result, { accepted: 0 });
  assert.equal(callC.aborted, false);
  assert.equal(expiring.reverse.length, 1);
  assert.deepEqual(expiring.reverse[0].params, { activation_id: 'act-c', provider: 'demo', loads: {} });
});

test('serve activation aborts the previous activation on re-activation and disconnect', async (t) => {
  const pluginCode = `
    import { serve } from ${JSON.stringify(SDK_URL)};
    const activations = [];
    serve({
      capabilities: ['ui.view@1', 'host.models.load@1'],
      handlers: {
        'ui.render': async ({ input }) => {
          if (input.action === 'state') {
            return {
              count: activations.length,
              regions: activations.map((entry) => entry.mixin.option('region')),
              aborted: activations.map((entry) => entry.signal.aborted),
            };
          }
          if (input.action === 'old-load') {
            try { return { result: await activations[0].mixin.load('demo', {}) }; }
            catch (err) { return { code: err.code }; }
          }
          if (input.action === 'load') {
            return await activations.at(-1).mixin.load('demo', {});
          }
          return {};
        },
      },
      activate: ({ mixin, signal }) => {
        activations.push({ mixin, signal });
        signal.addEventListener('abort', () => process.stderr.write('ACTIVATION_ABORTED\\n'));
      },
    });
  `;
  const harness = startHarness(['--input-type=module', '-e', pluginCode], {
    hooks: {
      async onReverse(message) {
        if (message.method === 'host.models.load') return { result: { accepted: Object.keys(message.params.loads).length } };
        throw new Error(`unexpected reverse method ${message.method}`);
      },
    },
  });
  t.after(() => harness.close());
  await harness.request('plugin.handshake', {
    api: { major: 1, minor: 1 },
    offered: ['ui.view@1', 'host.models.load@1'],
    host_methods: ['host.models.load'],
  });
  harness.write({
    jsonrpc: '2.0',
    method: 'plugin.activated',
    params: { activation_id: 'a1', provider_id: 'demo', settings: { region: 'one' }, load_ttl_ms: 300000 },
  });
  const first = await pollUi(harness, 'demo', 'state', (result) => result.count === 1, 'first activation');
  assert.deepEqual(first.regions, ['one']);
  assert.deepEqual(first.aborted, [false]);
  harness.write({
    jsonrpc: '2.0',
    method: 'plugin.activated',
    params: { activation_id: 'a2', provider_id: 'demo', settings: { region: 'two' }, load_ttl_ms: 300000 },
  });
  const second = await pollUi(harness, 'demo', 'state', (result) => result.count === 2, 'second activation');
  assert.deepEqual(second.regions, ['one', 'two']);
  assert.deepEqual(second.aborted, [true, false]);
  const old = await pollUi(harness, 'demo', 'old-load', (result) => result && (result.code || result.result), 'old load');
  assert.deepEqual(old, { code: 'call_expired' });
  assert.equal(harness.reverse.length, 0);
  const fresh = await pollUi(harness, 'demo', 'load', (result) => result && result.accepted !== undefined, 'fresh load');
  assert.deepEqual(fresh, { accepted: 0 });
  assert.equal(harness.reverse.length, 1);
  assert.deepEqual(harness.reverse[0].params, { activation_id: 'a2', provider: 'demo', loads: {} });

  const abortCount = () => (harness.stderr().match(/ACTIVATION_ABORTED/g) || []).length;
  assert.equal(abortCount(), 1);
  harness.endInput();
  await waitFor(() => abortCount() >= 2, 'activation abort on disconnect');
});

test('auth lock/set/remove use flat host.auth wire, reuse the lease inside lock and auto-lock outside', async () => {
  const calls = [];
  let leaseSeq = 0;
  const liveLeases = new Map();
  let storedValue;
  let failUnlock = false;
  const transport = {
    async call(method, params) {
      calls.push({ method, params });
      if (method === 'host.auth.lock') {
        leaseSeq += 1;
        const leaseId = `lease-${leaseSeq}`;
        liveLeases.set(leaseId, true);
        return { lease_id: leaseId, stored: storedValue === null || storedValue === undefined ? null : structuredClone(storedValue) };
      }
      if (method === 'host.auth.set') {
        assert.equal(liveLeases.get(params.lease_id), true);
        storedValue = structuredClone(params.body);
        return { data: true };
      }
      if (method === 'host.auth.remove') {
        assert.equal(liveLeases.get(params.lease_id), true);
        storedValue = null;
        return { data: true };
      }
      if (method === 'host.auth.unlock') {
        if (failUnlock) {
          failUnlock = false;
          throw { code: -32000, message: 'unlock failed', data: { code: 'unavailable', retryable: true } };
        }
        assert.equal(liveLeases.get(params.lease_id), true);
        liveLeases.delete(params.lease_id);
        return null;
      }
      throw new Error(`unexpected host method ${method}`);
    },
  };
  const plugin = createPlugin({
    manifest: {
      requires: ['ui.action@1'],
      optional: ['host.auth.lock@1', 'host.auth.set@1', 'host.auth.remove@1'],
    },
    transport,
    handlers: {
      'action.run': async ({ mixin, input }) => {
        if (input.action_id === 'lock-cycle') {
          return mixin.auth.lock({ path: { id: 'demo' } }, async (stored) => {
            const before = mixin.auth.get();
            const frozen = Object.isFrozen(before);
            let mutationRejected = false;
            try { before.token = 'mutated'; } catch { mutationRejected = true; }
            const set = await mixin.auth.set({ path: { id: 'demo' }, body: { ...stored, token: 'rotated' } });
            const afterSet = mixin.auth.get();
            const nested = await mixin.auth.lock({ path: { id: 'demo' } }, async (nestedStored) => {
              const nestedSet = await mixin.auth.set({ path: { id: 'demo' }, body: { token: 'nested' } });
              return { nestedStored, nestedSet, nestedGet: mixin.auth.get() };
            });
            const afterNested = mixin.auth.get();
            const remove = await mixin.auth.remove({ path: { id: 'demo' } });
            const afterRemove = mixin.auth.get();
            return {
              stored, before, frozen, mutationRejected, set, afterSet, nested, afterNested, remove, afterRemove,
            };
          });
        }
        if (input.action_id === 'outer-set') {
          return { result: await mixin.auth.set({ path: { id: 'demo' }, body: { token: 'outer' } }) };
        }
        if (input.action_id === 'outer-remove') {
          return { result: await mixin.auth.remove({ path: { id: 'demo' } }) };
        }
        if (input.action_id === 'lock-fail') {
          return mixin.auth.lock({ path: { id: 'demo' } }, async () => {
            throw new MixinError('conflict', 'business failure');
          });
        }
        if (input.action_id === 'stale-context') {
          let detached;
          await mixin.auth.lock({ path: { id: 'demo' } }, async () => {
            detached = (async () => {
              await new Promise((resolve) => setTimeout(resolve, 0));
              return mixin.auth.set({ path: { id: 'demo' }, body: { token: 'late' } });
            })();
            return 'done';
          });
          try {
            await detached;
            return { ok: true };
          } catch (err) {
            return { code: err.code };
          }
        }
        if (input.action_id === 'concurrent') {
          const run = (tag, delay) => mixin.auth.lock({ path: { id: 'demo' } }, async () => {
            await new Promise((resolve) => setTimeout(resolve, delay));
            return { tag, result: await mixin.auth.set({ path: { id: 'demo' }, body: { tag } }) };
          });
          return Promise.all([run('a', 20), run('b', 1)]);
        }
        if (input.action_id === 'guards') {
          const capture = async (fn) => {
            try { return { value: await fn() }; }
            catch (err) { return { code: err.code }; }
          };
          return {
            otherAccount: await capture(() => mixin.auth.lock({ path: { id: 'other' } }, async () => 1)),
            missingPath: await capture(() => mixin.auth.lock({}, async () => 1)),
            missingCallback: await capture(() => mixin.auth.lock({ path: { id: 'demo' } })),
            arrayBody: await capture(() => mixin.auth.set({ path: { id: 'demo' }, body: [] })),
            stringBody: await capture(() => mixin.auth.set({ path: { id: 'demo' }, body: 'plain' })),
            nullBody: await capture(() => mixin.auth.set({ path: { id: 'demo' }, body: null })),
          };
        }
        if (input.action_id === 'direct-lock') {
          return mixin.auth.lock({ path: { id: 'demo' } }, async () => 1);
        }
        return null;
      },
    },
  });
  const caps = ['ui.action@1', 'host.auth.lock@1', 'host.auth.set@1', 'host.auth.remove@1'];
  await plugin('plugin.handshake', {
    api: { major: 1, minor: 1 },
    offered: caps,
    host_methods: ['host.auth.lock', 'host.auth.unlock', 'host.auth.set', 'host.auth.remove'],
  });
  const envelope = (callId, actionId) => ({
    call_id: callId,
    provider_id: 'demo',
    auth_key: 'demo_session',
    credentials: { demo_session: JSON.stringify({ token: 'stale' }) },
    input: { action_id: actionId },
  });

  storedValue = { token: 'fresh', user: 'u1' };
  const cycle = await plugin('action.run', envelope('c-lock', 'lock-cycle'));
  assert.deepEqual(cycle.stored, { token: 'fresh', user: 'u1' });
  assert.deepEqual(cycle.before, { token: 'fresh', user: 'u1' });
  assert.equal(cycle.frozen, true);
  assert.equal(cycle.mutationRejected, true);
  assert.deepEqual(cycle.set, { data: true });
  assert.deepEqual(cycle.afterSet, { token: 'rotated', user: 'u1' });
  assert.deepEqual(cycle.nested, {
    nestedStored: { token: 'rotated', user: 'u1' },
    nestedSet: { data: true },
    nestedGet: { token: 'nested' },
  });
  assert.deepEqual(cycle.afterNested, { token: 'nested' });
  assert.deepEqual(cycle.remove, { data: true });
  assert.equal(cycle.afterRemove, undefined);
  assert.deepEqual(calls, [
    { method: 'host.auth.lock', params: { call_id: 'c-lock' } },
    { method: 'host.auth.set', params: { lease_id: 'lease-1', body: { token: 'rotated', user: 'u1' }, call_id: 'c-lock' } },
    { method: 'host.auth.set', params: { lease_id: 'lease-1', body: { token: 'nested' }, call_id: 'c-lock' } },
    { method: 'host.auth.remove', params: { lease_id: 'lease-1', call_id: 'c-lock' } },
    { method: 'host.auth.unlock', params: { lease_id: 'lease-1', call_id: 'c-lock' } },
  ]);
  assert.equal(liveLeases.size, 0);

  calls.length = 0;
  storedValue = { token: 'fresh' };
  assert.deepEqual(await plugin('action.run', envelope('c-outer-set', 'outer-set')), { result: { data: true } });
  assert.deepEqual(calls, [
    { method: 'host.auth.lock', params: { call_id: 'c-outer-set' } },
    { method: 'host.auth.set', params: { lease_id: 'lease-2', body: { token: 'outer' }, call_id: 'c-outer-set' } },
    { method: 'host.auth.unlock', params: { lease_id: 'lease-2', call_id: 'c-outer-set' } },
  ]);
  calls.length = 0;
  assert.deepEqual(await plugin('action.run', envelope('c-outer-remove', 'outer-remove')), { result: { data: true } });
  assert.deepEqual(calls, [
    { method: 'host.auth.lock', params: { call_id: 'c-outer-remove' } },
    { method: 'host.auth.remove', params: { lease_id: 'lease-3', call_id: 'c-outer-remove' } },
    { method: 'host.auth.unlock', params: { lease_id: 'lease-3', call_id: 'c-outer-remove' } },
  ]);

  // A callback failure stays the root cause even when unlock also fails.
  calls.length = 0;
  failUnlock = true;
  await assert.rejects(
    plugin('action.run', envelope('c-fail', 'lock-fail')),
    (err) => err instanceof MixinError && err.code === 'conflict' && err.message === 'business failure',
  );
  assert.deepEqual(calls.map((c) => c.method), ['host.auth.lock', 'host.auth.unlock']);
  assert.equal(liveLeases.size, 1);
  liveLeases.clear();

  // Detached async work keeps the ended lease context but cannot reuse it.
  calls.length = 0;
  storedValue = { token: 'fresh' };
  assert.deepEqual(await plugin('action.run', envelope('c-stale', 'stale-context')), { code: 'call_expired' });
  assert.deepEqual(calls.map((c) => c.method), ['host.auth.lock', 'host.auth.unlock']);

  // Concurrent locks hold distinct leases and never borrow each other's.
  calls.length = 0;
  storedValue = { token: 'fresh' };
  const concurrent = await plugin('action.run', envelope('c-par', 'concurrent'));
  assert.deepEqual(concurrent.map((entry) => entry.tag), ['a', 'b']);
  const lockCalls = calls.filter((c) => c.method === 'host.auth.lock');
  const setCalls = calls.filter((c) => c.method === 'host.auth.set');
  const unlockCalls = calls.filter((c) => c.method === 'host.auth.unlock');
  assert.equal(lockCalls.length, 2);
  assert.equal(setCalls.length, 2);
  assert.equal(unlockCalls.length, 2);
  const leaseByTag = new Map(setCalls.map((c) => [c.params.body.tag, c.params.lease_id]));
  assert.notEqual(leaseByTag.get('a'), leaseByTag.get('b'));
  for (const call of calls) assert.equal(call.params.call_id, 'c-par');
  assert.equal(liveLeases.size, 0);

  // Request-level guards fail closed without touching the host.
  calls.length = 0;
  const guards = await plugin('action.run', envelope('c-guards', 'guards'));
  assert.deepEqual(guards, {
    otherAccount: { code: 'permission_denied' },
    missingPath: { code: 'invalid_input' },
    missingCallback: { code: 'invalid_input' },
    arrayBody: { code: 'invalid_input' },
    stringBody: { code: 'invalid_input' },
    nullBody: { code: 'invalid_input' },
  });
  assert.equal(calls.length, 0);
  await assert.rejects(
    plugin('action.run', {
      call_id: 'c-no-auth', provider_id: 'demo', input: { action_id: 'direct-lock' },
    }),
    (err) => err instanceof MixinError && err.code === 'permission_denied',
  );
  await assert.rejects(
    plugin('action.run', {
      call_id: 'c-extra-cred', provider_id: 'demo', auth_key: 'demo_session',
      credentials: { demo_session: JSON.stringify({ token: 'x' }), api_key: 'k' },
      input: { action_id: 'direct-lock' },
    }),
    (err) => err instanceof MixinError && err.code === 'permission_denied',
  );
  await assert.rejects(
    plugin('action.run', {
      call_id: 'c-bad-json', provider_id: 'demo', auth_key: 'demo_session',
      credentials: { demo_session: 'not-json{' },
      input: { action_id: 'direct-lock' },
    }),
    (err) => err instanceof MixinError && err.code === 'invalid_input',
  );
  assert.equal(calls.length, 0);
});

test('auth lock helpers fail closed on API 1.0 and unnegotiated auth host methods', async () => {
  const calls = [];
  const plugin = createPlugin({
    manifest: { requires: ['ui.action@1'], optional: ['host.auth.lock@1', 'host.auth.set@1', 'host.auth.remove@1'] },
    transport: { async call(method, params) { calls.push({ method, params }); return null; } },
    handlers: {
      'action.run': async ({ mixin }) => {
        try {
          await mixin.auth.lock({ path: { id: 'demo' } }, async () => 1);
          return { ok: true };
        } catch (err) {
          return { code: err.code, message: err.message };
        }
      },
    },
  });
  const envelope = {
    call_id: 'c-10',
    provider_id: 'demo',
    auth_key: 'demo_session',
    credentials: { demo_session: JSON.stringify({ token: 'x' }) },
    input: {},
  };
  await plugin('plugin.handshake', { api: { major: 1, minor: 0 }, offered: ['ui.action@1'] });
  assert.deepEqual(await plugin('action.run', envelope), {
    code: 'missing_capability',
    message: 'host.auth.lock@1 requires plugin API 1.1',
  });
  assert.equal(calls.length, 0);

  const partial = createPlugin({
    manifest: { requires: ['ui.action@1'], optional: ['host.auth.lock@1', 'host.auth.set@1'] },
    transport: { async call(method, params) { calls.push({ method, params }); return null; } },
    handlers: {
      'action.run': async ({ mixin }) => {
        const capture = async (fn) => {
          try { return { value: await fn() }; }
          catch (err) { return { code: err.code, message: err.message }; }
        };
        return {
          lock: await capture(() => mixin.auth.lock({ path: { id: 'demo' } }, async () => 1)),
          set: await capture(() => mixin.auth.set({ path: { id: 'demo' }, body: { token: 'x' } })),
          remove: await capture(() => mixin.auth.remove({ path: { id: 'demo' } })),
        };
      },
    },
  });
  // host.auth.lock@1 is accepted, but the host never offered host.auth.unlock.
  await partial('plugin.handshake', {
    api: { major: 1, minor: 1 },
    offered: ['ui.action@1', 'host.auth.lock@1', 'host.auth.set@1'],
    host_methods: ['host.auth.lock', 'host.auth.set'],
  });
  const guarded = await partial('action.run', { ...envelope, call_id: 'c-partial' });
  assert.equal(guarded.lock.code, 'missing_capability');
  assert.match(guarded.lock.message, /host\.auth\.lock@1 was not negotiated/);
  assert.equal(guarded.set.code, 'missing_capability');
  assert.equal(guarded.remove.code, 'missing_capability');
  assert.equal(calls.length, 0);
});
