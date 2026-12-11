import { combineCalendars } from './calendar-data.js';

const labels = { calendar: 'Google Agenda', gmail: 'Gmail', notion: 'Notion' };
const meanings = {
  unconfigured: 'Aguardando configuração',
  disconnected: 'Desconectado',
  active: 'Conectado',
  paused: 'Pausado',
  reauthorize: 'Autorização precisa ser renovada',
  error: 'Conexão com erro'
};
const descriptions = {
  calendar: 'Traga os compromissos do seu calendário principal para a agenda.',
  gmail: 'Envie a ata depois de revisar a mensagem e os destinatários.',
  notion: 'Registre no Notion as tarefas selecionadas na revisão da reunião.'
};
const featureKey = { calendar: 'google', gmail: 'gmail', notion: 'notion' };

let summary = null;
let loading = false;
let problem = '';
let action = '';
let selectedModel = '';
let chat = [];
let asking = false;
const callback = new URL(location.href).searchParams.get('integracao');

function integration(id) {
  return summary?.services[id];
}

function usable(id) {
  return ['active', 'error'].includes(integration(id)?.status);
}

function draw() {
  if (LeeAccount.active() && ['hoje', 'integracoes', 'agenda', 'assistente'].includes(view) &&
      !(screen.contains(document.activeElement) && document.activeElement.matches('input,select,textarea'))) render();
}

async function refresh() {
  const account = LeeAccount.account();
  if (!account || loading) return;
  loading = true;
  try {
    const result = await LeeAccount.request('/integrations');
    if (account !== LeeAccount.account()) return;
    const changed = Boolean(problem) || JSON.stringify(result) !== JSON.stringify(summary);
    summary = result;
    if (selectedModel && !summary.models.includes(selectedModel)) selectedModel = '';
    problem = '';
    if (changed) draw();
  } catch {
    if (account !== LeeAccount.account()) return;
    if (!problem) {
      problem = 'Não foi possível verificar as conexões.';
      draw();
    }
  } finally {
    if (account === LeeAccount.account()) loading = false;
  }
}

const button = (service, choice, text, kind = 'secondary') =>
  '<button class="' + kind + '" type="button" data-connect="' + service + '" data-choice="' + choice + '"' +
  (action ? ' disabled' : '') + '>' + esc(text) + '</button>';

function time(iso) {
  return new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }).format(new Date(iso));
}

function card(service) {
  const connection = integration(service);
  const state = connection?.status;
  const controls = [];
  if (state === 'disconnected' || state === 'reauthorize') controls.push(button(service, 'connect', state === 'reauthorize' ? 'Reconectar' : 'Conectar', 'primary'));
  if (state === 'paused') controls.push(button(service, 'resume', 'Retomar'));
  if (usable(service)) controls.push(button(service, 'pause', 'Pausar'));
  if (connection?.canDisconnect || ['active', 'error', 'paused', 'reauthorize'].includes(state)) controls.push(button(service, 'disconnect', 'Desconectar'));
  if (service === 'calendar' && usable(service)) controls.push(button(service, 'sync', 'Sincronizar agora', 'primary'));

  return '<section class="panel section"><h2>' + labels[service] + '</h2>' +
    '<p class="meta">' + esc(connection ? meanings[state] : (problem || 'Verificando conexão…')) +
    (connection?.label ? ' · ' + esc(connection.label) : '') + '</p>' +
    '<p class="meta">' + descriptions[service] + '</p>' +
    (connection?.issue ? '<p class="meta">' + esc(connection.issue) + '</p>' : '') +
    (connection?.lastSync ? '<p class="meta">Última sincronização em ' + esc(time(connection.lastSync)) + ' (Brasília).</p>' : '') +
    (controls.length ? '<div class="row actions">' + controls.join('') + '</div>' : '') +
    (service === 'notion' && usable(service) ?
      '<form id="notion-target" class="form section"><label>ID da fonte de dados <input name="target" required maxlength="36" value="' +
      esc(connection.target?.id || '') + '" autocapitalize="none" spellcheck="false"></label>' +
      (connection.target ? '<p class="meta">Fonte selecionada: ' + esc(connection.target.label) + '</p>' : '') +
      '<div class="row"><button class="secondary">Verificar e usar fonte</button></div></form>' : '') +
    '<label class="suite-switch section"><input type="checkbox" data-feature="' + featureKey[service] + '"' +
    (suite.features[featureKey[service]] ? ' checked' : '') + '> Exibir no Lee</label></section>';
}

function page() {
  return title('Integrações', 'Gerencie as conexões desta conta.') +
    (problem && summary ? '<p class="meta" role="status">' + esc(problem) + '</p>' : '') +
    Object.keys(labels).map(card).join('') +
    '<section class="panel section"><h2>Conversa com IA</h2><p class="meta">' +
    (summary?.models.length ? 'Modelos configurados: ' + esc(summary.models.join(', ')) + '.' : 'Disponível após configuração.') +
    '</p><div class="row actions"><button class="secondary" data-nav="assistente">Abrir conversa</button></div></section>';
}

function calendarControl() {
  const connection = integration('calendar');
  return '<p class="meta"><strong>Google Agenda</strong> · ' + esc(problem || (connection ? meanings[connection.status] : 'Verificando conexão…')) +
    (connection?.lastSync ? ' · Última sincronização em ' + esc(time(connection.lastSync)) : '') +
    (connection?.issue ? ' · ' + esc(connection.issue) : '') + '</p><div class="row actions">' +
    (suite.features.google && usable('calendar') ? button('calendar', 'sync', 'Sincronizar Google Agenda') : '') +
    '<button class="secondary" data-nav="integracoes">Gerenciar integrações</button></div>';
}

