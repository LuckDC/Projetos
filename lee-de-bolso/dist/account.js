import './integrations.js';
import { backup, emptyState, LEGACY_KEYS, mergeStates, readBackup } from './state.js';

const headerSettings = document.querySelector('header [data-nav=config]');
const dock = document.querySelector('.dock');
const syncNotice = document.getElementById('sync-notice');
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('lee-session') : null;
const logoutKey = 'lee-session-end-pending';
const legacyKeys = [...LEGACY_KEYS, LEGACY_KEYS[0] + '-before-pilot', LEGACY_KEYS[1] + '-before-import'];

let owner = null;
let confirmed = { revision: 0, state: emptyState() };
let dirty = false;
let sending = false;
let fetching = false;
let migrating = false;
let opening = false;
let bootAgain = false;
let sessionVersion = 0;
let conflicted = false;
let syncError = '';
let syncRejected = false;
let emailAvailable = false;
let staged = null;
let lastCheck = '';
function takeLoginLink() {
  const token = new URLSearchParams(location.hash.slice(1)).get('entrar');
  if (token !== null) history.replaceState(null, '', location.pathname + location.search);
  return token;
}
let pendingLogin = takeLoginLink();
let logoutInProgress = false;
let logoutInMemory = false;

function getLocal(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function logoutPending() {
  return logoutInMemory || getLocal(logoutKey) === '1';
}

function setLogoutPending(pending) {
  logoutInMemory = pending;
  try {
    if (pending) localStorage.setItem(logoutKey, '1');
    else localStorage.removeItem(logoutKey);
  } catch {}
}

function legacyData() {
  return Object.fromEntries(legacyKeys.flatMap(key => {
    const value = getLocal(key);
    return value === null ? [] : [[key, value]];
  }));
}

function legacyBackup(raw) {
  const defaults = emptyState();
  const tasks = JSON.parse(raw[LEGACY_KEYS[0]] ?? 'null') ?? defaults.tasks;
  const oldSuite = JSON.parse(raw[LEGACY_KEYS[1]] ?? 'null') ?? defaults.suite;
  const values = readBackup({ kind: 'lee-backup-v1', tasks, suite: oldSuite });
  return { ...backup(values), armazenamentoLocal: raw };
}

function downloadBackup(value, kind) {
  dlSuite(JSON.stringify(value, null, 2), 'lee-' + kind + '-' + dateKey() + '.json', 'application/json');
}

function downloadLegacy() {
  const raw = legacyData();
  try { downloadBackup(legacyBackup(raw), 'backup-local'); }
  catch { downloadBackup({ kind: 'lee-local-v1', armazenamentoLocal: raw }, 'backup-local'); }
}

async function request(path, options = {}) {
  const identity = options.identity ?? owner;
  const headers = {};
  if (identity) headers['X-Lee-Account'] = identity.id;
  const method = options.method ?? 'GET';
  if (method !== 'GET') headers['Content-Type'] = 'application/json';
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  let response, result;
  try {
    response = await fetch('/api' + path, {
      method, headers, credentials: 'same-origin', cache: 'no-store',
      signal: controller.signal,
      body: method === 'GET' ? undefined : JSON.stringify(options.body ?? {})
    });
    result = response.headers.get('Content-Type')?.includes('application/json') ? await response.json() : {};
  } catch (error) {
    const message = error.name === 'AbortError' ? 'O Lee demorou para responder. Tente novamente.'
      : 'Verifique sua conexão e tente novamente.';
    throw new Error(message);
  } finally {
    clearTimeout(timeout);
  }
  if (!response.ok) {
    if (response.status === 401 && identity && identity === owner) {
      lock();
      loginView('Sua sessão terminou. Entre novamente.');
    }
    throw Object.assign(new Error(result.error || 'Não foi possível concluir esta operação.'), {
      status: response.status, result
    });
  }
  return result;
}

function snapshot() {
  return structuredClone({ tasks: data, suite });
}

function apply(state) {
  ({ tasks: data, suite } = structuredClone(state));
  showSetting();
}

function editing() {
  return Boolean(activeDictation) || (view === 'capturar' && draft) || (view === 'financas' && finDraft) ||
    (view === 'reuniao' && (pm.kind !== 'idle' || pm.dirty)) ||
    (screen.contains(document.activeElement) && document.activeElement.matches('input,textarea,select'));
}

function lock() {
  pendingTaskImage=null;draft=null;capture='';
  try{activeDictation?.rec.abort()}catch{}
  sessionVersion++;
  owner = null;
  confirmed = { revision: 0, state: emptyState() };
  staged = null;
  dirty = sending = fetching = migrating = conflicted = syncRejected = false;
  syncError = lastCheck = '';
  clearMeeting();
  apply(confirmed.state);
  view = 'hoje';
  area = 'Todas';
  filter = 'open';
  capture = query = answer = '';
  draft = finDraft = recentUndo = null;
  transcript = [];
  smonth = dateKey().slice(0, 7);
  agendaDate = dateKey();
  notice.textContent = '';
  headerSettings.hidden = dock.hidden = true;
  syncNotice.hidden = true;
  screen.hidden = false;
  screen.replaceChildren();
  window.dispatchEvent(new Event('lee-session'));
}

function loginView(message = '') {
  const recover = Object.keys(legacyData()).length
    ? '<p class="meta section">Há dados de uma versão anterior neste navegador.</p><div class="row actions">' +
       '<button class="secondary" data-account="backup-local">Baixar backup local</button></div>'
    : '';
  const form = pendingLogin
    ? '<form id="lee-verify" class="form"><p class="meta">Use o link recebido para entrar na sua conta.</p>' +
       '<div class="row"><button class="primary">Confirmar entrada</button>' +
       '<button class="secondary" type="button" data-account="cancel-login">Pedir outro link</button></div></form>'
    : '<form id="lee-login" class="form"><label>E-mail<input name="email" type="email" inputmode="email" ' +
       'autocomplete="email" autocapitalize="none" maxlength="254" required></label>' +
       '<div class="row"><button class="primary"' + (emailAvailable ? '' : ' disabled') + '>Enviar link</button></div></form>';
  const pendingLogout = logoutPending();
  screen.setAttribute('aria-busy', 'false');
  screen.innerHTML = title('Entrar no Lee de Bolso', 'Digite seu e-mail para receber o link de acesso.') +
    '<section class="panel form login-panel">' + (pendingLogout ? '<button class="secondary" data-account="retry-login">Concluir saída</button>' : form) +
    '<p class="meta" id="login-status" role="status">' +
    esc(message || (!emailAvailable && !pendingLogin ? 'O envio de links está indisponível neste momento.' : '')) +
    '</p></section>' + recover;
}

async function load(account) {
  owner = account;
  const row = await request('/data');
  if (owner !== account) return;
  confirmed = row;
  apply(confirmed.state);
  headerSettings.hidden = dock.hidden = false;
  screen.hidden = false;
  screen.setAttribute('aria-busy', 'false');
  noteCheck();
  render(true);
  window.dispatchEvent(new Event('lee-session'));
}

async function boot() {
  if (opening) { bootAgain = true; return; }
  opening = true;
  const version = sessionVersion;
  let completedLogout = false;
  try {
    if (logoutPending()) {
      await request('/auth/logout', { method: 'POST' });
      setLogoutPending(false);
      completedLogout = true;
      channel?.postMessage('session');
    }
    const session = await request('/session');
    if (version !== sessionVersion) return;
    emailAvailable = session.emailAvailable;
    if (session.account && !pendingLogin) await load({ ...session.account, expires: session.expires });
    else loginView(completedLogout ? 'Você saiu da conta.' : '');
  } catch {
    if (version !== sessionVersion) return;
    lock();
    loginView(logoutPending() ? 'Conecte-se à internet para concluir a saída.'
      : 'Não foi possível verificar sua conta. Recarregue a página para tentar novamente.');
  } finally {
    opening = false;
    if (bootAgain) {
      bootAgain = false;
      queueMicrotask(boot);
    }
  }
}

function noteCheck() {
  lastCheck = new Intl.DateTimeFormat('pt-BR', { timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date());
  syncStatus();
}

function syncStatus() {
  const status = conflicted ? 'Este registro também foi editado em outro aparelho. Abra Ajustes para revisar.'
    : syncError ? syncError
    : dirty || sending ? 'Sincronizando alterações…'
    : lastCheck ? 'Sincronizado às ' + lastCheck + '.' : '';
  const setting = document.getElementById('sync-status');
  if (setting && setting.textContent !== status) setting.textContent = status;
  syncNotice.hidden = !(conflicted || syncError);
  const banner = syncNotice.hidden ? '' : status;
  if (syncNotice.textContent !== banner) syncNotice.textContent = banner;
}

function reconcile(base, local, row) {
  const merged = mergeStates(base, local, row.state);
  confirmed = row;
  if (merged.conflicts) {
    conflicted = true;
    dirty = true;
    if (view === 'config') render();
    return;
  }
  apply(merged.state);
  dirty = JSON.stringify(merged.state) !== JSON.stringify(row.state);
  if (!editing()) render();
}

async function flush() {
  if (!owner || sending || migrating || !dirty || conflicted || syncRejected) return;
  const expected = owner;
  const before = confirmed;
  const sent = snapshot();
  sending = true;
  dirty = false;
  syncStatus();
  let next = false;
  try {
    const row = await request('/data', { method: 'PUT', body: { revision: before.revision, state: sent } });
    if (expected !== owner) return;
    syncError = '';
    reconcile(sent, snapshot(), row);
    next = true;
    noteCheck();
  } catch (error) {
    if (expected !== owner) return;
    dirty = true;
    if (error.status === 409 && error.result.state) {
      syncError = '';
      reconcile(before.state, snapshot(), error.result);
    } else {
      syncRejected = error.status === 400 || error.status === 413;
      syncError = syncRejected ? 'Algumas alterações continuam nesta aba. ' + error.message
        : 'Alterações pendentes. O Lee tentará sincronizar novamente.';
      if (syncRejected && view === 'config') render();
    }
  } finally {
    if (expected === owner) {
      sending = false;
      syncStatus();
      if (next && dirty && !conflicted) queueMicrotask(flush);
    }
  }
}

async function refresh() {
  if (!owner || fetching || sending || migrating || opening) return;
  if (owner.expires && Date.now() >= owner.expires) {
    lock();
    loginView('Sua sessão venceu. Entre novamente.');
    return;
  }
  const expected = owner;
  fetching = true;
  try {
    const row = await request('/data');
    if (expected !== owner) return;
    if (!dirty && !sending && !migrating && !conflicted && row.revision > confirmed.revision && !editing()) {
      confirmed = row;
      apply(row.state);
      render();
    }
    if (!dirty && !conflicted) syncError = '';
    screen.hidden = false;
    if (row.revision === confirmed.revision) noteCheck();
    else syncStatus();
  } catch {
    if (expected === owner && !dirty && !conflicted) {
      syncError = 'A conexão caiu. O Lee tentará reconectar.';
      syncStatus();
    }
  } finally {
    if (expected === owner) fetching = false;
  }
  if (dirty && !conflicted) await flush();
}

function save() {
  if (!owner) return false;
  dirty = true;
  syncRejected = false;
  syncStatus();
  void flush();
  return true;
}

function settings() {
  return '<section class="panel section"><h2>Conta e dados</h2>' +
    '<p class="meta">' + esc(owner.email) + '</p><p id="sync-status" class="meta" role="status"></p>' +
    '<div class="row actions"><button class="secondary" data-nav="integracoes">Gerenciar integrações</button>' +
    '<button class="secondary" data-account="logout">Sair da conta</button></div>' +
    (conflicted || syncRejected ? '<div class="section"><p class="meta">Baixe uma cópia das alterações antes de carregar a versão sincronizada.</p>' +
     '<div class="row actions"><button class="secondary" data-account="discard">Carregar dados da conta</button></div></div>' : '') +
    '<div class="section"><h3>Backup e migração</h3><p class="meta">Guarde uma cópia dos seus dados ou importe um backup para esta conta.</p>' +
    '<div class="row actions"><button class="secondary" data-account="backup">' + (dirty || sending ? 'Baixar cópia das alterações' : 'Baixar backup da conta') + '</button>' +
    '<label class="secondary suite-file">Selecionar arquivo de backup<input id="lee-backup" type="file" accept=".json,application/json"></label>' +
    (Object.keys(legacyData()).length ? '<button class="secondary" data-account="backup-local">Baixar backup local</button>' +
      '<button class="secondary" data-account="stage-local">Revisar migração deste navegador</button>' : '') + '</div></div>' +
    (staged ? '<div class="section"><h3>Revisar migração</h3><p class="meta">' +
      countLabel(staged.tasks.tasks.length, 'tarefa') + ', ' + countLabel(staged.suite.ledger.length, 'lançamento') + ', ' +
      countLabel(staged.suite.events.length, 'compromisso') + ' e ' + countLabel(staged.suite.meetings.length, 'reunião', 'reuniões') +
      ' para ' + esc(owner.email) + '. Os registros já salvos na conta serão mantidos.</p>' +
      '<div class="row actions"><button class="primary" data-account="migrate">Confirmar migração</button>' +
      '<button class="secondary" data-account="cancel-migrate">Cancelar</button></div></div>' : '') +
    '</section>';
}

async function migrate() {
  if (!owner || !staged || migrating) return;
  if (dirty || sending || conflicted) return toast('Aguarde a sincronização antes de importar.');
  const identity = owner;
  const base = confirmed.state;
  migrating = true;
  try {
    const row = await request('/data/migrate', { method: 'POST', body: { approved: true, backup: backup(staged) } });
    if (owner !== identity) return;
    staged = null;
    reconcile(base, snapshot(), row);
    noteCheck();
    toast('Migração concluída.');
  } catch (error) {
    if (owner === identity) toast(error.message || 'Não foi possível migrar os dados.');
  } finally {
    if (owner === identity) {
      migrating = false;
      if (dirty) void flush();
    }
  }
}

async function logout() {
  if ((dirty || sending || pm.blob || pm.dirty || pm.kind !== 'idle') && !confirm('Sair e descartar as alterações que ainda estão nesta aba?')) return;
  const identity = owner;
  logoutInProgress = true;
  setLogoutPending(true);
  lock();
  loginView('Encerrando a sessão…');
  try {
    await request('/auth/logout', { method: 'POST', identity });
    setLogoutPending(false);
    channel?.postMessage('session');
    loginView('Você saiu da conta.');
  } catch {
    loginView('Conecte-se à internet para concluir a saída.');
  } finally {
    logoutInProgress = false;
  }
}

window.LeeAccount = { active: () => Boolean(owner), account: () => owner, request, save, settings, syncStatus };

document.addEventListener('submit', async event => {
  const form = event.target;
  if (!['lee-login', 'lee-verify'].includes(form.id)) return;
  event.preventDefault();
  const button = form.querySelector('button.primary');
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  const status = document.getElementById('login-status');
  try {
    if (form.id === 'lee-login') {
      await request('/auth/request', { method: 'POST', body: { email: new FormData(form).get('email') } });
      status.textContent = 'Se este endereço estiver autorizado, você receberá um link por e-mail. Ele vale por 15 minutos.';
    } else {
      await request('/auth/verify', { method: 'POST', body: { token: pendingLogin } });
      pendingLogin = null;
      channel?.postMessage('session');
      await boot();
    }
  } catch (error) {
    status.textContent = error.message || 'Não foi possível entrar.';
  } finally {
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
});

document.addEventListener('click', event => {
  const action = event.target.closest('[data-account]')?.dataset.account;
  if (action === 'backup-local') downloadLegacy();
  if (action === 'cancel-login') { pendingLogin = null; void boot(); }
  if (action === 'retry-login') void boot();
  if (!owner) return;
  if (action === 'logout') void logout();
  if (action === 'backup') downloadBackup(backup(snapshot()), 'backup');
  if (action === 'migrate') void migrate();
  if (action === 'cancel-migrate') { staged = null; render(); }
  if (action === 'stage-local') {
    try { staged = readBackup(legacyBackup(legacyData())); render(); }
    catch { toast('O formato dos dados locais não pôde ser lido. Você pode baixar uma cópia dos dados originais.'); }
  }
  if (action === 'discard' && confirm('Carregar a versão da conta e descartar as alterações não sincronizadas?')) {
    conflicted = dirty = syncRejected = false;
    syncError = '';
    apply(confirmed.state);
    render();
    void refresh();
  }
});

document.addEventListener('change', async event => {
  if (event.target.id !== 'lee-backup' || !owner) return;
  const file = event.target.files?.[0];
  event.target.value = '';
  const identity = owner;
  if (!file) return;
  if (file.size > 5_000_000) return toast('Arquivo maior que 5 MB.');
  try {
    const contents = JSON.parse(await file.text());
    if (owner !== identity) return;
    staged = readBackup(contents);
    render();
  } catch { if (owner === identity) toast('Escolha um arquivo de backup do Lee de Bolso.'); }
});

channel?.addEventListener('message', () => {
  lock();
  loginView('Verificando a sessão…');
  void boot();
});
window.addEventListener('hashchange', () => {
  const token = takeLoginLink();
  if (token === null) return;
  pendingLogin = token;
  lock();
  loginView();
});
window.addEventListener('storage', event => {
  if (event.key === logoutKey && event.newValue && owner) { lock(); loginView('Encerrando a sessão…'); }
});
window.addEventListener('focus', refresh);
window.addEventListener('online', () => {
  if (logoutPending() && !logoutInProgress) void boot();
  else void refresh();
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
window.addEventListener('pagehide', () => { if (owner) screen.hidden = true; });
window.addEventListener('pageshow', event => { if (event.persisted) void refresh(); });
window.addEventListener('beforeunload', event => {
  if (dirty || sending || migrating) { event.preventDefault(); event.returnValue = ''; }
});
setInterval(() => { if (!document.hidden) void refresh(); }, 2200);
void boot();
