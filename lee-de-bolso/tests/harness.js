import { createServer } from 'node:http';
import { once } from 'node:events';
import { createApp } from '../server/app.js';
import { readConfig } from '../server/config.js';
import { openMailbox } from './mailbox.js';

export async function startTestApp(extra = {}) {
  const inbox = await openMailbox();
  let runtime;
  const server = createServer((req, res) => runtime.app(req, res));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  const origin = 'http://127.0.0.1:' + port;
  const config = readConfig({
    PORT: String(port),
    APP_ORIGIN: origin,
    DB_PATH: ':memory:',
    SMTP_URL: 'smtp://127.0.0.1:' + inbox.port,
    MAIL_FROM: 'Lee de Bolso <lee@lee.test>',
    ...extra
  });
  runtime = createApp(config);
  return {
    origin, inbox, db: runtime.db,
    async close() {
      await new Promise(resolve => server.close(resolve));
      runtime.close();
      await inbox.close();
    }
  };
}

export function client(origin) {
  let cookie = '';
  return {
    get cookie() { return cookie; },
    async request(path, body, { method = body === undefined ? 'GET' : 'POST', headers = {} } = {}) {
      const response = await fetch(origin + path, {
        method, headers: { origin, cookie, 'content-type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body)
      });
      const next = response.headers.getSetCookie()[0];
      if (next) cookie = next.split(';')[0];
      return response;
    }
  };
}

export function tokenOf(message) {
  return new URLSearchParams(new URL(message.link).hash.slice(1)).get('entrar');
}
