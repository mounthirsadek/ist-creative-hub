import { SERVER } from './config.js';
import { translator } from './i18n.js';

const app = document.getElementById('app');
const logoutButton = document.getElementById('logout');
const account = document.getElementById('account');
let t = translator(navigator.language);
let me = null;

/** Builds elements from data only: text is always set as text, never as HTML. */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'form') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}
const show = (...nodes) => app.replaceChildren(...nodes.filter(Boolean));
const hubLink = (path, label) => h('a', { className: 'link', href: SERVER + path, target: '_blank', rel: 'noopener' }, label);

async function call(op, args = {}) {
  const r = await chrome.runtime.sendMessage({ op, ...args });
  if (r?.ok) return r.data;
  const e = r?.error ?? { code: 'ERROR', message: '' };
  throw Object.assign(new Error(e.code === 'OFFLINE' ? t('offline') : e.message || t('failed')), { code: e.code, details: e.details });
}
const get = (path) => call('api', { path });

/** Runs an action from a button or form; shows its error next to it. */
function action(button, error, fn) {
  return async (event) => {
    event?.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    error.textContent = '';
    try {
      await fn();
    } catch (err) {
      if (err.code === 'UNAUTHORIZED' && me) return void loginView(t('expired'));
      error.textContent = err.message;
    } finally {
      button.disabled = false;
    }
  };
}

function loginView(note) {
  me = null;
  logoutButton.hidden = true;
  account.hidden = true;
  const email = h('input', { type: 'email', autocomplete: 'username', required: true, dir: 'ltr', id: 'email' });
  const password = h('input', { type: 'password', autocomplete: 'current-password', required: true, dir: 'ltr', id: 'password' });
  const button = h('button', { className: 'primary', type: 'submit' }, t('signIn'));
  const error = h('p', { className: 'bad', role: 'alert' }, note ?? '');
  show(h('form', { onsubmit: action(button, error, async () => {
    const r = await call('login', { email: email.value.trim(), password: password.value });
    if (r.twoFactor) codeView(); else await start();
  }) }, h('h1', {}, t('signInTitle')), h('p', { className: 'muted' }, t('signInHint')), h('label', {}, t('email'), email), h('label', {}, t('password'), password), error, button));
  email.focus();
}

function codeView() {
  const code = h('input', { autocomplete: 'one-time-code', required: true, minLength: 6, maxLength: 32, dir: 'ltr', id: 'code' });
  const button = h('button', { className: 'primary', type: 'submit' }, t('verify'));
  const error = h('p', { className: 'bad', role: 'alert' });
  show(h('form', { onsubmit: action(button, error, async () => { await call('verify', { code: code.value.trim() }); await start(); }) }, h('h1', {}, t('codeTitle')), h('label', {}, t('code'), code), error, button));
  code.focus();
}

/** Asks for the usage policies the server says are still pending, then continues. */
async function policyView(details, next) {
  const provider = (await get('/providers')).find((p) => p.key === details?.providerKey);
  const policies = provider?.pendingPolicies ?? [];
  if (!policies.length) return next();
  const box = h('input', { type: 'checkbox', id: 'agree', onchange: () => { button.disabled = !box.checked; } });
  const button = h('button', { className: 'primary', type: 'submit', disabled: true }, t('accept'));
  const error = h('p', { className: 'bad', role: 'alert' });
  show(h('form', { onsubmit: action(button, error, async () => {
    for (const p of policies) await call('api', { method: 'POST', path: `/providers/policies/${encodeURIComponent(p.id)}/acknowledge` });
    await next();
  }) }, h('h1', {}, t('policyTitle')), ...policies.map((p) => h('div', { className: 'policy', tabIndex: 0 }, `${p.title}\n\n${p.content ?? ''}`)), h('label', { className: 'check' }, box, t('agree')), error, button));
}

function messageView(title, body, ...extra) {
  show(h('h1', {}, title), body ? h('p', { className: 'muted' }, body) : null, ...extra);
}

function resultView(r) {
  if (r.saved) messageView('', '', h('p', { className: 'good', id: 'saved' }, t('saved')), h('p', { className: 'muted' }, t('savedHint')));
  else if (r.status === 'PENDING_APPROVAL') messageView(t('pending'), t('pendingHint'));
  else messageView(t('recorded'), '', hubLink('/downloads', t('openHub')));
}

async function homeView(note) {
  const link = h('input', { type: 'url', placeholder: 'https://www.magnific.com/…', dir: 'ltr', required: true, id: 'link' });
  const button = h('button', { className: 'primary', type: 'submit' }, t('open'));
  const error = h('p', { className: 'bad', role: 'alert' }, note ?? '');
  const ready = (await get('/downloads?status=APPROVED&pageSize=5')).data.filter((d) => d.workflow === 'API');
  show(
    h('h1', {}, t('homeTitle')), h('p', { className: 'muted' }, t('homeHint')),
    h('form', { onsubmit: action(button, error, () => itemView(link.value.trim())) }, h('label', {}, t('orPaste'), link), error, button),
    ready.length ? h('h1', {}, t('ready')) : null,
    ...ready.map((d) => {
      const go = h('button', { className: 'link', type: 'button' }, t('download'));
      const failed = h('p', { className: 'bad', role: 'alert' });
      go.addEventListener('click', action(go, failed, async () => resultView(await call('collect', { id: d.id }))));
      return h('div', {}, h('div', { className: 'row' }, h('span', { title: d.resourceTitle }, d.resourceTitle), go), failed);
    }),
  );
}

