import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup, emptyState, mergeStates } from '../dist/state.js';
import { client, startTestApp, tokenOf } from './harness.js';

const task = (id, title) => ({ id, title, area: 'Trabalho', due: '', state: 'open', urgent: false, who: '' });

async function signIn(system, browser, email) {
  assert.equal((await browser.request('/api/auth/request', { email })).status, 202);
  const message = system.inbox.messages.findLast(mail => mail.to === email);
  const token = tokenOf(message);
  const response = await browser.request('/api/auth/verify', { token });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/i);
  return { token, ...await response.json() };
}

test('links de uso único e sessão por conta, revogação e vencimento', async t => {
  const system = await startTestApp();
  t.after(() => system.close());
  const first = client(system.origin), second = client(system.origin), other = client(system.origin);
  assert.equal((await first.request('/api/data')).status, 401);
  const a = await signIn(system, first, 'ana@lee.test');
  const b = await signIn(system, second, 'ana@lee.test');
  const c = await signIn(system, other, 'bia@lee.test');
  assert.equal(a.account.id, b.account.id);
  assert.notEqual(a.account.id, c.account.id);
  assert.notEqual(first.cookie, second.cookie);
  assert.equal((await other.request('/api/auth/verify', { token: a.token })).status, 400);
  assert.equal((await first.request('/api/auth/request', { email: 'ana@lee.test' })).status, 202);
  const expired = tokenOf(system.inbox.messages.at(-1));
  system.db.prepare('UPDATE magic_links SET expires = 0').run();
  assert.equal((await first.request('/api/auth/verify', { token: expired })).status, 400);

  const state = emptyState();
  state.tasks.tasks.push(task('alpha', 'Tarefa privada de Ana'));
  assert.equal((await first.request('/api/data', { revision: 0, state }, { method: 'PUT' })).status, 200);
  const shared = await (await second.request('/api/data')).json();
  assert.deepEqual(shared.state.tasks.tasks, state.tasks.tasks);
  assert.deepEqual((await (await other.request('/api/data')).json()).state.tasks.tasks, []);
  assert.equal((await other.request('/api/data', undefined, { headers: { 'X-Lee-Account': a.account.id } })).status, 401);
  assert.equal((await second.request('/api/data', { revision: 0, state }, { method: 'PUT' })).status, 409);
  assert.equal((await first.request('/api/data', { revision: 1, state }, {
    method: 'PUT', headers: { origin: 'https://origem.lee.test' }
  })).status, 403);

  const oldSession = first.cookie;
  assert.equal((await first.request('/api/auth/logout', {})).status, 204);
  assert.equal((await first.request('/api/data', undefined, { headers: { cookie: oldSession } })).status, 401);
  assert.equal((await second.request('/api/data')).status, 200);
  system.db.prepare('UPDATE sessions SET expires = 0').run();
  assert.equal((await second.request('/api/data')).status, 401);
});

test('migração só com confirmação, preserva registros da conta e pode ser repetida', async t => {
  const system = await startTestApp();
  t.after(() => system.close());
  const browser = client(system.origin);
  await signIn(system, browser, 'ana@lee.test');
  const current = emptyState();
  current.tasks.tasks.push(task('a', 'Confirmado na conta'));
  current.suite.balance = { cents: 153000, date: '2026-12-11' };
  await browser.request('/api/data', { revision: 0, state: current }, { method: 'PUT' });
  const old = emptyState();
  old.tasks.tasks.push(task('a', 'Cópia antiga'), task('b', 'Registro local'));
  old.suite.balance = { cents: 1, date: '2026-12-01' };
  const bundle = backup(old);
  assert.equal((await browser.request('/api/data/migrate', { backup: bundle })).status, 400);
  const first = await (await browser.request('/api/data/migrate', { approved: true, backup: bundle })).json();
  const again = await (await browser.request('/api/data/migrate', { approved: true, backup: bundle })).json();
  assert.deepEqual(first, again);
  assert.equal(first.state.suite.balance.cents, 153000);
  assert.deepEqual(first.state.tasks.tasks.map(row => row.title), ['Confirmado na conta', 'Registro local']);
});

