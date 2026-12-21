import { serve } from './mixin-sdk.mjs';
import { onEvent } from './empty-reply.middleware.mjs';

// Mixin also collects non-streaming answers from this canonical event stream.
// Keep one bit per round in host storage, never a global stream or a transcript.
serve({ mixin: { gateway: {
  onEvent({ mixin, input }) {
    const selected = mixin.option('providers_include');
    if (selected?.length && !selected.includes(input.provider_id)) return {};
    const event = input.body;
    if (input.state?.answered) return {};
    if (event.type === 'response.completed' &&
        (event.response?.error || event.response?.incomplete_details ||
          (event.response?.status && event.response.status !== 'completed'))) return {};
    // Some relays send refusal or final text without a content_part snapshot.
    if ((event.type === 'response.refusal.delta' && event.delta?.trim()) ||
        (event.type === 'response.refusal.done' && event.refusal?.trim()) ||
        (event.type === 'response.output_text.done' && event.text?.trim())) {
      return { state: { answered: true } };
    }
    const state = {};
    if (onEvent(event, { protocol: 'responses', state }) === null) {
      return mixin.gateway.fail('empty_reply');
    }
    return state.answered ? { state: { answered: true } } : {};
  },
} } });