async function itemView(url) {
  show(h('p', { className: 'muted' }, t('loading')));
  let ref;
  try {
    ref = await get(`/resources/resolve?url=${encodeURIComponent(url)}`);
  } catch (err) {
    if (err.code === 'UNAUTHORIZED') return loginView(t('expired'));
    return homeView(err.code === 'INVALID_RESOURCE_URL' ? t('notItem') : err.message);
  }
  if (ref.workflow === 'MANUAL') return messageView(ref.title, t('manual'), hubLink('/resources', t('openHub')));

  let d;
  try {
    d = await get(`/resources/${encodeURIComponent(ref.providerKey)}/${encodeURIComponent(ref.id)}${ref.type ? `?type=${encodeURIComponent(ref.type)}` : ''}`);
  } catch (err) {
    if (err.code === 'POLICY_ACK_REQUIRED') return policyView(err.details ?? { providerKey: ref.providerKey }, () => itemView(url));
    return messageView(ref.title, err.message);
  }
  const can = (p) => me.permissions.includes(p);
  const direct = can('downloads.execute');
  if (!direct && !can('downloads.request')) return messageView(d.title, t('noPermission'));

  const { lastProject } = await chrome.storage.local.get('lastProject');
  const projects = can('projects.view') ? (await get('/projects?mine=true&pageSize=100&sort=name&order=asc')).data.filter((p) => ['ACTIVE', 'PLANNING'].includes(p.status)) : [];
  const project = h('select', { id: 'project' }, h('option', { value: '' }, t('noProject')), ...projects.map((p) => h('option', { value: p.id, selected: p.id === lastProject }, p.name)));
  const why = direct ? null : h('textarea', { rows: 2, maxLength: 1000, id: 'why' });
  const button = h('button', { className: 'primary', type: 'submit', id: 'download' }, direct ? t('download') : t('request'));
  const error = h('p', { className: 'bad', role: 'alert' });

  let intent = { sig: '', key: '' };
  let confirmed = false;
  const submit = action(button, error, async () => {
    const body = { providerKey: d.providerKey, resourceId: d.id, resourceType: d.type, projectId: project.value || undefined, justification: why?.value.trim() || undefined, ...(confirmed ? { confirmDuplicate: true } : {}) };
    const sig = JSON.stringify(body);
    if (intent.sig !== sig) intent = { sig, key: crypto.randomUUID() };
    await chrome.storage.local.set({ lastProject: project.value });
    button.textContent = t('working');
    try {
      resultView(await call('download', { body, key: intent.key }));
    } catch (err) {
      button.textContent = direct ? t('download') : t('request');
      if (err.code === 'POLICY_ACK_REQUIRED') return policyView(err.details ?? { providerKey: d.providerKey }, () => itemView(url));
      if (err.code === 'NO_CREDIT_ALLOCATION') {
        error.textContent = t('noCredits', me.company.name);
        if (can('credits.manage')) error.append(' ', hubLink('/credits?tab=accounts&add=1', t('addCredits')));
        return;
      }
      if (err.code !== 'DUPLICATE_REQUEST') throw err;
      confirmed = true;
      button.textContent = t('again');
      error.textContent = t('duplicate');
    }
  });

  show(h('form', { onsubmit: submit },
    d.previewUrl ? h('img', { className: 'preview', src: d.previewUrl, alt: '', referrerPolicy: 'no-referrer' }) : null,
    h('h1', {}, d.title),
    h('p', { className: 'muted' }, `${t('cost', d.estimatedCredits)}${d.license?.attributionRequired ? ` · ${t('attribution')}` : ''}`),
    projects.length ? h('label', {}, t('project'), project) : null,
    why ? h('label', {}, t('why'), why) : null,
    error, button));
  button.focus();
}

async function start() {
  show(h('p', { className: 'muted' }, t('loading')));
  try {
    me = await get('/auth/me');
  } catch (err) {
    if (err.code === 'UNAUTHORIZED') return loginView();
    return messageView(t('failed'), err.message);
  }
  setLanguage(me.locale);
  logoutButton.hidden = false;
  // The hub may be open under another account, so always say whose permissions and credits apply here.
  account.textContent = `${me.fullName} · ${me.email} · ${me.company.name}`;
  account.hidden = false;
  if (me.mustChangePassword) return messageView(t('changePassword'), '', hubLink('/change-password', t('openHub')));

  const { pendingLink } = await chrome.storage.session.get('pendingLink');
  await chrome.storage.session.remove('pendingLink');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = pendingLink ?? tab?.url ?? '';
  try {
    if (/^https:\/\/([\w-]+\.)*(freepik|magnific)\.com\/|^https:\/\/elements\.envato\.com\//i.test(url)) await itemView(url);
    else await homeView();
  } catch (err) {
    messageView(t('failed'), err.message);
  }
}

function setLanguage(locale) {
  t = translator(locale || navigator.language);
  document.documentElement.lang = t.lang;
  document.documentElement.dir = t.lang === 'ar' ? 'rtl' : 'ltr';
  logoutButton.textContent = t('signOut');
}

logoutButton.addEventListener('click', async () => { await call('logout'); loginView(); });
setLanguage();
void start();
