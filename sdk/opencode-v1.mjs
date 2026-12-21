// Opt-in bridge for trusted local OpenCode-v1 JavaScript factories.
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createPlugin, serve, MixinError } from './mixin-sdk.mjs';

const idPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const dict = (v) => v && typeof v === 'object' && !Array.isArray(v);
const unavailable = (feature) => new MixinError('unavailable', 'Unsupported adapter feature: ' + feature);
const time = (v) => typeof v === 'string' ? Date.parse(v) || undefined : Number.isSafeInteger(v) ? v : undefined;

export async function loadEntrypoint(entry, exportName = 'default') {
  if (typeof entry !== 'string' && !(entry instanceof URL)) throw new TypeError('explicit local entry required');
  const file = await realpath(entry instanceof URL || entry.startsWith('file:') ? fileURLToPath(entry) : resolve(entry));
  if (!/\.(mjs|cjs|js)$/.test(file)) throw new TypeError('entry must be a local .mjs, .cjs, or .js file');
  const module = await import(pathToFileURL(file).href);
  const selected = module[exportName] ?? module.default?.[exportName];
  const factory = typeof selected === 'function' ? selected : selected?.server;
  if (typeof factory !== 'function') throw new TypeError('entry does not export the chosen factory');
  return { factory, directory:dirname(file) };
}

function http(raw) {
  const url = new URL(raw);
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.hash) throw new TypeError('invalid HTTP(S) URL');
  return url;
}

function modelsOf(models) {
  function rate(value) {
    if (value == null || value === '') return undefined;
    const number = Number(String(value).replace(/^x/i, ''));
    return Number.isFinite(number) && number >= 0 ? number : undefined;
  }
  return Object.entries(models).slice(0,1000).map(([key, m]) => {
    const inputs=m.modalities?.input ?? m.input;
    const outputs=m.modalities?.output ?? m.output;
    return {
      id:m.id ?? key,display_name:m.name,context_window:m.limit?.context ?? m.contextWindow,
      input_limit:m.limit?.input,max_context:m.maxContext,
      max_output_tokens:m.limit?.output ?? m.maxTokens,supports_thinking:m.capabilities?.reasoning ?? m.reasoning,
      supports_image:m.capabilities?.input?.image ?? inputs?.includes?.('image'),
      supports_function_tools:m.capabilities?.toolcall ?? m.tool_call,
      supports_web_search:m.searchTool ?? m.searches,temperature:m.temperature ?? m.capabilities?.temperature,
      inputs:Array.isArray(inputs)?inputs:[],outputs:Array.isArray(outputs)?outputs:[],
      variants:Array.isArray(m.variants)?m.variants:Object.keys(m.variants??{}),
      service_tiers:m.serviceTiers ?? (m.fast?['priority']:[]), released:m.released,
      free:m.free, rate:rate(m.rate),rate_was:rate(m.rateWas),price_type:m.price_type,
      cost:Object.fromEntries(Object.entries(m.cost??{}).filter(([,v])=>Number.isFinite(v)&&v>=0)),
    };
  });
}

function authValue(mixin, slot) {
  const value = slot && mixin.credentials.get(slot);
  if (typeof value !== 'string' || !value) return undefined;
  return value.trimStart().startsWith('{') ? JSON.parse(value) : {type:'api',key:value};
}

function credentialUpdate(result, input, slot) {
  if (!slot || slot !== input.purpose || !Object.hasOwn(input,'credential_revision')) throw new MixinError('permission_denied','credential slot is not selected');
  if (!dict(result) || ['failed','failure'].includes(result.type)) throw new MixinError('permission_denied','vendor authorization failed');
  const {type,provider:_provider,...fields} = result;
  const value = typeof fields.key === 'string' ? fields.key : JSON.stringify({type:type==='success' ? 'oauth' : type ?? 'oauth',...fields});
  return {credential_update:{key:slot,expected_revision:input.credential_revision,value,expires_at_ms:time(fields.expires)}};
}

function toolResult(result) {
  if (Array.isArray(result?.content)) return {content:result.content,isError:result.isError === true};
  return {content:[{type:'text',text:typeof result==='string' ? result : result?.output ?? JSON.stringify(result ?? null)}]};
}

