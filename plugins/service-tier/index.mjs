import { serve } from './mixin-sdk.mjs';
import { onProvider, onRequest } from './service-tier.middleware.mjs';

function applyTier({ mixin, input }, candidate) {
  const options = mixin.options();
  const provider = options.provider?.trim();
  if (Boolean(provider) !== candidate || (candidate && input.provider_id !== provider)) return {};
  let denied = false;
  const ctx = {
    options, model: input.model ?? input.body.model,
    protocol: input.protocol, provider: { id: input.provider_id },
    reject() { denied = true; },
  };
  // Mixin also supports rejection at the candidate boundary. Only decide
  // there when the rule is scoped to this particular upstream.
  const changed = candidate && options.policy !== 'block'
    ? onProvider(input.body, ctx)
    : onRequest(input.body, { ...ctx, options: { ...options, provider: '' } });
  if (denied) return { deny: true };
  return changed ? mixin.gateway.replace(changed) : {};
}

serve({ mixin: { gateway: {
  onBegin: request => applyTier(request, false),
  onProvider: request => applyTier(request, true),
} } });
