// Offline Mixin port of magpie-providers-hub 0.13.28 (MIT, DSH Providers Hub contributors).
//
// The upstream package ships 16 provider channel modules whose static
// `fallbackModels` tables list the models each channel knows without signing
// in. Those tables are frozen into `./catalog.mjs`; the login, quota and
// network code of the upstream channels is not part of this package, so
// nothing is fetched, no credential or local store is read, and no browser,
// HTTP server or child process is started.
import { readFileSync, realpathSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { serve, actionTools } from "./mixin-sdk.mjs"
import { CHANNELS } from "./catalog.mjs"

const PLUGIN_ID = "provider-catalog"
const ACTION_IDS = ["list_channels", "channel_catalog"]

function loadChannels() {
  return CHANNELS.map((channel) => ({
    id: channel.id,
    displayName: channel.displayName,
    modelCount: Object.keys(channel.models).length,
    models: channel.models,
  }))
}

function assertClosed(actionId, args, allowedFields) {
  const allowed = new Set(allowedFields)
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) throw new Error(`Unexpected field for ${actionId}: ${key}`)
  }
}

function handleInput(actionId, args) {
  if (actionId === "list_channels") {
    assertClosed(actionId, args, [])
    const channels = loadChannels()
    const totalModels = channels.reduce((sum, c) => sum + c.modelCount, 0)
    return { channels, errors: [], channelCount: channels.length, totalModels }
  }
  // channel_catalog
  assertClosed(actionId, args, ["channel"])
  if (typeof args.channel !== "string" || !args.channel) throw new Error("channel must be a non-empty string")
  const hit = loadChannels().find((c) => c.id === args.channel)
  if (!hit) throw new Error(`Unknown provider-catalog channel: ${args.channel}`)
  return hit
}

async function handleAction({ input } = {}) {
  const actionId = typeof input?.action_id === "string" ? input.action_id : ""
  const args = input?.input && typeof input.input === "object" && !Array.isArray(input.input) ? input.input : {}
  try {
    if (!ACTION_IDS.includes(actionId)) {
      return { plugin_id: PLUGIN_ID, action_id: actionId, ok: false, message: `Unknown provider-catalog action: ${actionId || "(none)"}` }
    }
    const data = handleInput(actionId, args)
    const message = actionId === "list_channels"
      ? `Loaded ${data.channelCount} offline channel catalogues (${data.totalModels} models)`
      : `Loaded ${data.modelCount} offline model(s) for ${data.id}`
    return { plugin_id: PLUGIN_ID, action_id: actionId, ok: true, message, data }
  } catch (err) {
    return { plugin_id: PLUGIN_ID, action_id: actionId, ok: false, message: err?.message ?? String(err) }
  }
}

const SDK_OPTIONS = {
  mixin: {tool: actionTools(JSON.parse(readFileSync(new URL("./mixin-plugin.json", import.meta.url), "utf8")), ACTION_IDS, handleAction)},
  handlers: { "action.run": handleAction },
  capabilities: ["ui.action@1", "tool.list@1", "tool.call@1"],
  required: ["ui.action@1"],
  actions: ACTION_IDS,
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  serve(SDK_OPTIONS)
}
