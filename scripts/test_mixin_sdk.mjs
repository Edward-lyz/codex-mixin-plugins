import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPlugin, MixinError, actionTools, pluginApi } from '../sdk/mixin-sdk.mjs';

test('SDK negotiates the callback and reverse-call surface advertised by the target CLI',
  {skip:!process.env.MIXIN_TEST_HOST},async t=>{
    const home=mkdtempSync(join(tmpdir(),'mixin-sdk-contract-'));
    t.after(()=>rmSync(home,{recursive:true,force:true}));
    const env={PATH:process.env.PATH,HOME:home,CODEX_HOME:join(home,'codex'),CODEX_GATEWAY_CONFIG:join(home,'config.json'),
      XDG_CONFIG_HOME:home,XDG_DATA_HOME:home,XDG_STATE_HOME:home,CODEX_GATEWAY_SERVICE_ID:'sdk-contract'};
    const platform=JSON.parse(execFileSync(process.env.MIXIN_TEST_HOST,['--no-tui','interface','--json'],{env})).plugin_platform;
    if(!platform.callback_methods) {t.skip('older host has no callback discovery');return;}
    assert.equal(platform.implemented_capabilities.length,new Set(platform.implemented_capabilities).size);
    assert.deepEqual(platform.callback_methods,pluginApi.callbacks);
    assert.deepEqual(platform.host_methods.slice().sort(),Object.keys(pluginApi.host).sort());
    const offered=platform.implemented_capabilities;
    const handlers=Object.fromEntries(Object.keys(pluginApi.callbacks).filter(name=>name!=='provider.fetch_read')
      .map(name=>[name,async()=>({})]));
    const rpc=createPlugin({handlers,capabilities:offered,activate:async()=>{}});
    const reply=await rpc('plugin.handshake',{api:{major:1,minor:1},offered,host_methods:platform.host_methods});
    assert.deepEqual(reply.implemented_methods.sort(),Object.keys(platform.callback_methods).sort());
    // Legacy raw RPC names alone do not verify the public mixin.xxx contract.
    const mixin={};
    for(const [wire,handler] of Object.entries(handlers)){
      const [ns,method]=wire.split('.');
      const author=wire==='agent.render_patches'?'connect':method.replace(/_([a-z])/g,(_,letter)=>letter.toUpperCase());
      const group=mixin[ns]??={};
      assert.ok(!Object.hasOwn(group,author),wire);
      group[author]=handler;
    }
    const authorRpc=createPlugin({mixin});
    const negotiated=await authorRpc('plugin.handshake',{api:{major:1,minor:1},offered,host_methods:platform.host_methods});
    assert.deepEqual(negotiated.implemented_methods.sort(),reply.implemented_methods);
    for(const grant of ['gateway.model_map@1','gateway.request_options@1']) assert.ok(negotiated.accepted.includes(grant));
    const v10=await createPlugin({mixin})('plugin.handshake',{api:{major:1,minor:0},offered});
    assert.ok(!v10.accepted.some(grant=>grant.startsWith('gateway.')));
    for(const grant of [...Object.values(pluginApi.callbacks),...Object.values(pluginApi.host)])
      assert.ok(reply.accepted.includes(grant),grant);
  });

test('opt-in action tools preserve integer and UTF-8 bounds and reject credential-bearing actions',async()=>{
  const schema={type:'object',additionalProperties:false,properties:{n:{type:'integer'},s:{type:'string'}}};
  const m={ui:{actions:[{id:'test',input_schema:schema}]}};
  const tools=actionTools(m,['test'],async()=>({ok:true,data:{ok:true}}));
  const invoke=args=>tools.call({input:{name:'test',arguments:args}});
  assert.deepEqual((await invoke({n:5})).structuredContent,{ok:true});
  assert.ok((await invoke({n:0.3})).isError);
  assert.ok((await invoke({s:'中'.repeat(1366)})).isError);
  m.permissions={credentials:{'action.run/test':['secret']}};
  assert.throws(()=>actionTools(m,['test'],()=>{}),/eligible/);
});

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SDK_URL = pathToFileURL(join(ROOT, 'sdk', 'mixin-sdk.mjs')).href;

test('vendor CLI progress belongs only to the active install call',async()=>{
  const seen=[];
  let late;
  const dispatch=createPlugin({mixin:{auth:{
    cliInstalled({progress}){assert.equal(progress,undefined);return {}},
    cliInstall({progress}){late=progress;progress(4,10);assert.throws(()=>progress(20,10));return {}},
  }},transport:{notify:(method,data)=>seen.push({method,data})}});
  const negotiated=await dispatch('plugin.handshake',{api:{major:1,minor:1},offered:['auth.vendor_cli@1']});
  assert.deepEqual(negotiated.implemented_methods.sort(),['auth.cli_install','auth.cli_installed']);
  await dispatch('auth.cli_installed',{call_id:'check'});
  await dispatch('auth.cli_install',{call_id:'install'});
  assert.deepEqual(seen,[{method:'plugin.cli_progress',data:{call_id:'install',done:4,total:10}}]);
  assert.throws(()=>late(5,10),{code:'call_expired'});
});

