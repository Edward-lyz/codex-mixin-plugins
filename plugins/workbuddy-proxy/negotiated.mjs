import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { handlers, loadState } from './index.mjs';
import { setGrants } from './network.mjs';

const support = new Set(['provider.http@1','provider.selected_credential@1','auth.browser@1','auth.refresh@1','ui.view@1','ui.action@1']);
const methodCap = { 'auth.begin':'auth.browser@1','auth.complete':'auth.browser@1','auth.refresh':'auth.refresh@1',
  'ui.render':'ui.view@1', 'action.run':'ui.action@1', 'provider.prepare_request':'provider.http@1',
  'provider.list_models':'provider.http@1', 'provider.fetch_quota':'provider.http@1' };
function publicWindows(rows) {
  return (rows || []).map(row => {
    const out={};
    for (const key of ['quota_id','label','unit','limit','used','remaining','reset_at']) {
      if (row[key] !== undefined) out[key]=row[key];
    }
    if (row.error) out.error='WorkBuddy quota unavailable.';
    return out;
  });
}
export function createDispatch(methods = handlers) {
  let accepted;
  return async (method, params) => {
    if (!accepted) {
      if (method !== 'plugin.handshake' || params.api?.major !== 1 || params.api.minor !== 0)
        throw new Error('unsupported_version');
      const offered=params.offered.filter(c=>support.has(c));
      if (!offered.includes('provider.http@1') || !offered.includes('provider.selected_credential@1')) throw new Error('missing_capability');
      setGrants(params.grants);
      accepted = new Set(offered);
      return { api: params.api, accepted: offered };
    }
    if (!accepted.has(methodCap[method]) || !params.call_id) throw new Error('permission_denied');
    const input = params.input || {}, settings = { ...params.settings, use_desktop_auth: false };
    const secrets = params.credentials || {}, region = settings.region === 'intl' ? 'intl' : 'cn';
    const key = 'browser_session_' + region;
    const args = { settings, secrets, payload:input };
    if (method.startsWith('auth.') && input.purpose !== key) throw new Error('invalid_input');
    if (method === 'auth.begin') {
      const {url,state}=await methods[method](args);
      return { authorization_url:url, state, expires_at_ms:Date.now()+180000 };
    }
    if (method === 'auth.complete' || method === 'auth.refresh') {
      const session=await methods[method](args);
      if (!session.accessToken || !session.userId) throw new Error('credential_expired');
      return { credential_update:{ key, value:JSON.stringify(session), expires_at_ms:session.expiresAt || null,
        expected_revision:input.credential_revision } };
    }
    if (method === 'ui.render') {
      const state=loadState();
      return {title:'WorkBuddy', blocks:[{type:'key_values',title:'Account',items:[
        {key:'Region',value:region},{key:'Last model sync',value:String(state.last_models_count ?? 'Not synced')}]}]};
    }
    if (method === 'action.run' && !['daily_checkin','test_auth','refresh_quota'].includes(input.action_id))
      throw new Error('invalid_input');
    try {
      const result = await methods[method](args);
      // Legacy handlers sometimes expose upstream diagnostic text inside a successful
      // JSON-RPC response. The stable public UI only carries host-safe status and metrics.
      if (method === 'provider.fetch_quota') return {windows: publicWindows(result.windows)};
      if (method === 'action.run') {
        const ok=result.ok===true;
        const labels={test_auth:'Credential check',daily_checkin:'Daily check-in',refresh_quota:'Quota refresh'};
        return {ok,message:labels[input.action_id]+(ok?' completed.':' unavailable.'),
          ...(Array.isArray(result.data?.windows)?{data:{windows:publicWindows(result.data.windows)}}:{})};
      }
      return result;
    }
    catch (e) {
      if (method==='provider.prepare_request' && secrets[key] && String(e.message).includes('session has expired'))
        throw new Error('credential_expired');
      throw e;
    }
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dispatch=createDispatch();
  createInterface({ input:process.stdin,crlfDelay:Infinity }).on('line', async line=>{
    let req;try { req=JSON.parse(line); } catch { return; }
    try {
      const result=await dispatch(req.method,req.params);
      process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:req.id,result})+'\n');
    } catch(err) {
      const safe=['invalid_input','unsupported_version','missing_capability','permission_denied','credential_expired'].includes(err.message) ? err.message : 'unavailable';
      process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:req.id,error:{code:-32000,message:'WorkBuddy operation failed',data:{code:safe,retryable:false}}})+'\n');
    }
  });
}
