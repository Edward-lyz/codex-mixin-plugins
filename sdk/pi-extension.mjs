// Opt-in bridge for a local Pi JavaScript extension's declarative surface.
import { createPlugin, serve, MixinError } from './mixin-sdk.mjs';
import { loadEntrypoint, compatFromHooks } from './opencode-v1.mjs';
const idPattern=/^[a-z0-9][a-z0-9_-]{0,63}$/;
const eventMethods={
  before_provider_request:['gateway.on_begin','gateway.on_begin@1'],
  after_provider_request:['gateway.on_finish','gateway.on_finish@1'],
};
const standardAPIs = new Map([
  ['openai-completions','openai_chat'],
  ['openai-responses','openai_responses'],
  ['anthropic-messages','anthropic_messages'],
]);
const unsupported = (name)=>new MixinError('unavailable','Unsupported Pi extension feature: '+name);

export async function piExtension(options) {
  if (!idPattern.test(options.provider||'') || !Array.isArray(options.capabilities)) throw new TypeError('explicit provider and capabilities required');
  const {factory}=await loadEntrypoint(options.entry,options.exportName);
  const providers=new Map(), tools=Object.create(null), events=new Map();
  let registering=true;
  const registration=()=>{
    if (!registering) throw unsupported('runtime registration');
  };
  const api = new Proxy(Object.freeze({
    registerProvider(id,spec) {
      registration();
      if (!idPattern.test(id) || !spec || typeof spec!=='object' || providers.has(id)) throw new TypeError('invalid Pi provider registration');
      providers.set(id,spec);
    },
    registerTool(def) {
      registration();
      if (!idPattern.test(def?.name||'') || typeof def.execute!=='function' || Object.hasOwn(tools,def.name)) throw new TypeError('invalid Pi tool registration');
      const parameters=def.parameters;
      if (!parameters || parameters.type!=='object' || !parameters.properties || parameters.additionalProperties===true) {
        throw unsupported('Pi tool parameters must be a JSON Schema object');
      }
      tools[def.name]={
        description:def.description,
        inputSchema:{...structuredClone(parameters),additionalProperties:false},
        execute:(args,ctx)=>def.execute(def.name,args,ctx.signal,undefined,{hasUI:false,signal:ctx.signal,ui:undefined}),
      };
    },
    on(name,listener) {
      registration();
      if (!Object.hasOwn(eventMethods,name) || typeof listener!=='function') throw unsupported(name);
      const current=events.get(name)||[];
      current.push(listener);
      events.set(name,current);
    },
  }),{get(target,key,receiver) {
    if (Reflect.has(target,key)) return Reflect.get(target,key,receiver);
    if (typeof key==='symbol' || key==='then') return undefined;
    throw unsupported(key);
  }});
  await factory(api);
  registering=false;
  const selected=providers.get(options.provider);
  if (!selected && options.capabilities.some(cap=>cap.startsWith('provider.'))) throw new TypeError('selected Pi provider was not registered');
  if (selected?.streamSimple || selected?.auth?.oauth || selected?.oauth) throw unsupported('custom stream protocol or Pi OAuth UI');
  if (selected && (!standardAPIs.has(selected.api) || typeof selected.baseUrl!=='string')) throw unsupported('provider requires a supported HTTP API and baseUrl');
  const hooks={tool:tools};
  if (selected) {
    hooks.provider={id:options.provider,models:(selected.models||[]).filter(m=>!m.type||m.type==='chat')};
    hooks.auth={provider:options.provider,loader:async getAuth=>{
      const credential=await getAuth();
      if (selected.apiKey && !credential) throw new MixinError('permission_denied','configure the Mixin credential slot for this provider');
      const headers={...selected.headers};
      const key=credential?.type==='api' ? credential.key : credential?.access;
      if (selected.api==='anthropic-messages' && key) {
        headers['x-api-key']=key;
        headers['anthropic-version'] ??= '2023-06-01';
      }
      return {baseURL:selected.baseUrl,headers,...(selected.api!=='anthropic-messages' && {apiKey:key})};
    }};
  }
  const extra=[...events].map(([name,listeners])=>[...eventMethods[name],async (request)=>{
    for(const listener of listeners) {
      const output=await listener({type:name,metadata:structuredClone(request.input)},{hasUI:false,signal:request.signal});
      if(output!==undefined) throw unsupported('mutating a Pi lifecycle event');
    }
    return {};
  }]);
  const bridge=compatFromHooks(hooks,options,(_request,fn)=>fn(),extra);
  if (selected && bridge.handlers['provider.list_models']) {
    const list=bridge.handlers['provider.list_models'];
    const protocol=standardAPIs.get(selected.api);
    const api_path={openai_chat:'/v1/chat/completions',openai_responses:'/v1/responses',anthropic_messages:'/v1/messages'}[protocol];
    bridge.handlers['provider.list_models']=async r=>{
      const result=await list(r);
      return {models:result.models.map(model=>({...model,wire:{protocol,api_path}}))};
    };
  }
  return bridge;
}
export async function createPiExtension(options){return createPlugin({...await piExtension(options),transport:options.transport});}
export async function servePiExtension(options){return serve(await piExtension(options));}