export function compatFromHooks(hooks, options, execute, extra = []) {
  const { provider, credential, capabilities, upstreamOrigins = [], loginMethods = {} } = options;
  if (!idPattern.test(provider || '') || !Array.isArray(capabilities)) throw new TypeError('explicit provider and capabilities required');
  if (hooks.provider?.id && hooks.provider.id!==provider || hooks.auth?.provider && hooks.auth.provider!==provider) throw new TypeError('provider does not match the extension');
  const allow = new Set(upstreamOrigins.map((origin) => {
    const u=http(origin); if (u.pathname!=='/' || u.search) throw new TypeError('expected upstream origin'); return u.origin;
  }));
  const checked = (raw) => {
    const url=http(raw);
    if (!allow.has(url.origin)) throw new MixinError('permission_denied','upstream origin is outside the adapter allowlist');
    return url;
  };
  const auth = hooks.auth || {};
  let granted = new Set();
  const handlers = {};
  const register=(method,cap,fn)=>{if(capabilities.includes(cap)) handlers[method]=fn;};
  const withProvider = (fn) => async (r) => execute(r,async () => {
    const config=structuredClone(options.config || {});
    config.provider ??= {};
    if (hooks.config) await hooks.config(config);
    const info={id:provider,models:{},...config.provider[provider]};
    return fn(r,info,async()=>authValue(r.mixin,credential));
  });
  const load=async (getAuth,info)=>(await auth.loader?.(getAuth,info)) ?? {};
  async function headers(loaded,getAuth,r,info) {
    const headers=new Headers(loaded.headers);
    const auth=await getAuth();
    const key=loaded.apiKey ?? (auth?.type==='api' ? auth.key : auth?.access);
    if (typeof key==='string' && key && !headers.has('authorization') && !headers.has('x-api-key')) {
      headers.set('authorization','Bearer '+key);
    }
    const ctx = r.input.context ?? {};
    for (const [key,value] of Object.entries(ctx.headers ?? {})) {
      if (key.startsWith('x-mixin-')) headers.set(key,value);
    }
    if (typeof hooks['chat.headers'] === 'function') {
      const sessionID = ctx.session ?? '';
      const modelID = r.input.model_id;
      const out = {headers:{}};
      await hooks['chat.headers']({
        sessionID, agent:'build',
        caller:{name:ctx.caller ?? '',agent:ctx.agent ?? '',via:[]},
        provider:{source:'custom',info,options:loaded},
        model:info.models?.[modelID] ?? {id:modelID,providerID:provider},
        message:{id:'',sessionID,role:'user',agent:'build',time:{created:Date.now()},model:{providerID:provider,modelID}},
      },out);
      for(const [key,value] of Object.entries(out.headers))headers.set(key,String(value));
    }
    return headers;
  }
  register('provider.list_models','provider.http@1',withProvider(async (r,info,getAuth) => ({
    models:modelsOf(typeof hooks.provider?.models==='function'
      ? await hooks.provider.models(structuredClone(info),{auth:await getAuth(),signal:r.signal})
      : hooks.provider?.models ?? info.models),
  })));
  register('provider.prepare_request','provider.http@1',withProvider(async (r,info,getAuth) => {
    const opts=await load(getAuth,info);
    if (typeof opts.fetch==='function') {
      if (!granted.has('provider.fetch@1')) throw unavailable('custom fetch without provider.fetch grant');
      return {headers:{},cache_ttl_secs:0};
    }
    const target=checked(r.input.default_url);
    if (opts.baseURL) {
      const base=checked(opts.baseURL);
      base.pathname=target.pathname;
      base.search=target.search;
      return {url:base.href,
        headers:Object.fromEntries(await headers(opts,getAuth,r,info)),cache_ttl_secs:0};
    }
    return {url:target.href,headers:Object.fromEntries(await headers(opts,getAuth,r,info)),cache_ttl_secs:0};
  }));
  register('provider.fetch','provider.fetch@1',withProvider(async (r,info,getAuth) => {
    const opts=await load(getAuth,info);
    const target=checked(r.input.url);
    if(opts.baseURL) {
      const base=checked(opts.baseURL);
      target.protocol=base.protocol;
      target.host=base.host;
    }
    const hdrs=await headers(opts,getAuth,r,info);
    hdrs.set('content-type','application/json');
    return (opts.fetch ?? globalThis.fetch)(target.href,{method:'POST',body:JSON.stringify(r.input.body),headers:hdrs,signal:r.signal,redirect:'error'});
  }));
  if (auth.refresh) register('auth.refresh','auth.refresh@1',withProvider(async (r,info,getAuth)=>
    credentialUpdate(await auth.refresh(await getAuth(),info),r.input,credential)));

  if (auth.usage) {
    const card=withProvider(async (r,info,getAuth)=>(await auth.usage(getAuth,info,{signal:r.signal})) ?? {});
    const actions=(v)=>(v.actions || []).slice(0,4).filter(a=>idPattern.test(a.id) && typeof a.label==='string')
      .map(({id,label,confirm})=>({id,label,...(typeof confirm==='string' && confirm.trim()?{confirm}: {})}));
    register('provider.fetch_quota','provider.http@1',async (r)=>({windows:((await card(r)).windows || []).slice(0,24).map((w,i)=>{
      // The legacy quota RPC uses seconds for reset_at. Magpie reports
      // timestamps in milliseconds or ISO and distinguishes unknown from 0%.
      const reset=time(w.resetsAt);
      const balance=Number.isFinite(w.balance) ? w.balance : undefined;
      const used=w.amount ?? w.used;
      const limit=w.limit ?? (Number.isFinite(w.used) && w.amount==null ? 100 : undefined);
      return {
        quota_id:'window-'+i,label:w.name ?? 'Usage',used,limit,
        remaining:balance ?? (Number.isFinite(used) && Number.isFinite(limit) ? Math.max(0,limit-used) : undefined),
        unit:w.unit ?? (limit===100 ? 'percent' : undefined),
        reset_at:reset===undefined ? undefined : Math.floor(reset/1000),window_seconds:w.span,
        kind:balance===undefined ? undefined : 'balance', balance,credits:w.credits,free:w.free,
        marker:w.marker,outlasts:w.outlasts,runs_out_at:time(w.runsOutAt),runs_out:w.runsOut,
      };
    })}));
    register('ui.render','ui.view@1',async r=>{
      const {plan,windows}=await card(r);
      return {title:provider,blocks:[{type:'text',body:[plan,...(windows||[]).map(w=>w.name)].filter(x=>typeof x==='string').join('\n')}]};
    });
    if (auth.action) {
      register('auth.actions','auth.actions@1',async r=>({actions:actions(await card(r))}));
      register('auth.action','auth.actions@1',withProvider(async (r,info,getAuth)=>{
        const id=r.input.action_id ?? r.input.id;
        if (!actions(await auth.usage(getAuth,info,{signal:r.signal})).some(item=>item.id===id)) throw new MixinError('permission_denied','unknown card action');
        const result=await auth.action(getAuth,info,{id,signal:r.signal});
        return {ok:result?.ok!==false,message:typeof result?.message==='string' ? result.message.slice(0,300) : ''};
      }));
    }
  }
  if (auth.checkin) register('auth.checkin','auth.checkin@1',withProvider(async (_r,info,getAuth)=>{
    const result=await auth.checkin(getAuth,info);
    const outcome=result?.signIn==='expired' ? 'credential_expired' : result?.outcome;
    return {outcome:['claimed','done','ineligible','inactive','captcha','action_required','failed','credential_expired'].includes(outcome) ? outcome : 'failed',
      credit:result?.credit,streak:result?.streak,until_ms:time(result?.until)};
  }));
  if (auth.calls) register('auth.calls','auth.calls@1',withProvider(async (r,info,getAuth)=>{
    const since=r.input.since_ms ?? 0;
    const limit=r.input.limit ?? 100;
    const result=await auth.calls(getAuth,info,{since,own:false,signal:r.signal});
    // The Mixin caller chooses a page size and receives external calls
    // only. The host rejects oversized pages and hashes each vendor id.
    const tokens=value=>Number.isSafeInteger(value) && value>=0 ? value : 0;
    return {calls:(result?.calls||[]).filter(row=>row && !row.own && row.rid && time(row.t)>=since)
      .slice(0,limit).map(row=>({id:row.rid,at_ms:time(row.t),model:row.model,
        input_tokens:tokens(row.in),output_tokens:tokens(row.out),cached_tokens:tokens(row.cache_read)}))};
  }));

  if (capabilities.includes('auth.interactive@1')) {
    const sessions=new Map();
    const flow=(r)=>{
      const method=Object.hasOwn(loginMethods,r.input.method) ? auth.methods?.[loginMethods[r.input.method]] : undefined;
      if (!method || r.input.purpose!==credential) throw new MixinError('permission_denied','unknown login method or credential slot');
      return method;
    };
    handlers['auth.prompt']=async r=>execute(r,async ()=>{
      const method=flow(r), inputs=r.input.inputs || {};
      const p=typeof method.ask==='function' ? await method.ask(inputs) : (method.prompts||[]).find(p=>{
        if(Object.hasOwn(inputs,p.key))return false;
        if(p.when && (!Object.hasOwn(inputs,p.when.key) ||
             (inputs[p.when.key]===p.when.value)!==(p.when.op==='eq')))return false;
        return typeof p.condition!=='function'||p.condition(inputs);
      });
      if (!p) return {prompt:!method.authorize && method.type==='api' && !Object.hasOwn(inputs,'api_key') ?
        {key:'api_key',type:'password',message:method.label || 'API key'} : null};
      if (!['text','password','select'].includes(p.type)) throw unavailable('auth prompt type');
      return {prompt:{key:p.key,type:p.type,message:p.message,options:p.options}};
    });
    handlers['auth.validate']=async r=>execute(r,async ()=>{
      const method=flow(r);
      const p=(method.prompts||[]).find(p=>p.key===r.input.key);
      return {valid:typeof r.input.value==='string' && (p?.validate ? await p.validate(r.input.value)==null : Boolean(p || method.ask || r.input.key==='api_key'))};
    });
    handlers['auth.authorize']=async r=>execute(r,async ()=>{
      const m=flow(r);
      for (const [key,s] of sessions) if (s.expires<=Date.now()) sessions.delete(key);
      if (sessions.size>=16) throw new MixinError('rate_limited','too many pending sign-ins');
      const detail=m.authorize ? await m.authorize(r.input.inputs||{}) : {type:'success',key:r.input.inputs?.api_key};
      if (!dict(detail)) throw new TypeError('invalid vendor authorization');
      const url=detail.url ? http(detail.url).href : undefined;
      if (url && (typeof detail.callback!=='function' || !['auto','code'].includes(detail.method))) throw unavailable('authorization flow');
      const session=randomUUID(), expires=Date.now()+300000;
      sessions.set(session,{detail,expires,attempt:r.input.attempt_id,slot:r.input.purpose});
      return {session,expires_at_ms:expires,flow:url ? detail.method : 'direct',authorization_url:url};
    });
    handlers['auth.callback']=async r=>execute(r,async ()=>{
      const state=sessions.get(r.input.session);
      if (!state || state.expires<=Date.now() || state.attempt!==r.input.attempt_id || state.slot!==r.input.purpose) throw new MixinError('permission_denied','unknown authorization session');
      sessions.delete(r.input.session);
      const result=state.detail.callback ? await state.detail.callback(r.input.code) : state.detail;
      return credentialUpdate(result,r.input,credential);
    });
    handlers['auth.cancel_authorization']=({input})=>{
      for (const [id,state] of sessions) if (state.attempt===input.attempt_id && state.slot===input.purpose) sessions.delete(id);
      return {};
    };
  }

  const tools=new Map(Object.entries(hooks.tool||{}).map(([name,def])=>{
    if (!idPattern.test(name) || typeof def?.execute!=='function') throw new TypeError('invalid tool registration');
    const inputSchema=def.inputSchema ?? (Object.keys(def.args||{}).length ? undefined : {type:'object',properties:{},additionalProperties:false});
    if (!dict(inputSchema) || inputSchema.type!=='object' || inputSchema.additionalProperties!==false || !dict(inputSchema.properties)) throw unavailable('tool requires closed JSON inputSchema');
    return [name,{name,description:String(def.description ?? name),inputSchema,execute:def.execute}];
  }));
  const context=(r)=>({signal:r.signal,abort:r.signal,agent:r.input.context?.agent,getAuth:async()=>authValue(r.mixin,credential)});
  register('tool.list','tool.list@1',()=>({tools:[...tools.values()].map(({name,description,inputSchema})=>({name,description,inputSchema}))}));
  register('tool.call','tool.call@1',r=>execute(r,async ()=>{
    const tool=tools.get(r.input.name);
    if (!tool) throw new MixinError('invalid_input','unknown tool');
    return toolResult(await tool.execute(r.input.arguments||{},context(r)));
  }));
  const searches=new Map(Object.entries(hooks.search||{}).map(([id,def])=>{
    if (!idPattern.test(id) || typeof def?.execute!=='function' || def.auth && def.auth!==provider) throw new TypeError('invalid search registration');
    return [id,def];
  }));
  register('search.list','search.list@1',()=>({searches:[...searches].map(([id,def])=>({id,name:def.name??id,reads:typeof def.read==='function'}))}));
  register('search.query','search.query@1',r=>execute(r,async ()=>{
    const def=searches.get(r.input.id);
    if (!def) throw new MixinError('invalid_input','unknown search');
    const found=await def.execute({query:r.input.query,count:r.input.count,key:authValue(r.mixin,credential)?.key??'',url:def.url??''},context(r));
    return {results:Array.isArray(found) ? found : found?.results??[]};
  }));
  register('search.read','search.read@1',r=>execute(r,async ()=>{
    const def=searches.get(r.input.id);
    if (typeof def?.read!=='function') throw unavailable('search reader');
    const found=await def.read({url:r.input.url,key:authValue(r.mixin,credential)?.key??'',base:def.url??''},context(r));
    return typeof found==='string' ? {url:r.input.url,text:found} : found;
  }));
  for (const [method,cap,handler] of extra) register(method,cap,r=>execute(r,()=>handler(r)));
  return {handlers,capabilities,required:options.required||[],onHandshake({params,accepted}){
    if(params.api.minor!==1) throw new MixinError('unsupported_version','this adapter requires API 1.1');
    if (Array.isArray(params.grants?.upstream_origins)) {
      const hosts = new Set(params.grants.upstream_origins.map(origin=>http(origin).origin));
      for (const origin of allow) if (!hosts.has(origin)) allow.delete(origin);
    }
    granted=new Set(accepted);
  }};
}

