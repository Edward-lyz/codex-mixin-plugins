// All responses and credentials are fixtures; fetch never reaches any network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
