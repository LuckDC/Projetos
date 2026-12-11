import express from 'express';
import { fileURLToPath } from 'node:url';
import { normalizeState, readBackup, StateError } from '../dist/state.js';
import { registerConnections } from './connections.js';
import { registerCalendar } from './calendar.js';
import { registerGmail } from './gmail.js';
import { registerNotion } from './notion.js';
import { registerChat } from './chat.js';
import { registerTaskMedia } from './task-media.js';
import { RequestError } from './provider-http.js';
import { configureAuth } from './auth.js';
import { cleanup, getWorkspace, migrateWorkspace, openDatabase, updateWorkspace } from './database.js';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));

export function createApp(config) {
  const app = express();
  const db = openDatabase(config.dbPath);
  const sweep = setInterval(() => {
    try { cleanup(db); } catch { console.error('Não foi possível limpar dados expirados.'); }
  }, 60 * 60 * 1000);
  sweep.unref();
  cleanup(db);
  app.disable('x-powered-by');
  app.set('query parser', 'simple');
  app.use((req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Permissions-Policy': 'microphone=(self)',
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' blob:; media-src 'self' blob:; base-uri 'none'; object-src 'none'; form-action 'self'; frame-ancestors 'none'"
    });
    next();
  });
  app.use('/api', (req, res, next) => {
    if (!['GET', 'HEAD'].includes(req.method)) {
      if (req.get('origin') !== config.origin) return res.status(403).json({ error: 'Origem da solicitação inválida.' });
      if (!req.is('application/json')) return res.status(415).json({ error: 'Use JSON para esta operação.' });
    }
    next();
  });
  app.use('/api', express.json({ limit: '5mb' }));

  const accountOnly = configureAuth(app, db, config);
  app.use('/api', accountOnly);
  app.get('/api/data', (req, res) => {
    res.json(getWorkspace(db, req.account.id));
  });
  app.put('/api/data', (req, res) => {
    const { revision, state } = req.body || {};
    if (!Number.isSafeInteger(revision) || revision < 0) return res.status(400).json({ error: 'Versão dos dados inválida.' });
    let normalized;
    try { normalized = normalizeState(state); } catch (error) { return res.status(400).json({ error: error.message }); }
    const result = updateWorkspace(db, req.account.id, revision, normalized);
    res.status(result.conflict ? 409 : 200).json(result);
  });
  app.post('/api/data/migrate', (req, res) => {
    if (req.body?.approved !== true) return res.status(400).json({ error: 'Confirme a migração para sua conta.' });
    let result;
    try { result = migrateWorkspace(db, req.account.id, readBackup(req.body.backup)); }
    catch (error) {
      if (!(error instanceof StateError)) throw error;
      return res.status(400).json({ error: error.message });
    }
    res.json(result);
  });
  const connections = registerConnections(app, db, config);
  registerCalendar(app, db, connections);
  registerGmail(app, db, connections);
  registerNotion(app, db, connections);
  registerChat(app, db, config);
  registerTaskMedia(app, db);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Opção indisponível.' }));
  app.use(express.static(dist, { dotfiles: 'deny', etag: false, lastModified: false }));
  app.use((error, _req, res, _next) => {
    if (error instanceof RequestError) return res.status(error.status).json({ error: error.message });
    const status = error.type === 'entity.too.large' ? 413 : error.status === 400 ? 400 : 500;
    const messages = { 400: 'Solicitação inválida.', 413: 'Os dados excedem o tamanho permitido.', 500: 'Não foi possível concluir esta operação.' };
    if (status === 500) console.error('Erro interno ao atender uma solicitação.');
    res.status(status).json({ error: messages[status] });
  });
  return { app, db, close() { clearInterval(sweep); db.close(); } };
}
