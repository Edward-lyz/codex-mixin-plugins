// node --test scripts/test_model_fingerprint.mjs ; optional MIXIN_TEST_HOST and MIXIN_TEST_OLD_NODE.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const tmp = mkdtempSync(join(tmpdir(), 'mixin fingerprint '));
const directory = join(tmp, 'package'); mkdirSync(directory);
const market = JSON.parse(readFileSync(join(root,'market.json'))).plugins.find(x => x.id === 'model-fingerprint');
const artifact = join(root, 'dist', new URL(market.download_url).pathname.split('/').pop());
assert.equal(createHash('sha256').update(readFileSync(artifact)).digest('hex'), market.sha256);
execFileSync('tar', ['-xzf', artifact, '-C', directory]);
const stableDirectory = join(tmp, 'stable-package'); mkdirSync(stableDirectory);
const stableArtifact = join(root, 'dist', new URL(market.negotiated.download_url).pathname.split('/').pop());
assert.equal(createHash('sha256').update(readFileSync(stableArtifact)).digest('hex'), market.negotiated.sha256);
execFileSync('tar', ['-xzf', stableArtifact, '-C', stableDirectory]);
const read = p => JSON.parse(readFileSync(p));
const id = 'model-fingerprint', model = 'claude-haiku-4.5';
const { replies } = read(join(root, 'scripts/fixtures/dubias-probe.json'));
const blocked = join(tmp, 'network-attempt'), preload = join(tmp, 'offline.cjs');
writeFileSync(preload, `const deny = () => { require('node:fs').writeFileSync(${JSON.stringify(blocked)}, 'blocked'); throw Error('Test forbids network'); }; globalThis.fetch = deny; require('node:net').Socket.prototype.connect = deny;`);
after(() => {
  try { assert.equal(existsSync(blocked), false, 'sidecar attempted to access the network'); }
  finally { rmSync(tmp, { recursive: true, force: true }); }
});

function sidecar(t, binary = process.execPath, plugin = directory, stable = false) {
  const home = mkdtempSync(join(tmp, 'ledger-'));
  const proc = spawn(binary, ['--require', preload, join(plugin,'index.mjs')], {
    env: { HOME: home, MIXIN_PLUGIN_DATA_DIR: home }, stdio: ['pipe','pipe','inherit'],
  });
  t.after(() => proc.kill());
  const rl = createInterface({input: proc.stdout})[Symbol.asyncIterator]();
  let id = 0;
  async function raw(method, payload, settings={}) {
    const params = method === 'plugin.handshake' ? payload : stable ? {input:payload,settings} : {payload,settings};
    proc.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n');
    const {value} = await rl.next(); assert.ok(value, 'sidecar exited unexpectedly');
    const message=JSON.parse(value); assert.equal(message.id,id); return message;
  }
  async function rpc(...args) {const message=await raw(...args); assert.ifError(message.error); return message.result;}
  return {home,raw,rpc};
}
function observations(challenges, texts=replies) {
  return challenges.map(({id},i) => ({challenge_id:id,ok:true,output_text:texts[i],finish_reason:'stop',reported_model:model,
    reasoning_text:'not-a-scoring-input'}));
}
const payload = (obs, target=model) => ({provider_id:'fixture',model_id:target,observations:obs});
const analyze = async (s,obs,target) => {
  const r = await s.rpc('probe.analyze',payload(obs,target));
  assert.deepEqual(r.health_updates,[]); return r.data;
};

