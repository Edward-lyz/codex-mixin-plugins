// Trae CN v5 sealed channel: POST /api/agent/v5/generate on the billing
// host, the channel the official Trae CN 3.4.44 client chats on. Since
// 2026-12-26 the legacy v3 endpoints (llm_utils_chat, create_agent_task)
// answer 4011 access_rejected to non-official clients, while v5 answers.
//
// Wire format (protocol facts learned by static reading of the open-source
// Magpie community plugin @magpie-community/opencode-trae-auth, re-implemented
// here from scratch; no code copied): the body is AES-256-GCM sealed under a
// fixed client key whose first 8 bytes are XORed with a random 8-byte salt
// (sent hex as x-request-pin), 12-byte nonce, x-requested-at (unix seconds)
// as AAD, body = base64(nonce || ciphertext || tag). The conversation goes
// as one flattened user message in an agent-run envelope; declared tools go
// as deferred MCP tools of a server named "client", loaded by the model via
// ToolSearch and called via DeferExecuteTool, which this module answers /
// unwraps inside the stream.

import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { checkRejectedBalance, CONSTANTS, MODEL_FUNCTIONS, mapUpstreamError, withDeviceShape } from './trae.mjs';

export const V5_HOST = 'https://api5-normal.mchost.guru';
export const V5_PATH = '/api/agent/v5/generate';
const V5_VERSION = '3.4.44';
const V5_VERSION_CODE = '20261222';
// Fixed client key of the official client (protocol constant, not an
// account credential; every request re-keys its first 8 bytes by salt).
const BASE_KEY = Buffer.from('6195f24ca4d430f8a4833de7db8dac37d148a084e7464a351ffa68585c16b955', 'hex');

const MODEL_ALIAS = { Doubao_1_6: 'Doubao-Seed-Code', 'doubao-for-auto': 'Doubao-Seed-Code' };
const EFFORT_LEVELS = {
  max: 'extra_high', xhigh: 'extra_high', extra_high: 'extra_high',
  low: 'light', light: 'light', minimal: 'light',
  medium: 'high', high: 'high', default: 'high',
};
export function v5EffortLevel(effort) {
  return EFFORT_LEVELS[String(effort ?? '').toLowerCase()] || 'high';
}

// --- Sealed envelope ---------------------------------------------------------

export function sealV5(plain, { salt = randomBytes(8), nonce = randomBytes(12), at = Math.floor(Date.now() / 1000) } = {}) {
  const key = Buffer.from(BASE_KEY);
  for (let i = 0; i < 8; i++) key[i] ^= salt[i];
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(String(at), 'ascii'));
  const ct = Buffer.concat([cipher.update(Buffer.from(String(plain), 'utf8')), cipher.final()]);
  return {
    body: Buffer.concat([nonce, ct, cipher.getAuthTag()]).toString('base64'),
    pin: Buffer.from(salt).toString('hex'),
    at: String(at),
  };
}

// Inverse of sealV5 (used by tests to verify the envelope round-trips).
export function unsealV5(body, pin, at) {
  const raw = Buffer.from(String(body), 'base64');
  const salt = Buffer.from(String(pin), 'hex');
  const key = Buffer.from(BASE_KEY);
  for (let i = 0; i < 8; i++) key[i] ^= salt[i];
  const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAAD(Buffer.from(String(at), 'ascii'));
  decipher.setAuthTag(raw.subarray(raw.length - 16));
  return Buffer.concat([decipher.update(raw.subarray(12, raw.length - 16)), decipher.final()]).toString('utf8');
}

