// All responses and credentials are fixtures; fetch never reaches any network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDispatch } from '../plugins/workbuddy-proxy/negotiated.mjs';
import { authorizedFetch } from '../plugins/workbuddy-proxy/network.mjs';
import {
  authStateDeviceRiskHeaders, conversationDeviceRiskHeaders,
  egressDeviceRiskHeaders, egressPolicyForPath,
} from '../plugins/workbuddy-proxy/turing.mjs';
const caps=['provider.http@1','provider.selected_credential@1','ui.view@1','auth.browser@1','auth.refresh@1','ui.action@1'];
const api={major:1,minor:0};
const grants={upstream_origins:['https://copilot.tencent.com','https://www.workbuddy.ai'],auth_origins:['https://www.workbuddy.cn','https://www.workbuddy.ai']};
test('real package negotiates and prepares both regions without networking',async()=>{
  const original=global.fetch;global.fetch=()=>{throw new Error('unexpected network')};
  try{ const call=createDispatch();
    assert.deepEqual(await call('plugin.handshake',{api,offered:caps,grants}),{api,accepted:caps});
    for(const [region,url] of [['cn','https://copilot.tencent.com/v2/chat/completions'],['intl','https://www.workbuddy.ai/v2/chat/completions']]){
      const p={call_id:'fixture',input:{reason:'request'},settings:{region},credentials:{api_key:'fixture-only'}};
      p.credentials['browser_session_'+region]=JSON.stringify({accessToken:'fixture-browser',userId:'fixture-user',expiresAt:Date.now()-1000});
      const r=await call('provider.prepare_request',p);assert.equal(r.uses_refresh_credential,false);assert.equal(r.url,url);
      const browser=await call('provider.prepare_request',{...p,credentials:{['browser_session_'+region]:JSON.stringify({accessToken:'fixture-browser',userId:'fixture-user',expiresAt:Date.now()+30000})}});
      assert.equal(browser.uses_refresh_credential,true);assert.equal(r.headers.Authorization,'Bearer fixture-only');
      const view=await call('ui.render',{...p,credentials:undefined,input:{slot:'plugin_detail'}});
      assert.equal(view.blocks[0].items[0].key,'Region');assert(!JSON.stringify(view).includes('fixture-only'));
    }
    assert.throws(()=>authorizedFetch('provider','https://unapproved.example.invalid',{}),/not granted/);
  }finally{global.fetch=original}
});
test('Turing risk headers use official budgets and existing tokens without network', async () => {
  const original = global.fetch;
  global.fetch = () => { throw new Error('unexpected network'); };
  try {
    const disabled = { option: key => key === 'region' ? 'cn' : undefined };
    assert.deepEqual(await conversationDeviceRiskHeaders(disabled, 'cn'), {});
    assert.deepEqual(await egressDeviceRiskHeaders(disabled, 'cn', '/v2/billing/meter/daily-checkin'), {});
    assert.deepEqual(await authStateDeviceRiskHeaders(disabled, 'cn'), {});
    assert.deepEqual(egressPolicyForPath('/v2/plugin/auth/token?state=fixture'), {
      budgetMs: 3000, timeoutPolicy: 'emit-timeout-header',
    });
    assert.deepEqual(egressPolicyForPath('/v2/billing/meter/daily-checkin'), {
      budgetMs: 3000, timeoutPolicy: 'emit-timeout-header',
    });
    assert.deepEqual(egressPolicyForPath('/v2/billing/meter/get-user-resource-summary'), {
      budgetMs: 2000, timeoutPolicy: 'omit',
    });
    const enabled = { option: key => key === 'turing_device_token' ? true : undefined };
    assert.deepEqual(await conversationDeviceRiskHeaders(enabled, 'cn', { existingToken: 'fixture-token' }), {
      'X-Device-Token': 'fixture-token',
    });
    // Malformed session tokens are never forwarded. With the feature disabled
    // there is no native lookup, so the fixture test stays fully offline.
    assert.deepEqual(await conversationDeviceRiskHeaders(disabled, 'cn', { existingToken: 'not a token' }), {});
  } finally {
    global.fetch = original;
  }
});
test('bundled Turing addons match the pinned official release bytes', () => {
  const addons = {
    'darwin-arm64': [1046528, 'ce6cfe4d5593a1b0d83ac764c0b5453bf9b28cf149d99e8cd54d138dc8817b10'],
    'darwin-x64': [1019488, 'db34ff3ea9a74501874097094eedef2f7e8d1f54ebd7bb27f1662cd3685d2791'],
    'win32-x64': [140288, '09558dd6107c1e42ae2fa4c10ad77469ba4fc862495dae90be94c9c9e67e9c37'],
  };
  for (const [key, [size, sha256]] of Object.entries(addons)) {
    const bytes = readFileSync(new URL(`../plugins/workbuddy-proxy/vendor/turing/${key}/turing_sdk.node`, import.meta.url));
    assert.equal(bytes.length, size);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256);
  }
});
test('client fingerprints follow each region, request type and model family', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-fingerprint-'));
  const previous = process.env.MIXIN_PLUGIN_DATA_DIR;
  process.env.MIXIN_PLUGIN_DATA_DIR = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.MIXIN_PLUGIN_DATA_DIR;
    else process.env.MIXIN_PLUGIN_DATA_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  const calls = [];
  t.mock.method(global, 'fetch', async (url, init) => {
    const { pathname } = new URL(url);
    calls.push({ pathname, headers: init.headers });
    let data;
    if (pathname === '/v3/config') data = { models: [{ id: 'fixture-chat-model', name: 'Fixture Chat' }] };
    else if (pathname.endsWith('/checkin-activity-status')) data = { active: true, today_checked_in: false };
    else if (pathname.endsWith('/daily-checkin')) data = { credit: 1 };
    else if (pathname.endsWith('/get-user-resource-summary')) data = { CreditGroups: [{ Kind: 'plan_base', CycleTotalCapacity: 10, CycleUsedCapacity: 2 }] };
    else if (pathname.endsWith('/plugin/auth/state')) data = { state: 'fixture-state', authUrl: 'https://www.workbuddy.ai/login?fixture=1' };
    else if (pathname.endsWith('/plugin/auth/token/refresh')) data = { accessToken: 'fixture-renewed', expiresAt: Date.now() + 300000 };
    else data = {};
    return Response.json({ code: 0, data });
  });
  const { handlers } = await import('../plugins/workbuddy-proxy/index.mjs?fingerprint');
  const call = createDispatch(handlers);
  await call('plugin.handshake', { api, offered: caps, grants });
  const trace = /^[0-9a-f]{32}$/;
  const uuidv7 = /^[0-9a-f]{12}7[0-9a-f]{3}[89ab][0-9a-f]{15}$/;
  assert.deepEqual(JSON.parse(readFileSync(new URL('../plugins/workbuddy-proxy/mixin-plugin.json', import.meta.url), 'utf8')).capabilities.provider.request_id_headers, []);
  const manifest = JSON.parse(readFileSync(new URL('../plugins/' + readdirSync(new URL('../plugins', import.meta.url)).find(d => d.endsWith('-proxy')) + '/' + readdirSync(new URL('../plugins/' + readdirSync(new URL('../plugins', import.meta.url)).find(d => d.endsWith('-proxy')), import.meta.url)).find(f => f.endsWith('-plugin.json')), import.meta.url), 'utf8'));
  assert.equal(manifest.requires.includes('auth.checkin@1'), false);
  assert.equal(manifest.settings_schema.find(s => s.key === 'auto_checkin').default, true);

  const apiKey = { call_id: 'fixture', settings: { region: 'cn' }, credentials: { api_key: 'ck_fixture-only' } };
  const chat = await call('provider.prepare_request', { ...apiKey, input: { reason: 'request', model_id: 'fixture-chat-model' } });
  assert.equal(chat.headers['User-Agent'], 'WorkBuddy/5.13.2 WorkBuddy/5.13.2 CLI/2.185.0');
  assert.equal(chat.headers['X-IDE-Version'], '5.13.2');
  assert.equal(chat.headers['X-Product-Code'], undefined);
  assert.equal(chat.headers['X-Agent-Intent'], 'craft');
  assert.equal(chat.headers['X-Agent-Purpose'], 'conversation');
  assert.equal(chat.headers['X-Agent-Type'], 'main');
  assert.equal(chat.headers['X-Agent-Runtime'], 'local-agent');
  assert.equal(chat.headers['X-Private-Data'], 'true');
  assert.equal(chat.headers['X-Stainless-Retry-Count'], '0');
  assert.equal(chat.headers['X-Stainless-Timeout'], '1205');
  assert.equal(chat.headers['X-Stainless-Lang'], 'js');
  assert.equal(chat.headers['X-Stainless-Package-Version'], '7.39.0');
  assert.ok(chat.headers['X-Stainless-OS']);
  assert.ok(chat.headers['X-Stainless-Arch']);
  assert.equal(chat.headers['X-Stainless-Runtime'], 'node');
  assert.equal(chat.headers['X-Stainless-Runtime-Version'], 'v22.21.1');
  assert.match(chat.headers['X-Trace-ID'], trace);
  assert.equal(chat.headers['X-Trace-ID'], chat.headers['X-B3-TraceId']);
  assert.equal(chat.headers['X-B3-Sampled'], '1');
  assert.match(chat.headers['X-B3-SpanId'], /^[0-9a-f]{16}$/);
  assert.match(chat.headers['X-B3-ParentSpanId'], /^[0-9a-f]{16}$/);
  assert.notEqual(chat.headers['X-B3-SpanId'], chat.headers['X-B3-ParentSpanId']);
  assert.equal(chat.headers.traceparent, `00-${chat.headers['X-Trace-ID']}-${chat.headers['X-B3-SpanId']}-01`);
  assert.equal(chat.headers.b3, `${chat.headers['X-Trace-ID']}-${chat.headers['X-B3-SpanId']}-1-${chat.headers['X-B3-ParentSpanId']}`);
  assert.match(chat.headers['X-Conversation-Message-ID'], uuidv7);
  assert.match(chat.headers['X-Conversation-Request-ID'], uuidv7);
  assert.match(chat.headers['X-Request-ID'], uuidv7);
  assert.equal(chat.headers['X-Request-ID'], chat.headers['X-Conversation-Message-ID']);
  assert.notEqual(chat.headers['X-Conversation-Request-ID'], chat.headers['X-Conversation-Message-ID']);
  assert.equal(chat.headers['X-Conversation-ID'], undefined);
  assert.equal(chat.headers.Accept, undefined);
  assert.equal(chat.headers['X-Device-Token'], undefined);
  const retried = await call('provider.prepare_request', { ...apiKey, input: { reason: 'request', model_id: 'fixture-chat-model' } });
  assert.notEqual(retried.headers['X-Trace-ID'], chat.headers['X-Trace-ID']);
  assert.equal(retried.headers.traceparent, `00-${retried.headers['X-Trace-ID']}-${retried.headers['X-B3-SpanId']}-01`);
  assert.notEqual(retried.headers['X-Conversation-Request-ID'], chat.headers['X-Conversation-Request-ID']);

  const custom = await call('provider.prepare_request', { ...apiKey, input: { reason: 'request', model_id: 'custom:fixture-model' } });
  assert.equal(custom.headers['X-Agent-Type'], 'main');
  assert.equal(custom.headers['X-Stainless-Package-Version'], undefined);
  assert.equal(Object.keys(custom.headers).some(name => name.startsWith('X-Stainless-')), false);
  assert.equal(custom.headers['X-Private-Data'], undefined);
  assert.equal(custom.headers['X-Agent-Intent'], undefined);
  assert.match(custom.headers.traceparent, /^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
  assert.equal(custom.headers['X-Trace-ID'], custom.headers['X-B3-TraceId']);
  assert.match(custom.headers['X-Conversation-Request-ID'], uuidv7);

  const intlSession = JSON.stringify({
    accessToken: 'fixture-browser', userId: 'fixture-user', domain: 'www.workbuddy.ai',
    expiresAt: Date.now() + 300000, deviceToken: 'fixture-device-token',
  });
  const intl = { call_id: 'fixture', settings: { region: 'intl' }, credentials: { browser_session_intl: intlSession } };
  const intlChat = await call('provider.prepare_request', { ...intl, input: { reason: 'request', model_id: 'fixture-chat-model' } });
  assert.equal(intlChat.headers['User-Agent'], 'WorkBuddy/5.12.5 workbuddy-ai/5.12.5 CLI/2.181.0');
  assert.equal(intlChat.headers['X-IDE-Version'], '5.12.5');
  assert.equal(intlChat.headers['X-Agent-Runtime'], 'local-agent');
  assert.equal(intlChat.headers['X-Device-Token'], 'fixture-device-token');
  assert.equal(intlChat.headers.Authorization, 'Bearer fixture-browser');

  calls.length = 0;
  await call('provider.list_models', { ...apiKey });
  const config = calls.find(entry => entry.pathname === '/v3/config');
  assert.ok(config);
  assert.equal(config.headers['User-Agent'], 'WorkBuddy/5.13.2 WorkBuddy/5.13.2 CLI/2.185.0');
  assert.equal(config.headers['X-IDE-Version'], '5.13.2');
  assert.equal(config.headers.Accept, 'application/json');
  assert.equal(config.headers['X-Product-Code'], undefined);
  assert.equal(config.headers['X-Stainless-Package-Version'], undefined);
  assert.equal(config.headers['X-Private-Data'], undefined);
  assert.equal(config.headers['X-Trace-ID'], undefined);
  assert.equal(config.headers.traceparent, undefined);
  assert.equal(config.headers.b3, undefined);
  assert.equal(config.headers['X-B3-TraceId'], undefined);

  calls.length = 0;
  await call('provider.fetch_quota', { ...apiKey, credentials: { access_token: 'fixture-token' } });
  const summary = calls.find(entry => entry.pathname === '/billing/meter/get-user-resource-summary');
  assert.ok(summary);
  assert.equal(summary.headers['User-Agent'], 'WorkBuddy/5.13.2');
  assert.equal(summary.headers['Accept-Language'], 'zh');
  assert.equal(summary.headers['X-Product'], 'SaaS');
  assert.equal(summary.headers['X-IDE-Type'], 'WorkBuddy');
  assert.equal(summary.headers['X-Product-Code'], undefined);
  assert.equal(summary.headers['X-Stainless-Package-Version'], undefined);
  assert.equal(summary.headers['X-Trace-ID'], undefined);
  assert.equal(summary.headers.traceparent, undefined);
  assert.equal(summary.headers.b3, undefined);
  assert.equal(summary.headers['X-B3-TraceId'], undefined);
  calls.length = 0;
  await call('provider.fetch_quota', { ...intl });
  const intlSummary = calls.find(entry => entry.pathname === '/billing/meter/get-user-resource-summary');
  assert.ok(intlSummary);
  assert.equal(intlSummary.headers['User-Agent'], 'WorkBuddy/5.12.5');
  assert.equal(intlSummary.headers['Accept-Language'], 'en');
  assert.equal(intlSummary.headers['X-Device-Token'], 'fixture-device-token');

  calls.length = 0;
  const checkin = await call('action.run', { ...apiKey, credentials: { access_token: 'fixture-token' }, settings: { region: 'cn', user_id: 'fixture-user' }, input: { action_id: 'daily_checkin' } });
  assert.equal(checkin.ok, true);
  const checkinCalls = calls.filter(entry => entry.pathname.endsWith('/checkin-activity-status') || entry.pathname.endsWith('/daily-checkin'));
  assert.equal(checkinCalls.length, 2);
  const electronOs = process.platform === 'darwin' ? 'Macintosh; Intel Mac OS X 10_15_7' : 'Windows NT 10.0; Win64; x64';
  for (const entry of checkinCalls) {
    assert.equal(entry.headers['User-Agent'], `Mozilla/5.0 (${electronOs}) AppleWebKit/537.36 (KHTML, like Gecko) WorkBuddy/5.13.2 Chrome/138.0.7204.251 Electron/37.10.3 Safari/537.36`);
    assert.equal(entry.headers['X-Stainless-Package-Version'], undefined);
    assert.equal(entry.headers['X-Trace-ID'], undefined);
    assert.equal(entry.headers['Accept-Language'], undefined);
  }

  calls.length = 0;
  const auth = await call('auth.begin', { call_id: 'fixture', settings: { region: 'intl' }, input: { purpose: 'browser_session_intl' } });
  assert.equal(new URL(auth.authorization_url).searchParams.get('version'), '5.12.5');
  assert.match(new URL(auth.authorization_url).searchParams.get('loginSessionId'), trace);
  const authState = calls.find(entry => entry.pathname === '/v2/plugin/auth/state');
  assert.ok(authState);
  assert.equal(authState.headers['User-Agent'], 'WorkBuddy/5.12.5');
  assert.equal(authState.headers['X-No-Authorization'], 'true');
  assert.equal(authState.headers['X-Custom-Channel-Id'], 'unknown');
  assert.equal(authState.headers['X-Device-Token'], undefined);
  assert.equal(authState.headers['X-Stainless-Package-Version'], undefined);

  calls.length = 0;
  const session = JSON.stringify({
    accessToken: 'fixture-browser', refreshToken: 'fixture-refresh', userId: 'fixture-user',
    domain: 'www.workbuddy.ai', expiresAt: Date.now() + 300000, deviceToken: 'fixture-device-token',
  });
  const refreshed = await call('auth.refresh', {
    call_id: 'fixture', settings: { region: 'intl' },
    credentials: { browser_session_intl: session }, input: { purpose: 'browser_session_intl' },
  });
  assert.equal(JSON.parse(refreshed.credential_update.value).deviceToken, 'fixture-device-token');
  const authRefresh = calls.find(entry => entry.pathname === '/v2/plugin/auth/token/refresh');
  assert.ok(authRefresh);
  assert.equal(authRefresh.headers['X-Auth-Refresh-Source'], 'plugin');
  assert.equal(authRefresh.headers['X-Device-Token'], 'fixture-device-token');
});
test('opt-in account check-in deduplicates concurrent calls, survives restart and rolls over at Beijing midnight',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'wb-checkin-'));
  const previous=process.env.MIXIN_PLUGIN_DATA_DIR;
  process.env.MIXIN_PLUGIN_DATA_DIR=dir;
  t.after(()=>{
    if(previous===undefined) delete process.env.MIXIN_PLUGIN_DATA_DIR;
    else process.env.MIXIN_PLUGIN_DATA_DIR=previous;
    rmSync(dir,{recursive:true,force:true});
  });
  let now=Date.parse('2026-12-21T15:59:59Z');
  t.mock.method(Date,'now',()=>now);
  const paths=[];
  let fail=false,checked=false,active=true;
  t.mock.method(global,'fetch',async (url,init)=>{
    const path=new URL(url).pathname.split('/').pop();
    paths.push(path);
    if(fail && path==='checkin-activity-status') throw Error('fixture-private');
    const data=path==='checkin-activity-status'?{active,today_checked_in:checked}:
      path==='daily-checkin'?{credit:4}:{CreditGroups:[{Kind:'plan_base',CycleTotalCapacity:10,CycleUsedCapacity:2}]};
    return Response.json({code:0,data});
  });
  const {handlers}=await import('../plugins/workbuddy-proxy/index.mjs?checkin');
  const call=createDispatch(handlers);
  await call('plugin.handshake',{api,offered:caps,grants});
  const p={call_id:'fixture',input:{reason:'request'},settings:{region:'cn',user_id:'fixture-person'},credentials:{access_token:'fixture-token'}};
  const prepare='provider.prepare_request',quota='provider.fetch_quota';
  await call(prepare,p);
  p.settings.auto_checkin=true;
  await call(prepare,{...p,credentials:{api_key:'key-only'}});
  await call(prepare,{...p,settings:{...p.settings,enterprise_id:'corp'}});
  await call(prepare,{...p,input:{reason:'auth_rejected'}});
  assert.deepEqual(paths,[]);
  await Promise.all([call(prepare,p),call(prepare,p),call(quota,p)]);
  assert.equal(paths.filter(x=>x==='checkin-activity-status').length,1);
  assert.equal(paths.filter(x=>x==='daily-checkin').length,1);
  const restarted=createDispatch((await import('../plugins/workbuddy-proxy/index.mjs?restart')).handlers);
  await restarted('plugin.handshake',{api,offered:caps,grants});
  paths.length=0;
  await restarted(prepare,p);
  assert.deepEqual(paths,[]);
  now+=2000;
  checked=true;
  await restarted(prepare,p);
  assert.deepEqual(paths,['checkin-activity-status']);
  checked=false;
  p.settings.user_id='second';
  fail=true;
  assert.equal((await call(prepare,p)).headers.Authorization,'Bearer fixture-token');
  assert.equal((await call(quota,p)).windows[0].remaining,8);
  assert.equal(paths.filter(x=>x==='checkin-activity-status').length,2);
  fail=false;
  const manual=await call('action.run',{...p,input:{action_id:'daily_checkin'}});
  assert.equal(manual.ok,true);
  assert.equal(manual.data.checkin.outcome,'claimed');
  assert.equal(paths.filter(x=>x==='daily-checkin').length,1);
  await call(prepare,p);
  assert.equal(paths.filter(x=>x==='daily-checkin').length,1);
  paths.length=0;
  p.settings.user_id='third';
  fail=true;
  await call(prepare,p);
  fail=false;
  now+=5*60*1000;
  await call(quota,p);
  assert.deepEqual(paths,['checkin-activity-status','checkin-activity-status','daily-checkin','get-user-resource-summary']);
  paths.length=0;
  p.settings.user_id='fourth';
  active=false;
  await call(prepare,p);
  now+=6*60*1000;
  await call(prepare,p);
  assert.deepEqual(paths,['checkin-activity-status']);
  active=true;
  await call('action.run',{...p,input:{action_id:'refresh_quota'}});
  assert.deepEqual(paths,['checkin-activity-status','get-user-resource-summary']);
  const override={...p,settings:{...p.settings,base_url_override:'https://custom.invalid/v2'}};
  await call(prepare,override);
  assert.equal(paths.length,2);
});

