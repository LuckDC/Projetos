import assert from 'node:assert/strict';
import test from 'node:test';
import { startTestApp } from '../harness.js';
import { login, nav, openBrowsers, pageFor, saveResponse, settings } from './browser.js';

test('uma conta sincroniza entre dois navegadores e a outra permanece isolada', async t => {
  const system = await startTestApp();
  let browsers;
  t.after(async () => {
    await browsers?.close();
    await system.close();
  });
  browsers = await openBrowsers();
  const desktop = await pageFor(browsers.desktop);
  const phone = await pageFor(browsers.mobile, true);
  const unrelated = await pageFor(browsers.desktop);
  const errors = [];
  for (const page of [desktop, phone, unrelated]) page.on('pageerror', err => errors.push(err.message));
  const legacy = { tasks: [{
    id: 'old', title: 'Registro anterior', area: 'Trabalho', due: '', state: 'open', who: '', urgent: false
  }], cleanPilot: true };
  await desktop.addInitScript(value => {
    if (!localStorage.getItem('lee-de-bolso-demo-v1')) localStorage.setItem('lee-de-bolso-demo-v1', JSON.stringify(value));
  }, legacy);
  await login(system, desktop, 'ana@lee.test');
  await login(system, phone, 'ana@lee.test');
  await login(system, unrelated, 'bia@lee.test');

  // Um formulário guardado em Finanças não bloqueia a atualização de Hoje.
  await nav(phone, 'financas');
  await phone.getByRole('button', { name: 'Preencher manualmente' }).click();
  await nav(phone, 'hoje');
  await desktop.getByRole('button', { name: 'Nova tarefa', exact: true }).click();
  await desktop.locator('#raw').fill('Tarefa única de Ana amanhã');
  await desktop.getByRole('button', { name: 'Revisar tarefa' }).click();
  const saved = saveResponse(desktop);
  await desktop.getByRole('button', { name: 'Salvar tarefa' }).click();
  await saved;
  await phone.getByText('Tarefa única de Ana', { exact: true }).waitFor();
  await nav(phone, 'financas');
  await phone.locator('#suite-fin-form').waitFor();
  await phone.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await nav(phone, 'hoje');
  assert.equal(await unrelated.getByText('Tarefa única de Ana', { exact: true }).count(), 0);
  assert.equal(await desktop.getByText('Registro anterior', { exact: true }).count(), 0);

  await settings(desktop);
  const download = desktop.waitForEvent('download');
  await desktop.getByRole('button', { name: 'Baixar backup local' }).click();
  assert.match((await download).suggestedFilename(), /^lee-backup-local-/);
  await desktop.getByRole('button', { name: 'Revisar migração deste navegador' }).click();
  assert.equal(await phone.getByText('Registro anterior', { exact: true }).count(), 0);
  await desktop.getByRole('button', { name: 'Cancelar', exact: true }).click();
  await desktop.getByRole('button', { name: 'Revisar migração deste navegador' }).click();
  await desktop.getByRole('button', { name: 'Confirmar migração' }).click();
  await desktop.getByText('Migração concluída.').waitFor();
  await phone.getByText('Registro anterior', { exact: true }).waitFor();
  assert.deepEqual(await desktop.evaluate(() => JSON.parse(localStorage.getItem('lee-de-bolso-demo-v1'))), legacy);
  assert.equal(await unrelated.getByText('Registro anterior', { exact: true }).count(), 0);
  await settings(phone);
  const themeUpdate = saveResponse(phone);
  await phone.locator('#suite-theme').selectOption('escuro');
  await themeUpdate;
  await nav(desktop, 'hoje');
  await desktop.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  assert.equal(await unrelated.locator('html').getAttribute('data-theme'), 'light');
  await phone.context().setOffline(true);
  await phone.getByRole('button', { name: 'Sair da conta' }).click();
  await phone.getByRole('heading', { name: 'Entrar no Lee de Bolso' }).waitFor();
  await phone.getByText('Conecte-se à internet para concluir a saída.').waitFor();
  assert.equal(await phone.getByText('Registro anterior', { exact: true }).count(), 0);
  await phone.context().setOffline(false);
  await phone.getByText('Você saiu da conta.').waitFor();
  assert.equal(await phone.evaluate(() => fetch('/api/data').then(r => r.status)), 401);
  assert.equal(await phone.getByText('Registro anterior', { exact: true }).count(), 0);
  await phone.reload();
  await phone.getByRole('heading', { name: 'Entrar no Lee de Bolso' }).waitFor();
  assert.equal(await phone.getByText('Registro anterior', { exact: true }).count(), 0);
  assert.equal(await desktop.evaluate(() => fetch('/api/data').then(r => r.status)), 200);
  assert.deepEqual(errors, []);
});
