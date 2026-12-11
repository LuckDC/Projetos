import { brDate, isDate, TIME_ZONE } from '../dist/state.js';
import { useQuota } from './database.js';
import { bearer, remoteJson, RequestError } from './provider-http.js';

const localFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});

function inTimeZone(value, zone) {
  const reference = Date.parse(value + 'Z');
  if (!Number.isFinite(reference)) return new Date(NaN);
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23'
  });
  let instant = new Date(reference);
  for (let step = 0; step < 2; step++) {
    const p = Object.fromEntries(format.formatToParts(instant).map(part => [part.type, Number(part.value)]));
    const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    instant = new Date(+instant + reference - wall);
  }
  return instant;
}

function point(value) {
  if (isDate(value?.date)) return { date: value.date, time: '', all: true };
  if (typeof value?.dateTime !== 'string' || !value.dateTime.includes('T')) return null;
  try {
    const timestamp = /(?:Z|[+-]\d\d:\d\d)$/i.test(value.dateTime) ? new Date(value.dateTime)
      : inTimeZone(value.dateTime, value.timeZone || TIME_ZONE);
    if (!Number.isFinite(+timestamp)) return null;
    const fields = Object.fromEntries(localFormat.formatToParts(timestamp).map(part => [part.type, part.value]));
    return {
      date: [fields.year, fields.month, fields.day].join('-'),
      time: fields.hour + ':' + fields.minute,
      all: false
    };
  } catch {
    return null;
  }
}

export function mapGoogleEvents(items) {
  const events = new Map();
  for (const event of items) {
    if (typeof event?.id !== 'string') continue;
    const start = point(event.start);
    if (event.status === 'cancelled' || !start) {
      events.delete(event.id);
      continue;
    }
    const end = point(event.end);
    const original = point(event.originalStartTime);
    events.set(event.id, {
      ...start,
      id: 'google:' + event.id,
      uid: typeof event.iCalUID === 'string' ? event.iCalUID.slice(0, 250) : '',
      original: original ? original.date + '|' + original.time : '',
      title: typeof event.summary === 'string' ? event.summary.slice(0, 180) : 'Compromisso',
      source: 'Google Agenda',
      endDate: end?.date ?? start.date,
      ends: end?.time ?? ''
    });
  }
  return [...events.values()];
}

async function readEvents(token) {
  const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
  const setting = {
    singleEvents: 'true',
    showDeleted: 'false',
    orderBy: 'startTime',
    timeZone: TIME_ZONE,
    timeMin: inTimeZone(brDate(-30) + 'T00:00:00', TIME_ZONE).toISOString(),
    timeMax: inTimeZone(brDate(181) + 'T00:00:00', TIME_ZONE).toISOString(),
    maxResults: '250',
    fields: 'nextPageToken,items(id,iCalUID,originalStartTime,status,summary,start,end)'
  };
  const events = [];
  let cursor = '';
  for (let page = 0; page < 12; page++) {
    url.search = new URLSearchParams(setting);
    if (cursor) url.searchParams.set('pageToken', cursor);
    const data = await remoteJson(url, { headers: bearer(token) });
    if (!data || (data.items && !Array.isArray(data.items))) throw new RequestError(502, 'Resposta de calendário inválida.');
    events.push(...(data.items || []));
    cursor = data.nextPageToken;
    if (!cursor) return mapGoogleEvents(events);
  }
  throw new RequestError(409, 'Há eventos demais neste intervalo. A última sincronização foi preservada.');
}

export function registerCalendar(app, db, connections) {
  app.post('/api/calendar/sync', async (req, res) => {
    connections.active(req.account, 'calendar');
    if (!useQuota(db, 'calendar/' + req.account.id, 12, 600_000)) throw new RequestError(429, 'Aguarde antes de atualizar novamente.');
    const result = await connections.run(req.account, 'calendar', async (token, row) => {
      const events = await readEvents(token);
      if (!connections.stillLive(req.account, row)) throw new RequestError(409, 'A conexão mudou durante a sincronização.');
      const lastSync = new Date().toISOString();
      db.prepare('UPDATE connections SET cached = ?, last_sync = ? WHERE account_id = ? AND service = ? AND generation = ?')
        .run(JSON.stringify(events), lastSync, req.account.id, 'calendar', row.generation);
      return { count: events.length, lastSync };
    });
    res.json(result);
  });
}
