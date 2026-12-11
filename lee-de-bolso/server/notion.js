import { digest } from './auth.js';
import { isDate } from '../dist/state.js';
import { notionHeaders } from './connections.js';
import { useQuota } from './database.js';
import { deliverOnce, validMeetingId } from './deliveries.js';
import { json, remoteJson, RequestError } from './provider-http.js';

function dataSourceId(value) {
  if (typeof value !== 'string') throw new RequestError(400, 'Informe o ID da fonte de dados do Notion.');
  const id = value.trim().replace(/-/g, '');
  if (!/^[\da-f]{32}$/i.test(id)) throw new RequestError(400, 'Informe um ID válido da fonte de dados do Notion.');
  return id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

const text = value => [{ type: 'text', text: { content: value } }];
const paragraph = value => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: text(value) } });

function candidate(value) {
  const { title, evidence, owner, due } = value || {};
  if (typeof title !== 'string' || !title.trim() || title.length > 220 ||
      typeof evidence !== 'string' || !evidence.trim() || evidence.length > 1000 ||
      typeof owner !== 'string' || owner.length > 150 || !(due === '' || isDate(due))) {
    throw new RequestError(400, 'Confira título, evidência, responsável e prazo de cada tarefa.');
  }
  return { title: title.trim(), evidence: evidence.trim(), owner: owner.trim(), due };
}

export function candidateKey(meetingId, evidence) {
  const normalized = evidence.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('pt-BR');
  return digest(meetingId + '\n' + normalized);
}

export function registerNotion(app, db, connections) {
  app.post('/api/notion/target', async (req, res) => {
    const id = dataSourceId(req.body?.id);
    const target = await connections.run(req.account, 'notion', async (token, row) => {
      const resource = await remoteJson('https://api.notion.com/v1/data_sources/' + id, { headers: notionHeaders(token) });
      const properties = resource?.properties || {};
      const titleProperty = Object.values(properties).find(property => property.type === 'title');
      if (!titleProperty) throw new RequestError(409, 'A fonte de dados precisa ter uma propriedade de título.');
      if (!connections.stillLive(req.account, row)) throw new RequestError(409, 'A conexão com o Notion foi alterada.');
      const selected = {
        id, titleProperty: titleProperty.id,
        label: (resource.title || []).map(part => part.plain_text || part.text?.content || '').join('').slice(0, 180) || id,
        dueProperty: properties.Prazo?.type === 'date' ? properties.Prazo.id : '',
        ownerProperty: properties['Responsável']?.type === 'rich_text' ? properties['Responsável'].id : ''
      };
      db.prepare('UPDATE connections SET target = ? WHERE account_id = ? AND service = ? AND generation = ?')
        .run(JSON.stringify(selected), req.account.id, 'notion', row.generation);
      return selected;
    });
    res.json({ target });
  });

  app.post('/api/notion/tasks', async (req, res) => {
    const { meetingId, subject, tasks, approved } = req.body || {};
    if (approved !== true || !validMeetingId(meetingId) || typeof subject !== 'string' || subject.length > 500 ||
        !Array.isArray(tasks) || !tasks.length || tasks.length > 15) {
      throw new RequestError(400, 'Selecione e aprove até 15 tarefas revisadas.');
    }
    const selected = tasks.map(candidate);
    connections.active(req.account, 'notion');
    if (!useQuota(db, 'notion/' + req.account.id, 20, 600_000)) throw new RequestError(429, 'Aguarde alguns minutos.');
    const results = [];
    for (const item of selected) {
      try {
        const result = await connections.run(req.account, 'notion', (token, row) => {
          if (!row.target) throw new RequestError(409, 'Escolha a fonte de dados do Notion nos Ajustes.');
          const target = JSON.parse(row.target);
          return deliverOnce(db, req.account, 'notion', candidateKey(meetingId, item.evidence), async () => {
            const properties = { [target.titleProperty]: { title: text(item.title) } };
            if (target.dueProperty && item.due) properties[target.dueProperty] = { date: { start: item.due } };
            if (target.ownerProperty && item.owner) properties[target.ownerProperty] = { rich_text: text(item.owner) };
            const reply = await remoteJson('https://api.notion.com/v1/pages', {
              method: 'POST', headers: json(notionHeaders(token)),
              body: JSON.stringify({
                parent: { type: 'data_source_id', data_source_id: target.id },
                properties,
                children: [
                  paragraph('Reunião: ' + (subject.trim() || 'Sem assunto')),
                  paragraph('Trecho da transcrição: ' + item.evidence),
                  paragraph('Responsável: ' + (item.owner || 'A definir') + ' · Prazo: ' + (item.due || 'A definir'))
                ]
              })
            });
            return typeof reply?.id === 'string' ? reply.id : null;
          });
        }, { retryUnauthorized: false });
        results.push({ title: item.title, ...result });
      } catch (error) {
        results.push({ title: item.title, status: 'error', message: error instanceof RequestError ? error.message : 'Não foi possível gravar a tarefa.' });
      }
    }
    res.json({ results });
  });
}
