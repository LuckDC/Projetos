import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { digest, randomToken, address } from './auth.js';
import { transaction, useQuota } from './database.js';
import { basic, bearer, json, ProviderError, remoteJson, RequestError } from './provider-http.js';

const SCOPES = {
  calendar: 'https://www.googleapis.com/auth/calendar.events.readonly',
  gmail: 'https://www.googleapis.com/auth/gmail.send'
};
const SERVICES = ['calendar', 'gmail', 'notion'];
const NOTION_VERSION = '2025-09-03';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const NOTION_TOKEN = 'https://api.notion.com/v1/oauth/token';
export const notionHeaders = token => ({ ...bearer(token), 'Notion-Version': NOTION_VERSION });

function encrypt(token, key, connectionId) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(connectionId));
  const data = Buffer.concat([cipher.update(JSON.stringify(token)), cipher.final()]);
  return [nonce, cipher.getAuthTag(), data].map(part => part.toString('base64url')).join('.');
}

function decrypt(payload, key, connectionId) {
  const [nonce, tag, data] = payload.split('.').map(part => Buffer.from(part, 'base64url'));
  const cipher = createDecipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from(connectionId));
  cipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8'));
}

function packageToken(reply, previous = {}) {
  if (typeof reply?.access_token !== 'string' || !reply.access_token) throw new ProviderError(502, 'invalid_token');
  return {
    access: reply.access_token,
    refresh: reply.refresh_token || previous.refresh || '',
    expires: Number.isFinite(reply.expires_in) ? Date.now() + reply.expires_in * 1000 : null
  };
}

function callbackUrl(origin, service) {
  return origin + '/api/integrations/' + service + '/callback';
}

function authUrl(origin, provider, service, state, verifier) {
  const url = new URL(service === 'notion'
    ? 'https://api.notion.com/v1/oauth/authorize' : 'https://accounts.google.com/o/oauth2/v2/auth');
  const params = new URLSearchParams({
    client_id: provider.id, response_type: 'code', state, redirect_uri: callbackUrl(origin, service)
  });
  if (service === 'notion') {
    params.set('owner', 'user');
  } else {
    params.set('scope', 'openid email ' + SCOPES[service]);
    params.set('access_type', 'offline');
    params.set('prompt', 'consent');
    params.set('code_challenge_method', 'S256');
    params.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'));
  }
  url.search = params.toString();
  return url.toString();
}

async function tokenReply(provider, service, params) {
  if (service === 'notion') {
    return remoteJson(NOTION_TOKEN, {
      method: 'POST', headers: json({ Authorization: basic(provider), 'Notion-Version': NOTION_VERSION }),
      body: JSON.stringify(params)
    });
  }
  return remoteJson(GOOGLE_TOKEN, {
    method: 'POST', body: new URLSearchParams({ ...params, client_id: provider.id, client_secret: provider.secret })
  });
}

function providerMessage(service, error) {
  if (service === 'notion' && error.status === 404) return 'O Notion não encontrou o recurso ou ele precisa ser compartilhado com a integração.';
  if (error.status === 403) return 'O serviço recusou o acesso. Confira as permissões concedidas.';
  if (error.status === 429) return 'O serviço limitou as solicitações. Tente novamente mais tarde.';
  return 'O serviço externo não concluiu a operação. Tente novamente mais tarde.';
}

