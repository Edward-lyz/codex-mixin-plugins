// Trae CN `create_agent_task` transport for the Codex Mixin Trae plugin.
// Keeps the Mixin plugin protocol (provider.fetch -> OpenAI chat SSE) intact while
// using the official IDE's task channel instead of the blocked `llm_utils_chat`.
//
// Protocol facts (endpoint, AES-256-GCM payload sealing, SSE event names, MCP
// tool mapping) were learned from public community implementations and adapted
// to Mixin's stateless node_stdio handler model.

import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { CONSTANTS } from './trae.mjs';
import { LIMITS, createGuard, sanitizeMessages } from './safety.mjs';

const TASK_PATH = '/api/agent/v3/create_agent_task';
const TASK_ORIGINS = [
  'https://api5-normal.mchost.guru',
  'https://trae-api-cn.mchost.guru',
];
const BASE_KEY_HEX = '6195f24ca4d430f8a4833de7db8dac37d148a084e7464a351ffa68585c16b955';
const CLIENT_VERSION = '3.4.38';
const CLIENT_CODE = '20261124';
const TRAE_SLOT_PREFIX = '__trae_client_tool_slot_';
const MAX_WIRE = 8 * 1024 * 1024;
const MAX_PLAIN = LIMITS.plainBytes;
const guard = createGuard();
const TOOL_NOTE = 'Available tools: %s.\nOnly these can be run in this conversation. Call one through run_mcp, with server_name "client" and tool_name exactly as written here.';

function safeDecode(v) { try { return decodeURIComponent(v); } catch { return v; } }

/** AES-256-GCM payload seal: key = BASE_KEY first 8 bytes XOR 8-byte random salt; AAD = unix seconds. */
export function sealPayload(plain, { salt = randomBytes(8), nonce = randomBytes(12), at = Math.floor(Date.now() / 1000) } = {}) {
  const key = Buffer.from(BASE_KEY_HEX, 'hex');
  for (let i = 0; i < 8; i++) key[i] ^= salt[i];
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(String(at), 'ascii'));
  const ct = Buffer.concat([cipher.update(Buffer.from(plain, 'utf8')), cipher.final()]);
  return {
    body: Buffer.concat([nonce, ct, cipher.getAuthTag()]).toString('base64'),
    pin: Buffer.from(salt).toString('hex'),
    at: String(at),
  };
}

/** Stable 15-digit device id + 64-hex machine id expected by the CN task gateway. */
export function taskIdentity(session) {
  const uid = String(session?.uid || '');
  const rawDevice = String(session?.deviceId || '');
  const deviceId = /^\d{15}$/.test(rawDevice)
    ? rawDevice
    : (() => {
        const hash = createHash('sha256').update(`trae-cn-device\0${rawDevice}\0${uid}`).digest('hex');
        const n = BigInt('0x' + hash.slice(0, 30));
        return String(100_000_000_000_000n + (n % 900_000_000_000_000n));
      })();
  const machineId = /^[0-9a-f]{64}$/i.test(String(session?.machineId || ''))
    ? String(session.machineId).toLowerCase()
    : createHash('sha256').update(`trae-cn-machine\0${rawDevice}\0${uid}`).digest('hex');
  return { uid, deviceId, machineId };
}