export function v5Headers(session, sealed) {
  const s = withDeviceShape(session);
  const trace = randomBytes(16).toString('hex');
  const span = randomBytes(8).toString('hex');
  return {
    'Content-Type': 'application/json',
    Accept: '*/*',
    'User-Agent': 'TraeClient/TTNet',
    Authorization: `Cloud-IDE-JWT ${s.accessToken}`,
    'x-ide-token': s.accessToken,
    'app-version': V5_VERSION,
    'package-type': 'stable_cn',
    'x-app-id': CONSTANTS.appId,
    'x-app-version': V5_VERSION,
    'x-app-version-code': V5_VERSION_CODE,
    'x-ide-version': V5_VERSION,
    'x-ide-version-code': V5_VERSION_CODE,
    'x-ide-version-type': 'stable',
    'x-device-id': String(s.deviceId ?? ''),
    'x-device-brand': 'ASUS TUF Gaming A15 FA507RM_FA507RM',
    'x-device-cpu': 'Intel',
    'x-device-type': 'windows',
    'x-machine-id': String(s.machineId ?? ''),
    'x-os-version': 'Windows 11 Pro',
    'x-user-region': 'CN',
    'x-harness': '1',
    'x-bridge-transport': 'aha',
    'x-agent-host-type': '0',
    'x-lgw-req-sdk-type': '3',
    'x-trae-exec-review-capability': 'exec_review_v1',
    'x-custom-trace-id': trace,
    traceparent: `00-${trace}-${span}-01`,
    'x-flow-traceparent': `04-${trace}-${span}-01`,
    'x-request-id': `req_${randomUUID()}`,
    'x-trae-request-id': `req_${randomBytes(12).toString('hex')}`,
    'x-lscbd-aid': '787976',
    'x-ss-dp': '787976',
    'x-lscbd-platform': 'windows',
    'x-ahanet-timeout': '86400',
    'x-tt-trace-id': `00-${trace}${span}-${trace}${span.slice(0, 6)}-01`,
    referer: 'https://trae-api-cn.mchost.guru/api/agent/v5/generate',
    ...(sealed ? {
      'x-request-pin': sealed.pin,
      'x-requested-at': sealed.at,
      'x-requested-at-ms': String(Date.now()),
    } : {}),
  };
}

// --- Conversation flattening -------------------------------------------------
// v5 takes one user message; history is flattened to text (system first).

function partText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((p) => {
    if (typeof p === 'string') return p;
    if (p?.type === 'text') return p.text || '';
    if (p?.type === 'image_url' || p?.type === 'input_image' || p?.type === 'image') {
      return '[Image attached; the model cannot see it on this channel]';
    }
    return p?.text || '';
  }).filter(Boolean).join('\n');
}

export function flattenMessages(messages) {
  const system = [];
  const blocks = [];
  const transcripts = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m || typeof m !== 'object') continue;
    const text = partText(m.content);
    if (m.role === 'system' || m.role === 'developer') {
      if (text) system.push(text);
    } else if (m.role === 'user') {
      if (text) blocks.push(`User: ${text}`);
    } else if (m.role === 'assistant') {
      const calls = Array.isArray(m.tool_calls) ? m.tool_calls : [];
      const callText = calls.map((tc) => {
        const fn = tc.function_call || tc.function || {};
        const args = typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {});
        return `[Called tool ${fn.name || 'unknown'} (call_id: ${tc.id || ''}) with arguments: ${args}]`;
      }).join('\n');
      const joined = [text, callText].filter(Boolean).join('\n');
      if (!text && callText) transcripts.push(blocks.length);
      if (joined) blocks.push(`Assistant: ${joined}`);
    } else if (m.role === 'tool' || m.role === 'function') {
      transcripts.push(blocks.length);
      blocks.push(`Tool result (call_id: ${m.tool_call_id || ''}): ${text || '(no output)'}`);
    } else if (text) {
      blocks.push(`${m.role}: ${text}`);
    }
  }
  // Mixin checkpoints expand to an archived view. Limit only the replay
  // of older tool transcripts when the gateway reports an overfull view.
  const pressure = system.join('\n').match(/<context_state>\s*current view: (\d+) estimated tokens of (\d+) /);
  if (pressure && Number(pressure[2]) > 0 && Number(pressure[1]) > Number(pressure[2])) {
    let remaining = 48000;
    let reduced = 0;
    for (const i of transcripts.reverse()) {
      const block = blocks[i];
      remaining -= block.length;
      if (remaining >= 0 || i >= blocks.length - 3 || block.length <= 512) continue;
      blocks[i] = block.slice(0, 256) + '\n[Older tool transcript shortened]\n' + block.slice(-128);
      reduced++;
    }
    if (reduced) system.push('Mixin retained the originals of ' + reduced +
      ' shortened tool transcripts. Use mixin_context_search for missing details before relying on excerpts.');
  }
  return [...system, ...blocks].join('\n\n');
}

// Declared tools from a prepareChatBody body (parameters already stringified).
export function offeredTools(body) {
  if (!Array.isArray(body?.tools) || body.tool_choice === 'none') return [];
  let tools = body.tools
    .map((t) => t?.function || t)
    .filter((f) => f?.name)
    .map((f) => ({
      name: String(f.name),
      description: String(f.description || ''),
      parameters: typeof f.parameters === 'string' && f.parameters
        ? f.parameters
        : JSON.stringify(f.parameters || { type: 'object', properties: {} }),
    }));
  const seen = new Set();
  tools = tools.filter((t) => (seen.has(t.name) ? false : (seen.add(t.name), true)));
  if (typeof body.tool_choice === 'string' && body.tool_choice !== 'auto' && body.tool_choice !== 'required') {
    tools = tools.filter((t) => t.name === body.tool_choice);
  }
  return tools;
}

