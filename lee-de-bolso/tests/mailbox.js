import smtp from 'smtp-server';
import { simpleParser } from 'mailparser';
import { once } from 'node:events';

export async function openMailbox(port = 0, onLink = () => {}) {
  const messages = [];
  const server = new smtp.SMTPServer({
    authOptional: true,
    disabledCommands: ['AUTH', 'STARTTLS'],
    onRcptTo(recipient, _session, done) {
      done(/@[^@]+\.test$/i.test(recipient.address) ? null : new Error('A caixa local só aceita domínios .test.'));
    },
    onData(stream, session, done) {
      simpleParser(stream).then(mail => {
        const link = mail.text?.match(/^https?:\/\/[^\s]+\/#entrar=[\w-]{43}$/m)?.[0];
        if (!link) throw new Error('O e-mail de teste não contém um link de acesso.');
        for (const { address: to } of session.envelope.rcptTo) {
          messages.push({ to, link });
          onLink(to, link);
        }
        done();
      }).catch(done);
    }
  });
  server.listen(port, '127.0.0.1');
  await once(server.server, 'listening');
  return { messages, port: server.server.address().port, close: () => new Promise(resolve => server.close(resolve)) };
}