test('edições independentes convergem e alterações simultâneas no mesmo registro são sinalizadas', () => {
  const base = emptyState();
  base.tasks.tasks.push(task('a', 'Antes'));
  const one = structuredClone(base);
  const two = structuredClone(base);
  one.tasks.tasks.push(task('b', 'Do iPhone'));
  two.suite.theme = 'escuro';
  const merged = mergeStates(base, one, two);
  assert.equal(merged.conflicts, false);
  assert.equal(merged.state.tasks.tasks[1].title, 'Do iPhone');
  assert.equal(merged.state.suite.theme, 'escuro');
  one.tasks.tasks[0].title = 'Editado no iPhone';
  two.tasks.tasks[0].title = 'Editado no computador';
  assert.equal(mergeStates(base, one, two).conflicts, true);
});

test('dados e sessão sobrevivem ao reinício com SQLite em disco', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'lee-test-'));
  const config = { DB_PATH: join(directory, 'lee.sqlite') };
  let system = await startTestApp(config);
  t.after(async () => {
    await system?.close();
    await rm(directory, { recursive: true, force: true });
  });
  const first = client(system.origin);
  await signIn(system, first, 'ana@lee.test');
  const state = emptyState();
  state.tasks.tasks.push(task('a', 'Tarefa persistida'));
  assert.equal((await first.request('/api/data', { revision: 0, state }, { method: 'PUT' })).status, 200);
  await system.close();
  system = null;

  system = await startTestApp(config);
  const reopened = client(system.origin);
  const result = await reopened.request('/api/data', undefined, { headers: { cookie: first.cookie } });
  assert.equal(result.status, 200);
  assert.deepEqual((await result.json()).state.tasks.tasks, state.tasks.tasks);
});


test('foto de tarefa é privada, deduplicada e persistente no SQLite', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'lee-photo-test-'));
  const config = { DB_PATH: join(directory, 'lee.sqlite') };
  let system = await startTestApp(config);
  t.after(async () => { await system?.close(); await rm(directory, { recursive: true, force: true }); });
  const first=client(system.origin), anonymous=client(system.origin), other=client(system.origin);
  await signIn(system, first, 'ana@lee.test');
  await signIn(system, other, 'bia@lee.test');
  const bytes=await readFile(new URL('./foto-sintetica.jpg',import.meta.url));
  assert.equal((await anonymous.request('/api/task-images',{jpeg:bytes.toString('base64')})).status,401);
  assert.equal((await first.request('/api/task-images',{jpeg:Buffer.from('<svg/>').toString('base64')})).status,400);
  const uploaded=await first.request('/api/task-images',{jpeg:bytes.toString('base64')});
  assert.equal(uploaded.status,201);
  const {id}=await uploaded.json();
  const path='/api/task-images/'+id;
  assert.equal((await first.request(path)).status,404);
  const state=emptyState();state.tasks.tasks.push({...task('t-a','Foto da tarefa'),imageId:id});
  assert.equal((await first.request('/api/data',{revision:0,state},{method:'PUT'})).status,200);
  assert.equal((await anonymous.request(path)).status,401);
  assert.equal((await other.request(path)).status,404);
  const duplicate=await first.request('/api/task-images',{jpeg:bytes.toString('base64')});
  assert.equal((await duplicate.json()).id,id);
  const ownerCookie=first.cookie;
  await system.close();system=null;
  system=await startTestApp(config);
  const saved=await client(system.origin).request(path,undefined,{headers:{cookie:ownerCookie}});
  assert.equal(saved.status,200);
  assert.equal(saved.headers.get('content-type'),'image/jpeg');
  assert.equal(saved.headers.get('cache-control'),'no-store');
  assert.deepEqual(Buffer.from(await saved.arrayBuffer()),bytes);
});
