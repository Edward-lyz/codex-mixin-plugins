import { serve } from './mixin-sdk.mjs';
import { onRequest } from './required-array.middleware.mjs';

serve({ mixin: { gateway: {
  onBegin({ mixin, input }) {
    if (!input.body.tools?.length) return {};
    const before = JSON.stringify(input.body.tools);
    const changed = onRequest(input.body);
    return changed && before !== JSON.stringify(changed.tools) ? mixin.gateway.replace(changed) : {};
  },
} } });
