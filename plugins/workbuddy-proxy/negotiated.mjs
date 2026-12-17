import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { handlers, loadState } from './index.mjs';
import { setGrants } from './network.mjs';
import { MixinError, createPlugin, serve } from './mixin-sdk.mjs';

const support = new Set([
  'provider.http@1', 'provider.selected_credential@1', 'auth.browser@1', 'auth.refresh@1',
  'ui.view@1', 'ui.action@1', 'host.log@1', 'host.credentials.status@1',
]);
const rpcActions = ['daily_checkin', 'test_auth', 'refresh_quota'];
const actionLabels = { test_auth: 'Credential check', daily_checkin: 'Daily check-in', refresh_quota: 'Quota refresh' };
const AUTH_EXPIRY_MS = 180000;

function publicWindows(rows) {
  return (rows || []).map((row) => {
    const out = {};
    for (const key of ['quota_id', 'label', 'unit', 'limit', 'used', 'remaining', 'reset_at']) {
      if (row[key] !== undefined) out[key] = row[key];
    }
    if (row.error) out.error = 'WorkBuddy quota unavailable.';
    return out;
  });
}

function regionOf(mixin) {
  return mixin.option('region') === 'intl' ? 'intl' : 'cn';
}

function sessionKey(mixin) {
  return `browser_session_${regionOf(mixin)}`;
}

// The retired desktop sign-in setting must never read the local user directory
// again, even if a host still sends use_desktop_auth in wire settings.
function withoutDesktopAuth(mixin) {
  const option = (providerOrKey, maybeKey) => {
    if (maybeKey === undefined) {
      return providerOrKey === 'use_desktop_auth' ? undefined : mixin.option(providerOrKey);
    }
    const value = mixin.option(providerOrKey, maybeKey);
    return String(maybeKey) === 'use_desktop_auth' ? undefined : value;
  };
  const options = (provider) => {
    const out = mixin.options(provider);
    delete out.use_desktop_auth;
    return out;
  };
  return Object.freeze({
    ...mixin,
    option,
    options,
    config: Object.freeze({ get: () => Object.freeze(options()) }),
  });
}

function createSdkHandlers(methods) {
  const wrap = (handler) => ({ mixin, input }) => handler({ mixin: withoutDesktopAuth(mixin), input });
  return {
    'auth.begin': wrap(async ({ mixin, input }) => {
      const key = sessionKey(mixin);
      if (input?.purpose !== key) throw new MixinError('invalid_input', 'invalid_input');
      const { url, state } = await methods['auth.begin']({ mixin, input });
      return { authorization_url: url, state, expires_at_ms: Date.now() + AUTH_EXPIRY_MS };
    }),
    'auth.complete': wrap(async ({ mixin, input }) => {
      const key = sessionKey(mixin);
      if (input?.purpose !== key) throw new MixinError('invalid_input', 'invalid_input');
      const session = await methods['auth.complete']({ mixin, input });
      if (!session?.accessToken || !session?.userId) throw new MixinError('credential_expired', 'credential_expired');
      return {
        credential_update: {
          key,
          value: JSON.stringify(session),
          expires_at_ms: session.expiresAt || null,
          expected_revision: input?.credential_revision,
        },
      };
    }),
    'auth.refresh': wrap(async ({ mixin, input }) => {
      const key = sessionKey(mixin);
      if (input?.purpose !== key) throw new MixinError('invalid_input', 'invalid_input');
      const session = await methods['auth.refresh']({ mixin, input });
      if (!session?.accessToken || !session?.userId) throw new MixinError('credential_expired', 'credential_expired');
      return {
        credential_update: {
          key,
          value: JSON.stringify(session),
          expires_at_ms: session.expiresAt || null,
          expected_revision: input?.credential_revision,
        },
      };
    }),
    'provider.prepare_request': wrap(async ({ mixin, input }) => {
      try {
        return await methods['provider.prepare_request']({ mixin, input });
      } catch (err) {
        const key = sessionKey(mixin);
        if (mixin.credentials.get(key) && String(err?.message || '').includes('session has expired')) {
          throw new MixinError('credential_expired', 'credential_expired');
        }
        throw err;
      }
    }),
    'provider.list_models': wrap(({ mixin, input }) => methods['provider.list_models']({ mixin, input })),
    'provider.fetch_quota': wrap(async ({ mixin, input }) => {
      const result = await methods['provider.fetch_quota']({ mixin, input });
      return { windows: publicWindows(result.windows) };
    }),
    'ui.render': wrap(async ({ mixin }) => {
      const state = loadState();
      return {
        title: 'WorkBuddy',
        blocks: [{
          type: 'key_values',
          title: 'Account',
          items: [
            { key: 'Region', value: regionOf(mixin) },
            { key: 'Last model sync', value: String(state.last_models_count ?? 'Not synced') },
          ],
        }],
      };
    }),
    'action.run': wrap(async ({ mixin, input }) => {
      if (!rpcActions.includes(input?.action_id)) throw new MixinError('invalid_input', 'invalid_input');
      const result = await methods['action.run']({ mixin, input });
      const ok = result.ok === true;
      return {
        ok,
        message: `${actionLabels[input.action_id]}${ok ? ' completed.' : ' unavailable.'}`,
        ...(Array.isArray(result.data?.windows) ? { data: { windows: publicWindows(result.data.windows) } } : {}),
      };
    }),
  };
}

function createOptions(methods) {
  return {
    handlers: createSdkHandlers(methods),
    capabilities: [...support],
    required: ['provider.http@1', 'provider.selected_credential@1'],
    actions: rpcActions,
    requireCallId: true,
    publicErrorMessage: 'WorkBuddy operation failed',
    onHandshake: ({ params }) => {
      setGrants(params?.grants);
    },
  };
}

export function createDispatch(methods = handlers) {
  return createPlugin(createOptions(methods));
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  serve(createOptions(handlers));
}
