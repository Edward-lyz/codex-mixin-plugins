import { serve } from './mixin-sdk.mjs';
import { onRequest } from './model-map.middleware.mjs';

serve({ mixin: { gateway: {
  onBegin({ mixin, input }) {
    const mapping = Object.create(null);
    for (const line of mixin.option('mapping') ?? []) {
      // A regexp can itself contain '='. Use the delimiter after its flags.
      const match = line.trim().match(/^(\/.+\/[a-z]*|[^=]+?)\s*=\s*(.+)$/);
      if (match && match[1].trim() && match[2].trim()) mapping[match[1].trim()] = match[2].trim();
    }
    const changed = onRequest(input.body, { options: { mapping }, state: {} });
    // The host resolves the approved model again and preserves the original
    // name in the reply. The plugin does not need access to any response.
    return changed ? mixin.gateway.replace(changed) : {};
  },
} } });