test('shipped RPC: three distinct SDK prompts, frozen reference parity, no active health updates', async t => {
  const s=sidecar(t), {challenges}=await s.rpc('probe.plan',{model_id:model,provider_id:'fixture'});
  const counts=challenges.map(c=>Number(c.id.split(':')[1]));
  assert.equal(challenges.length,3); assert.equal(new Set(counts).size,3);
  for (const [i,c] of challenges.entries()) {
    assert.ok(counts[i]>=292 && counts[i]<=332 && c.prompt.includes(String(counts[i])));
    assert.equal(c.max_tokens,4096);
  }
  const legacy={provider_id:'past',model_id:'old',method:'ModelTrace v6',status:'match',attributed_model:'old'};
  writeFileSync(join(s.home,'fingerprint-db.json'),JSON.stringify({baselines:{},evidence:[legacy]}));
  const obs=observations(challenges);
  const a=await analyze(s,obs); assert.equal(a.status,'ranked'); assert.equal(a.decision,'scored');
  assert.equal(a.target_rank,1); assert.equal(a.top_candidate,model); assert.equal(a.probability_scope,'reference-closed-set');
  // Each fixture is shorter than any generated challenge but above the SDK's 55% cutoff. This is the
  // golden ranking from the unmodified npm distribution with expected counts [300,311,296].
  assert.deepEqual(a.candidates.map(x=>x.model),[model,'seed-2.1-turbo','deepseek-v4-flash']);
  assert.ok(Math.abs(a.probability-0.9999999990824531)<1e-12);
  assert.equal(a.attributed_model,null); assert.equal(a.unknown_probability,null);
  const other=await analyze(s,obs,'grok-4.5'); assert.equal(other.status,'ranked'); assert.ok(other.target_rank>1);
  const absent=await analyze(s,obs,'grok-4.5-private-alias'); assert.equal(absent.status,'inconclusive');
  assert.equal(absent.reject_reason,'target_not_in_reference'); assert.equal(absent.target_rank,null);
  const exported=await s.rpc('action.run',{action_id:'export_evidence'});
  assert.deepEqual(exported.data.evidence.at(-1),legacy);
  const table=exported.view.blocks.find(b=>b.type==='table');
  assert.deepEqual(table.rows.map(row=>row.at(-1)),['Dubias','Dubias','Dubias','ModelTrace v6']);
  const disk=readFileSync(join(s.home,'fingerprint-db.json'),'utf8');
  assert.ok(!disk.includes('not-a-scoring-input') && !disk.includes(replies[0].slice(25,70)));
});

test('partial, invalid, not-model, duplicate/stale, failed, truncated and reasoning-only are inconclusive', async t=>{
  const s=sidecar(t), {challenges}=await s.rpc('probe.plan',{});
  const obs=observations(challenges), sorted=Array.from({length:320},(_,i)=>i+1).join(', ');
  for (const [sample,decision] of [
    [obs.slice(0,2),'partial'],[[],'unscorable'],[{},'unscorable'],[[...obs,obs[0]],'unscorable'],[observations(challenges,['bad','bad','bad']),'unscorable'],
    [observations(challenges,[sorted,sorted,sorted]),'not_model'],
    [[obs[0],obs[0],obs[1]],'unscorable'],[[{...obs[0],challenge_id:'300:old'}],'unscorable'],
    [[{...obs[0],ok:false},...obs.slice(1)],'partial'],
    ...['length','max_tokens','incomplete','SAFETY','content_filter','custom'].map(f=>[[{...obs[0],finish_reason:f},...obs.slice(1)],'partial']),
    [obs.map(x=>({...x,reasoning_text:x.output_text,output_text:''})),'unscorable'],
  ]) {
    const r=await analyze(s,sample); assert.equal(r.status,'inconclusive'); assert.equal(r.decision,decision);
    assert.equal(r.probability,null); assert.equal(r.top_candidate,null);
  }
});

test('mixed-version ledger, passive behavior, export/reset and cold UI do not require the SDK', async t=>{
  const p=join(tmp,'without-sdk'); mkdirSync(p);
  for(const f of ['index.mjs','dubias.mjs']) writeFileSync(join(p,f),readFileSync(join(directory,f)));
  const s=sidecar(t,process.execPath,p);
  const old={method:'ModelTrace v6',status:'match',attributed_model:'legacy',probability:0.9,model_id:'old',provider_id:'before',usable_responses:3};
  writeFileSync(join(s.home,'fingerprint-db.json'),JSON.stringify({evidence:[old],baselines:{}}));
  const view=await s.rpc('ui.render',{}); assert.ok(JSON.stringify(view).includes('ModelTrace v6'));
  assert.equal(view.blocks[0].cards[2].value,'0');
  const failed=await s.raw('probe.plan',{}); assert.match(failed.error.message,/Reinstall/);
  const turn={provider_id:'fixture',upstream_model_id:'gpt-5',reported_model:'claude-opus',output_tokens:10,reasoning_tokens:0,total_ms:20};
  const event=await s.rpc('observer.on_turn_finished',{turn}); assert.equal(event.health_updates[0].status,'suspected_substitution');
  assert.deepEqual((await s.rpc('observer.on_turn_finished',{turn},{strict_model_match:false})).health_updates,[]);
  assert.deepEqual((await s.rpc('action.run',{action_id:'export_evidence'})).data.evidence,[old]);
  await s.rpc('action.run',{action_id:'reset_baselines'});
  assert.deepEqual((await s.rpc('action.run',{action_id:'export_evidence'})).data,{baselines:{},evidence:[]});
});

test('actual Node 18: active plan stops before dispatch, passive UI and history still work',
  {skip:!process.env.MIXIN_TEST_OLD_NODE},async t=>{
    const binary=process.env.MIXIN_TEST_OLD_NODE;
    assert.ok(parseInt(execFileSync(binary,['-p','process.versions.node'],{encoding:'utf8'}),10)<22);
    const s=sidecar(t,binary); assert.match((await s.raw('probe.plan',{})).error.message,/CODEX_MIXIN_NODE/);
    assert.equal((await s.rpc('ui.render',{})).plugin_id,id);
    assert.deepEqual((await s.rpc('action.run',{action_id:'export_evidence'})).data.evidence,[]);
});

