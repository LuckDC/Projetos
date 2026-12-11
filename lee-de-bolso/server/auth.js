import { createHash, randomBytes, randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { isLoopback } from './config.js';
import { transaction, useQuota } from './database.js';

const MINUTE = 60_000;
const LOGIN_TTL = 15 * MINUTE;
const SESSION_TTL = 7 * 24 * 60 * MINUTE;

export const digest = value => createHash('sha256').update(value).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');
export function address(value) {
  if (typeof value !== 'string' || value.length > 254) return false;
  const parts = value.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  const atoms = local.split('.');
  const labels = domain.split('.');
  return local.length <= 64 && atoms.every(atom => /^[a-z0-9!#$%&'*+/=?^_\x60{|}~-]+$/i.test(atom)) &&
    labels.length > 1 && labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

function mailer(config) {
  if (!config.smtp) return null;
  return nodemailer.createTransport({
    host: config.smtp.hostname,
    port: Number(config.smtp.port || (config.smtp.protocol === 'smtps:' ? 465 : 587)),
    secure: config.smtp.protocol === 'smtps:',
    requireTLS: !isLoopback(config.smtp.hostname),
    auth: config.smtp.username ? {
      user: decodeURIComponent(config.smtp.username),
      pass: decodeURIComponent(config.smtp.password)
    } : undefined,
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000
  });
}

export function configureAuth(app, db, config) {
  const transport = mailer(config);
  const cookieName = config.secure ? '__Host-lee-session' : 'lee-session';
  const cookieOptions = { httpOnly: true, secure: config.secure, sameSite: 'lax', path: '/' };

  function sessionDigest(req) {
    const parts = (req.headers.cookie || '').split(';');
    const cookie = parts.find(part => part.trimStart().startsWith(cookieName + '='));
    const token = cookie?.trim().slice(cookieName.length + 1);
    return token && /^[\w-]{43}$/.test(token) ? digest(token) : null;
  }

  function findSession(req) {
    const key = sessionDigest(req);
    if (!key) return null;
    const row = db.prepare(
      'SELECT accounts.id, accounts.email, sessions.expires FROM sessions ' +
      'JOIN accounts ON accounts.id = sessions.account_id WHERE sessions.digest = ? AND sessions.expires > ?'
    ).get(key, Date.now());
    if (!row || (config.allowedEmails.size && !config.allowedEmails.has(row.email))) return null;
    return { ...row, sessionDigest: key };
  }

  app.get('/api/session', (req, res) => {
    const session = findSession(req);
    res.json({ account: session ? { id: session.id, email: session.email } : null, expires: session?.expires ?? null, emailAvailable: Boolean(transport) });
  });

  app.post('/api/auth/request', async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!address(email)) return res.status(400).json({ error: 'Informe um endereço de e-mail válido.' });
    if (!transport) return res.status(503).json({ error: 'O envio de links de acesso precisa ser configurado.' });
    const byIp = useQuota(db, 'login/ip/' + digest(req.ip || ''), 30, 15 * MINUTE);
    const byEmail = useQuota(db, 'login/email/' + digest(email), 5, 15 * MINUTE);
    if (!byIp || !byEmail) return res.status(429).json({ error: 'Aguarde alguns minutos antes de pedir outro link.' });
    if (config.allowedEmails.size && !config.allowedEmails.has(email)) return res.sendStatus(202);

    const token = randomToken();
    const key = digest(token);
    db.prepare('INSERT INTO magic_links(digest, email, expires) VALUES (?, ?, ?)').run(key, email, Date.now() + LOGIN_TTL);
    try {
      await transport.sendMail({
        from: config.mailFrom,
        to: email,
        subject: 'Seu link de acesso ao Lee de Bolso',
        text: 'Abra este link e confirme a entrada no Lee de Bolso. O link expira em 15 minutos e funciona uma vez.\n\n' +
          config.origin + '/#entrar=' + token + '\n\nSe você não pediu o acesso, ignore esta mensagem.'
      });
    } catch {
      db.prepare('DELETE FROM magic_links WHERE digest = ?').run(key);
      return res.status(503).json({ error: 'O serviço de e-mail está indisponível. Tente mais tarde.' });
    }
    res.sendStatus(202);
  });

  app.post('/api/auth/verify', (req, res) => {
    const token = req.body?.token;
    if (typeof token !== 'string' || !/^[\w-]{43}$/.test(token)) {
      return res.status(400).json({ error: 'O link é inválido ou venceu. Solicite um novo.' });
    }
    const now = Date.now();
    const sessionToken = randomToken();
    const key = sessionDigest(req);
    const account = transaction(db, () => {
      const link = db.prepare('DELETE FROM magic_links WHERE digest = ? AND expires > ? RETURNING email')
        .get(digest(token), now);
      if (!link || (config.allowedEmails.size && !config.allowedEmails.has(link.email))) return null;
      db.prepare('INSERT INTO accounts(id, email, created) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING')
        .run(randomUUID(), link.email, now);
      const owner = db.prepare('SELECT id, email FROM accounts WHERE email = ?').get(link.email);
      if (key) db.prepare('DELETE FROM sessions WHERE digest = ?').run(key);
      db.prepare('INSERT INTO sessions(digest, account_id, expires) VALUES (?, ?, ?)')
        .run(digest(sessionToken), owner.id, now + SESSION_TTL);
      return owner;
    });
    if (!account) return res.status(400).json({ error: 'O link é inválido, já foi usado ou venceu. Solicite um novo.' });
    res.cookie(cookieName, sessionToken, { ...cookieOptions, maxAge: SESSION_TTL }).json({ account });
  });

  app.post('/api/auth/logout', (req, res) => {
    const key = sessionDigest(req);
    const expected = req.get('X-Lee-Account');
    const session = expected ? findSession(req) : null;
    if (session && expected !== session.id) return res.sendStatus(204);
    if (key) db.prepare('DELETE FROM sessions WHERE digest = ?').run(key);
    res.clearCookie(cookieName, cookieOptions).sendStatus(204);
  });

  return function requireSession(req, res, next) {
    const session = findSession(req);
    if (!session || (req.get('X-Lee-Account') && req.get('X-Lee-Account') !== session.id)) return res.status(401).json({ error: 'Sua sessão terminou. Entre novamente.' });
    req.account = session;
    next();
  };
}
