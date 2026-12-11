import { randomUUID } from 'node:crypto';
import MailComposer from 'nodemailer/lib/mail-composer/index.js';
import { address } from './auth.js';
import { useQuota } from './database.js';
import { deliverOnce, receipt, validMeetingId } from './deliveries.js';
import { bearer, json, remoteJson, RequestError } from './provider-http.js';

function draftFrom(body) {
  const { meetingId, title, text, to } = body || {};
  if (!validMeetingId(meetingId) || typeof title !== 'string' || title.length > 500 ||
      typeof text !== 'string' || !text.trim() || text.length > 64000 ||
      typeof to !== 'string' || to.length > 500) {
    throw new RequestError(400, 'Revise o assunto, os destinatários e o conteúdo da ata.');
  }
  const recipients = [...new Set(to.split(/[;,]/).map(email => email.trim().toLowerCase()).filter(Boolean))];
  if (recipients.length < 1 || recipients.length > 10 || !recipients.every(address)) {
    throw new RequestError(400, 'Informe de 1 a 10 endereços de e-mail válidos.');
  }
  return {
    meetingId,
    recipients,
    subject: 'Ata — ' + (title.replace(/[\r\n]+/g, ' ').trim().slice(0, 160) || 'Reunião'),
    text
  };
}

export function registerGmail(app, db, connections) {
  app.post('/api/gmail/drafts', (req, res) => {
    const row = connections.active(req.account, 'gmail');
    const draft = draftFrom(req.body);
    const previous = receipt(db, req.account, 'gmail', draft.meetingId);
    if (previous && previous.status !== 'rejected') return res.json({ receipt: previous });
    if (!useQuota(db, 'gmail-draft/' + req.account.id, 35, 900_000)) throw new RequestError(429, 'Aguarde alguns minutos.');
    const id = randomUUID();
    const expires = Date.now() + 900_000;
    db.prepare('INSERT INTO gmail_drafts(id, account_id, meeting_id, generation, payload, expires) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, req.account.id, draft.meetingId, row.generation, JSON.stringify(draft), expires);
    res.json({ review: { id, from: row.label, ...draft, expires } });
  });

  app.post('/api/gmail/send', async (req, res) => {
    const { id, approved } = req.body || {};
    if (approved !== true || typeof id !== 'string') throw new RequestError(400, 'Aprove a versão revisada da mensagem.');
    const row = connections.active(req.account, 'gmail');
    const saved = db.prepare('SELECT * FROM gmail_drafts WHERE id = ? AND account_id = ? AND expires > ?')
      .get(id, req.account.id, Date.now());
    if (!saved || saved.generation !== row.generation) throw new RequestError(409, 'Este rascunho venceu. Revise e prepare outro.');
    const previous = receipt(db, req.account, 'gmail', saved.meeting_id);
    if (previous && previous.status !== 'rejected') return res.json({ receipt: previous });
    if (!saved.payload) throw new RequestError(409, 'Prepare e revise uma nova cópia da ata.');
    const draft = JSON.parse(saved.payload);
    const domain = row.label.split('@').at(-1);
    const message = await new MailComposer({
      from: row.label, to: draft.recipients, subject: draft.subject, text: draft.text,
      disableFileAccess: true, disableUrlAccess: true,
      messageId: '<' + id + '@' + domain + '>'
    }).compile().build();

    const result = await connections.run(req.account, 'gmail', async (token, current) => {
      if (current.generation !== saved.generation) throw new RequestError(409, 'O Gmail foi reconectado. Prepare outro rascunho.');
      return deliverOnce(db, req.account, 'gmail', saved.meeting_id, async () => {
        db.prepare("UPDATE gmail_drafts SET payload = '' WHERE account_id = ? AND meeting_id = ?")
          .run(req.account.id, saved.meeting_id);
        const reply = await remoteJson('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
          method: 'POST', headers: json(bearer(token)), body: JSON.stringify({ raw: message.toString('base64url') })
        });
        return typeof reply?.id === 'string' ? reply.id : null;
      });
    }, { retryUnauthorized: false });
    res.json({ receipt: result });
  });
}