test('negotiated package preserves a byte-exact ledger, returns scoped evidence, and never opens the network', async t => {
  const s=sidecar(t,process.execPath,stableDirectory,true);
  const manifest=read(join(stableDirectory,'mixin-plugin.json'));
  const api={major:1,minor:0};
  assert.deepEqual(await s.rpc('plugin.handshake',{api,offered:[...manifest.requires,'auth.browser@1']}),{api,accepted:manifest.requires});
  assert.equal(existsSync(join(stableDirectory,'gateway.mjs')),false);
  const legacy={provider_id:'past',model_id:'old',method:'ModelTrace v6',status:'match'};
  const original=JSON.stringify({baselines:{},evidence:[legacy],future:{preserve:true}},null,2)+'\n';
  const ledger=join(s.home,'fingerprint-db.json'), backup=join(s.home,'fingerprint-db.before-stable-api-1.0.json');
  writeFileSync(ledger,original);
  const target={provider_id:'fixture',model_id:model}, budget={used:1,limit:30};
  const {challenges}=await s.rpc('probe.plan',{target,budget});
  assert.equal(challenges.length,3);
  const probe=await s.rpc('probe.analyze',{target,budget,observations:observations(challenges)});
  assert.equal(probe.data.top_candidate,model); assert.equal(probe.data.status,'ranked');
  assert.equal(probe.data.target_rank,1); assert.equal(probe.health_suggestion,undefined);
  assert.equal(readFileSync(backup,'utf8'),original);
  assert.equal(read(ledger).future.preserve,true);
  const event=await s.rpc('extension.attempt',{id:'fingerprint-attempt',fields:{
    'target.provider_id':'fixture','target.model_id':'gpt-5',reported_model:'claude-opus',
    'usage.output_tokens':10,'usage.reasoning_tokens':0,'timings.total_ms':20,'outcome.error':1,
  }});
  assert.deepEqual(event.health_suggestion,{status:'suspected_substitution',confidence:0.92,ttl_secs:1800,signals:['reported_model_mismatch']});
  assert.equal(read(ledger).baselines['fixture/gpt-5'].errors,1);
  const scoped=await s.rpc('action.run',{action_id:'export_target_evidence',target});
  assert.deepEqual(scoped.data,{baselines:{},evidence:[probe.data]});
  const row=await s.rpc('ui.render',{slot:'model_row',target});
  assert.ok(!JSON.stringify(row).includes('ModelTrace'));
  const all=await s.rpc('action.run',{action_id:'export_evidence'});
  assert.deepEqual(all.data.evidence,[probe.data,legacy]);
  await s.rpc('action.run',{action_id:'reset_baselines'});
  assert.deepEqual(read(ledger).evidence,[]);
  assert.equal(readFileSync(backup,'utf8'),original);
  writeFileSync(ledger,'{');
  assert.match((await s.raw('action.run',{action_id:'reset_baselines'})).error.message,/JSON/);
  assert.equal(readFileSync(ledger,'utf8'),'{');
});

test('reported model changes stay scoped to one target and only explicit fragments flag same-family variants',async t=>{
  const s=sidecar(t,process.execPath,stableDirectory,true);
  const manifest=read(join(stableDirectory,'mixin-plugin.json'));
  await s.rpc('plugin.handshake',{api:{major:1,minor:0},offered:manifest.requires});
  const settings={reported_model_rules:'oneapi/opus-5.5=channel-b,other/opus-5.5='};
  const fields={'target.provider_id':'oneapi','target.model_id':'opus-5.5'};
  const attempt={id:'fingerprint-attempt',fields};
  for(const reported of ['opus-channel-a',null,'opus-channel-a','opus-CHANNEL-B','opus-channel-a']){
    fields.reported_model=reported;
    const result=await s.rpc('extension.attempt',attempt,settings);
    if(reported==='opus-CHANNEL-B') assert.deepEqual(result.health_suggestion?.signals,['reported_model_rule']);
    else assert.equal(result.health_suggestion,undefined);
  }
  fields.reported_model='opus-channel-b';
  fields['target.provider_id']='other';
  assert.deepEqual(await s.rpc('extension.attempt',attempt,settings),{});
  const {data}=await s.rpc('action.run',{action_id:'export_evidence'});
  const b=data.baselines['oneapi/opus-5.5'];
  assert.equal(b.reported_model_changes,2);
  assert.equal(b.previous_reported_model,'opus-CHANNEL-B');
  assert.equal(b.last_reported_model,'opus-channel-a');
  const view=await s.rpc('ui.render',{slot:'plugin_detail'});
  assert.ok(JSON.stringify(view).includes('opus-CHANNEL-B'));
});

