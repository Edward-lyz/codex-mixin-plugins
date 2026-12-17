// Schema 1 compatibility entry for `provider-catalog`.
//
// Older hosts spawn node_stdio plugins without a plugin.handshake and dispatch
//   action.run { plugin_id, settings, secrets, payload: { action_id, params } }
// over one JSON-RPC request per line, expecting an ActionExecutionResult back.
import { createInterface } from 'node:readline';
import { handleAction } from './tools.mjs';

const handlers = {
  'action.run': async (params) => {
    const payload = params?.payload && typeof params.payload === 'object' ? params.payload : {};
    const actionId = typeof payload.action_id === 'string' ? payload.action_id : '';
    const args = payload.params && typeof payload.params === 'object' && !Array.isArray(payload.params) ? payload.params : {};
    return handleAction(actionId, args);
  },
};

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return;
  }
  if (!req || typeof req !== 'object') return;
  const id = req.id;
  const handler = Object.hasOwn(handlers, req.method) ? handlers[req.method] : null;
  if (typeof handler !== 'function') {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${req.method}` } })}\n`);
    return;
  }
  try {
    const result = await handler(req.params || {});
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, result })}\n`);
  } catch (err) {
    process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, error: { code: -32000, message: err?.message || String(err) } })}\n`);
  }
});
