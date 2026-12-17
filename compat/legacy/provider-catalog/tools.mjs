// Schema 1 handler for `provider-catalog`: the same offline channel catalogues
// the schema 2 package serves, read from the bundled `catalog.mjs`.
import { CHANNELS } from './catalog.mjs';

const PLUGIN_ID = 'provider-catalog';
const ACTION_IDS = ['list_channels', 'channel_catalog'];

function loadChannels() {
  return CHANNELS.map((channel) => ({
    id: channel.id,
    displayName: channel.displayName,
    modelCount: Object.keys(channel.models).length,
    models: channel.models,
  }));
}

function assertClosed(actionId, args, allowedFields) {
  const allowed = new Set(allowedFields);
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) throw new Error(`Unexpected field for ${actionId}: ${key}`);
  }
}

function handleInput(actionId, args) {
  if (actionId === 'list_channels') {
    assertClosed(actionId, args, []);
    const channels = loadChannels();
    const totalModels = channels.reduce((sum, c) => sum + c.modelCount, 0);
    return { channels, errors: [], channelCount: channels.length, totalModels };
  }
  assertClosed(actionId, args, ['channel']);
  if (typeof args.channel !== 'string' || !args.channel) throw new Error('channel must be a non-empty string');
  const hit = loadChannels().find((c) => c.id === args.channel);
  if (!hit) throw new Error(`Unknown provider-catalog channel: ${args.channel}`);
  return hit;
}

export async function handleAction(actionId, args) {
  try {
    if (!ACTION_IDS.includes(actionId)) {
      return { plugin_id: PLUGIN_ID, action_id: actionId, ok: false, message: `Unknown provider-catalog action: ${actionId || '(none)'}` };
    }
    const data = handleInput(actionId, args);
    const message = actionId === 'list_channels'
      ? `Loaded ${data.channelCount} offline channel catalogues (${data.totalModels} models)`
      : `Loaded ${data.modelCount} offline model(s) for ${data.id}`;
    return { plugin_id: PLUGIN_ID, action_id: actionId, ok: true, message, data };
  } catch (err) {
    return { plugin_id: PLUGIN_ID, action_id: actionId, ok: false, message: err?.message ?? String(err) };
  }
}