function taskHeaders(session, identity, sealed) {
  const trace = randomBytes(16).toString('hex');
  const span = randomBytes(8).toString('hex');
  const token = session.accessToken;
  return {
    'Content-Type': 'application/json',
    Accept: sealed ? 'text/event-stream' : 'application/json',
    ...(sealed ? { 'Accept-Encoding': 'identity' } : {}),
    'User-Agent': 'TraeClient/TTNet',
    Authorization: `Cloud-IDE-JWT ${token}`,
    'X-Cloudide-Token': token,
    'X-Ide-Token': token,
    'X-Uid': identity.uid,
    'X-App-Id': CONSTANTS.appId,
    'App-Version': CLIENT_VERSION,
    'X-App-Version': CLIENT_VERSION,
    'X-Ide-Version': CLIENT_VERSION,
    'X-Ide-Version-Code': CLIENT_CODE,
    'X-App-Version-Code': CLIENT_CODE,
    'X-Ide-Version-Type': 'stable',
    'X-Plugin-Channel': 'stable_cn',
    'Package-Type': 'stable_cn',
    'X-Device-Id': identity.deviceId,
    'X-Machine-Id': identity.machineId,
    'X-Device-Type': 'mac',
    'X-Device-Cpu': 'Apple',
    'X-OS-Version': 'macOS',
    'X-Device-Brand': encodeURIComponent('All Series'),
    'Request-Traffic-Type': 'prod',
    'X-User-Region': 'CN',
    'X-Harness': '1',
    'X-Bridge-Transport': 'aha',
    'X-Agent-Host-Type': '0',
    'X-Lgw-Req-Sdk-Type': '3',
    'X-Custom-Trace-Id': trace,
    'X-Helios': '1:abc:def',
    'X-Medusa': 'mabc',
    Traceparent: `00-${trace}-${span}-01`,
    'X-Flow-Traceparent': `04-${trace}-${span}-01`,
    'X-Request-Id': 'req_' + randomUUID(),
    'X-Trae-Request-Id': randomUUID(),
    ...(sealed ? { 'X-Request-Pin': sealed.pin, 'X-Requested-At': sealed.at, 'X-Requested-At-Ms': String(Date.now()) } : {}),
  };
}

function partText(p) {
  if (typeof p === 'string') return p;
  if (!p || typeof p !== 'object') return '';
  if (['text', 'input_text', 'output_text'].includes(p.type) || (!p.type && 'text' in p)) return String(p.text ?? p.content ?? '');
  return '';
}
function partsOf(content) {
  if (content == null) return [];
  if (typeof content === 'string') return [content];
  return Array.isArray(content) ? content : [content];
}

/** Flatten multi-turn OpenAI messages into a single task prompt + system rules. */
export function flattenTaskMessages(messages) {
  if (!Array.isArray(messages)) return null;
  const names = new Map();
  for (const m of messages) {
    for (const tc of Array.isArray(m?.tool_calls) ? m.tool_calls : []) {
      const fn = tc?.function ?? tc?.function_call;
      if (tc?.id && (fn?.name ?? tc?.name)) names.set(String(tc.id), String(fn?.name ?? tc?.name));
    }
  }
  const said = (content) => partsOf(content)
    .map((p) => {
      if (p && typeof p === 'object' && (p.type === 'image_url' || p.type === 'image' || p.image_url != null)) {
        return '[图片（当前任务通道未上传该图片）]';
      }
      return partText(p);
    })
    .filter(Boolean).join('\n').trim();
  const blocks = [];
  const system = [];
  for (const m of messages) {
    if (!m || typeof m !== 'object') continue;
    const role = String(m.role ?? 'user').toLowerCase();
    if (role === 'system' || role === 'developer') {
      const t = said(m.content);
      if (t) system.push(t);
      continue;
    }
    if (role === 'user') blocks.push(said(m.content));
    else if (role === 'assistant') {
      let out = said(m.content) || '';
      for (const tc of Array.isArray(m.tool_calls) ? m.tool_calls : []) {
        const fn = tc?.function ?? tc?.function_call ?? {};
        const name = String(fn.name ?? tc?.name ?? '').trim();
        let args = fn.arguments;
        if (args && typeof args === 'object') args = JSON.stringify(args);
        out += (out ? '\n' : '') + `[Assistant called tool ${name} (call_id=${tc?.id ?? ''}) with arguments: ${args ?? ''}]`;
      }
      blocks.push(out);
    } else if (role === 'tool' || role === 'function') {
      const id = String(m.tool_call_id ?? '');
      const name = String(m.name ?? names.get(id) ?? '').trim();
      blocks.push(`[Tool result (call_id=${id}${name ? ', name=' + name : ''})]\n` + said(m.content));
    } else blocks.push(said(m.content));
  }
  if (!blocks.length) return null;
  return { prompt: blocks.join('\n\n'), system: system.join('\n\n') };
}

