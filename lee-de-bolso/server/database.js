import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { appendBackup, emptyState, MEETING_RETENTION_DAYS, normalizeState } from '../dist/state.js';

const DAY = 86_400_000;

export function openDatabase(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;');
  db.exec(
    'CREATE TABLE IF NOT EXISTS accounts (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, created INTEGER NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS magic_links (digest TEXT PRIMARY KEY, email TEXT NOT NULL, expires INTEGER NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, expires INTEGER NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS rate_limits (bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS workspaces (account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE, revision INTEGER NOT NULL, payload TEXT NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS oauth_requests (digest TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, session_digest TEXT NOT NULL, service TEXT NOT NULL, verifier TEXT NOT NULL, expires INTEGER NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS connections (account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, service TEXT NOT NULL, generation TEXT NOT NULL, status TEXT NOT NULL, token TEXT NOT NULL, label TEXT NOT NULL, target TEXT NOT NULL DEFAULT \'\', cached TEXT NOT NULL DEFAULT \'[]\', last_sync TEXT, issue TEXT, PRIMARY KEY(account_id, service));' +
    'CREATE TABLE IF NOT EXISTS gmail_drafts (id TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, meeting_id TEXT NOT NULL, generation TEXT NOT NULL, payload TEXT NOT NULL, expires INTEGER NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS deliveries (account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, service TEXT NOT NULL, key TEXT NOT NULL, status TEXT NOT NULL, result TEXT, created INTEGER NOT NULL, PRIMARY KEY(account_id, service, key));'
  );
  return db;
}

export function transaction(db, run) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const output = run();
    db.exec('COMMIT');
    return output;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function useQuota(db, bucket, limit, interval, now = Date.now()) {
  const row = db.prepare(
    'INSERT INTO rate_limits(bucket, hits, expires) VALUES (?, 1, ?) ' +
    'ON CONFLICT(bucket) DO UPDATE SET hits = CASE WHEN expires <= ? THEN 1 ELSE hits + 1 END, ' +
    'expires = CASE WHEN expires <= ? THEN excluded.expires ELSE expires END RETURNING hits'
  ).get(bucket, now + interval, now, now);
  return row.hits <= limit;
}

function rawWorkspace(db, accountId) {
  const row = db.prepare('SELECT revision, payload FROM workspaces WHERE account_id = ?').get(accountId);
  return row ? { revision: row.revision, state: JSON.parse(row.payload) } : { revision: 0, state: emptyState() };
}

function saveWorkspace(db, accountId, revision, state) {
  db.prepare(
    'INSERT INTO workspaces(account_id, revision, payload) VALUES (?, ?, ?) ' +
    'ON CONFLICT(account_id) DO UPDATE SET revision = excluded.revision, payload = excluded.payload'
  ).run(accountId, revision, JSON.stringify(state));
  return { revision, state };
}

function recentMeetings(meetings, now = Date.now()) {
  return meetings.filter(meeting => {
    const saved = Date.parse(meeting.savedAt);
    return saved > now - MEETING_RETENTION_DAYS * DAY && saved < now + 60_000;
  });
}

function pruneWorkspace(db, accountId, row, now = Date.now()) {
  const meetings = recentMeetings(row.state.suite.meetings, now);
  if (meetings.length === row.state.suite.meetings.length) return row;
  row.state.suite.meetings = meetings;
  return saveWorkspace(db, accountId, row.revision + 1, row.state);
}

export function getWorkspace(db, accountId) {
  const row = rawWorkspace(db, accountId);
  if (recentMeetings(row.state.suite.meetings).length === row.state.suite.meetings.length) return row;
  return transaction(db, () => pruneWorkspace(db, accountId, rawWorkspace(db, accountId)));
}

export function updateWorkspace(db, accountId, expected, state) {
  return transaction(db, () => {
    const row = pruneWorkspace(db, accountId, rawWorkspace(db, accountId));
    if (row.revision !== expected) return { conflict: true, ...row };
    state.suite.meetings = recentMeetings(state.suite.meetings);
    return saveWorkspace(db, accountId, row.revision + 1, state);
  });
}

export function migrateWorkspace(db, accountId, incoming) {
  return transaction(db, () => {
    const row = pruneWorkspace(db, accountId, rawWorkspace(db, accountId));
    const state = normalizeState(appendBackup(row.state, incoming, row.revision === 0));
    state.suite.meetings = recentMeetings(state.suite.meetings);
    if (JSON.stringify(state) === JSON.stringify(row.state)) return row;
    return saveWorkspace(db, accountId, row.revision + 1, state);
  });
}

export function cleanup(db, now = Date.now()) {
  for (const table of ['sessions', 'magic_links', 'rate_limits', 'oauth_requests', 'gmail_drafts']) {
    db.prepare('DELETE FROM ' + table + ' WHERE expires <= ?').run(now);
  }
  const old = new Date(now - MEETING_RETENTION_DAYS * DAY).toISOString();
  const candidates = db.prepare(
    "SELECT account_id FROM workspaces WHERE EXISTS (SELECT 1 FROM json_each(payload, '$.suite.meetings') " +
    "WHERE json_extract(value, '$.savedAt') <= ?)"
  ).all(old);
  for (const { account_id: id } of candidates) {
    transaction(db, () => pruneWorkspace(db, id, rawWorkspace(db, id), now));
  }
}
