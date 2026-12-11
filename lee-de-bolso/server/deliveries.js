import { transaction } from './database.js';
import { ProviderError, RequestError } from './provider-http.js';

export function receipt(db, account, service, key) {
  const row = db.prepare('SELECT status, result FROM deliveries WHERE account_id = ? AND service = ? AND key = ?')
    .get(account.id, service, key);
  return row ? { status: row.status, id: row.result } : null;
}

export async function deliverOnce(db, account, service, key, deliver) {
  const previous = transaction(db, () => {
    const found = receipt(db, account, service, key);
    if (found && found.status !== 'rejected') return found;
    db.prepare(
      'INSERT INTO deliveries(account_id, service, key, status, created) VALUES (?, ?, ?, ?, ?) ' +
      'ON CONFLICT(account_id, service, key) DO UPDATE SET status = excluded.status, created = excluded.created, result = NULL'
    ).run(account.id, service, key, 'sending', Date.now());
    return null;
  });
  if (previous) return previous;

  const finalize = (status, result = null) => {
    db.prepare('UPDATE deliveries SET status = ?, result = ? WHERE account_id = ? AND service = ? AND key = ?')
      .run(status, result, account.id, service, key);
    return { status, id: result };
  };
  try {
    const id = await deliver();
    return id ? finalize('sent', id) : finalize('unknown');
  } catch (error) {
    const rejected = error instanceof ProviderError && [400, 401, 403, 404, 422, 429].includes(error.status);
    finalize(rejected ? 'rejected' : 'unknown');
    if (rejected) throw error;
    throw new RequestError(502, 'O resultado do envio ficou indeterminado. Confira no serviço antes de tentar outra vez.');
  }
}

export const validMeetingId = value => typeof value === 'string' && /^[\w-]{1,100}$/.test(value);