export function registerConnections(app, db, config) {
  const refreshes = new Map();
  const lookup = (account, service) => db.prepare('SELECT * FROM connections WHERE account_id = ? AND service = ?')
    .get(account.id, service);
  const vaultId = (account, service) => account.id + '/' + service;
  const configured = service => SERVICES.includes(service) && Boolean(config.providers[service]);
  const isLive = row => row && (row.status === 'active' || row.status === 'error');
  const stillLive = (account, row) => {
    const current = lookup(account, row.service);
    return isLive(current) && current.generation === row.generation;
  };

  function status(account, service) {
    const row = lookup(account, service);
    if (!configured(service)) return { status: 'unconfigured', canDisconnect: Boolean(row) };
    if (!row) return { status: 'disconnected' };
    return { status: row.status, label: row.label, lastSync: row.last_sync, issue: row.issue, target: row.target ? JSON.parse(row.target) : null };
  }

  function mark(row, state, issue = null) {
    db.prepare("UPDATE connections SET status = ?, issue = ? WHERE account_id = ? AND service = ? AND generation = ? AND status != 'paused'")
      .run(state, issue, row.account_id, row.service, row.generation);
  }

  function tokenFor(account, row) {
    try { return decrypt(row.token, config.encryption, vaultId(account, row.service)); }
    catch {
      mark(row, 'reauthorize', 'Reconecte o serviço para renovar a autorização.');
      throw new RequestError(409, 'Reconecte o serviço nos Ajustes.');
    }
  }

  async function refresh(account, row, prior) {
    if (!prior.refresh) throw new ProviderError(401, 'invalid_grant');
    const key = vaultId(account, row.service);
    const inFlight = refreshes.get(key);
    if (inFlight?.generation === row.generation) return inFlight.promise;
    const promise = (async () => {
      const reply = await tokenReply(config.providers[row.service], row.service, {
        grant_type: 'refresh_token', refresh_token: prior.refresh
      });
      const token = packageToken(reply, prior);
      db.prepare('UPDATE connections SET token = ? WHERE account_id = ? AND service = ? AND generation = ?')
        .run(encrypt(token, config.encryption, key), account.id, row.service, row.generation);
      return token;
    })();
    refreshes.set(key, { generation: row.generation, promise });
    try { return await promise; } finally {
      if (refreshes.get(key)?.promise === promise) refreshes.delete(key);
    }
  }

  function active(account, service) {
    if (!configured(service)) throw new RequestError(503, 'A integração precisa ser configurada no servidor.');
    const row = lookup(account, service);
    if (!isLive(row)) throw new RequestError(409, 'Conecte ou retome a integração nos Ajustes.');
    return row;
  }

  async function run(account, service, work, { retryUnauthorized = true } = {}) {
    const row = active(account, service);
    const use = token => {
      const authorized = db.prepare('SELECT 1 FROM sessions WHERE digest = ? AND expires > ?').get(account.sessionDigest, Date.now());
      if (!authorized) throw new RequestError(401, 'Sua sessão terminou. Entre novamente.');
      if (!stillLive(account, row)) throw new RequestError(409, 'A conexão foi alterada. Abra os Ajustes.');
      return work(token.access, row);
    };
    try {
      let token = tokenFor(account, row);
      if (token.expires && token.expires < Date.now() + 30_000) token = await refresh(account, row, token);
      let output;
      try {
        output = await use(token);
      } catch (error) {
        if (!(error instanceof ProviderError) || error.status !== 401 || !retryUnauthorized) throw error;
        token = await refresh(account, row, token);
        output = await use(token);
      }
      mark(row, 'active');
      return output;
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error;
      if (error.status === 401 || error.code === 'invalid_grant' || error.code === 'invalid_client') {
        mark(row, 'reauthorize', 'Autorização vencida ou revogada. Reconecte o serviço.');
        throw new RequestError(409, 'Autorização vencida ou revogada. Reconecte nos Ajustes.');
      }
      const message = providerMessage(service, error);
      mark(row, 'error', message);
      throw new RequestError(502, message);
    }
  }

  app.get('/api/integrations', (req, res) => {
    const calendar = lookup(req.account, 'calendar');
    res.json({
      services: Object.fromEntries(SERVICES.map(service => [service, status(req.account, service)])),
      calendarEvents: configured('calendar') && isLive(calendar) ? JSON.parse(calendar.cached) : [],
      models: config.ai.key ? config.ai.models : []
    });
  });

  app.post('/api/integrations/:service/connect', (req, res) => {
    const service = req.params.service;
    if (!configured(service)) throw new RequestError(503, 'A integração precisa ser configurada no servidor.');
    if (!useQuota(db, 'oauth/' + req.account.id, 16, 600_000)) throw new RequestError(429, 'Aguarde antes de conectar novamente.');
    const state = randomToken();
    const verifier = randomToken();
    db.prepare('INSERT INTO oauth_requests(digest, account_id, session_digest, service, verifier, expires) VALUES (?, ?, ?, ?, ?, ?)')
      .run(digest(state), req.account.id, req.account.sessionDigest, service, verifier, Date.now() + 600_000);
    res.json({ url: authUrl(config.origin, config.providers[service], service, state, verifier) });
  });

  app.get('/api/integrations/:service/callback', async (req, res) => {
    const service = req.params.service;
    const { state, code, error } = req.query;
    const finish = result => res.redirect(303, '/?integracao=' + result);
    if (!configured(service) || typeof state !== 'string' || !/^[\w-]{43}$/.test(state)) return finish('falha');
    const flow = db.prepare(
      'DELETE FROM oauth_requests WHERE digest = ? AND account_id = ? AND session_digest = ? AND service = ? AND expires > ? RETURNING verifier'
    ).get(digest(state), req.account.id, req.account.sessionDigest, service, Date.now());
    if (!flow) return finish('falha');
    if (error === 'access_denied') return finish('cancelada');
    if (typeof code !== 'string' || !code || code.length > 2200) return finish('falha');

    try {
      const params = { grant_type: 'authorization_code', code, redirect_uri: callbackUrl(config.origin, service) };
      if (service !== 'notion') params.code_verifier = flow.verifier;
      const provider = config.providers[service];
      const reply = await tokenReply(provider, service, params);
      const token = packageToken(reply);
      let label;
      if (service === 'notion') {
        label = String(reply.workspace_name || 'Workspace Notion').slice(0, 180);
      } else {
        if (!reply.scope?.split(' ').includes(SCOPES[service]) || !token.refresh) return finish('falha');
        const profile = await remoteJson('https://openidconnect.googleapis.com/v1/userinfo', { headers: bearer(token.access) });
        if (profile?.email_verified !== true || !address(profile.email)) return finish('falha');
        label = profile.email;
      }
      const stored = encrypt(token, config.encryption, vaultId(req.account, service));
      const applied = transaction(db, () => {
        const session = db.prepare('SELECT 1 FROM sessions WHERE digest = ? AND expires > ?')
          .get(req.account.sessionDigest, Date.now());
        if (!session) return false;
        db.prepare('DELETE FROM connections WHERE account_id = ? AND service = ?').run(req.account.id, service);
        db.prepare('INSERT INTO connections(account_id, service, generation, status, token, label) VALUES (?, ?, ?, ?, ?, ?)')
          .run(req.account.id, service, randomUUID(), 'active', stored, label);
        return true;
      });
      return finish(applied ? 'conectada' : 'falha');
    } catch {
      return finish('falha');
    }
  });

  app.post('/api/integrations/:service/state', async (req, res) => {
    const { service } = req.params;
    const { action } = req.body || {};
    if (!SERVICES.includes(service) || !['pause', 'resume', 'disconnect'].includes(action)) {
      throw new RequestError(400, 'Opção de integração inválida.');
    }
    const row = lookup(req.account, service);
    if (!row) throw new RequestError(409, 'A integração está desconectada.');
    if (action !== 'disconnect') {
      const allowed = action === 'pause' ? isLive(row) : row.status === 'paused';
      if (!allowed || !configured(service)) throw new RequestError(409, 'Esta conexão precisa de nova autorização.');
      db.prepare('UPDATE connections SET status = ?, issue = NULL WHERE account_id = ? AND service = ? AND generation = ?')
        .run(action === 'pause' ? 'paused' : 'active', req.account.id, service, row.generation);
      return res.json({ status: status(req.account, service) });
    }

    transaction(db, () => {
      db.prepare('DELETE FROM connections WHERE account_id = ? AND service = ?').run(req.account.id, service);
      db.prepare('DELETE FROM oauth_requests WHERE account_id = ? AND service = ?').run(req.account.id, service);
      if (service === 'gmail') db.prepare('DELETE FROM gmail_drafts WHERE account_id = ?').run(req.account.id);
    });
    try {
      const token = decrypt(row.token, config.encryption, vaultId(req.account, service));
      if (service === 'notion') {
        await remoteJson('https://api.notion.com/v1/oauth/revoke', {
          method: 'POST', headers: json({ Authorization: basic(config.providers.notion), 'Notion-Version': NOTION_VERSION }),
          body: JSON.stringify({ token: token.access })
        });
      } else {
        await remoteJson('https://oauth2.googleapis.com/revoke', {
          method: 'POST', body: new URLSearchParams({ token: token.refresh || token.access })
        });
      }
      res.json({ status: status(req.account, service) });
    } catch {
      res.json({ status: status(req.account, service), message: 'Conexão removida do Lee. Confira a revogação também no provedor.' });
    }
  });

  return { active, run, stillLive };
}
