// Explicit compatibility entry for a reviewed, Node-loadable gateway module.
// The wrapper registers ordinary Mixin callbacks. It never imports a package
// from a URL, installs its dependencies or requests any grant by itself.
import { MixinError } from './mixin-sdk.mjs';

const middlewareMethods = ['onRequest','onAccount','onProvider','onEvent','onResponse','onUsage'];
const hookMethods = ['onRequest','onResponse','onSignIn'];

export function magpieGateway(source, {kind = 'middleware'} = {}) {
  if (kind !== 'middleware' && kind !== 'hooks') throw new TypeError('expected middleware or hooks');
  const hooks = kind === 'hooks';
  const module = {...source?.default, ...source};
  const methods = hooks ? hookMethods : middlewareMethods;
  for (const method of methods) {
    if (module[method] !== undefined && typeof module[method] !== 'function') {
      throw new TypeError('invalid callback: ' + method);
    }
  }
  if (module.events !== undefined &&
      (!Array.isArray(module.events) || module.events.some(e => typeof e !== 'string'))) {
    throw new TypeError('expected an array of event names');
  }
  const events = module.events ? new Set(module.events) : undefined;
  const gateway = {};
  const options = {mixin:{gateway}};
  // Round state travels in the host's bounded, per-installation envelope.
  // No JS timers or request map survive a disconnect or sidecar restart.
  function context({input,mixin,signal}) {
    if (!input.request_id) throw new MixinError('invalid_input','missing request identity');
    const meta = input.context ?? input;
    const row = input.state ?? {};
    const ctx = {
      protocol:'responses', clientProtocol:meta.protocol,
      model:meta.model ?? input.model_id, stream:meta.stream,
      path:meta.path, agent:meta.agent, session:meta.session, kind:meta.kind,
      caller:{agent:meta.agent, name:meta.caller, via:[]},
      options:mixin.options(), signal, state:row.memory ?? {},
      account:row.account, provider:row.provider,
    };
    if (input.query !== undefined) Object.assign(ctx, {
      query:input.query, cwd:input.cwd, origin:input.origin, key:input.key,
    });
    return ctx;
  }

  function decision(ctx, result = {}) {
    return {...result, state:{memory:ctx.state,account:ctx.account,provider:ctx.provider}};
  }

  if (module.onRequest) gateway.onBegin = async request => {
    const ctx = context(request);
    let denied = false;
    if (!hooks) ctx.reject = () => { denied = true; };
    const body = await module.onRequest(request.input.body, ctx);
    if (denied) return {deny:true};
    if (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body))) {
      throw new MixinError('invalid_input','invalid request replacement');
    }
    return decision(ctx,{body});
  };

  if (hooks) {
    if (module.onResponse) gateway.onFinish = async request => {
      const ctx = context(request);
      const {response,success,request:body} = request.input;
      await module.onResponse(response, {...ctx, request:body, success});
      return {};
    };
    if (module.onSignIn) gateway.onSignIn = async ({input,mixin,signal}) => {
      const {provider_id,account_ref,state,expires_at_ms} = input;
      await module.onSignIn({
        provider:provider_id, providerName:provider_id, account:account_ref, state,
        ...(expires_at_ms != null && {endsAt:new Date(expires_at_ms).toISOString()}),
      }, {options:mixin.options(),signal});
      return {};
    };
  } else {
    if (module.onAccount) gateway.onAccount = async request => {
      const ctx = context(request);
      const {provider_id,model_id,account_ref,seats} = request.input;
      const account = {ref:account_ref,provider:provider_id,name:provider_id,model:model_id};
      const result = await module.onAccount({...account,seats},ctx);
      ctx.account = result?.skip ? undefined : account;
      return decision(ctx, result?.skip ? request.mixin.gateway.skip() : {});
    };
    if (module.onProvider) gateway.onProvider = async request => {
      const ctx = context(request);
      const {provider_id,model_id,origin,body} = request.input;
      ctx.provider = {id:provider_id,name:provider_id,model:model_id,origin};
      const replacement = await module.onProvider(body,ctx);
      return decision(ctx, replacement == null ? {} : request.mixin.gateway.replace(replacement));
    };
    if (module.onEvent) gateway.onEvent = async request => {
      const {body} = request.input;
      const ctx = context(request);
      if (ctx.stream === false || (events && !events.has(body.type))) return {};
      const result = await module.onEvent(body,ctx);
      if (result === null) return decision(ctx,request.mixin.gateway.drop());
      return decision(ctx, result === undefined ? {} : request.mixin.gateway.replace(result));
    };
    if (module.onResponse) gateway.onResponse = async request => {
      const {body} = request.input;
      const ctx = context(request);
      if (ctx.stream === true) return {};
      const result = await module.onResponse(body, {...ctx,status:200});
      return decision(ctx, result == null ? {} : request.mixin.gateway.replace(result));
    };
    if (module.onUsage) gateway.onUsage = async ({input:r,mixin}) => {
      await module.onUsage({
        time:r.time, agent:r.agent, provider:r.provider_id, model:r.model_id,
        requested:r.requested, served:r.reported_model, status:r.status,
        input:r.input_tokens, output:r.output_tokens, cacheRead:r.cache_read_tokens,
        cacheWrite:r.cache_creation_tokens, reasoning:r.reasoning_tokens,
        ttftMs:r.ttft_ms, cost:r.cost_usd,
      }, mixin.options());
      return {};
    };
    if (module.strategies) {
      options.strategies = Object.fromEntries(Object.entries(module.strategies).map(([name,entry]) => {
        const order = typeof entry === 'function' ? entry : entry?.order;
        if (typeof order !== 'function') throw new TypeError('invalid strategy: '+name);
        return [name, async ({input,mixin}) => {
          const seats = input.seats.map(seat => ({
            ...seat,key:seat.target,account:seat.account_ref,resting:seat.health==='degraded',
          }));
          return mixin.gateway.order(await order.call(entry,input.source,seats,mixin.options()));
        }];
      }));
    }
  }
  if (!Object.keys(gateway).length && !Object.keys(options.strategies ?? {}).length) {
    throw new TypeError('no supported '+kind+' exports');
  }
  return options;
}