test('real Mixin CLI: both packaged entrypoints -> selected loopback provider -> ranked evidence, no health effects',
  {skip:!process.env.MIXIN_TEST_HOST}, async t=>{
    const home=mkdtempSync(join(tmp,'host-')), requests=[];
    const server=createServer(async(req,res)=>{
      let text=''; for await(const part of req) text+=part;
      if(req.method==='GET'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({data:[{id:model}]}));return;}
      const b=JSON.parse(text),i=requests.length;
      requests.push({path:req.url,b,auth:req.headers.authorization});
      const answer=replies[i%3];
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({model,status:'completed',output:[{type:'message',content:[{type:'output_text',text:answer}]}],
        choices:[{message:{content:answer},finish_reason:'stop'}]}));
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve)); t.after(()=>server.close());
    const base='http://127.0.0.1:'+server.address().port+'/v1',bin=resolve(process.env.MIXIN_TEST_HOST);
    const env={PATH:process.env.PATH, HOME:home,XDG_CONFIG_HOME:home,XDG_DATA_HOME:home,XDG_STATE_HOME:home,XDG_CACHE_HOME:home,
      CODEX_HOME:join(home,'codex'),CODEX_GATEWAY_CONFIG:join(home,'config.json'),CODEX_MIXIN_NODE:process.execPath,
      HTTP_PROXY:'http://127.0.0.1:9',HTTPS_PROXY:'http://127.0.0.1:9',NO_PROXY:'127.0.0.1,localhost'};
    async function cli(...args){return (await run(bin,['--no-tui',...args],{env,timeout:30000})).stdout;}
    await cli('provider','add','--preset','custom','--id','fixture','--key','public-test-placeholder','--base-url',base,'--model',model);
    const source=join(home,'source');
    cpSync(directory,source,{recursive:true});
    await cli('plugin','install',source,'--json'); await cli('plugin','enable',id);
    const probe=()=>cli('plugin','probe','--id',id,'--provider','fixture','--model',model,'--json');
    const result=JSON.parse(await probe());
    assert.equal(requests.length,3); assert.ok(requests.every(x=>x.b.model===model && x.auth==='Bearer public-test-placeholder'));
    assert.equal(result.data.top_candidate,model); assert.equal(result.data.status,'ranked'); assert.deepEqual(result.health_updates??[],[]);
    assert.deepEqual(JSON.parse(await cli('plugin','health','--json')),[]);
    rmSync(source,{recursive:true});
    cpSync(stableDirectory,source,{recursive:true});
    const plan=JSON.parse(await cli('plugin','plan','--update',id,'--json'));
    await cli('plugin','update',id,`--approve-plan=${plan.plan_digest}`,
      ...plan.requires.map(cap=>`--grant=${cap}`), ...plan.added.map(scope=>`--grant-scope=${scope.scope_id}`),'--json');
    assert.equal(JSON.parse(await cli('plugin','status','--json')).plugins.find(p=>p.id===id).version,market.negotiated.version);
    const upgraded=JSON.parse(await probe());
    assert.equal(upgraded.data.top_candidate,model); assert.equal(upgraded.data.status,'ranked');
    assert.equal(requests.length,6);
    assert.ok(requests.every(x=>x.b.model===model && x.auth==='Bearer public-test-placeholder'));
    assert.deepEqual(JSON.parse(await cli('plugin','health','--json')),[]);
    const exported=JSON.parse(await cli('plugin','action',`--id=${id}`,'--action=export_target_evidence',
      `--params-json=${JSON.stringify({target:{provider_id:'fixture',model_id:model}})}`,'--json'));
    assert.equal(exported.data.evidence.length,2, 'previous probe remained usable after migration');
    await assert.rejects(cli('plugin','action',`--id=${id}`,'--action=reset_baselines','--json'),/confirm/i);
    if(process.env.MIXIN_TEST_OLD_NODE){
      env.CODEX_MIXIN_NODE=resolve(process.env.MIXIN_TEST_OLD_NODE);
      // Negotiated RPC errors carry a safe code. Guidance lives in the view.
      await assert.rejects(probe(),/runtime_unavailable/);
      assert.equal(requests.length,6);
      const view=await cli('plugin','view',id,'--slot','plugin_detail','--json');
      assert.match(view,/Node\.js 22/);
      assert.match(view,/CODEX_MIXIN_NODE/);
      assert.doesNotMatch(view,/Ready to Probe/);
    }
  });
