export const TIME_ZONE = 'America/Sao_Paulo';
export const TASK_AREAS = ['Trabalho', 'Pessoal', 'Imóveis'];
export const CATEGORIES = ['Geral', 'Mercado', 'Moradia', 'Transporte', 'Saúde', 'Educação', 'Assinaturas', 'Trabalho', 'Lazer'];
export const LEGACY_KEYS = ['lee-de-bolso-demo-v1', 'lee-suite-v1', 'lee-piloto-v1'];
export const MEETING_RETENTION_DAYS = 30;
export const MAX_CENTS = 10_000_000_000;

export function emptyState() {
  return {
    tasks: { tasks: [], updated: '', cleanPilot: true },
    suite: {
      theme: 'claro',
      mode: 'direto',
      features: { google: true, gmail: true, notion: true },
      ledger: [],
      balance: null,
      events: [],
      imported: '',
      notes: [],
      budgets: {},
      meetings: []
    }
  };
}

export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = new Date(value + 'T12:00:00Z');
  return Number.isFinite(+time) && time.toISOString().slice(0, 10) === value;
}

const calendarDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit'
});

export function brDate(offset = 0, when = new Date()) {
  const { year, month, day } = Object.fromEntries(calendarDate.formatToParts(when).map(part => [part.type, part.value]));
  const date = [year, month, day].join('-');
  if (!offset) return date;
  const time = new Date(date + 'T12:00:00Z');
  time.setUTCDate(time.getUTCDate() + offset);
  return time.toISOString().slice(0, 10);
}

const object = value => value && typeof value === 'object' && !Array.isArray(value);

export class StateError extends Error {
  constructor() { super('Dados inválidos ou incompatíveis com o Lee de Bolso.'); }
}

function check(ok) {
  if (!ok) throw new StateError();
}

function str(value, length, required = false) {
  check(typeof value === 'string' && value.length <= length && (!required || value.length > 0));
  return value;
}

function option(value, values) {
  check(values.includes(value));
  return value;
}

function date(value, optional = false) {
  check(isDate(value) || (optional && value === ''));
  return value;
}

function clock(value) {
  check(typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$|^$/.test(value));
  return value;
}

function bool(value) {
  check(typeof value === 'boolean');
  return value;
}

function cents(value, minimum = 0) {
  check(Number.isSafeInteger(value) && value >= minimum && value <= MAX_CENTS);
  return value;
}

function recordList(values, limit, parse) {
  check(Array.isArray(values) && values.length <= limit);
  const ids = new Set();
  return values.map(value => {
    check(object(value));
    const id = str(value.id, 320, true);
    check(!ids.has(id));
    ids.add(id);
    return { id, ...parse(value) };
  });
}

function parseMeetings(values) {
  return recordList(values, 100, meeting => {
    const savedAt = str(meeting.savedAt, 32, true);
    check(Number.isFinite(Date.parse(savedAt)));
    return {
      title: str(meeting.title, 500),
      people: str(meeting.people, 500),
      to: str(meeting.to, 500),
      text: str(meeting.text, 45000),
      ata: str(meeting.ata, 64000),
      savedAt,
      ...(isDate(meeting.meetingDate) ? {meetingDate: meeting.meetingDate} : {}),
      ...(/^([01]\d|2[0-3]):[0-5]\d$/.test(meeting.meetingTime ?? '') ? {meetingTime: meeting.meetingTime} : {})
    };
  });
}

export function normalizeState(input) {
  check(object(input) && object(input.tasks) && object(input.suite));
  const { tasks, suite } = input;
  check(object(suite.features));
  const balance = suite.balance === null ? null : {
    date: date(suite.balance?.date),
    cents: cents(suite.balance?.cents, -MAX_CENTS)
  };
  const budgets = suite.budgets ?? {};
  check(object(budgets) && Object.keys(budgets).length <= 240);
  const notes = suite.notes ?? [];
  check(Array.isArray(notes) && JSON.stringify(notes).length <= 200000);

  return {
    tasks: {
      tasks: recordList(tasks.tasks, 2000, task => ({
        title: str(task.title, 220),
        area: option(task.area, TASK_AREAS),
        due: date(task.due || '', true),
        state: option(task.state, ['open', 'waiting', 'done']),
        urgent: bool(task.urgent),
        who: str(task.who ?? '', 70),
        ...(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(task.imageId ?? '') ? {imageId: task.imageId} : {})
      })),
      updated: str(tasks.updated ?? '', 40),
      cleanPilot: true
    },
    suite: {
      theme: option(suite.theme, ['claro', 'escuro', 'sistema']),
      mode: option(suite.mode, ['direto', 'detalhado']),
      features: {
        google: bool(suite.features.google),
        gmail: bool(suite.features.gmail),
        notion: bool(suite.features.notion)
      },
      ledger: recordList(suite.ledger, 5000, entry => ({
        label: str(entry.label, 160),
        cents: cents(entry.cents, 1),
        when: date(entry.when),
        type: option(entry.type, ['saida', 'entrada', 'reembolso', 'adiantamento']),
        state: option(entry.state, ['pendente', 'realizado']),
        category: option(entry.category, CATEGORIES)
      })),
      balance,
      events: recordList(suite.events, 3000, event => ({
        date: date(event.date),
        endDate: date(event.endDate),
        time: clock(event.time),
        ends: clock(event.ends),
        all: bool(event.all),
        title: str(event.title, 180),
        source: str(event.source, 180)
      })),
      imported: str(suite.imported ?? '', 70),
      notes,
      budgets: Object.fromEntries(Object.entries(budgets).map(([month, amount]) => {
        check(/^\d{4}-(0[1-9]|1[0-2])$/.test(month));
        return [month, cents(amount)];
      })),
      meetings: parseMeetings(suite.meetings ?? [])
    }
  };
}