function events() {
  if (!suite.features.google) return [];
  return combineCalendars(suite.events, summary?.calendarEvents || []);
}

async function changeService(service, choice, element) {
  const account = LeeAccount.account();
  if (!account || action) return;
  if (choice === 'disconnect' && !confirm('Desconectar ' + labels[service] + ' desta conta do Lee?')) return;
  action = choice;
  element.disabled = true;
  try {
    if (choice === 'connect') {
      const reply = await LeeAccount.request('/integrations/' + service + '/connect', { method: 'POST' });
      if (account === LeeAccount.account()) location.assign(reply.url);
      return;
    }
    if (choice === 'sync') {
      const result = await LeeAccount.request('/calendar/sync', { method: 'POST' });
      if (account === LeeAccount.account()) toast(countLabel(result.count, 'compromisso sincronizado', 'compromissos sincronizados') + '.');
    } else {
      const result = await LeeAccount.request('/integrations/' + service + '/state', { method: 'POST', body: { action: choice } });
      if (account === LeeAccount.account() && result.message) toast(result.message);
    }
  } catch (error) {
    if (account === LeeAccount.account()) toast(error.message);
  } finally {
    if (account === LeeAccount.account()) {
      action = '';
      element.disabled = false;
      await refresh();
      draw();
    }
  }
}

function chatMode() {
  if (!summary?.models.length) return '<p class="meta">Pergunte sobre suas tarefas, seus compromissos ou suas finanças.</p>';
  return '<label>Modo de conversa<select id="lee-chat-model"><option value="">Consulta no Lee</option>' +
    summary.models.map(model => '<option' + (selectedModel === model ? ' selected' : '') +
      ' value="' + esc(model) + '">' + esc(model) + '</option>').join('') + '</select></label>' +
    (selectedModel ? '<p class="meta">As mensagens enviadas neste modo são processadas pela OpenAI.</p>' :
      '<p class="meta">Consulte tarefas, compromissos e finanças da sua conta.</p>');
}

function chatView() {
  return '<div aria-live="polite">' + chat.map(item => '<div class="suite-bubble"><strong>' +
    (item.role === 'user' ? 'Você' : esc(item.model)) + '</strong><p>' + esc(item.content) + '</p></div>').join('') +
    (asking ? '<p class="meta">Aguardando resposta…</p>' : '') + '</div>';
}

async function ask(question) {
  const account = LeeAccount.account();
  if (!account || !selectedModel || asking) return;
  const model = selectedModel;
  const prior = chat.slice(-10).map(item => ({ role: item.role, content: item.content.slice(0, 1500) }));
  asking = true;
  chat.push({ role: 'user', content: question });
  if (view === 'assistente') render();
  try {
    const { text } = await LeeAccount.request('/chat', {
      method: 'POST', body: { model, messages: [...prior, { role: 'user', content: question }] }
    });
    if (account === LeeAccount.account()) chat.push({ role: 'assistant', model, content: text });
  } catch (error) {
    if (account === LeeAccount.account()) {
      chat.pop();
      toast(error.message || 'A conversa com IA está indisponível. Tente novamente em instantes.');
    }
  } finally {
    if (account === LeeAccount.account()) {
      asking = false;
      chat = chat.slice(-12);
      if (view === 'assistente') render();
    }
  }
}

window.LeeIntegrations = { page, events, calendarControl, integration, usable, chatMode, chatView, ask,
  aiSelected: () => Boolean(selectedModel), asking: () => asking, refresh };

document.addEventListener('click', event => {
  const button = event.target.closest('[data-connect]');
  if (button) void changeService(button.dataset.connect, button.dataset.choice, button);
});

document.addEventListener('change', event => {
  if (event.target.id === 'lee-chat-model') { selectedModel = event.target.value; render(); }
});

document.addEventListener('submit', async event => {
  if (event.target.id !== 'notion-target') return;
  event.preventDefault();
  const form = event.target;
  const account = LeeAccount.account();
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    await LeeAccount.request('/notion/target', { method: 'POST', body: { id: new FormData(form).get('target') } });
    if (account === LeeAccount.account()) toast('Fonte de dados confirmada.');
  } catch (error) {
    if (account === LeeAccount.account()) toast(error.message);
  } finally {
    button.disabled = false;
    if (account === LeeAccount.account()) {
      await refresh();
      if (view === 'integracoes') render();
    }
  }
});

window.addEventListener('lee-session', () => {
  summary = null;
  loading = false;
  problem = action = selectedModel = '';
  asking = false;
  chat = [];
  if (LeeAccount.active()) {
    if (callback && new URL(location.href).searchParams.has('integracao')) {
      const url = new URL(location.href);
      url.searchParams.delete('integracao');
      history.replaceState(null, '', url.pathname + url.search);
      view = 'integracoes';
      render(true);
      toast({ conectada: 'Conexão autorizada.', cancelada: 'Autorização cancelada.', falha: 'Não foi possível concluir a conexão.' }[callback] || 'Confira a conexão.');
    }
    void refresh();
  }
});
setInterval(() => { if (!document.hidden && ['hoje', 'integracoes', 'agenda', 'reuniao', 'assistente'].includes(view)) void refresh(); }, 8000);
