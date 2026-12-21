// All responses and credentials are fixtures; fetch never reaches any network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDispatch } from '../plugins/workbuddy-proxy/negotiated.mjs';
import { authorizedFetch } from '../plugins/workbuddy-proxy/network.mjs';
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
  await assert.rejects(() => ungranted(checkin, { ...manual, input: { purpose: 'access_token' } }), /permission_denied/);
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