export function readBackup(value) {
  check(value?.kind === 'lee-backup-v1');
  const empty = emptyState();
  check(object(value.tasks) && object(value.suite));
  return normalizeState({
    tasks: value.tasks,
    suite: {
      ...empty.suite,
      ...value.suite,
      features: { ...empty.suite.features, ...value.suite.features }
    }
  });
}

export function backup(state) {
  return { kind: 'lee-backup-v1', created: new Date().toISOString(), ...state };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function mergeStates(base, local, remote) {
  let conflicts = false;
  function merge(before, proposed, current) {
    if (same(before, proposed)) return current;
    if (same(before, current) || same(proposed, current)) return proposed;
    conflicts = true;
    return proposed;
  }
  function mergeMap(before, proposed, current) {
    const keys = new Set([...current.keys(), ...proposed.keys(), ...before.keys()]);
    const result = new Map();
    for (const key of keys) {
      const value = merge(before.get(key), proposed.get(key), current.get(key));
      if (value !== undefined) result.set(key, value);
    }
    return result;
  }
  function mergeList(before, proposed, current) {
    const byId = records => new Map(records.map(record => [record.id, record]));
    return [...mergeMap(byId(before), byId(proposed), byId(current)).values()];
  }
  const bs = base.suite, ls = local.suite, rs = remote.suite;
  const tasks = mergeList(base.tasks.tasks, local.tasks.tasks, remote.tasks.tasks);
  const calendar = s => ({ events: s.events, imported: s.imported });
  const features = Object.fromEntries(Object.keys(bs.features).map(key =>
    [key, merge(bs.features[key], ls.features[key], rs.features[key])]));
  const months = s => new Map(Object.entries(s.budgets));
  const suite = {
    theme: merge(bs.theme, ls.theme, rs.theme),
    mode: merge(bs.mode, ls.mode, rs.mode),
    features,
    ledger: mergeList(bs.ledger, ls.ledger, rs.ledger),
    balance: merge(bs.balance, ls.balance, rs.balance),
    ...merge(calendar(bs), calendar(ls), calendar(rs)),
    notes: merge(bs.notes, ls.notes, rs.notes),
    budgets: Object.fromEntries(mergeMap(months(bs), months(ls), months(rs))),
    meetings: mergeList(bs.meetings, ls.meetings, rs.meetings)
  };
  return {
    conflicts,
    state: {
      tasks: { tasks, updated: [local.tasks.updated, remote.tasks.updated].sort().at(-1), cleanPilot: true },
      suite
    }
  };
}

export function appendBackup(current, incoming, pristine) {
  if (pristine) return incoming;
  const add = (existing, extra, key = item => item.id) => {
    const records = new Map(existing.map(item => [key(item), item]));
    for (const item of extra) {
      const id = key(item);
      if (!records.has(id)) records.set(id, item);
    }
    return [...records.values()];
  };
  return {
    tasks: { ...current.tasks, tasks: add(current.tasks.tasks, incoming.tasks.tasks) },
    suite: {
      ...current.suite,
      balance: current.suite.balance ?? incoming.suite.balance,
      ledger: add(current.suite.ledger, incoming.suite.ledger),
      events: add(current.suite.events, incoming.suite.events),
      imported: current.suite.imported || incoming.suite.imported,
      notes: add(current.suite.notes, incoming.suite.notes, JSON.stringify),
      budgets: { ...incoming.suite.budgets, ...current.suite.budgets },
      meetings: add(current.suite.meetings, incoming.suite.meetings)
    }
  };
}