function toolProtocolNote(tools) {
  if (!tools.length) return '';
  const first = tools[0];
  let firstParam = 'input';
  try {
    const schema = JSON.parse(first.parameters);
    firstParam = Object.keys(schema?.properties || {})[0] || firstParam;
  } catch { /* keep default */ }
  return [
    '',
    'Tool calling protocol (mandatory): the tools listed for the "client" MCP server are deferred.',
    'To call any of them you MUST first call ToolSearch with {"tool_names": ["<tool name>"]},',
    'then call DeferExecuteTool with {"toolName": "<tool name>", "params": { ...arguments... }}.',
    `Example: ToolSearch {"tool_names": ["${first.name}"]} then DeferExecuteTool {"toolName": "${first.name}", "params": {"${firstParam}": "..."}}.`,
    'Never call a deferred tool by its bare name, and never write a tool call as plain text.',
  ].join('\n');
}

// --- Payload envelope ----------------------------------------------------------

const REFERENCE_KEYS = [
  'current_file', 'hash_files', 'hash_codes', 'hash_folder_paths',
  'hash_code_browser_selections', 'hash_log_messages', 'workspace_contexts',
  'selected_code_snippets', 'terminal_selections', 'unit_test_target',
  'user_interaction_contexts', 'document_contexts', 'search_reference_data',
  'code_language_environment', 'file_changes_summary', 'hash_folder_ls_paths',
  'lint_errors', 'hash_rules', 'file_changes_context', 'resolved_slash_commands',
  'chat_memory_context', 'user_uploaded_files', 'user_comment_text_data',
  'user_comment_sheet_data', 'hooks', 'scheduled_task_context', 'artifact_refs',
  'lark_doc_refs', 'lark_contact_refs', 'conversation_selections', 'message_references',
];

function beijingClock(now = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    weekday: 'long', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  }).formatToParts(now).map((x) => [x.type, x.value]));
  const hh = parts.hour === '24' ? '00' : parts.hour;
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    stamp: `${parts.year}${parts.month}${parts.day} ${hh}:${parts.minute}:${parts.second}, ${parts.weekday}`,
  };
}

function renderVariables(prompt, session, userMessageId) {
  const clock = beijingClock();
  const s = withDeviceShape(session);
  return JSON.stringify({
    agent_type: 'solo_agent',
    approvals_reviewer: 'user',
    assistant_onboarding_first_user_input: false,
    assistant_onboarding_messages: '',
    available_terminals: '',
    available_terminals_count: 5,
    badge_clickable: true,
    blacklist_commands: 'rm, unlink, shred, del, erase, rd, rmdir, ri, Remove-Item, dd, truncate, mv, copy, xcopy, kill, chmod, killall, pkill, chown',
    chat_memory_folder: '',
    computer_use_exec_version: 1,
    conversation_name: 'New chat',
    current_time: clock.stamp,
    date: clock.date,
    disable_prompt_selected_code: false,
    empty_todo_list: true,
    enable_dynamic_ui: true,
    enable_dynamic_ui_with_user_preference: true,
    enable_todo_list: true,
    environment_context: '',
    external_memory_context: JSON.stringify({
      schemaVersion: 1, requestId: userMessageId, settingsRevision: 0,
      enabled: false, status: 'disabled', text: '',
    }),
    finish_tool_name: 'finish',
    global_rule: '',
    has_terminal_info: true,
    home_dir: '/root',
    input: prompt,
    is_command: false,
    is_git_sandbox: false,
    is_inline_chat: false,
    is_remote_req: false,
    is_solo_mode: true,
    is_use_npmmirror: 'false',
    is_workspace_folder_changed: false,
    is_worktree: false,
    language_settings: 'zh-cn',
    locale: 'en',
    max_terminals_count: 5,
    os_version: 'Windows 11 Pro for Workstations',
    project_assistant_onboarding_first_user_input: false,
    project_chat_memory_folder: '',
    project_id_for_chat_memory: '',
    project_name: '',
    raw_input: prompt,
    response_can_be_text: false,
    runtime_environment_context: '',
    sandbox_mode_enabled: 'false',
    system_type: 'Windows',
    terminal_shell_type: 'powershell5',
    text_to_image_url: 'https://trae-api-cn.mchost.guru/api/ide/v1/text_to_image',
    unique_user_id: String(s.deviceId || s.uid || ''),
    upload_dir: '',
    user_data_dir: '',
    user_timezone: 'Asia/Shanghai',
    workspace_folder: '',
    workspace_folders: '',
    workspace_id: '',
    workspace_path: '',
    workspace_rule: '',
  });
}