test('cancelling a fetch after its headers closes exactly its own body and releases its call ID', async () => {
  const events=[];
  const rpc=createPlugin({mixin:{provider:{fetch({signal,input}) {
    signal.addEventListener('abort',()=>events.push('abort '+input.id),{once:true});
    return new Response(new ReadableStream({cancel(){events.push('close '+input.id)}}));
  }}}});
  await rpc('plugin.handshake',{api:{major:1,minor:1},offered:['provider.fetch@1']});
  const open=(call_id,id)=>rpc('provider.fetch',{call_id,input:{id}});
  await open('a','first');
  await open('b','second');
  await rpc('plugin.cancelled',{call_id:'unrelated'});
  assert.deepEqual(events,[]);
  await rpc('plugin.cancelled',{call_id:'a'});
  assert.deepEqual(events,['abort first','close first']);
  await assert.rejects(open('b','duplicate'),{code:'rate_limited'});
  await open('a','third');
  await rpc('provider.fetch_close',{id:'first'});
  await rpc('provider.fetch_close',{id:'third'});
  await rpc('plugin.cancelled',{call_id:'b'});
  assert.deepEqual(events,['abort first','close first','abort third','close third','abort second','close second']);
});

test('mixin callbacks negotiate only granted methods, including nested camelCase and scoped decisions', async () => {
  const options = { mixin: {
    gateway: { onAttempt: ({mixin, input}) => input.reported_model === 'bad' ? mixin.gateway.retry() : mixin.gateway.accept() },
    auth: { checkin: () => ({outcome:'done'}) },
    tool: { list: () => ({tools:[]}) },
  }};
  const rpc = createPlugin(options);
  const api={major:1,minor:1};
  const offered=['gateway.on_attempt@1','auth.checkin@1','gateway.on_event@1'];
  const r=await rpc('plugin.handshake',{api,offered});
  assert.deepEqual(r.accepted,offered.slice(0,2));
  assert.deepEqual(r.implemented_methods.sort(),['auth.checkin','gateway.on_attempt']);
  assert.deepEqual(await rpc('gateway.on_attempt',{call_id:'one',input:{reported_model:'bad'}}),{decision:'retry'});
  assert.deepEqual(await rpc('gateway.on_attempt',{call_id:'two',input:{reported_model:'good'}}),{decision:'accept'});
  await assert.rejects(rpc('tool.list',{call_id:'no-grant'}),{code:'permission_denied'});
  assert.throws(()=>createPlugin({...options,handlers:{'gateway.on_attempt':()=>({})}}),/duplicate/);
  assert.throws(()=>createPlugin({mixin:{gateway:{onAttemp:()=>({})}}}),/unknown/);
  const old=await createPlugin(options)('plugin.handshake',{api:{major:1,minor:0},offered});
  assert.deepEqual(old.accepted,[]);
});