function offeredTools(tools, toolChoice) {
  if (!Array.isArray(tools) || toolChoice === 'none') return [];
  let only = '';
  if (typeof toolChoice === 'string' && !['auto', 'required', 'any', ''].includes(toolChoice)) only = toolChoice;
  else if (toolChoice && typeof toolChoice === 'object') only = String(toolChoice.function?.name ?? toolChoice.name ?? '');
  const seen = new Set();
  const out = [];
  for (const t of tools) {
    const fn = t?.function && typeof t.function === 'object' ? t.function : t;
    const name = String(fn?.name ?? '').trim();
    if (!name || name.startsWith(TRAE_SLOT_PREFIX) || seen.has(name) || (only && name !== only)) continue;
    seen.add(name);
    let schema = fn.parameters ?? { type: 'object', properties: {} };
    if (typeof schema !== 'string') schema = JSON.stringify(schema);
    else { try { JSON.parse(schema); } catch { schema = JSON.stringify({ type: 'object', properties: {} }); } }
    out.push({ name, full_label: 'client_' + name, description: String(fn.description ?? ''), input_schema: schema });
  }
  return out;
}

function availableToolList(mcpTools) {
  // Upstream rejects the task when this list is empty; keep the 16 placeholder slots
  // that the official IDE always sends.
  const names = mcpTools.map((t) => t.full_label);
  while (names.length < 16) names.push(TRAE_SLOT_PREFIX + names.length);
  return names;
}

function dayInfo(now) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'long',
  });
  const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, stamp: `${p.year}${p.month}${p.day} 00:00:00, ${p.weekday}` };
}

function renderVariables(identity, model, prompt, system, now) {
  const d = dayInfo(now);
  // NOTE: the upstream validates these variables against a fixed schema; keep every
  // key present (even empty) or the task is rejected with 4011 U002. Only the VALUES
  // are safe to adjust (e.g. macOS fingerprint instead of Windows).
  return {
    agent_name: 'Agent', agent_type: 'solo_agent', is_solo_mode: true, is_in_chat_mode: false,
    is_in_plan_v2: true, finish_tool_name: 'finish', response_can_be_text: true, native_function_call: true,
    is_auto_mode: false, powered_by: model, date: d.date, current_time: d.stamp,
    user_timezone: 'Asia/Shanghai', workspace_folder: '', workspace_folders: '',
    workspace_rule: '', global_rule: '', left_turns: null,
    enable_multi_agent_reader: false, sub_agents: null, parent_agent_instruction: null,
    user_auto_run_prompt: null, custom_agent_prompt: system || null,
    system_type: 'Darwin', locale: 'zh-cn', language_settings: 'zh-cn', environment_context: '',
    os_version: 'macOS', available_commands: null, actived_environments: '', supported_environments: '',
    init_env_enabled: 'true', has_terminal_info: true, max_terminals_count: 5, available_terminals_count: 0,
    available_terminals: '<available_terminal>\nNo available terminals. Running command will automatically create a new terminal.\n</available_terminal>',
    terminal_shell_type: 'zsh', memory_info: null, project_chat_memory_folder: '', chat_memory_folder: '',
    project_id_for_chat_memory: '', enable_chat_memory_with_history: false, enable_todo_list: true,
    empty_todo_list: true, current_filename: '', brand: 'Trae', hash_workspace: false, hash_code: 0,
    hash_file: 0, hash_folder: 0, is_command: false, identifier: '', is_inline_chat: false,
    badge_clickable: true, workspace_path: '', file_path: null, is_workspace_folder_changed: false,
    is_worktree: false, home_dir: '', unique_user_id: identity.deviceId || identity.uid,
    workspace_id: '', user_data_dir: '', skills_dir: null, vm_session_base_dir: null, work_dir: null,
    upload_dir: null, design_libraries_dir: null, enable_terminal_tool: null, enable_plan_mode: null,
    language: '', raw_input: prompt, input: prompt, doc_type: '', sandbox_mode_enabled: 'true',
    sandbox_filesystem_config: '', sandbox_network_config: null, ralph_loop_context: null,
    is_scheduled_task: null,
  };
}

