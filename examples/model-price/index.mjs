// Offline Mixin port of magpie-models-price (v2.1.27).
//
// The original package runs as a magpie host plugin (polls usage files, serves
// a page). Its matcher.js is a pure CommonJS module whose top level only
// requires fs/os/path and derives path constants from the environment; no file
// I/O happens on load. This port requires matcher.js and exposes a slice of its
// pure functions through the ui.action@1 channel: matchModel/cleanModelName for
// catalog lookup, and peakRuleFor/checkOffPeakStatus for Beijing-time peak vs
// off-peak classification (DeepSeek-family models) at a given epoch millisecond.
import { readFileSync, realpathSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { createRequire } from "node:module"
import { serve, actionTools } from "./mixin-sdk.mjs"

const require = createRequire(import.meta.url)
const matcher = require("./matcher.js")

const PLUGIN_ID = "model-price"
const ACTION_IDS = ["match_model"]

function parseJsonString(value, name) {
  if (typeof value !== "string") throw new Error(`${name} must be a JSON string`)
  try {
    return JSON.parse(value)
  } catch {
    throw new Error(`${name} must be valid JSON`)
  }
}

function handleMatchModel(args) {
  for (const key of Object.keys(args)) {
    if (!["target", "catalog", "providerId", "at"].includes(key)) {
      throw new Error(`Unexpected field for match_model: ${key}`)
    }
  }
  if (typeof args.target !== "string" || !args.target.trim()) throw new Error("target must be a non-empty string")
  const catalog = parseJsonString(args.catalog, "catalog")
  if (!Array.isArray(catalog)) throw new Error("catalog must be a JSON array of price entries")
  for (const entry of catalog) {
    if (typeof entry?.model !== "string" || !entry.model.trim() || !entry.cost ||
        typeof entry.cost !== "object" || Array.isArray(entry.cost)) {
      throw new Error("Each catalog entry needs a model name and a cost object")
    }
  }
  if (args.providerId !== undefined && typeof args.providerId !== "string") throw new Error("providerId must be a string")
  if (args.at !== undefined && (typeof args.at !== "number" || !Number.isFinite(args.at))) {
    throw new Error("at must be a finite number (unix ms)")
  }
  const found = matcher.matchModel(args.target, catalog)
  const cleaned = matcher.cleanModelName(args.target)
  const match = found?.match ?? null
  const provider = args.providerId || match?.provider || ""
  const peak = matcher.peakRuleFor(provider, match?.model ?? args.target)
  const offPeak = peak.supported && typeof args.at === "number"
    ? matcher.checkOffPeakStatus(new Date(args.at), peak.rule)
    : null
  return {
    target: args.target,
    cleaned,
    match,
    confidence: found?.confidence ?? null,
    reason: found?.reason ?? null,
    peak,
    offPeak,
  }
}

async function handleAction({ input } = {}) {
  const actionId = typeof input?.action_id === "string" ? input.action_id : ""
  const args = input?.input && typeof input.input === "object" && !Array.isArray(input.input) ? input.input : {}
  try {
    if (actionId !== "match_model") {
      return { plugin_id: PLUGIN_ID, action_id: actionId, ok: false, message: `Unknown Models Price action: ${actionId || "(none)"}` }
    }
    const data = handleMatchModel(args)
    const matched = data.match ? `${data.match.provider}/${data.match.model}` : "no match"
    return {
      plugin_id: PLUGIN_ID,
      action_id: actionId,
      ok: true,
      message: `Matched ${data.target} -> ${matched}`,
      data,
    }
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
