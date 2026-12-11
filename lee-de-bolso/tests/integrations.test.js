import test from 'node:test';
import assert from 'node:assert/strict';
import { combineCalendars } from '../dist/calendar-data.js';
import { brDate, emptyState } from '../dist/state.js';
import { mapGoogleEvents } from '../server/calendar.js';
import { deliverOnce } from '../server/deliveries.js';
import { candidateKey } from '../server/notion.js';
import { client, startTestApp, tokenOf } from './harness.js';

test('calendário em Brasília respeita dia inteiro, alteração e deduplicação', () => {
  const utc = '2026-12-12T01:00:00Z';
  const events = mapGoogleEvents([
    { id: 'one', iCalUID: 'uid1', summary: 'Antes', start: { dateTime: utc } },
    { id: 'one', iCalUID: 'uid1', summary: 'Mudou', start: { dateTime: '2026-12-12T01:30:00Z' } },
    { id: 'all', summary: 'Dia inteiro', start: { date: '2026-12-12' }, end: { date: '2026-12-14' } },
    { id: 'cancel', status: 'cancelled', start: { date: '2026-12-13' } },
    { id: 'repeat', iCalUID: 'uid2', summary: 'Série', start: { dateTime: '2026-12-13T17:00:00-03:00' },
      originalStartTime: { dateTime: '2026-12-13T16:00:00', timeZone: 'America/Sao_Paulo' } }
  ]);
  assert.equal(events.length, 3);
  assert.deepEqual([events[0].title, events[0].date, events[0].time], ['Mudou', '2026-12-11', '22:30']);
  assert.deepEqual([events[1].all, events[1].date, events[1].endDate], [true, '2026-12-12', '2026-12-14']);
  assert.equal(brDate(0, new Date(utc)), '2026-12-11');
  const imported = [
    { id: 'uid1|2026-12-11|22:00', date: '2026-12-11', time: '22:00' },
    { id: 'uid2|2026-12-13|16:00', date: '2026-12-13', time: '16:00' },
    { id: 'uid2|2026-12-20|16:00', date: '2026-12-20', time: '16:00' }
  ];
  assert.equal(combineCalendars(imported, events).length, 4);
  assert.equal(combineCalendars(imported, events)[0].date, '2026-12-20');
});

async function testLogin(system) {
  const browser = client(system.origin);
  await browser.request('/api/auth/request', { email: 'ana@lee.test' });
  const session = await browser.request('/api/auth/verify', { token: tokenOf(system.inbox.messages.at(-1)) });
  return { browser, account: (await session.json()).account };
}

test('integrações desconfiguradas não indicam consentimento nem acionam provedor', async t => {
  const system = await startTestApp();
  t.after(() => system.close());
  const unauthenticated = client(system.origin);
  assert.equal((await unauthenticated.request('/api/integrations')).status, 401);
  const { browser } = await testLogin(system);
  const statuses = await (await browser.request('/api/integrations')).json();
  assert.deepEqual(Object.values(statuses.services).map(s => s.status), ['unconfigured', 'unconfigured', 'unconfigured']);
  assert.deepEqual(statuses.models, []);
  assert.equal((await browser.request('/api/integrations/calendar/connect', {})).status, 503);
  assert.equal((await browser.request('/api/calendar/sync', {})).status, 503);
  assert.equal((await browser.request('/api/gmail/drafts', {})).status, 503);
  assert.equal((await browser.request('/api/gmail/send', { id: 'draft' })).status, 400);
  assert.equal((await browser.request('/api/gmail/send', { id: 'draft', approved: true })).status, 503);
  assert.equal((await browser.request('/api/notion/tasks', { approved: false })).status, 400);
  assert.equal((await browser.request('/api/chat', {})).status, 503);
  assert.equal(system.inbox.messages.length, 1);
});

test('a reserva de entrega é única até quando chegam duas solicitações ao mesmo tempo', async t => {
  const system = await startTestApp();
  t.after(() => system.close());
  const { account } = await testLogin(system);
  const key = candidateKey('reuniao', 'Tarefa:   revisar planilha');
  assert.equal(key, candidateKey('reuniao', 'TAREFA: revisar planilha'));
  const finish = Promise.withResolvers();
  let calls = 0;
  const operation = async () => { calls++; return finish.promise; };
  const first = deliverOnce(system.db, account, 'notion', key, operation);
  const duplicate = await deliverOnce(system.db, account, 'notion', key, operation);
  assert.equal(duplicate.status, 'sending');
  finish.resolve('registro-de-teste');
  assert.equal((await first).status, 'sent');
  assert.equal((await deliverOnce(system.db, account, 'notion', key, operation)).status, 'sent');
  assert.equal(calls, 1);
});

test('o vencimento remove transcrições antigas da conta', async t => {
  const system = await startTestApp();
  t.after(() => system.close());
  const { browser } = await testLogin(system);
  const data = emptyState();
  data.suite.meetings = [{
    id: 'reuniao', title: 'Amostra', people: '', to: '', text: 'Notas', ata: '',
    savedAt: new Date(Date.now() - 31 * 86_400_000).toISOString()
  }];
  const saved = await browser.request('/api/data', { revision: 0, state: data }, { method: 'PUT' });
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).state.suite.meetings, []);
});