function uuidFromHash(text) {
  const b = Buffer.from(createHash('sha256').update(text).digest().subarray(0, 16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = b.toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function buildTaskBody({ session, identity, model, effort, prompt, system, conversationId, sessionId, mcpTools }) {
  const query = JSON.stringify([{ type: 'text', data: { content: prompt } }]);
  const body = {
    agent_id: null, tunnel_id: null, is_custom_model: false, provider: '',
    conversation_id: conversationId, session_id: sessionId,
    user_id: identity.uid, device_id: identity.deviceId,
    ide_version: CLIENT_VERSION, plugin_channel: 'stable_cn',
    agent_type: 'solo_agent', function: 'solo_agent', config_name: model, model_name: model,
    config_source: 1, agent_version: 'v3', mode_type: 2, is_solo_mode: true,
    session_type: 'side_chat', permission_profile_id: 'auto_approval',
    extra: { auth_token: session.accessToken, user_scope: 'marscode' },
    query,
    user_input: { id: randomBytes(12).toString('hex'), messages: [{ type: 'text', text_content: prompt }], query },
    history_id_list: [], missing_history: null,
    available_tool_list: availableToolList(mcpTools),
    mcp_tool_list: mcpTools.length ? [{ server_name: 'client', defer_loading_server_name: 'client', tools: mcpTools }] : [],
    mcp_tool_name: mcpTools.length ? { client: mcpTools.map((t) => t.name) } : {},
    render_context: { variables: JSON.stringify(renderVariables(identity, model, prompt, system, new Date())), references: {} },
    request_seq: 1, queue_id: null, custom_agent_list: [], custom_subagent_info: {},
    extra_config: {
      disable_parallel_agent: true, enable_todo_list: true, enable_core_memory: false,
      enable_ask_user_question_tool_user_config: true, enable_init_command_user_config: false,
      enable_chat_memory_user_config: false, enable_cloud_memory_client_config: false,
      disable_exit_plan_mode_tool: true, visible_session_ids: null, hooks_configured: false,
    },
    skill_list: [], skill_list_changed: false, access_type: 0, is_remote_req: false,
    mcp_folder_base_path: '', enable_decouple_model_extra_config: true, history_message_limit: 600,
    raw_rules: system ? [{ file_path: 'SYSTEM_INSTRUCTIONS.md', content: system, rule_type: 'always_apply' }] : [],
  };
  if (effort) body.reasoning_effort_level = String(effort);
  return body;
}

function createSseReader() {
  const decoder = new TextDecoder();
  let buf = '', name = '', dataLines = [];
  function flush(out) {
    if (name || dataLines.length) {
      const raw = dataLines.join('\n');
      let data = raw;
      if (raw) { try { data = JSON.parse(raw); } catch { /* plain text */ } }
      if (name || raw) out.push({ event: name || 'message', data });
    }
    name = ''; dataLines = [];
  }
  function line(value, out) {
    if (value.endsWith('\r')) value = value.slice(0, -1);
    if (!value) flush(out);
    else if (value.startsWith('event:')) name = value.slice(6).trim();
    else if (value.startsWith('data:')) dataLines.push(value.slice(value[5] === ' ' ? 6 : 5));
  }
  return {
    push(bytes) {
      buf += decoder.decode(bytes, { stream: true });
      const out = [];
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const part = buf.slice(0, idx); buf = buf.slice(idx + 1);
        line(part, out);
      }
      return out;
    },
    end() {
      if (buf) line(buf, []);
      const out = [];
      flush(out);
      return out;
    },
  };
}

function mergeTaskArguments(pieces, strict = false) {
  const strings = pieces.filter((p) => typeof p === 'string' && p !== '');
  if (strings.length) {
    try {
      const whole = JSON.parse(strings.join(''));
      if (whole && typeof whole === 'object' && !Array.isArray(whole)) return whole;
    } catch {
      if (strings.length > 1 && strings.every((v, i) => !i || v.startsWith(strings[i - 1]))) {
        try {
          const snapshot = JSON.parse(strings.at(-1));
          if (snapshot && typeof snapshot === 'object' && !Array.isArray(snapshot)) return snapshot;
        } catch { /* fall through */ }
      }
    }
  }
  const keys = new Map();
  for (const piece of pieces) {
    let o = piece;
    if (typeof o === 'string') {
      try { o = JSON.parse(o); } catch { if (strict) return undefined; continue; }
    }
    if (!o || typeof o !== 'object' || Array.isArray(o)) { if (strict) return undefined; continue; }
    for (const [k, v] of Object.entries(o)) {
      const slot = keys.get(k) ?? { s: '', str: false, raw: undefined };
      keys.set(k, slot);
      if (typeof v === 'string') {
        if (strict && slot.raw !== undefined) return undefined;
        if (!v && slot.str) continue;
        slot.str = true;
        slot.s = slot.s && v.startsWith(slot.s) ? v : slot.s + v;
      } else {
        if (strict && slot.str) return undefined;
        if ((k === 'args' || k === 'arguments') && v && typeof v === 'object' && !Array.isArray(v) &&
            slot.raw && typeof slot.raw === 'object' && !Array.isArray(slot.raw)) {
          for (const [field, value] of Object.entries(v)) slot.raw[field] = value;
        } else slot.raw = v && typeof v === 'object' && !Array.isArray(v) ? { ...v } : v;
      }
    }
  }
  const out = {};
  for (const [k, slot] of keys) Object.defineProperty(out, k, { value: slot.str ? slot.s : slot.raw, enumerable: true });
  return out;
}

function unwrapCall(name, args, declared) {
  if (name !== 'run_mcp' || !args || typeof args !== 'object') return { name, args: args && typeof args === 'object' ? args : {} };
  let inner = String(args.tool_name ?? args.name ?? '').trim();
  if (!inner) return undefined;
  if (!declared.has(inner) && inner.startsWith('client_') && declared.has(inner.slice(7))) inner = inner.slice(7);
  let a = args.args ?? args.arguments;
  if (typeof a === 'string') { try { a = JSON.parse(a); } catch { return undefined; } }
  if (a != null && (typeof a !== 'object' || Array.isArray(a))) return undefined;
  return { name: inner, args: a ?? {} };
}

const plainToolName = (name) => String(name).toLowerCase().replace(/[\s_.-]+/g, '');
function mapToDeclared(name, declared) {
  if (declared.has(name)) return name;
  if (name.startsWith('client_') && declared.has(name.slice(7))) return name.slice(7);
  const p = plainToolName(name);
  const candidates = [...declared].filter((d) => plainToolName(d) === p);
  return candidates.length === 1 ? candidates[0] : name;
}

const FINISH_MAP = { end_turn: 'stop', tool_use: 'tool_calls', tool_calls: 'tool_calls', stop: 'stop', max_tokens: 'length', length: 'length', content_filter: 'content_filter' };

/** Translate create_agent_task SSE into the normalized events consumed by createSseConverter. */
export function createTaskTranslator({ tools = [], declaredTools = [] } = {}) {
  const inner = createSseReader();
  const declared = new Set();
  const required = new Map();
  for (const t of declaredTools) {
    const name = String(t?.function?.name ?? '').trim();
    if (!name) continue;
    declared.add(name);
    const schema = typeof t.function?.parameters === 'string' ? safeJson(t.function.parameters) : t.function?.parameters;
    if (Array.isArray(schema?.required)) required.set(name, schema.required);
  }
  for (const t of tools) {
    const name = String(t?.name ?? '').trim();
    if (name && !declared.has(name)) declared.add(name);
  }
  const calls = new Map(), ids = new Map(), indexes = new Map(), usages = [];
  const state = { ended: false, failed: false, errorCode: undefined, errorMessage: '', sawProductive: false, denied: false };

  function flushTerminal(data = {}) {
    if (state.ended) return [];
    state.ended = true;
    const out = [];
    const reason = String(data?.finish_reason ?? data?.stop_reason ?? '').trim().toLowerCase();
    if (['error', 'failed', 'cancelled', 'canceled'].includes(reason)) {
      state.failed = true;
      state.errorMessage ||= 'Trae 任务未正常完成';
    }
    const callList = [];
    if (!state.failed) {
      for (const slot of calls.values()) {
        const merged = mergeTaskArguments(slot.pieces, true);
        const u = merged && unwrapCall(slot.name, merged, declared);
        const finalName = u && mapToDeclared(u.name, declared);
        if (!finalName || !declared.has(finalName) || required.get(finalName)?.some((k) => !Object.hasOwn(u.args, k))) {
          state.failed = true;
          state.errorMessage = 'Trae 工具名未声明或参数不完整，本轮未提交工具调用';
          break;
        }
        callList.push({
          index: callList.length,
          id: slot.id || 'call_' + randomBytes(12).toString('hex'),
          type: 'function',
          function: { name: finalName, arguments: JSON.stringify(u.args) },
        });
      }
    }
    if (!state.failed && callList.length) out.push({ event: 'output', data: { tool_calls: callList } });
    const usage = aggregateUsage(usages);
    if (usage) out.push({ event: 'token_usage', data: usage });
    if (state.failed || (!callList.length && !state.sawProductive)) {
      state.failed = true;
      out.push({ event: 'error', data: { message: state.errorMessage || 'Trae agent task 未返回任何文本或工具调用' } });
    }
    const finalReason = state.failed ? 'error' : callList.length ? 'tool_calls' : FINISH_MAP[reason] || 'stop';
    out.push({ event: 'done', data: { finish_reason: finalReason } });
    return out;
  }

  function handleRaw({ event, data }) {
    const name = String(event || 'message');
    const d = data && typeof data === 'object' && !Array.isArray(data) ? data : null;
    const isBareError = name === 'message' && (d ? !d.thought && !d.content && !d.response && (d.code != null || d.error != null) : typeof data === 'string');
    if (name === 'error' || isBareError) {
      if (state.ended) return [];
      const e = d?.error && typeof d.error === 'object' ? d.error : {};
      const text = [d?.message, d?.msg, d?.detail, d?.error_msg, e.message, e.msg, e.detail,
        typeof data === 'string' ? data : '', typeof d?.error === 'string' ? d.error : ''].filter(Boolean).join(' ');
      const rawCode = Number(d?.code ?? e.code);
      const code = Number.isFinite(rawCode) && rawCode !== 0 ? rawCode : undefined;
      state.ended = true; state.failed = true; state.errorCode = code;
      state.denied = code === 4011 || /access_rejected\s*\[\s*U002\s*\]/i.test(text);
      state.errorMessage = text.slice(0, 400) || (d ? JSON.stringify(d).slice(0, 300) : 'Trae upstream error');
      return [{ event: 'error', data: { message: state.errorMessage } }, { event: 'done', data: { finish_reason: 'error' } }];
    }
    if (state.ended || !d) return [];
    if (name === 'thought') {
      const reasoning = typeof d.reasoning_content === 'string' ? d.reasoning_content : '';
      const text = typeof d.thought === 'string' ? d.thought : '';
      if (text) state.sawProductive = true;
      if (!reasoning && !text) return [];
      return [{ event: 'output', data: { ...(reasoning ? { reasoning_content: reasoning } : {}), ...(text ? { response: text } : {}) } }];
    }
    if (name === 'output' || name === 'message') {
      const reasoning = typeof d.reasoning_content === 'string' ? d.reasoning_content : '';
      const text = typeof d.response === 'string' && d.response ? d.response : typeof d.content === 'string' ? d.content : '';
      if (text) state.sawProductive = true;
      if (!reasoning && !text) return [];
      return [{ event: 'output', data: { ...(reasoning ? { reasoning_content: reasoning } : {}), ...(text ? { response: text } : {}) } }];
    }
    if (name === 'tool_call') {
      const id = String(d.toolcall_id ?? d.tool_call_id ?? d.toolCallId ?? '').trim();
      const tname = String(d.tool_name ?? d.name ?? '').trim();
      const index = Number.isInteger(d.index) ? d.index : undefined;
      const key = id ? 'id:' + id : index !== undefined ? 'index:' + index : 'name:' + tname;
      let slot = ids.get(id) ?? calls.get(key) ?? (index !== undefined ? indexes.get(index) : undefined);
      if (!slot && !id && !tname && calls.size === 1) slot = calls.values().next().value;
      if (!slot && !id && !tname) throw new Error('Trae 工具参数缺少调用标识');
      if (!slot) { slot = { id, name: tname, pieces: [] }; calls.set(key, slot); }
      if (id) { slot.id = id; ids.set(id, slot); }
      if (index !== undefined) indexes.set(index, slot);
      if (tname) slot.name = tname;
      const args = d.arguments ?? d.args;
      if (args != null && args !== '') {
        const piece = typeof args === 'string' ? args : JSON.stringify(args);
        slot.pieces.push(piece);
        if (slot.pieces.length > 65536) throw new RangeError('Trae 工具参数超限');
      }
      return [];
    }
    if (name === 'token_usage') { usages.push(d); return []; }
    if (name === 'turn_completion' || name === 'done' || name === 'chat_done') return flushTerminal(d);
    return [];
  }

  return {
    state,
    push(bytes) { return inner.push(bytes).flatMap(handleRaw); },
    end() {
      const out = inner.end().flatMap(handleRaw);
      if (state.ended) return out;
      state.failed = true;
      state.errorMessage ||= 'Trae agent task 流在完成事件前中断';
      return [...out, ...flushTerminal({ finish_reason: 'error' })];
    },
  };
}

function safeJson(s) { try { return JSON.parse(s); } catch { return undefined; } }
function aggregateUsage(events) {
  if (!events.length) return undefined;
  let prompt = 0, completion = 0, got = false;
  for (const e of events) {
    const p = Number(e.prompt_tokens) || 0;
    const c = Number(e.completion_tokens) || 0;
    if (p || c) got = true;
    if (p > prompt) prompt = p;
    completion += c;
  }
  return got ? { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion } : undefined;
}

function sseText(ev) {
  return `event: ${ev.event}\ndata: ${JSON.stringify(ev.data)}\n\n`;
}

function codeFromText(text) {
  try { const j = JSON.parse(text); const c = Number(j?.code ?? j?.error?.code); return Number.isFinite(c) && c !== 0 ? c : undefined; }
  catch { return undefined; }
}

/** Safety wrapper: pace requests, scrub local context & secrets, and audit locally. */
export async function runAgentTask(args) {
  const blocked = await guard.pace();
  if (blocked) return blocked;
  const started = Date.now();
  const { messages, stats } = sanitizeMessages(args.body?.messages);
  stats.tools = { originalCount: Array.isArray(args.body?.tools) ? args.body.tools.length : 0 };
  let res;
  try {
    res = await runAgentTaskInner({ ...args, body: { ...args.body, messages } });
  } catch (err) {
    guard.record({ model: args.body?.model, safety: stats, status: 'exception', error: String(err?.message || err).slice(0, 200), elapsedMs: Date.now() - started });
    throw err;
  }
  const usage = res.status < 400 ? (res.__usage || null) : null;
  guard.record({
    model: args.body?.model,
    safety: stats,
    status: res.status,
    usage,
    error: res.status >= 400 ? String(res.headers.get('x-trae-error') || '').slice(0, 200) : undefined,
    elapsedMs: Date.now() - started,
  });
  return res;
}

/** Run one create_agent_task request and return an OpenAI chat SSE Response (or JSON error Response). */
async function runAgentTaskInner({ session, body, signal, createSseConverter, fetchImpl = fetch }) {
  const model = String(body.model || CONSTANTS.defaultModel);
  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const flat = flattenTaskMessages(rawMessages);
  if (!flat) return jsonError('Trae agent task: no messages', 400);

  const identity = taskIdentity(session);
  const mcpTools = offeredTools(body.tools, body.tool_choice);
  const prompt = mcpTools.length ? flat.prompt + '\n\n' + TOOL_NOTE.replace('%s', mcpTools.map((t) => t.name).join(', ')) : flat.prompt;
  const convBase = JSON.stringify(['trae-mixin', identity.uid, identity.deviceId, model,
    rawMessages.slice(0, 3).map((m) => String(m?.content ?? '').slice(0, 120)).join('|')]);
  const taskBody = buildTaskBody({
    session, identity, model, effort: body.reasoning_effort,
    prompt, system: flat.system,
    conversationId: uuidFromHash(convBase),
    sessionId: randomBytes(12).toString('hex'),
    mcpTools,
  });
  const plain = JSON.stringify(taskBody);
  if (Buffer.byteLength(plain) > MAX_PLAIN) return jsonError('Trae agent task: request too large', 413);
  const sealed = sealPayload(plain);

  // Network-level origin fallback only; business rejections are never retried (avoids double billing).
  let upstream = null, lastErr = null;
  for (const origin of TASK_ORIGINS) {
    try {
      upstream = await fetchImpl(origin + TASK_PATH, {
        method: 'POST',
        headers: taskHeaders(session, identity, sealed),
        body: sealed.body,
        signal,
        redirect: 'error',
      });
      break;
    } catch (err) {
      lastErr = err;
      if (signal?.aborted) throw err;
    }
  }
  if (!upstream) return jsonError(`Trae task gateway unreachable: ${String(lastErr?.message || lastErr).slice(0, 200)}`, 502);

  if (!upstream.ok || !upstream.body) {
    const text = await upstream.text().catch(() => '');
    const code = codeFromText(text);
    const status = upstream.status >= 400 ? upstream.status : 502;
    return new Response(JSON.stringify({
      error: { message: `Trae upstream HTTP ${status}: ${text.slice(0, 300)}`, type: 'upstream_error', code: String(code ?? '') },
    }), { status, headers: { 'Content-Type': 'application/json', 'x-trae-error': `http_${status}_${code ?? ''}` } });
  }

  const contentType = upstream.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const text = await upstream.text().catch(() => '');
    const code = codeFromText(text);
    return new Response(JSON.stringify({
      error: { message: `Trae upstream rejected task: ${text.slice(0, 300)}`, type: 'upstream_error', code: String(code ?? '') },
    }), { status: code === 4011 ? 429 : 502, headers: { 'Content-Type': 'application/json', 'x-trae-error': `rejected_${code ?? ''}` } });
  }

  const translator = createTaskTranslator({ tools: mcpTools, declaredTools: body.tools });
  const converter = createSseConverter(model);
  const encoder = new TextEncoder();
  const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  const stream = new ReadableStream({
    async start(controller) {
      const reader = upstream.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          for (const ev of translator.push(value)) {
            if (ev.event === 'token_usage' && ev.data) {
              usage.prompt_tokens = Math.max(usage.prompt_tokens, Number(ev.data.prompt_tokens) || 0);
              usage.completion_tokens += Number(ev.data.completion_tokens) || 0;
              usage.total_tokens = usage.prompt_tokens + usage.completion_tokens;
            }
            for (const chunk of converter.push(sseText(ev))) controller.enqueue(encoder.encode(chunk));
          }
        }
        for (const ev of translator.end()) {
          if (ev.event === 'token_usage' && ev.data) {
            usage.prompt_tokens = Math.max(usage.prompt_tokens, Number(ev.data.prompt_tokens) || 0);
            usage.completion_tokens += Number(ev.data.completion_tokens) || 0;
            usage.total_tokens = usage.prompt_tokens + usage.completion_tokens;
          }
          for (const chunk of converter.push(sseText(ev))) controller.enqueue(encoder.encode(chunk));
        }
        for (const chunk of converter.finish()) controller.enqueue(encoder.encode(chunk));
      } catch (err) {
        controller.error(err);
        return;
      }
      controller.close();
    },
    cancel() { upstream.body?.cancel().catch(() => {}); },
  });
  const response = new Response(stream, { status: 200, headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' } });
  response.__usage = usage;
  return response;
}

function jsonError(message, status) {
  return new Response(JSON.stringify({ error: { message, type: 'upstream_error' } }),
    { status, headers: { 'Content-Type': 'application/json' } });
}