test('Magpie middleware maps to unique mixin callbacks and isolates interleaved request state', async () => {
  const { magpieGateway }=await import('../sdk/magpie-gateway.mjs');
  const observed=[];
  const options=magpieGateway({
    onRequest(body,ctx) {
      if (body.input==='forbidden') return ctx.reject(403,'redacted');
      ctx.state.text=body.input;
      return {...body,instructions:ctx.options.prefix};
    },
    onAccount(account,ctx) { if(account.ref==='skip') return {skip:true}; ctx.state.ref=account.ref; },
    onProvider(body,ctx) { return {...body,instructions:ctx.provider.id+'/'+ctx.state.ref}; },
    events:['response.output_text.delta'],
    onEvent(event,ctx) {
      if (event.type!=='response.output_text.delta') throw Error('filter');
      return event.delta==='hide' ? null : {...event,delta:ctx.state.text};
    },
    onResponse(body,ctx) { return {...body,marker:ctx.state.text}; },
    onUsage(row,opts) { observed.push([row.provider,row.cacheRead,opts.prefix]); },
    strategies:{ reverse:{order:(_pool,seats)=>seats.map((_,i)=>seats.length-1-i)} },
  });
  const rpc=createPlugin(options);
  const offered=['on_begin','on_account','on_provider','on_event','on_response','on_route','on_usage'].map(n=>'gateway.'+n+'@1');
  const result=await rpc('plugin.handshake',{api:{major:1,minor:1},offered});
  assert.deepEqual(result.accepted,offered);
  let seq=0;
  const states=new Map();
  const invoke=async(op,id,input={})=>{
    const {state,...result}=await rpc('gateway.'+op,{call_id:String(++seq),settings:{prefix:'opt',route_strategy:'reverse'},
      input:{request_id:id,provider_id:'test',stream:id!=='json',state:states.get(id),...input}});
    if (state!==undefined) states.set(id, JSON.parse(JSON.stringify(state)));
    return result;
  };
  assert.deepEqual(await invoke('on_begin','deny',{body:{input:'forbidden'}}),{deny:true});
  for(const id of ['first','second','json']){
    assert.equal((await invoke('on_begin',id,{body:{input:id}})).body.instructions,'opt');
  }
  assert.deepEqual(await invoke('on_account','first',{account_ref:'skip'}),{skip:true});
  await invoke('on_account','first',{account_ref:'seat'});
  assert.equal((await invoke('on_provider','first',{body:{}})).body.instructions,'test/seat');
  const event=(id,delta)=>invoke('on_event',id,{body:{type:'response.output_text.delta',delta}});
  assert.equal((await event('second','keep')).body.delta,'second');
  assert.deepEqual(await event('second','hide'),{drop:true});
  assert.equal((await event('first','keep')).body.delta,'first');
  assert.deepEqual(await invoke('on_event','first',{body:{type:'response.created'}}),{});
  assert.equal((await invoke('on_response','json',{body:{status:'completed'}})).body.marker,'json');
  assert.deepEqual(await invoke('on_route','first',{source:'pool',seats:[{target:'a'},{target:'b'}]}),{order:[1,0]});
  await invoke('on_usage',undefined,{cache_read_tokens:7});
  assert.deepEqual(observed,[['test',7,'opt']]);
  const hook=createPlugin(magpieGateway({onRequest(b,ctx){ctx.state.tag='tag';},onResponse(reply,ctx){
    observed.push([reply.id,ctx.state.tag,ctx.request.input,ctx.success]);
  }},{kind:'hooks'}));
  await hook('plugin.handshake',{api:{major:1,minor:1},offered:['gateway.on_begin@1','gateway.on_finish@1']});
  const {state}=await hook('gateway.on_begin',{call_id:'request',input:{request_id:'j',body:{input:'abc'}}});
  await hook('gateway.on_finish',{call_id:'finish',input:{request_id:'j',state,request:{input:'abc'},response:{id:'r'},success:true}});
  assert.deepEqual(observed.at(-1),['r','tag','abc',true]);
});

test('curated Magpie plugins handle empty streams, mapping, tiers and tool schemas through the real SDK', async t=>{
  const { readFileSync }=await import('node:fs');
  const entry=async id=>{
    const home=join(ROOT,'plugins',id);
    const manifest=JSON.parse(readFileSync(join(home,'mixin-plugin.json')));
    const sidecar=startHarness([join(home,manifest.runtime.entry)]);
    t.after(()=>sidecar.close());
    const hs=await sidecar.request('plugin.handshake',{api:{major:1,minor:1},offered:manifest.requires});
    assert.deepEqual(hs.result.accepted,manifest.requires);
    let state;
    return async (method,body,settings={},extra={})=>{
      const result=await sidecar.request('gateway.'+method,{
        call_id:'invocation',settings,input:{request_id:'round',provider_id:'demo',model_id:'m',protocol:'responses',body,state,...extra},
      });
      assert.ok(!result.error,JSON.stringify(result.error));
      if (Object.hasOwn(result.result,'state')) state=result.result.state;
      return result.result;
    };
  };
  const end={type:'response.completed',response:{status:'completed',output:[]}};
  for (const [event,fail] of [
    [{type:'response.output_text.delta',delta:' \n'},true],
    [{type:'response.reasoning_summary_text.delta',delta:'reasoning'},true],
    [{type:'response.output_text.delta',delta:'answer'},false],
    [{type:'response.function_call_arguments.delta',delta:'{}'},false],
    [{type:'response.output_item.done',item:{type:'web_search_call'}},false],
    [{type:'response.content_part.added',part:{type:'refusal',refusal:'no'}},false],
    [{type:'response.refusal.delta',delta:'no'},false],
  ]) {
    const empty=await entry('empty-reply');
    await empty('on_event',event);
    assert.equal((await empty('on_event',end)).fail,fail?'empty_reply':undefined,event.type);
  }
  const empty=await entry('empty-reply');
  for(const body of [
    {type:'response.incomplete',response:{status:'incomplete'}},
    {...end,response:{status:'incomplete',output:[]}},
    {...end,response:{status:'completed',output:[{type:'message',content:[{type:'output_text',text:'visible'}]}]}},
  ]) assert.equal((await empty('on_event',body)).fail,undefined);
  assert.equal((await empty('on_event',end,{providers_include:['other']})).fail,undefined);
  const map=await entry('model-map');
  const input={model:'m-demo',input:'keep'};
  assert.deepEqual(await map('on_begin',input),{});
  assert.deepEqual((await map('on_begin',input,{mapping:['m-demo=n-demo','n-demo=v-demo']})).body,{...input,model:'v-demo'});
  assert.equal((await map('on_begin',input,{mapping:['/^m-(.*)$/=v-$1']})).body.model,'v-demo');
  assert.deepEqual(await map('on_begin',input,{mapping:['malformed']}),{});
  const tier=await entry('service-tier');
  assert.deepEqual(await tier('on_begin',input),{});
  assert.deepEqual(await tier('on_begin',{...input,service_tier:'flex'},{policy:'block'}),{deny:true});
  assert.deepEqual((await tier('on_begin',{...input,service_tier:'priority'},{policy:'filter'})).body,input);
  assert.deepEqual(await tier('on_provider',input,{policy:'force_priority',provider:'other'}),{});
  assert.equal((await tier('on_provider',input,{policy:'force_priority',provider:'demo'})).body.service_tier,'priority');
  assert.deepEqual(await tier('on_begin',input,{policy:'force_priority'},{protocol:'gemini'}),{});
  const normalize=await entry('required-array');
  const parameters={type:'object',properties:{child:{type:'object',properties:{}}},required:['child']};
  const tools=[{type:'function',name:'test',parameters}];
  const actual=(await normalize('on_begin',{...input,tools})).body.tools[0].parameters;
  assert.deepEqual(actual.required,['child']);
  assert.deepEqual(actual.properties.child.required,[]);
  assert.deepEqual(await normalize('on_begin',input),{});
});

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
    supports_cancel: true,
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
    supports_cancel: true,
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