export async function openCodeV1(options) {
  if (!idPattern.test(options.provider||'')) throw new TypeError('explicit provider ID required');
  const {factory,directory}=await loadEntrypoint(options.entry,options.exportName);
  const scope=new AsyncLocalStorage();
  const mixin=(provider=options.provider)=>{
    if (provider!==options.provider || !scope.getStore()) throw new MixinError('permission_denied','outside the selected provider callback');
    return scope.getStore().mixin;
  };
  const client=Object.freeze({
    config:{get:async()=>({data:{...structuredClone(options.config||{}),...mixin().config.get()}})},
    app:{log:(entry)=>mixin().app.log(entry)},
    tui:{showToast:(entry)=>mixin().tui.showToast(entry)},
    auth:{set:(entry)=>mixin().auth.set(entry),lock:(entry,fn)=>mixin().auth.lock(entry,fn),remove:(entry)=>mixin().auth.remove(entry)},
  });
  const hooks=await factory({client,directory,worktree:directory,$:()=>{throw unavailable('Bun shell');},
    magpie:{option:(provider,key)=>mixin(provider).option(provider,key),options:(provider)=>mixin(provider).options(provider),
      account:(provider)=>mixin(provider).account(provider),
      cardActions:true,checkinActionRequired:true}});
  if (!dict(hooks)) throw new TypeError('OpenCode factory must return hooks');
  const unsupported=Object.keys(hooks).filter(key=>!['config','provider','auth','tool','search','chat.headers'].includes(key));
  if (unsupported.length) throw unavailable(unsupported.join(', '));
  return compatFromHooks(hooks,options,(r,task)=>scope.run(r,task));
}
export async function createOpenCodeV1(options) {return createPlugin({...await openCodeV1(options),transport:options.transport});}
export async function serveOpenCodeV1(options) {return serve(await openCodeV1(options));}