test('synthetic sign-in and refresh bind host revision to the selected regional key',async()=>{
  const session={userId:'demo',accessToken:'NOT-REAL',expiresAt:Date.now()+360000};
  const methods={'auth.begin':async({mixin})=>{assert.equal(mixin.option('region'),'cn');return {url:'https://www.workbuddy.cn/login',state:'one'}},
    'auth.complete':async({mixin,input})=>{assert.equal(mixin.option('region'),'cn');assert.equal(input.state,'one');return session},
    'auth.refresh':async({mixin})=>{assert.equal(JSON.parse(mixin.credentials.get('browser_session_cn')).userId,'demo');return session}};
  const call=createDispatch(methods);await call('plugin.handshake',{api,offered:caps,grants});
  const p={call_id:'fixture',settings:{region:'cn'},input:{purpose:'browser_session_cn',credential_revision:'host-revision'}};
  const start=await call('auth.begin',p);assert.equal(start.state,'one');
  const result=await call('auth.complete',{...p,input:{...p.input,state:'one'}});
  assert.equal(result.credential_update.expected_revision,'host-revision');assert.equal(result.credential_update.key,'browser_session_cn');
  const renewed=await call('auth.refresh',{...p,credentials:{browser_session_cn:result.credential_update.value}});
  assert.equal(renewed.credential_update.expected_revision,'host-revision');
  await assert.rejects(()=>call('auth.complete',{...p,input:{purpose:'browser_session_intl'}}),/invalid_input/);
});