test('serve stdio cancels only the named API 1.1 request and frees capacity', async (t) => {
  const code = `
    import { serve } from ${JSON.stringify(SDK_URL)};
    let observed;
    serve({capabilities:['ui.view@1'],handlers:{
      'ui.render': async ({mixin, input, signal}) => {
        if (input.status) return {observed, same:signal === mixin.signal, aborted:signal.aborted};
        observed = 'started';
        await new Promise(resolve => signal.addEventListener('abort', () => {
          observed = 'aborted';
          resolve();
        }, {once:true}));
        return {unexpected:true};
      },
    }});
  `;
  const harness = startHarness(['--input-type=module', '-e', code]);
  t.after(() => harness.close());
  const handshake = await harness.request('plugin.handshake', {
    api: {major: 1, minor: 1}, offered: ['ui.view@1'], limits: {max_in_flight: 2},
  });
  assert.equal(handshake.result.supports_cancel, true);
  const long = harness.request('ui.render', {call_id:'long'});
  const status = (id) => harness.request('ui.render', {call_id:id,input:{status:true}});
  assert.deepEqual((await status('before')).result, {observed:'started',same:true,aborted:false});
  harness.write({jsonrpc:'2.0',method:'plugin.cancelled',params:{call_id:'unrelated'}});
  assert.equal((await status('unrelated')).result.observed, 'started');
  harness.write({jsonrpc:'2.0',method:'plugin.cancelled',params:{call_id:'long'}});
  assert.equal((await long).error.data.code, 'call_expired');
  assert.deepEqual((await status('after')).result, {observed:'aborted',same:true,aborted:false});
});

test('offline catalogue and model matcher expose only explicitly registered read-only tools',async t=>{
  for(const [id,name,args] of [
    ['provider-catalog','channel_catalog',{channel:'qiniu'}],
    ['model-price','match_model',{target:'m1',catalog:JSON.stringify([{model:'m1',provider:'demo',cost:{input:1,output:2}}])}],
  ]) {
    const child=startHarness([join(ROOT,'examples',id,'index.mjs')]);
    t.after(()=>child.close());
    const offered=['ui.action@1','tool.list@1','tool.call@1'];
    const reply=await child.request('plugin.handshake',{api:{major:1,minor:1},offered});
    assert.deepEqual(reply.result.accepted,offered);
    const listing=await child.request('tool.list',{call_id:'tools'});
    assert.ok(listing.result.tools.some(tool=>tool.name===name));
    const action=await child.request('action.run',{call_id:'action',input:{action_id:name,input:args}});
    const tool=await child.request('tool.call',{call_id:'invoke',input:{name,arguments:args}});
    assert.equal(action.result.ok,true, id+' '+action.result.message);
    if(id==='model-price'){
      const bad=await child.request('action.run',{call_id:'bad',input:{action_id:name,input:{target:'m1',catalog:'[{"model":"m1"}]'}}});
      assert.equal(bad.result.ok,false);
      assert.match(bad.result.message,/catalog.*cost/);
    }
    assert.deepEqual(tool.result.structuredContent,action.result.data);
    assert.equal((await child.request('tool.call',{call_id:'invalid',input:{name:'unknown',arguments:{}}})).result.isError,true);
  }
});

