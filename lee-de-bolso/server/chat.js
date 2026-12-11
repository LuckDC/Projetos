import { useQuota } from './database.js';
import { bearer, json, remoteJson, RequestError } from './provider-http.js';

export function registerChat(app, db, config) {
  app.post('/api/chat', async (req, res) => {
    if (!config.ai.key || !config.ai.models.length) throw new RequestError(503, 'Configure o provedor de IA no servidor.');
    const { model, messages } = req.body || {};
    if (!config.ai.models.includes(model) || !Array.isArray(messages) || messages.length > 12 ||
        messages.at(-1)?.role !== 'user' || !messages.every(message =>
          ['user', 'assistant'].includes(message?.role) && typeof message.content === 'string' &&
          message.content.trim() && message.content.length <= 1500)) {
      throw new RequestError(400, 'Confira o modelo e a mensagem.');
    }
    if (!useQuota(db, 'chat/' + req.account.id, 30, 3_600_000)) throw new RequestError(429, 'Aguarde antes de enviar novas mensagens.');
    try {
      const result = await remoteJson('https://api.openai.com/v1/responses', {
        method: 'POST', headers: json(bearer(config.ai.key)),
        body: JSON.stringify({
          model, store: false, max_output_tokens: 1200,
          instructions: 'Responda em português do Brasil, com clareza. Você é o assistente do Lee de Bolso. ' +
            'Use apenas a conversa recebida. Você não pode consultar o app, executar ações externas ou enviar mensagens.',
          input: messages.map(({ role, content }) => ({ role, content }))
        })
      });
      const reply = (result?.output || []).flatMap(item => item.content || []).map(part =>
        part.type === 'output_text' ? part.text : part.type === 'refusal' ? part.refusal : '').filter(Boolean).join('\n');
      if (!reply) throw new Error('Resposta vazia.');
      res.json({ text: reply.slice(0, 4500) });
    } catch {
      throw new RequestError(502, 'O provedor de IA não respondeu. Tente novamente ou use a conversa local.');
    }
  });
}
