import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { chromium, devices } from 'playwright';
import { startTestApp } from '../harness.js';
import { login, nav, saveResponse, settings } from './browser.js';

test('regressão no layout de iPhone: tarefas, .ics, finanças, reuniões, ajustes e conversa', async t => {
  const system = await startTestApp();
  let browser;
  t.after(async () => {
    await browser?.close();
    await system.close();
  });
  browser = await chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    args: ['--use-fake-device-for-media-stream']
  });
  const { defaultBrowserType: _engine, ...device } = devices['iPhone 13'];
  const context = await browser.newContext({
    ...device, timezoneId: 'America/Sao_Paulo', acceptDownloads: true
  });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    window.SpeechRecognition = window.webkitSpeechRecognition = undefined;
  });
  await login(system, page, 'ana@lee.test');

  const record = async button => {
    const saved = saveResponse(page);
    await page.getByRole('button', { name: button, exact: true }).click();
    await saved;
  };

  await page.getByRole('button', { name: 'Nova tarefa' }).click();
  await page.getByRole('button', { name: 'Falar tarefa' }).click();
  await page.getByText(/Ditado direto indisponível/).waitFor();
  await page.locator('#raw').fill('Revisar contrato hoje');
  await page.locator('#task-photo').setInputFiles({
   name:'foto-de-teste.jpg', mimeType:'image/jpeg',
   buffer:await readFile(new URL('../foto-sintetica.jpg',import.meta.url))
  });
  await page.getByRole('button', { name: 'Revisar tarefa' }).click();
  await record('Salvar tarefa');
  const photoPath=await page.getByRole('link',{name:'Ver foto'}).getAttribute('href');
  const photo=await page.request.get(system.origin+photoPath);
  assert.equal(photo.headers()['content-type'],'image/jpeg');
  const another=await browser.newContext();
  const stranger=await another.newPage();
  await login(system,stranger,'bia@lee.test');
  assert.equal((await stranger.request.get(system.origin+photoPath)).status(),404);
  await another.close();
  await record('Adiar 1 dia');
  await page.locator('.task').getByText(/Amanhã/).waitFor();
  await record('Concluir');
  await page.getByRole('button', { name: /Concluída · 1/ }).click();
  await page.getByRole('button', { name: 'Reabrir', exact: true }).waitFor();

  await nav(page, 'agenda');
  const day = await page.evaluate(() => dateKey());
  const ics = (name, contents) => ({ name, mimeType: 'text/calendar', buffer: Buffer.from(contents) });
  const compact = day.replaceAll('-', '');
  const contents = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT', 'UID:utc', 'DTSTART:' + compact + 'T150000Z', 'SUMMARY:Compromisso UTC', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:all', 'DTSTART;VALUE=DATE:' + compact, 'SUMMARY:Compromisso integral', 'END:VEVENT',
    'BEGIN:VEVENT', 'UID:utc', 'DTSTART:' + compact + 'T150000Z', 'SUMMARY:Compromisso UTC', 'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
  let synced = saveResponse(page);
  assert.equal(await page.getByRole('button', { name: 'Gerenciar integrações' }).count(), 0);
  await settings(page);
  await page.getByText('Importar arquivo de agenda', { exact: true }).click();
  await page.locator('#suite-ics').setInputFiles(ics('compromissos.ics', contents));
  await synced;
  assert.equal(await page.locator('#suite-ics').inputValue(), '');
  await nav(page, 'agenda');
  await page.getByRole('button', { name: 'Próximo mês' }).click();
  assert.equal(await page.getByText('Compromisso UTC', { exact: true }).count(), 0);
  await page.locator('#screen').getByRole('button', { name: 'Hoje', exact: true }).click();
  await page.getByText('Compromisso UTC', { exact: true }).waitFor();
  assert.equal(await page.getByText('Compromisso UTC', { exact: true }).count(), 1);
  await page.getByText(/12:00 · Agenda importada/).waitFor();
  await page.getByText(/Dia inteiro · Agenda importada/).waitFor();
  await nav(page, 'hoje');
  await page.getByText('Compromisso integral', { exact: true }).waitFor();
  await settings(page);
  await page.getByText('Importar arquivo de agenda', { exact: true }).click();
  page.once('dialog', dialog => dialog.dismiss());
  await page.locator('#suite-ics').setInputFiles(ics('segunda.ics', contents.replaceAll('Compromisso UTC', 'Outro evento')));
  assert.equal(await page.getByText('Outro evento', { exact: true }).count(), 0);

  await nav(page, 'financas');
  await page.locator('#suite-balance input[name=valor]').fill('1.530,00');
  await record('Atualizar saldo');
  await page.locator('#suite-phrase input').fill('A receber 67,83');
  await page.getByRole('button', { name: 'Revisar lançamento' }).click();
  await record('Salvar lançamento');
  await page.getByText(/1\.597,83/).waitFor();
  await record('Marcar como realizado');
  assert.equal(await page.getByText(/1\.597,83/).count(), 0);
  assert.match(await page.locator('.number').filter({ hasText: 'Projeção' }).innerText(), /1\.530,00/);
  await page.getByText('Orçamento do próximo mês', { exact: true }).click();
  await page.locator('#suite-budget input').fill('400,00');
  await record('Salvar orçamento');
  const month = await page.locator('#suite-month').inputValue();
  await page.locator('#suite-month').fill('2025-08');
  await page.getByText('Sem lançamentos neste mês.').waitFor();
  await page.locator('#suite-month').fill(month);
  const csv = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar CSV do mês' }).click();
  assert.match((await csv).suggestedFilename(), /\.csv$/);
  await page.getByRole('button', { name: 'Preencher manualmente' }).click();
  await page.getByRole('button', { name: 'Cancelar', exact: true }).click();
  assert.equal(await page.locator('#suite-fin-form').count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

  await nav(page, 'reuniao');
  await page.getByText(/transcrição automática está indisponível/).waitFor();
  // Simule a recusa e use depois uma faixa local sintética, sem microfone real.
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('Denied','NotAllowedError')};
  });
  await page.getByRole('button', { name: 'Gravar reunião' }).click();
  await page.getByText(/Autorize o microfone/).waitFor();
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia=async()=>{
      const ctx=new AudioContext();
      const out=ctx.createMediaStreamDestination();
      const tone=ctx.createOscillator();
      tone.connect(out);tone.start();
      await ctx.resume();
      return out.stream;
    };
  });
  await page.getByRole('button', { name: 'Gravar reunião' }).click();
  await page.getByText(/^Gravando/).waitFor();
  await page.getByRole('button', { name: 'Pausar gravação' }).click();
  await page.getByText('Gravação pausada.').waitFor();
  await page.getByRole('button', { name: 'Retomar gravação' }).click();
  await page.getByText(/^Gravando/).waitFor();
  await page.getByRole('button', { name: 'Encerrar reunião' }).click();
  await page.locator('[data-pm=text]').waitFor();
  await page.getByRole('button', { name: 'Gerar ata' }).click();
  await page.getByText(/Adicione a transcrição ou as notas/).waitFor();
  await page.locator('[data-pm=title]').fill('Reunião de teste');
  await page.locator('[data-pm=people]').fill('Ana e Bia');
  await page.locator('[data-pm=to]').fill('inválido');
  await page.locator('[data-pm=text]').fill('Decidimos aprovar o orçamento.\nTarefa: revisar planilha\nTarefa: revisar planilha');
  await page.getByRole('button', { name: 'Gerar ata' }).click();
  const minutes=await page.locator('[data-pm=ata]').inputValue();
  assert.match(minutes,/ATA DE REUNIÃO[\s\S]+Data: \d{2}\/\d{2}\/\d{4} \| Hora: \d{2}:\d{2} \(Brasília\)[\s\S]+Ana e Bia/);
  const documentDownload=page.waitForEvent('download');
  await page.getByRole('button',{name:'Baixar documento'}).click();
  assert.match((await documentDownload).suggestedFilename(),/\.html$/);
  assert.equal(await page.getByText('Incluir tarefa', { exact: true }).count(), 1);
  await page.getByRole('textbox', { name: 'Responsável', exact: true }).fill('Bia');
  await page.locator('[data-pm=ata]').fill('Ata revisada, com responsáveis atualizados.');
  await page.getByRole('button', { name: 'Abrir rascunho no e-mail' }).click();
  await page.getByText('Informe endereços de e-mail válidos para os destinatários.').waitFor();
  await page.getByText('O envio pelo Gmail aguarda configuração.').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Confirmar e enviar pelo Gmail' }).count(), 0);
  await page.locator('[data-pm=to]').fill('');
  await record('Salvar reunião na conta');
  await page.getByRole('heading', { name: 'Reuniões salvas' }).waitFor();
  const read = await page.evaluate(() => fetch('/api/data').then(response => response.json()));
  assert.equal(read.state.suite.meetings[0].ata, 'Ata revisada, com responsáveis atualizados.');
  assert.equal(Object.hasOwn(read.state.suite.meetings[0], 'blob'), false);
  page.once('dialog', dialog => dialog.accept());
  await record('Excluir');
  assert.equal(await page.getByRole('heading', { name: 'Reuniões salvas' }).count(), 0);

  // O navegador pode entregar as últimas palavras depois de parar o áudio.
  await page.evaluate(() => {
    window.SpeechRecognition = class {
      start() {}
      stop() {
        setTimeout(() => {
          const result = [{ transcript: 'Tarefa: enviar o orçamento.' }];
          result.isFinal = true;
          this.onresult?.({ resultIndex: 0, results: [result] });
          this.onend?.();
        }, 140);
      }
      abort() {}
    };
  });
  await nav(page, 'hoje');
  await nav(page, 'reuniao');
  await page.getByRole('checkbox', { name: 'Ativar transcrição automática' }).check();
  await page.getByRole('button', { name: 'Gravar reunião' }).click();
  await page.getByText(/^Gravando/).waitFor();
  await page.getByRole('button', { name: 'Encerrar reunião' }).click();
  await page.waitForFunction(() => document.querySelector('[data-pm=text]')?.value === 'Tarefa: enviar o orçamento.');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Descartar rascunho' }).click();

  await settings(page);
  synced = saveResponse(page);
  await page.locator('#suite-theme').selectOption('escuro');
  await synced;
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'dark');
  await page.getByRole('button', { name: 'Gerenciar integrações' }).click();
  await page.getByText('Aguardando configuração', { exact: true }).first().waitFor();
  assert.equal(await page.getByRole('button', { name: 'Conectar', exact: true }).count(), 0);
  await nav(page, 'assistente');
  await page.evaluate(() => {
    window.SpeechRecognition=class {
      start(){setTimeout(()=>{
        const result=[{transcript:'Quanto falta pagar?'}];result.isFinal=true;
        this.onresult?.({resultIndex:0,results:[result]});this.onend?.();
      },5)}
      abort(){this.onend?.()}
    };
  });
  await page.getByRole('button',{name:'Falar pergunta'}).click();
  await page.getByText('Revise o texto antes de continuar.').waitFor();
  assert.equal(await page.locator('#suite-chat input').inputValue(),'Quanto falta pagar?');
  await page.getByRole('button',{name:'Perguntar',exact:true}).click();
  assert.match(await page.locator('.suite-bubble').last().innerText(), /Saldo informado/);
  await page.setViewportSize({ width: 320, height: 720 });
  for (const screen of ['hoje', 'agenda', 'financas', 'reuniao', 'assistente']) {
    await nav(page, screen);
    const { documentWidth, viewportWidth } = await page.evaluate(() => ({
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: document.documentElement.clientWidth
    }));
    assert.ok(documentWidth <= viewportWidth, 'A tela ' + screen + ' precisa caber na largura do aparelho.');
  }
  assert.deepEqual(errors, []);
});