test('Calc exposes agent tools while preserving its host action', async (t) => {
  const harness = startHarness([join(ROOT, 'examples', 'calc', 'index.mjs')]);
  t.after(() => harness.close());
  const api = {major: 1, minor: 1};
  const offered = ['ui.action@1', 'tool.list@1', 'tool.call@1'];
  assert.deepEqual((await harness.request('plugin.handshake', {api, offered})).result.accepted, offered);
  const list = await harness.request('tool.list', {call_id: 'list'});
  assert.deepEqual(list.result.tools.map(tool => tool.name), ['eval', 'convert', 'date']);
  assert.equal(list.result.tools[0].inputSchema.additionalProperties, false);
  const input = {expression: '0.1+0.2'};
  const tool = await harness.request('tool.call', {call_id: 'tool', input: {name: 'eval', arguments: input}});
  assert.equal(tool.result.content[0].type, 'text');
  const action = await harness.request('action.run', {call_id: 'action', input: {action_id: 'eval', input}});
  assert.equal(action.result.ok, true);
  assert.deepEqual(tool.result.structuredContent, action.result.data);
  const invalid = await harness.request('tool.call', {call_id: 'invalid', input: {name: 'eval', arguments: {expression: 1}}});
  assert.equal(invalid.result.isError, true);
});

