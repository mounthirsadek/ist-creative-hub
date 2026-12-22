// All network calls live here rather than in the popup: the popup can close at any moment, and a token refresh or a
// download that was cut off half-way would sign the employee out or lose a file that was already counted.
//
// The extension talks only to the company's own server. It reads no page content and no cookies.
import { SERVER } from './config.js';

const API = `${SERVER}/api/v1`;
const SITES = ['https://*.magnific.com/*', 'https://magnific.com/*', 'https://*.freepik.com/*', 'https://freepik.com/*'];

class HubError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? `Request failed (${status})`);
    this.status = status;
    this.code = body?.error?.code ?? (status === 401 ? 'UNAUTHORIZED' : 'ERROR');
    this.details = body?.error?.details;
  }
}

async function send(method, path, { body, token, headers } = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      method,
      credentials: 'omit',
      cache: 'no-store',
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Object.assign(new Error('offline'), { code: 'OFFLINE', status: 0 });
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new HubError(res.status, data);
  return data;
}

// ── Session: refresh token in the extension's private storage, access token in memory-only session storage ──
async function save(t) {
  await chrome.storage.local.set({ refreshToken: t.refreshToken });
  await chrome.storage.session.set({ access: { token: t.accessToken, until: Date.now() + (t.expiresIn - 30) * 1000 } });
}
async function clear() {
  await chrome.storage.local.remove('refreshToken');
  await chrome.storage.session.remove(['access', 'challenge']);
}

let refreshing = null;
function refresh() {
  refreshing ??= (async () => {
    const { refreshToken } = await chrome.storage.local.get('refreshToken');
    if (!refreshToken) throw new HubError(401);
    try {
      const t = await send('POST', '/auth/extension/refresh', { body: { refreshToken } });
      await save(t);
      return t.accessToken;
    } catch (err) {
      if (err.status === 401) await clear(); // a network problem must not sign anyone out
      throw err;
    }
  })().finally(() => { refreshing = null; });
  return refreshing;
}

async function api(method, path, opts = {}) {
  const { access } = await chrome.storage.session.get('access');
  const token = access && access.until > Date.now() ? access.token : await refresh();
  try {
    return await send(method, path, { ...opts, token });
  } catch (err) {
    // 401 means the request was refused before anything happened, so sending it once more cannot charge twice.
    if (err.status !== 401) throw err;
    return send(method, path, { ...opts, token: await refresh() });
  }
}

async function saveFile(ticket) {
  const url = new URL(ticket.url);
  if (url.protocol !== 'https:' && url.origin !== SERVER && url.hostname !== 'localhost') throw new Error('Unexpected file address');
  const filename = ticket.fileName?.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '').slice(0, 150);
  await chrome.downloads.download({ url: url.href, ...(filename ? { filename } : {}) });
}

const ops = {
  async login({ email, password }) {
    const r = await send('POST', '/auth/extension/login', { body: { email, password } });
    if (r.twoFactorRequired) {
      await chrome.storage.session.set({ challenge: r.challengeToken });
      return { twoFactor: true };
    }
    await save(r);
    return {};
  },
  async verify({ code }) {
    const { challenge } = await chrome.storage.session.get('challenge');
    await save(await send('POST', '/auth/extension/2fa', { body: { challengeToken: challenge ?? '', code } }));
    await chrome.storage.session.remove('challenge');
    return {};
  },
  async logout() {
    const { refreshToken } = await chrome.storage.local.get('refreshToken');
    await clear();
    if (refreshToken) await send('POST', '/auth/extension/logout', { body: { refreshToken } }).catch(() => undefined);
    return {};
  },
  api: ({ method = 'GET', path, body }) => api(method, path, { body }),
  /** One key per intended download: repeating the same key can never charge twice. */
  async download({ body, key }) {
    const r = await api('POST', '/downloads', { body, headers: { 'Idempotency-Key': key } });
    if (r.ticket) await saveFile(r.ticket);
    return { status: r.request.status, saved: !!r.ticket };
  },
  /** Collects a file whose request was approved earlier. */
  async collect({ id }) {
    const r = await api('POST', `/downloads/${encodeURIComponent(id)}/execute`);
    await saveFile(r.ticket);
    return { status: r.request.status, saved: true };
  },
};

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.id !== chrome.runtime.id || !Object.hasOwn(ops, msg?.op)) return false;
  ops[msg.op](msg).then(
    (data) => reply({ ok: true, data }),
    (err) => reply({ ok: false, error: { code: err.code ?? 'ERROR', message: err.message, details: err.details } }),
  );
  return true;
});

// ── Right-click on an image link in the results page ──
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'hub-link', title: 'Download with IST Creative Hub', contexts: ['link'], documentUrlPatterns: SITES, targetUrlPatterns: SITES });
});
chrome.contextMenus.onClicked.addListener(async (info) => {
  await chrome.storage.session.set({ pendingLink: info.linkUrl });
  await chrome.action.openPopup?.().catch(() => undefined); // older Chrome: the link waits for the next click on the icon
});