test('API 1.1 scheduling moves check-in off request and quota paths', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-scheduled-'));
  const previous = process.env.MIXIN_PLUGIN_DATA_DIR;
  process.env.MIXIN_PLUGIN_DATA_DIR = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.MIXIN_PLUGIN_DATA_DIR;
    else process.env.MIXIN_PLUGIN_DATA_DIR = previous;
    rmSync(dir, {recursive: true, force: true});
  });
  const calls = [];
  let rejected = 0;
  let claimStatus = 0;
  let claimCode = 0;
  let invalidCampaign = false;
  t.mock.method(global, 'fetch', async (url, init) => {
    const path = new URL(url).pathname.split('/').pop();
    calls.push({ path, authorization: init.headers.Authorization });
    if (rejected) return new Response('not JSON', { status: rejected });
    if (path==='daily-checkin' && claimStatus) return new Response('',{status:claimStatus});
    if (path==='daily-checkin' && claimCode) return Response.json({code:claimCode,data:{}});
    if (path==='checkin-activity-status' && invalidCampaign) return Response.json({code:0,data:{}});
    const data = path === 'checkin-activity-status' ? { active: true, today_checked_in: false }
      : path === 'daily-checkin' ? { credit: 5 }
        : { CreditGroups: [{ Kind: 'plan_base', CycleTotalCapacity: 10, CycleUsedCapacity: 2 }] };
    return Response.json({ code: 0, data });
  });
  const { handlers } = await import('../plugins/workbuddy-proxy/index.mjs?scheduled');
  const dispatch = createDispatch(handlers);
  const checkin = 'auth.checkin';
  const reply = await dispatch('plugin.handshake', {
    api: {major: 1, minor: 1}, offered: [...caps, checkin + '@1'], grants, host_methods: [],
  });
  assert(reply.implemented_methods.includes(checkin));
  const manual = {
    call_id: 'fixture', provider_id: 'workbuddy', account_ref: 'acct_' + 'a'.repeat(32),
    settings: { region: 'cn', user_id: 'fixture', auto_checkin: true },
    credentials: { access_token: 'SYNTHETIC-MANUAL' }, input: { reason: 'request' },
  };
  await dispatch('ui.render',{...manual,input:{slot:'plugin_detail'}});
  await dispatch('provider.prepare_request', manual);
  await dispatch('provider.fetch_quota', manual);
  await dispatch('action.run', { ...manual, input: { action_id: 'refresh_quota' } });
  assert.deepEqual(calls.map(call => call.path), ['get-user-resource-summary', 'get-user-resource-summary']);
  calls.length = 0;
  const ungranted = createDispatch(handlers);
  await ungranted('plugin.handshake', {api: {major: 1, minor: 1}, offered: caps, grants, host_methods: []});
  await ungranted('provider.prepare_request', manual);
  await ungranted('provider.fetch_quota', manual);
  await ungranted('action.run', { ...manual, input: { action_id: 'refresh_quota' } });
  assert.deepEqual(calls.map(call => call.path), ['get-user-resource-summary', 'get-user-resource-summary']);
  const ungrantedView = await ungranted('ui.render', { ...manual, input: { slot: 'plugin_detail' } });
  assert.match(ungrantedView.blocks[0].items.find(i => i.key === '自动签到').value, /未授予签到权限/);
  await assert.rejects(() => ungranted(checkin, { ...manual, input: { purpose: 'access_token' } }), /permission_denied/);
  calls.length = 0;
  const grantedWithCreds = createDispatch(handlers);
  await grantedWithCreds('plugin.handshake', {
    api: {major: 1, minor: 1},
    offered: [...caps, checkin + '@1'],
    grants: { ...grants, credentials: { [checkin]: ['access_token'] } },
    host_methods: [],
  });
  await grantedWithCreds('provider.prepare_request', manual);
  assert.deepEqual(calls, []);
  const grantedView = await grantedWithCreds('ui.render', { ...manual, input: { slot: 'plugin_detail' } });
  assert.equal(grantedView.blocks[0].items.find(i => i.key === '自动签到').value, '已开启');
  assert.deepEqual(await grantedWithCreds(checkin, { ...manual, input: { purpose: 'access_token', account_ref: manual.account_ref } }), {
    outcome: 'claimed', credit: 5,
  });
  calls.length = 0;
  const scheduled = {...manual,input:{purpose:'access_token',account_ref:manual.account_ref}};
  await assert.rejects(dispatch(checkin,{...scheduled,account_ref:'acct_'+'b'.repeat(32)}),/invalid_input/);
  await assert.rejects(dispatch(checkin,{...scheduled,settings:{...manual.settings,auto_checkin:false}}),/invalid_input/);
  assert.deepEqual(calls,[]);
  assert.deepEqual(await dispatch(checkin, scheduled), {
    outcome: 'claimed', credit: 5,
  });
  assert.deepEqual(calls, [
    { path: 'checkin-activity-status', authorization: 'Bearer SYNTHETIC-MANUAL' },
    { path: 'daily-checkin', authorization: 'Bearer SYNTHETIC-MANUAL' },
  ]);
  const named = { ...manual, credentials: {
    access_token: JSON.stringify({ accessToken: 'SYNTHETIC-NAMED', userId: 'profile-user' }),
  }};
  const prepared = await dispatch('provider.prepare_request', named);
  assert.equal(prepared.headers.Authorization, 'Bearer SYNTHETIC-NAMED');
  assert.equal(prepared.headers['X-User-Id'], 'profile-user');
  const regional = {
    ...manual,
    settings: { region: 'intl', auto_checkin: true },
    credentials: { browser_session_intl: JSON.stringify({ accessToken: 'SYNTHETIC-BROWSER', userId: 'fixture' }) },
    input: { purpose: 'browser_session_intl', account_ref:manual.account_ref },
  };
  rejected = 401;
  assert.deepEqual(await dispatch(checkin, regional), { outcome: 'credential_expired' });
  rejected = 403;
  assert.deepEqual(await dispatch(checkin, regional), { outcome: 'action_required' });
  assert.equal(readdirSync(dir).some(file => file.endsWith('.lock')), false);
  assert.deepEqual(calls.slice(-2).map(event => event.path), ['checkin-activity-status','checkin-activity-status']);
  await assert.rejects(() => dispatch(checkin, { ...regional, input: { purpose: 'browser_session_cn' } }), /invalid_input/);
  assert.equal(calls.at(-1).authorization, 'Bearer SYNTHETIC-BROWSER');
  rejected=0;
  claimStatus=401;
  assert.deepEqual(await dispatch(checkin,regional),{outcome:'action_required'});
  claimStatus=0;
  for(const [code,outcome] of [[1001,'done'],[1002,'ineligible'],[1003,'inactive'],[10001,'failed']]) {
    claimCode=code;
    assert.deepEqual(await dispatch(checkin,regional),{outcome});
  }
  invalidCampaign=true;
  const before=calls.length;
  assert.deepEqual(await dispatch(checkin,regional),{outcome:'failed'});
  assert.deepEqual(calls.slice(before).map(call=>call.path),['checkin-activity-status']);
  assert.equal(readdirSync(dir).some(file => file.endsWith('.lock')), false);
});