test('Presidio adapter preserves Unicode range boundaries and rejects nonlocal analyzer URLs', async (t) => {
  const seen = [];
  const analyzer = createServer(async (request, response) => {
    let data = '';
    for await (const chunk of request) data += chunk;
    const payload = JSON.parse(data);
    seen.push({path: request.url, payload});
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify([
      {start:2,end:5,entity_type:'PERSON',score:0.9},
      {start:0,end:1,entity_type:'PERSON',score:0.1},
    ]));
  }).listen(0, '127.0.0.1');
  t.after(() => analyzer.close());
  await once(analyzer, 'listening');
  const harness = startHarness([join(ROOT, 'examples', 'presidio-privacy', 'index.mjs')]);
  t.after(() => harness.close());
  const caps = ['privacy.detect@1'];
  const handshake = await harness.request('plugin.handshake', {api: {major:1,minor:1}, offered:caps});
  assert.deepEqual(handshake.result.implemented_methods, ['privacy.detect']);
  const input = {provider_id:'test', texts:['🐈 Ada']};
  const settings = {analyzer_url:`http://127.0.0.1:${analyzer.address().port}`,language:'en',min_score:0.5};
  const good = await harness.request('privacy.detect', {call_id:'good',settings,input});
  assert.deepEqual(good.result.detections, [{index:0,start:5,end:8,label:'PERSON'}]);
  assert.deepEqual(seen, [{path:'/analyze',payload:{text:'🐈 Ada',language:'en',score_threshold:0.5}}]);
  const bad = await harness.request('privacy.detect', {
    call_id:'bad', settings:{...settings,analyzer_url:'http://192.168.1.10:5002'},input,
  });
  assert.equal(bad.error.data.code, 'invalid_input');
  assert.equal(seen.length, 1);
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

test('serve activation reports only separately approved opaque account refs', async t => {
  const active = 'acct_' + 'a'.repeat(32);
  const archive = 'acct_' + 'b'.repeat(32);
  const caps = ['ui.view@1', 'host.models.load@1', 'host.models.tag@1',
    'host.usage.report@1', 'host.reports.accounts@1'];
  const pluginCode = `
      import { serve } from ${JSON.stringify(SDK_URL)};
      let state;
      serve({
        capabilities: ${JSON.stringify(caps)},
        handlers: { 'ui.render': () => state },
        async activate({mixin}) {
          const account = mixin.account();
          const accounts = mixin.accounts('demo');
          const out = { account, accounts, credentials: typeof mixin.credentials };
          await mixin.load('demo', { m1: 50 }, { account });
          await mixin.tag('demo', { m1: 'archived' }, { account: accounts[1] });
          await mixin.usage('demo', {eventId:'one',model:'m1',kind:'external',account});
          for (const [name, provider, id] of [['bad_account','demo','acct_fake'],['bad_provider','other',account]]) {
            try { await mixin.load(provider, { m1: 20 }, { account:id }); }
            catch (e) { out[name] = e.code; }
          }
          state = out;
        },
      });
  `;
  const harness = startHarness(['--input-type=module', '-e', pluginCode], {
    hooks: { onReverse() { return { result: { accepted: 1 } }; } },
  });
  t.after(() => harness.close());
  await harness.request('plugin.handshake', {api:{major:1,minor:1},offered:caps,
    host_methods:['host.models.load','host.models.tag','host.usage.report']});
  harness.write({jsonrpc:'2.0',method:'plugin.activated',params:{activation_id:'account-activation',
    provider_id:'demo',account_ref:active,accounts:[active,archive],settings:{}}});
  const state = await pollUi(harness, 'demo', 'state', result => Boolean(result?.account), 'account activation');
  assert.deepEqual(state,{account:active,accounts:[active,archive],credentials:'undefined',
    bad_account:'permission_denied',bad_provider:'permission_denied'});
  assert.deepEqual(harness.reverse.map(entry => entry.params.account),[active,archive,active]);
  assert.equal('account' in harness.reverse[2].params.call,false);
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

test('optional OpenCode v1 adapter imports a local package and delegates only granted callbacks', async (t) => {
  const {writeFileSync}=await import('node:fs');
  const {createOpenCodeV1}=await import('../sdk/opencode-v1.mjs');
  const dir=mkdtempSync(join(tmpdir(),'mixin-opencode-fixture-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(dir,'package.json'),JSON.stringify({name:'offline-opencode-adapter',type:'module'}));
  const entry=join(dir,'index.js');
  writeFileSync(entry,`
export default async ({client}) => ({
  config(config){config.provider.demo={models:{one:{id:'one',name:'One',limit:{context:2000,output:150}}}};},
  provider:{id:'demo',async models(info){ if (!(await client.config.get()).data.enabled) throw Error('missing options'); return info.models; }},
  auth:{provider:'demo',
    async loader(getAuth){if ((await getAuth()).key!=='fixture-key') throw Error('missing auth'); return {fetch:async (url,init)=>new Response(JSON.stringify({url,body:JSON.parse(init.body)}),{headers:{'content-type':'application/json'}})};},
    async usage(){return {plan:'Fixture',windows:[{name:'monthly',amount:2,limit:8}]};},
    async checkin(){return {outcome:'done'};},
    methods:[{type:'api',label:'API key'}],
  },
  tool:{echo:{description:'Echo',inputSchema:{type:'object',properties:{value:{type:'string'}},additionalProperties:false},execute:args=>args.value}},
  search:{find:{name:'Find',execute:async ({query})=>[{title:query,url:'https://example.invalid/'}],read:async ()=> 'offline reader'}}
});
`);
  const capabilities=['provider.http@1','provider.fetch@1','auth.checkin@1','auth.interactive@1','tool.list@1','tool.call@1','search.list@1','search.query@1','search.read@1'];
  const dispatch=await createOpenCodeV1({entry,provider:'demo',credential:'key',capabilities,upstreamOrigins:['https://example.invalid'],loginMethods:{api:0}});
  await dispatch('plugin.handshake',{api:{major:1,minor:1},offered:capabilities.filter(c=>c!=='search.read@1')});
  let next=0;
  const invoke=(method,input={})=>dispatch(method,{call_id:'compat-'+next++,provider_id:'demo',settings:{enabled:true},credentials:{key:'fixture-key'},input});
  assert.equal((await invoke('provider.list_models')).models[0].context_window,2000);
  assert.equal((await invoke('provider.fetch_quota')).windows[0].remaining,6);
  assert.deepEqual(await invoke('auth.checkin'),{outcome:'done',credit:undefined,streak:undefined,until_ms:undefined});
  assert.equal((await invoke('auth.prompt',{method:'api',purpose:'key'})).prompt.type,'password');
  const {session}=await invoke('auth.authorize',{method:'api',purpose:'key',attempt_id:'attempt',inputs:{api_key:'new-key'}});
  const update=await invoke('auth.callback',{session,purpose:'key',attempt_id:'attempt',credential_revision:0});
  assert.equal(update.credential_update.value,'new-key');
  assert.equal((await invoke('tool.call',{name:'echo',arguments:{value:'offline'}})).content[0].text,'offline');
  assert.equal((await invoke('search.query',{id:'find',query:'query',count:1})).results[0].title,'query');
  await assert.rejects(invoke('search.read',{id:'find',url:'https://example.invalid/'}),{code:'permission_denied'});
  await assert.rejects(invoke('provider.fetch',{id:'blocked',url:'https://denied.invalid/',body:{}}),{code:'permission_denied'});
  assert.equal((await invoke('provider.fetch',{id:'local',url:'https://example.invalid/v1/chat/completions',body:{model:'one'}})).status,200);
  const chunk=await invoke('provider.fetch_read',{id:'local',limit:65536});
  assert.match(Buffer.from(chunk.chunk,'base64').toString(),/example\.invalid/);
});

test('OpenCode card actions, conditional questions, metadata and fetch header context keep the native contracts',async t=>{
  const {writeFileSync}=await import('node:fs');
  const {createOpenCodeV1}=await import('../sdk/opencode-v1.mjs');
  const dir=mkdtempSync(join(tmpdir(),'mixin-card-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const entry=join(dir,'index.mjs');
  writeFileSync(entry,`
    export default {server: async ({magpie})=>({
      config(cfg){cfg.provider.demo={models:{one:{limit:{context:2048,input:1600},price_type:'credits',temperature:false,rate:'x0.25',variants:{low:{}},modalities:{input:['text','image']}}}}},
      auth:{provider:'demo',methods:[{type:'api',ask:answers=>answers.region?null:{key:'region',message:'Region',type:'text'}}],
        action:async (_get,_info,ctx)=>({message:ctx.id}),
        usage:async()=>({actions:[{id:'reset',label:'Reset'}],windows:[
          {name:'Quota',amount:2,limit:9,unit:'credits',resetsAt:1798761600000,credits:true,marker:60,runsOutAt:1798761500000,runsOut:2},
          {name:'Wallet',balance:4,unit:'credits',free:true}
        ]}),
        calls:async(_get,_info,{since})=>({calls:[
          {rid:'early',t:since-1,model:'one'}, {rid:'own',t:since+1,own:true,model:'one'},
          {rid:'first',t:since+2,model:'one',in:10,out:7,cache_read:5}, {rid:'next',t:since+4,model:'two'}
        ]}),
        loader:async()=>({fetch:async (_,init)=>Response.json({stamp:init.headers.get('x-stamp'),account:magpie.account('demo')})})},
      'chat.headers':async (ctx,out)=>{out.headers['x-stamp']=ctx.caller.name+'/'+ctx.sessionID}
    })};
  `);
  const caps=['provider.http@1','auth.interactive@1','provider.fetch@1','auth.actions@1','auth.calls@1'];
  const rpc=await createOpenCodeV1({entry,capabilities:caps,provider:'demo',credential:'session',loginMethods:{key:0},upstreamOrigins:['https://example.invalid']});
  await rpc('plugin.handshake',{api:{major:1,minor:1},offered:caps,grants:{upstream_origins:['https://example.invalid']}});
  const invoke=(method,input={})=>rpc(method,{call_id:method,provider_id:'demo',auth_key:'session',account_ref:'opaque',credentials:{session:'{}'},input});
  const history=await invoke('auth.calls',{since_ms:100,limit:1});
  assert.deepEqual(history.calls,[{id:'first',at_ms:102,model:'one',input_tokens:10,output_tokens:7,cached_tokens:5}]);
  const [quota,wallet]=(await invoke('provider.fetch_quota')).windows;
  assert.equal(quota.remaining,7);
  assert.equal(quota.reset_at,1798761600);
  assert.equal(quota.runs_out_at,1798761500000);
  assert.equal(quota.credits,true);
  assert.equal(quota.marker,60);
  assert.equal(wallet.balance,4);
  assert.equal(wallet.free,true);
  assert.equal(wallet.kind,'balance');
  assert.equal(wallet.limit,undefined);
  assert.deepEqual((await invoke('auth.actions')).actions,[{id:'reset',label:'Reset'}]);
  assert.equal((await invoke('auth.action',{action_id:'reset'})).ok,true);
  assert.equal((await invoke('auth.prompt',{purpose:'session',method:'key',inputs:{}})).prompt.key,'region');
  const model=(await invoke('provider.list_models')).models[0];
  assert.equal(model.rate,0.25);
  assert.equal(model.temperature,false);
  assert.equal(model.supports_image,true);
  assert.deepEqual(model.variants,['low']);
  await invoke('provider.fetch',{id:'stream',url:'https://example.invalid/',model_id:'one',context:{caller:'agent',session:'s'},body:{}});
  const chunk=await invoke('provider.fetch_read',{id:'stream',limit:65536});
  assert.deepEqual(JSON.parse(Buffer.from(chunk.chunk,'base64').toString()),{stamp:'agent/s',account:'opaque'});
});

test('optional Pi extension adapter registers models, tools, and bounded lifecycle handlers from a local package', async(t)=>{
  const {writeFileSync}=await import('node:fs');
  const {createPiExtension}=await import('../sdk/pi-extension.mjs');
  const dir=mkdtempSync(join(tmpdir(),'mixin-pi-fixture-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  writeFileSync(join(dir,'package.json'),JSON.stringify({name:'offline-pi-adapter',type:'module',pi:{extensions:['./index.js']}}));
  const entry=join(dir,'index.js');
  writeFileSync(entry,`
export default (pi)=>{
  pi.registerProvider('pi-demo',{baseUrl:'https://example.invalid/v1',api:'openai-completions',
    models:[{id:'simple',name:'Pi Simple',input:['text'],contextWindow:8192,maxTokens:1024}]});
  pi.registerTool({name:'double',description:'Double',parameters:{type:'object',properties:{n:{type:'integer'}}},
    execute(_id,args,_signal,_progress,ctx){if(ctx.hasUI) throw Error('unexpected UI'); return {content:[{type:'text',text:String(args.n*2)}]};}});
  pi.on('before_provider_request',(event,ctx)=>{if(event.type!=='before_provider_request'||ctx.hasUI) throw Error('unexpected lifecycle');});
};
`);
  const capabilities=['provider.http@1','tool.list@1','tool.call@1','gateway.on_begin@1'];
  const dispatch=await createPiExtension({entry,provider:'pi-demo',capabilities,upstreamOrigins:['https://example.invalid']});
  const reply=await dispatch('plugin.handshake',{api:{major:1,minor:1},offered:capabilities});
  assert.ok(reply.implemented_methods.includes('gateway.on_begin'));
  const listed=await dispatch('provider.list_models',{call_id:'models',input:{}});
  assert.deepEqual(listed.models[0].wire,{protocol:'openai_chat',api_path:'/v1/chat/completions'});
  assert.equal((await dispatch('tool.call',{call_id:'tool',input:{name:'double',arguments:{n:8}}})).content[0].text,'16');
  assert.deepEqual(await dispatch('gateway.on_begin',{call_id:'event',input:{}}),{});
  const invalid=join(dir,'invalid.mjs');
  writeFileSync(invalid,"export default pi => pi.registerCommand('unavailable', {});");
  await assert.rejects(createPiExtension({entry:invalid,provider:'pi-demo',capabilities}),/registerCommand/);
});

test('offline packages exercise both compatibility adapters through the real host CLI',
  {skip:!process.env.MIXIN_TEST_HOST},async(t)=>{
    const {writeFileSync,mkdirSync,copyFileSync,realpathSync}=await import('node:fs');
    const root=realpathSync(mkdtempSync(join(tmpdir(),'mixin-compat-host-')));
    t.after(()=>rmSync(root,{recursive:true,force:true}));
    const env={...process.env,HOME:root,CODEX_HOME:join(root,'codex'),CODEX_GATEWAY_CONFIG:join(root,'config.json'),
      XDG_CONFIG_HOME:root,XDG_DATA_HOME:root,XDG_STATE_HOME:root,CODEX_GATEWAY_SERVICE_ID:'compat-adapters'};
    const host=(...args)=>JSON.parse(execFileSync(process.env.MIXIN_TEST_HOST,['--no-tui',...args],{env,encoding:'utf8'}));
    for(const [id,module,runner,source] of [
      ['oc-demo','opencode-v1','serveOpenCodeV1',`export default ()=>({tool:{double:{description:'Double',inputSchema:{type:'object',additionalProperties:false,properties:{n:{type:'integer'}}},execute:(p)=>String(p.n*2)}}})`],
      ['pi-demo','pi-extension','servePiExtension',`export default pi=>pi.registerTool({name:'double',description:'Double',parameters:{type:'object',properties:{n:{type:'integer'}}},execute:(_,p)=>String(p.n*2)})`],
    ]){
      const directory=join(root,id); mkdirSync(directory);
      for(const sdk of ['mixin-sdk.mjs','opencode-v1.mjs','pi-extension.mjs']) copyFileSync(join(ROOT,'sdk',sdk),join(directory,sdk));
      const capabilities=['tool.list@1','tool.call@1'];
      writeFileSync(join(directory,'mixin-plugin.json'),JSON.stringify({schema_version:2,plugin_api:{major:1,min_minor:1,max_minor:1},id,
        name:id,description:'Offline compatibility E2E',version:'1.0.0',kinds:['tools'],runtime:{kind:'node_stdio',entry:'host.mjs'},requires:capabilities}));
      writeFileSync(join(directory,'extension.mjs'),source);
      writeFileSync(join(directory,'host.mjs'),`import {${runner}} from './${module}.mjs';\nawait ${runner}({entry:new URL('./extension.mjs',import.meta.url),provider:${JSON.stringify(id)},capabilities:${JSON.stringify(capabilities)}});`);
      host('plugin','install',directory,'--grant','tool.list@1','--grant','tool.call@1','--json');
    }
    const result=host('plugin','tools','call','tool_7_oc-demo_double','--arguments-json','{"n":3}');
    assert.equal(result.content[0].text,'6');
    const pi=host('plugin','tools','call','tool_7_pi-demo_double','--arguments-json','{"n":5}');
    assert.equal(pi.content[0].text,'10');
  });