export function buildV5Payload({ session, body, model, fn }) {
  const tools = offeredTools(body);
  const prompt = flattenMessages(body.messages) + toolProtocolNote(tools);
  const configName = MODEL_ALIAS[model] || String(model || '').replace(/^trae-cn\//, '');
  const userMessageId = randomBytes(12).toString('hex');
  const payload = {
    run_context: {
      agent: {
        agent_type: fn,
        agent_id: fn,
        agent_name: fn === 'solo_agent' ? 'Agent' : fn,
        model_name: configName,
        config_name: configName,
        function: fn,
        is_custom_model: false,
        provider: '',
        mode_type: 0,
        config_source: 1,
        access_type: 0,
      },
      capabilities: {
        available_tool_list: tools.length ? ['ToolSearch', 'DeferExecuteTool'] : [],
        mcp_tool_names: tools.length ? { client: tools.map((t) => t.name) } : {},
        mcp_tools: tools.length ? [{
          server_name: 'client',
          server_label: null,
          description: null,
          defer_loading_server_name: 'client',
          tools: tools.map((t) => ({
            name: t.name, label: null, full_label: t.name,
            description: t.description, input_schema: t.parameters,
          })),
        }] : [],
        sub_session_agent_groups: {},
        skills: [],
        available_plugins: [],
        connectors: [],
        authorization_service_mode: 'connector',
        supports_server_skills: true,
        mcp_folder_base_path: '',
      },
      base_render_context: {
        render_context: { variables: renderVariables(prompt, session, userMessageId) },
        extra_config: {
          enable_todo_list: true,
          enable_core_memory: false,
          enable_ask_user_question_tool_user_config: true,
          enable_init_command_user_config: false,
          enable_chat_memory_user_config: true,
          hooks_configured: false,
          enable_cloud_memory_client_config: false,
        },
      },
      observation: { session_type: 'side_chat' },
      history_message_limit: 1000,
    },
    history_id_list: [],
    input: {
      user_message: {
        messages: [{ type: 'text', text_content: prompt }],
        materials: {
          references: Object.fromEntries(REFERENCE_KEYS.map((k) => [k, null])),
          chat_memory_context: { user_profile: null, project_memory: null, recent_topics: [] },
          goal: { reason: 4 },
          session_initial_items: null,
        },
        skill_list_changed: false,
      },
    },
    turn_context: {
      todo_list: [], explicit_skill_names: [], is_user_retry: false, todo_list_source: 'todo',
    },
    options: { reasoning_effort_level: v5EffortLevel(body.reasoning_effort) },
    render_state: { current_mode: '', plan_mode_activated: false, notify_user_status: '' },
    turn: {
      user_message_id: userMessageId,
      conversation_id: randomUUID().replaceAll('-', ''),
      agent_run_id: `arun_${randomBytes(10).toString('hex')}`,
    },
    biz_context: { repo_urls: null, window_type: 'Agent' },
    compaction_capabilities: {
      // The bridge has no client-side compact material provider.
      recovery: false, precompute: false, finish_idle_precompute: false, sync_wait_async: false,
    },
    output_length_recovery_supported: true,
    trustlayer_context: {},
  };
  return { payload, tools };
}

function continuationPayload(initial, contextId, historyIds, input) {
  return {
    context_id: contextId,
    history_id_list: historyIds,
    input,
    turn_context: initial.turn_context,
    options: initial.options,
    render_state: initial.render_state,
    turn: initial.turn,
    biz_context: initial.biz_context,
    compaction_capabilities: initial.compaction_capabilities,
    output_length_recovery_supported: true,
    trustlayer_context: {},
  };
}

// --- SSE reading ---------------------------------------------------------------

async function* readSseEvents(res) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const parseBlock = (block) => {
    let event = '';
    const dataLines = [];
    for (const line of block.split('\n')) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) return null;
    const raw = dataLines.join('\n');
    let data = null;
    try { data = JSON.parse(raw); } catch { return { event, data: raw }; }
    return { event: event || data?.event || data?.type || '', data };
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let idx;
    while ((idx = buffer.indexOf('\n\n')) >= 0) {
      const parsed = parseBlock(buffer.slice(0, idx));
      buffer = buffer.slice(idx + 2);
      if (parsed) yield parsed;
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) {
    const parsed = parseBlock(buffer);
    if (parsed) yield parsed;
  }
}