test('successful RPC envelopes never forward upstream diagnostics to quota or action views',async()=>{
  const row={quota_id:'b',label:'Plan',unit:'credits',used:2,error:'SYNTHETIC-DIAGNOSTIC'};
  const dispatch=createDispatch({'provider.fetch_quota':async()=>({windows:[row]}),
    'action.run':async()=>({ok:false,message:row.error,data:{windows:[row]},view:{title:row.error}})});
  await dispatch('plugin.handshake',{api,offered:caps,grants});
  for(const method of ['provider.fetch_quota','action.run']) {
    const result=await dispatch(method,{call_id:'fixture',input:{action_id:'refresh_quota'}});
    assert(!JSON.stringify(result).includes(row.error));assert(JSON.stringify(result).includes('credits'));
  }
});

test('API 1.1 ignores legacy use_desktop_auth and never reads the local user directory',async()=>{
  const home=mkdtempSync(join(tmpdir(),'workbuddy-home-'));
  const previousHome=process.env.HOME;
  const dir=join(home,'Library','Application Support','CodeBuddyExtension','Data','Public','auth');
  mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'workbuddy-desktop.info'),JSON.stringify({accessToken:'desktop-secret-token',uid:'desktop-user'}));
  process.env.HOME=home;
  try{
    const call=createDispatch();
    await call('plugin.handshake',{api:{major:1,minor:1},offered:[...caps,'host.log@1','host.credentials.status@1'],grants,host_methods:[]});
    await assert.rejects(
      ()=>call('provider.prepare_request',{call_id:'fixture',settings:{region:'cn',use_desktop_auth:true},input:{reason:'request'}}),
      (err)=>!String(err.message).includes('desktop-secret-token')&&/signed out/.test(err.message));
  }finally{
    if(previousHome===undefined) delete process.env.HOME; else process.env.HOME=previousHome;
    rmSync(home,{recursive:true,force:true});
  }
});
