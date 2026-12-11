import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export function isLoopback(host) {
  return ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host);
}

export function readConfig(env = process.env) {
  const port = Number(env.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT inválida.');
  const publicUrl = new URL(env.APP_ORIGIN || 'http://localhost:' + port);
  if (publicUrl.href !== publicUrl.origin + '/' ||
      !(publicUrl.protocol === 'https:' || (publicUrl.protocol === 'http:' && isLoopback(publicUrl.hostname)))) {
    throw new Error('APP_ORIGIN deve ser uma origem HTTPS ou HTTP de loopback.');
  }
  const smtp = env.SMTP_URL ? new URL(env.SMTP_URL) : null;
  if (smtp && !['smtp:', 'smtps:'].includes(smtp.protocol)) throw new Error('SMTP_URL inválida.');
  if (Boolean(smtp) !== Boolean(env.MAIL_FROM)) throw new Error('Configure SMTP_URL e MAIL_FROM juntos.');
  const dbPath = env.DB_PATH === ':memory:' ? ':memory:' : resolve(env.DB_PATH || 'data/lee.sqlite');
  const publicPath = fileURLToPath(new URL('../dist/', import.meta.url));
  const relativeDb = relative(publicPath, dbPath);
  if (dbPath !== ':memory:' && relativeDb !== '..' && !relativeDb.startsWith('..' + sep) && !isAbsolute(relativeDb)) {
    throw new Error('DB_PATH deve ficar fora da pasta pública dist/.');
  }
  const encryption = env.INTEGRATION_KEY ? Buffer.from(env.INTEGRATION_KEY, 'base64') : null;
  if (encryption && encryption.length !== 32) throw new Error('INTEGRATION_KEY deve ter 32 bytes em base64.');
  const provider = (id, secret) => {
    if (Boolean(id) !== Boolean(secret)) throw new Error('Preencha o ID e o segredo OAuth do mesmo serviço.');
    if (id && !encryption) throw new Error('Configure INTEGRATION_KEY antes do OAuth.');
    return id ? { id, secret } : null;
  };
  return {
    encryption,
    providers: {
      calendar: provider(env.GOOGLE_CALENDAR_CLIENT_ID, env.GOOGLE_CALENDAR_CLIENT_SECRET),
      gmail: provider(env.GMAIL_CLIENT_ID, env.GMAIL_CLIENT_SECRET),
      notion: provider(env.NOTION_CLIENT_ID, env.NOTION_CLIENT_SECRET)
    },
    ai: {
      key: env.OPENAI_API_KEY || '',
      models: [...new Set((env.OPENAI_MODELS || '').split(',').map(model => model.trim()).filter(model => /^[a-z0-9_.:-]{1,100}$/i.test(model)))].slice(0, 12)
    },
    port,
    host: env.HOST || '127.0.0.1',
    origin: publicUrl.origin,
    secure: publicUrl.protocol === 'https:',
    dbPath,
    smtp,
    mailFrom: env.MAIL_FROM,
    allowedEmails: new Set((env.ALLOWED_EMAILS || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean))
  };
}