// arguments_delta arrives as text fragments or repeated partial JSON objects;
// merge partial objects deeply (arrays by index, cumulative strings replace).
export function mergeToolArgs(current, delta) {
  if (typeof delta !== 'string' || !delta) return current;
  let parsed = null;
  try { parsed = JSON.parse(delta); } catch { return current + delta; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return current + delta;
  let base = {};
  try {
    const prev = JSON.parse(current || '{}');
    if (prev && typeof prev === 'object' && !Array.isArray(prev)) base = prev;
  } catch { return current + delta; }
  const merge = (a, b) => {
    if (b === null || b === undefined) return a;
    if (typeof b === 'string') {
      if (typeof a === 'string') return b.startsWith(a) ? b : a + b;
      return b;
    }
    if (Array.isArray(b)) {
      const out = Array.isArray(a) ? [...a] : [];
      b.forEach((item, i) => { out[i] = merge(out[i], item); });
      return out;
    }
    if (typeof b === 'object') {
      if (!Object.keys(b).length) return a ?? b;
      const out = a && typeof a === 'object' && !Array.isArray(a) ? { ...a } : {};
      for (const [k, v] of Object.entries(b)) out[k] = merge(out[k], v);
      return out;
    }
    return b;
  };
  return JSON.stringify(merge(base, parsed));
}

function normalizeName(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}
function resolveToolName(name, tools, loose = false) {
  const exact = tools.find((t) => t.name === name);
  if (exact) return exact.name;
  const norm = normalizeName(name);
  const byNorm = tools.filter((t) => normalizeName(t.name) === norm);
  if (byNorm.length === 1) return byNorm[0].name;
  if (loose && norm) {
    const contains = tools.filter((t) => normalizeName(t.name).includes(norm) || norm.includes(normalizeName(t.name)));
    if (contains.length === 1) return contains[0].name;
  }
  return null;
}

function toolSearchResults(call, tools) {
  let args = {};
  try { args = JSON.parse(call.arguments || '{}'); } catch { /* empty */ }
  const wanted = Array.isArray(args.tool_names) ? args.tool_names
    : Array.isArray(args.names) ? args.names
    : args.tool_name ? [args.tool_name]
    : args.query ? [args.query] : [];
  const matched = [];
  for (const w of wanted) {
    const name = resolveToolName(w, tools, true);
    if (name && !matched.includes(name)) matched.push(name);
  }
  const describe = (t) => `Tool: ${t.name}\nDescription: ${t.description || '(none)'}\nParameters schema: ${t.parameters}`;
  const content = matched.length
    ? matched.map((n) => describe(tools.find((t) => t.name === n))).join('\n\n')
    : `No matching deferred tool. Available tools: ${tools.slice(0, 40).map((t) => t.name).join(', ')}`;
  return [{
    tool_call_id: call.id || `call_${randomBytes(8).toString('hex')}`,
    tool_name: 'ToolSearch',
    status: 'success',
    content,
    is_truncated: false,
  }];
}

// Unwrap a finished round's calls into declared client tool calls.
export function unwrapCalls(calls, tools) {
  const real = [];
  let sawToolSearch = null;
  for (const call of calls) {
    if (call.name === 'ToolSearch') { sawToolSearch = call; continue; }
    if (call.name === 'DeferExecuteTool') {
      let args = {};
      try { args = JSON.parse(call.arguments || '{}'); } catch { /* empty */ }
      const rawName = args.toolName || args.tool_name || args.name || '';
      const name = resolveToolName(rawName, tools) || String(rawName);
      let params = args.params ?? args.arguments ?? args.input ?? args.args ?? {};
      if (typeof params === 'string') {
        try { params = JSON.parse(params); } catch { params = { input: params }; }
      }
      if (!params || typeof params !== 'object' || Array.isArray(params)) params = {};
      real.push({ id: call.id, name, arguments: JSON.stringify(params) });
      continue;
    }
    const bare = resolveToolName(call.name, tools);
    if (bare) real.push({ id: call.id, name: bare, arguments: call.arguments || '{}' });
  }
  return { real, sawToolSearch };
}

// --- Error mapping -------------------------------------------------------------

export function mapV5Error(code, httpStatus = 0, upstreamMessage = '') {
  const c = String(code ?? '');
  const detail = upstreamMessage ? `（上游信息：${String(upstreamMessage).slice(0, 200)}）` : '';
  if (c === '5900000') {
    return {
      status: 502, retryFunction: true, code: c,
      message: `Trae v5 通道拒绝该模型/function 组合（5900000），切换 function 重试后仍失败，请确认该模型在账号可用列表内。${detail}`,
    };
  }
  if (c === '4026') {
    return {
      status: 400, retryFunction: false, code: c,
      message: `Trae v5 拒绝超长上下文（4026），请缩短对话历史后重试。${detail}`,
    };
  }

  return mapUpstreamError(code, httpStatus, upstreamMessage);
}

function errorJsonResponse(status, message) {
  return new Response(JSON.stringify({
    error: { message, type: 'upstream_error', code: String(status) },
  }), { status, headers: { 'Content-Type': 'application/json' } });
}

function extractFields(parsed) {
  if (!parsed || typeof parsed !== 'object') return { code: '', message: '' };
  const err = parsed.error && typeof parsed.error === 'object' ? parsed.error : {};
  const meta = parsed.ResponseMetadata?.Error || {};
  return {
    code: String(parsed.code ?? parsed.biz_code ?? err.code ?? meta.Code ?? ''),
    message: String(parsed.message || parsed.msg || err.message || meta.Message
      || (typeof parsed.error === 'string' ? parsed.error : '') || ''),
  };
}

// --- Streaming turn --------------------------------------------------------------
// One function attempt. Yields OpenAI SSE chunk strings; throws
// { v5RetryFunction, mapped } before any output when the function is refused,
// or { v5Absent: true } on HTTP 404 so the caller can fall back to v3.

async function postV5({ session, payload, fetchImpl, signal }) {
  const sealed = sealV5(JSON.stringify(payload));
  return fetchImpl(V5_HOST + V5_PATH, {
    method: 'POST',
    headers: v5Headers(session, sealed),
    body: sealed.body,
    signal,
    redirect: 'error',
  });
}

async function* runAttempt({ session, body, model, fn, fetchImpl, signal }) {
  const { payload: initial, tools } = buildV5Payload({ session, body, model, fn });
  const chunkId = `chatcmpl-${randomBytes(8).toString('hex')}`;
  const created = Math.floor(Date.now() / 1000);
  const chunk = (delta, finishReason = null, usage = null) => `data: ${JSON.stringify({
    id: chunkId, object: 'chat.completion.chunk', created, model,
    choices: [{ index: 0, delta, finish_reason: finishReason }],
    ...(usage ? { usage } : {}),
  })}\n\n`;

  let contextId = '';
  const historyIds = [];
  let usage = null;
  let emitted = false;
  let input = null; // continuation input; null = initial payload
  let bareRejections = 0;
  let reasoningOnlyRetries = 0;
  let resumedAfterCompaction = false;
  let sentText = false;

  for (let round = 0; round < 10; round++) {
    const payload = input === null ? initial
      : continuationPayload(initial, contextId, historyIds, input);
    let res;
    try {
      res = await postV5({ session, payload, fetchImpl, signal });
    } catch (err) {
      if (signal?.aborted) throw err;
      if (!emitted && round === 0) {
        throw { mapped: { status: 502, message: `Trae v5 upstream request failed: ${String(err?.message || err).slice(0, 300)}` } };
      }
      yield `data: ${JSON.stringify({ error: { message: `Trae v5 连接中断：${String(err?.message || err).slice(0, 200)}`, type: 'upstream_error', code: '502' } })}\n\n`;
      yield 'data: [DONE]\n\n';
      return;
    }
    if (!res.ok || !res.body) {
      const text = res.body ? await res.text().catch(() => '') : '';
      if (res.status === 404 && round === 0 && !emitted) throw { v5Absent: true };
      let fields = { code: '', message: '' };
      try { fields = extractFields(JSON.parse(text)); } catch { /* plain text */ }
      const mapped = await checkRejectedBalance(mapV5Error(fields.code, res.status, fields.message || text.slice(0, 200)), session, fetchImpl);
      if (!emitted && round === 0) throw { mapped };
      yield `data: ${JSON.stringify({ error: { message: mapped.message, type: 'upstream_error', code: String(mapped.status) } })}\n\n`;
      yield 'data: [DONE]\n\n';
      return;
    }

    const calls = new Map();
    let finishReason = '';
    let status = '';
    let roundText = false;
    let roundReasoning = false;
    let streamError = null;
    let bareRejected = false;

    for await (const { event, data } of readSseEvents(res)) {
      if (!data || typeof data !== 'object') continue;
      if (event === 'context_config' && data.context_id && !contextId) {
        contextId = String(data.context_id);
      } else if (event === 'history') {
        const hid = data.history?.history_id;
        if (hid && !historyIds.includes(hid)) historyIds.push(hid);
        const messages = data.history?.messages;
        const text = typeof messages === 'string' ? messages : JSON.stringify(messages || '');
        if (/not available in given tool list/i.test(text)) bareRejected = true;
      } else if (event === 'reasoning_delta' && typeof data.delta === 'string' && data.delta) {
        roundReasoning = true;
        if (!emitted) { emitted = true; yield chunk({ role: 'assistant', content: '' }); }
        yield chunk({ reasoning_content: data.delta });
      } else if (event === 'output_text_delta' && typeof data.delta === 'string' && data.delta) {
        sentText = true;
        roundText = true;
        if (!emitted) { emitted = true; yield chunk({ role: 'assistant', content: '' }); }
        yield chunk({ content: data.delta });
      } else if (event === 'tool_call_delta') {
        const id = String(data.tool_call_id || data.id || `call_${data.index ?? calls.size}`);
        const call = calls.get(id) || { id, name: '', arguments: '' };
        if (data.tool_name) call.name = String(data.tool_name);
        if (typeof data.arguments_delta === 'string') {
          call.arguments = mergeToolArgs(call.arguments, data.arguments_delta);
        }
        calls.set(id, call);
      } else if (event === 'token_usage') {
        const counts = data.usage ?? data;
        const prompt = Number(counts.prompt_tokens || counts.input_tokens) || 0;
        const completion = Number(counts.completion_tokens || counts.output_tokens) || 0;
        if (prompt || completion) {
          if (!usage) {
            usage = {
              prompt_tokens: prompt, completion_tokens: completion,
              reasoning_tokens: Number(data.reasoning_tokens) || 0,
              cached_tokens: Number(data.cache_read_input_tokens) || 0,
            };
          } else {
            usage.prompt_tokens = Math.max(usage.prompt_tokens, prompt);
            usage.completion_tokens += completion;
            usage.reasoning_tokens += Number(data.reasoning_tokens) || 0;
            usage.cached_tokens = Math.max(usage.cached_tokens, Number(data.cache_read_input_tokens) || 0);
          }
        }
      } else if (event === 'request_completion') {
        status = String(data.status || '');
        finishReason = String(data.finish_reason || data.stop_reason || (status === 'completed' ? 'stop' : ''));
      } else if (event === 'error' || data.error) {
        streamError = extractFields(data);
      }
    }

    // Reuse the existing v5 continuation only for a saved reasoning-only
    // turn. Never replay visible output or duplicate pending tool calls.
    if (status === 'compaction_required' && !streamError && !sentText &&
        roundReasoning && !calls.size && contextId && historyIds.length &&
        !resumedAfterCompaction && round < 9 && !signal?.aborted) {
      resumedAfterCompaction = true;
      input = {
        user_message: {
          messages: [{ type: 'text', text_content: 'Continue the pending request from the saved context.' }],
          materials: { goal: { reason: 4 }, session_initial_items: null },
          skill_list_changed: false,
        },
      };
      continue;
    }
    if (status === 'compaction_required' || String(streamError?.code) === '4026') {
      const error = {
        code: 'context_length_exceeded', type: 'invalid_request_error',
        message: 'Trae requires context compaction. Run /compact before continuing.',
      };
      if (!emitted) throw { contextError: error };
      yield `data: ${JSON.stringify({ error })}\n\n`;
      return;
    }
    if (streamError && streamError.code && streamError.code !== '0') {
      const mapped = await checkRejectedBalance(mapV5Error(streamError.code, 0, streamError.message), session, fetchImpl);
      if (!emitted && round === 0) throw { mapped };
      yield `data: ${JSON.stringify({ error: { message: mapped.message, type: 'upstream_error', code: String(mapped.status) } })}\n\n`;
      yield 'data: [DONE]\n\n';
      return;
    }
    if (!finishReason) {
      const mapped = status && status !== 'completed'
        ? mapV5Error('', 502, `v5 turn ended with status ${status}`)
        : { status: 502, message: 'Trae v5 流在回合完成前结束，请重试。' };
      if (!emitted && round === 0) throw { mapped };
      yield `data: ${JSON.stringify({ error: { message: mapped.message, type: 'upstream_error', code: String(mapped.status) } })}\n\n`;
      yield 'data: [DONE]\n\n';
      return;
    }

    const { real, sawToolSearch } = unwrapCalls([...calls.values()], tools);

    // ToolSearch round: answer it ourselves and continue the same context.
    if (sawToolSearch && !real.length && finishReason === 'tool_calls' && contextId) {
      input = {
        tool_results: {
          results: toolSearchResults(sawToolSearch, tools),
          materials: { goal: { reason: 4 }, session_initial_items: null },
        },
      };
      continue;
    }
    // Bare-name call refused / tool_calls finish with no usable call: remind
    // the model of the two-step protocol, at most twice.
    if (tools.length && !real.length && contextId && bareRejections < 2
      && (bareRejected || finishReason === 'tool_calls')) {
      bareRejections++;
      input = {
        user_message: {
          messages: [{
            type: 'text',
            text_content: 'Your tool call was refused because deferred tools cannot be called by bare name. '
              + 'Call ToolSearch with {"tool_names": ["<tool name>"]} first, then DeferExecuteTool '
              + 'with {"toolName": "<tool name>", "params": { ...arguments... }}.',
          }],
          materials: { goal: { reason: 4 }, session_initial_items: null },
          skill_list_changed: false,
        },
      };
      continue;
    }
    // Reasoning-only round: ask for the answer itself, at most three times.
    if (!roundText && !real.length && roundReasoning && contextId && reasoningOnlyRetries < 3) {
      reasoningOnlyRetries++;
      input = {
        user_message: {
          messages: [{
            type: 'text',
            text_content: 'Please now write the final answer directly, or call a tool if you need one.',
          }],
          materials: { goal: { reason: 4 }, session_initial_items: null },
          skill_list_changed: false,
        },
      };
      continue;
    }

    if (!emitted) { emitted = true; yield chunk({ role: 'assistant', content: '' }); }
    if (real.length) {
      yield chunk({
        tool_calls: real.map((c, i) => ({
          index: i, id: c.id, type: 'function',
          function: { name: c.name, arguments: c.arguments },
        })),
      });
      finishReason = 'tool_calls';
    }
    const usageOut = usage ? {
      prompt_tokens: usage.prompt_tokens,
      completion_tokens: usage.completion_tokens,
      total_tokens: usage.prompt_tokens + usage.completion_tokens,
      ...(usage.reasoning_tokens ? { completion_tokens_details: { reasoning_tokens: usage.reasoning_tokens } } : {}),
      ...(usage.cached_tokens ? { prompt_tokens_details: { cached_tokens: usage.cached_tokens } } : {}),
    } : null;
    yield chunk({}, finishReason || 'stop', usageOut);
    yield 'data: [DONE]\n\n';
    return;
  }

  yield `data: ${JSON.stringify({ error: { message: 'Trae v5 工具发现轮次过多（>10），已终止。', type: 'upstream_error', code: '502' } })}\n\n`;
  yield 'data: [DONE]\n\n';
}

// v5-first chat stream. Function candidates: solo_agent first (the shape the
// ToolSearch bridge is verified on), then the route's function, then the
// preference order. A 5900000 / wrong-function refusal before any output
// retries the next function; HTTP 404 means the host has no v5 endpoint and
// the caller should fall back to v3 (signalled via { v5Absent } rejection
// only when fallbackV3 is not supplied).
export async function openV5ChatStream({ session, body, model, fetchImpl = fetch, signal, fallbackV3 = null }) {
  const routeFn = body.function || 'solo_work_lite';
  const candidates = [...new Set(['solo_agent', routeFn, ...MODEL_FUNCTIONS])];
  let lastMapped = null;
  for (const fn of candidates) {
    const gen = runAttempt({ session, body, model, fn, fetchImpl, signal });
    // Pull the first chunk eagerly so pre-output refusals can still retry
    // another function (or fall back) instead of opening a broken stream.
    let first;
    try {
      first = await gen.next();
    } catch (err) {
      if (err?.contextError) {
        return Response.json({ error: err.contextError }, { status: 400 });
      }
      if (err?.v5Absent) {
        if (fallbackV3) return fallbackV3();
        return errorJsonResponse(502, 'Trae v5 端点不存在（404），且未配置 v3 回落。');
      }
      if (err?.mapped) {
        lastMapped = err.mapped;
        if (err.mapped.retryFunction) continue;
        return errorJsonResponse(err.mapped.status, err.mapped.message);
      }
      throw err;
    }
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        try {
          if (!first.done && first.value) controller.enqueue(encoder.encode(first.value));
          for await (const piece of gen) controller.enqueue(encoder.encode(piece));
        } catch (err) {
          controller.error(err);
          return;
        }
        controller.close();
      },
      cancel() { gen.return?.().catch(() => {}); },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
    });
  }
  return errorJsonResponse(lastMapped?.status || 502,
    lastMapped?.message || 'Trae v5 上游错误');
}
