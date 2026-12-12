import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, readlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { applyCommand, localToday } from '../docs/domain.js';
import { makeSeed } from '../docs/seed.js';
import { SQLiteStore } from '../src/sqlite-store.js';
import { createApp } from '../src/server.js';

const TODAY = '2026-10-23';
const data = (over = {}) => ({ colonyId:'col_101', date:'2026-10-20', queenEvidence:'seen', broodFrames:3, stores:'high', temperament:'calm', notes:'n', followUpDate:'2026-10-25', ...over });
const create = (over) => ({ type:'inspection.create', data:data(over) });
const update = (over) => ({ type:'inspection.update', id:'ins_op_a', data:data(over) });
const complete = (date) => ({ type:'followup.complete', id:'task_ins_op_a', date });
const run = (state, command, op) => applyCommand(state, command, op, { today:TODAY });
// Every connection a test opens is closed before its fixture directory is removed. Windows refuses to delete
// a database file that is still open (EBUSY), and hook order alone does not guarantee closing comes first.
const fixtures = new WeakMap();
const fixture = (t) => {
  if (fixtures.has(t)) return fixtures.get(t);
  const fx = { closers:[], dir:null };
  fixtures.set(t, fx);
  t.after(() => {
    for (const close of fx.closers.reverse()) { try { close(); } catch { /* already closed */ } }
    if (!fx.dir) return;
    if (process.platform === 'linux') {
      const held = readdirSync('/proc/self/fd').map((fd) => { try { return readlinkSync(`/proc/self/fd/${fd}`); } catch { return ''; } }).filter((p) => p.startsWith(fx.dir));
      assert.deepEqual(held, [], 'database handles still open before fixture removal');
    }
    rmSync(fx.dir, { recursive:true, force:true });
  });
  return fx;
};
const track = (t, resource) => { fixture(t).closers.push(() => resource.close()); return resource; };
const tempFile = (t) => {
  const fx = fixture(t);
  fx.dir = mkdtempSync(join(tmpdir(), 'hiveledger-'));
  return join(fx.dir, 'demo.db');
};
const open = (t, ...args) => track(t, new SQLiteStore(...args));
const gen = (store) => store.read().generation;

test('a session that predates a reset cannot write, even at the same revision', (t) => {
  const store = open(t);
  const stale = store.read();
  store.reset();
  assert.equal(store.read().revision, stale.revision);
  assert.notEqual(store.read().generation, stale.generation);
  assert.throws(() => store.execute(create(), { operationId:'op_a', expectedRevision:0, expectedGeneration:stale.generation }), (e) => e.code === 'REVISION_CONFLICT');
  assert.equal(store.execute(create(), { operationId:'op_a', expectedRevision:0, expectedGeneration:store.read().generation }).state.revision, 1);
});
test('an inspection cannot be redated after its follow-up was completed, in either mode', (t) => {
  let state = run(run(makeSeed(TODAY), create(), 'op_a'), complete('2026-10-21'), 'op_c');
  const tooLate = (e) => e.code === 'CHRONOLOGY' && /completed \(2026-10-21\)/.test(e.message);
  assert.throws(() => run(state, update({ date:'2026-10-22' }), 'op_d'), tooLate);
  assert.doesNotThrow(() => run(state, update({ date:'2026-10-21' }), 'op_e'));
  // Reopening with a new date does not erase when the work was done.
  state = run(state, update({ followUpDate:'2026-10-30' }), 'op_f');
  assert.throws(() => run(state, update({ date:'2026-10-22', followUpDate:'2026-10-30' }), 'op_g'), tooLate);

  const file = tempFile(t);
  const first = track(t, new SQLiteStore(file));
  first.execute(create(), { operationId:'op_a', expectedRevision:0, expectedGeneration:gen(first) });
  first.execute(complete(first.read().inspections.at(-1).date), { operationId:'op_c', expectedRevision:1, expectedGeneration:gen(first) });
  first.close();
  const reopened = open(t, file);
  assert.equal(reopened.read().tasks.find((x) => x.id === 'task_ins_op_a').completedDate, '2026-10-20');
  assert.throws(() => reopened.execute(update({ date:'2026-10-22' }), { operationId:'op_d', expectedRevision:2, expectedGeneration:gen(reopened) }), (e) => e.code === 'CHRONOLOGY');
});
test('saving an inspection unchanged adds no audit event or revision, in either mode', (t) => {
  const state = run(makeSeed(TODAY), create(), 'op_a');
  const { receipts, ...records } = run(state, update(), 'op_b');
  assert.deepEqual(records, (({ receipts:_, ...rest }) => rest)(state));
  const store = open(t);
  store.execute(create(), { operationId:'op_a', expectedRevision:0, expectedGeneration:gen(store) });
  const before = store.read();
  assert.deepEqual(store.execute(update(), { operationId:'op_b', expectedRevision:1, expectedGeneration:gen(store) }).state, before);
  assert.equal(store.execute(update(), { operationId:'op_b', expectedRevision:1, expectedGeneration:gen(store) }).replayed, true);
});
test('a database written by the previous version gains a generation and keeps its records', (t) => {
  const file = tempFile(t);
  const old = track(t, new SQLiteStore(file));
  old.execute(create(), { operationId:'op_a', expectedRevision:0, expectedGeneration:gen(old) });
  // A file from before versioning: user_version 0, no generation, no completions table.
  old.db.exec("DELETE FROM meta WHERE key='generation'; DROP TABLE completions; PRAGMA user_version = 0");
  old.close();
  const upgraded = open(t, file).read();
  assert.equal(upgraded.revision, 1);
  assert.equal(typeof upgraded.generation, 'string');
  assert(upgraded.inspections.some((i) => i.id === 'ins_op_a'));
  const raw = track(t, new DatabaseSync(file));
  assert.equal(raw.prepare('PRAGMA user_version').get().user_version, 1);
});
test('a database with a newer schema version is refused before any change', (t) => {
  const file = tempFile(t);
  const seeded = track(t, new SQLiteStore(file));
  seeded.close();
  // Mark it newer and remove tables a naive "create if missing" step would recreate.
  const raw = track(t, new DatabaseSync(file));
  raw.exec('DROP TABLE completions; PRAGMA user_version = 999');
  raw.close();
  assert.throws(() => new SQLiteStore(file), (e) => e.code === 'UNSUPPORTED_SCHEMA' && /999/.test(e.message));
  const check = track(t, new DatabaseSync(file));
  assert.equal(check.prepare('PRAGMA user_version').get().user_version, 999);
  assert.equal(check.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='completions'").get().n, 0);
  assert.equal(check.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='meta'").get().n, 1);
});
test('an empty database file is initialised and stamped with the current version', (t) => {
  const file = tempFile(t);
  open(t, file).close();
  const raw = track(t, new DatabaseSync(file));
  assert.equal(raw.prepare('PRAGMA user_version').get().user_version, 1);
});
test('a brief lock held by another process is waited out', async (t) => {
  const file = tempFile(t);
  const store = open(t, file);
  const holder = spawn(process.execPath, ['--no-warnings', '-e', `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1]);
    db.exec('BEGIN EXCLUSIVE'); console.log('locked');
    setTimeout(() => db.exec('COMMIT'), 300);`, file]);
  track(t, { close:() => holder.kill() });
  const exited = once(holder, 'exit');
  await once(holder.stdout, 'data');
  assert.equal(store.execute(create(), { operationId:'op_a', expectedRevision:0, expectedGeneration:gen(store) }).state.revision, 1);
  await exited;
});
test('a lock that outlasts the timeout is reported as busy and writes nothing', (t) => {
  const file = tempFile(t);
  const store = open(t, file, { busyTimeout:50 });
  const other = track(t, new DatabaseSync(file));
  other.exec('BEGIN EXCLUSIVE');
  assert.throws(() => store.execute(create(), { operationId:'op_a', expectedRevision:0, expectedGeneration:gen(store) }), (e) => e.code === 'BUSY');
  assert.throws(() => store.read(), (e) => e.code === 'BUSY');
  other.exec('ROLLBACK');
  assert.equal(store.execute(create(), { operationId:'op_a', expectedRevision:0, expectedGeneration:gen(store) }).state.revision, 1);
});
test('record times keep increasing even if the clock is behind the stored data', () => {
  const state = makeSeed(TODAY);
  state.events[0].createdAt = '2099-01-01T00:00:00.000Z';
  const next = run(state, create(), 'op_a');
  assert.equal(next.inspections.at(-1).createdAt, '2099-01-01T00:00:00.001Z');
  assert.equal(run(next, complete(TODAY), 'op_c').events.at(-1).createdAt, '2099-01-01T00:00:00.002Z');
});
test('a legacy future-dated inspection is placed by its local recording date', (t) => {
  const previous = process.env.TZ;
  t.after(() => { if (previous === undefined) delete process.env.TZ; else process.env.TZ = previous; });
  process.env.TZ = 'Pacific/Auckland';
  const state = run(makeSeed(TODAY), create({ followUpDate:null }), 'op_a');
  // Recorded on the morning of the 22nd in New Zealand (still the 21st in UTC), after a move on the 22nd.
  Object.assign(state.inspections.at(-1), { date:'2027-10-23', createdAt:'2026-10-21T20:00:00.000Z' });
  state.events.push({ id:'evt_m', type:'move', colonyId:'col_101', fromApiaryId:'api_hill', toApiaryId:'api_fern', date:'2026-10-22', summary:'m', operationId:'m', createdAt:'2026-10-21T19:00:00.000Z' });
  assert.equal(localToday(new Date('2026-10-21T20:00:00.000Z')), '2026-10-22');
  assert.throws(() => run(state, update({ date:'2026-10-21', followUpDate:null }), 'op_e'), (e) => e.code === 'CHRONOLOGY');
});
test('a malformed request path is a client error', async (t) => {
  const { server } = createApp();
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise((r) => server.close(r)));
  const status = await new Promise((resolve) => http.get({ host:'127.0.0.1', port:server.address().port, path:'//' }, (res) => { res.resume(); resolve(res.statusCode); }));
  assert.equal(status, 400);
});

// Differential check: the browser applies commands in memory, the local API persists table by table.
test('random command sequences give the same records in browser and SQLite modes', (t) => {
  const today = localToday();
  const day = (back) => localToday(new Date(Date.now() - back * 86400000));
  const strip = (s) => {
    const byId = (list) => [...list].sort((a, b) => a.id.localeCompare(b.id));
    const clean = ({ createdAt, updatedAt, fromApiaryId, toApiaryId, ...r }) => ({ ...r, ...(fromApiaryId ? { fromApiaryId, toApiaryId } : {}) });
    return JSON.parse(JSON.stringify({ revision:s.revision, apiaries:s.apiaries, colonies:s.colonies, inspections:byId(s.inspections).map(clean), events:byId(s.events).map(clean), tasks:byId(s.tasks) }));
  };
  let accepted = 0, rejected = 0;
  for (let seed = 1; seed <= 20; seed++) {
    let x = seed;
    const pick = (list) => list[(x = (x * 48271) % 2147483647) % list.length];
    const store = open(t);
    let memory = store.read();
    for (let step = 0; step < 60; step++) {
      const inspection = () => ({ colonyId:pick(memory.colonies).id, date:day(pick([0,0,1,3,10,40,-1])), queenEvidence:pick(['seen','eggs','not-seen','unknown']),
        broodFrames:pick([null,0,5,10,11]), stores:pick(['low','adequate','unknown']), temperament:'calm', notes:pick(['a','b','two\nlines']), followUpDate:pick([null,day(0),day(-5),day(2)]) });
      const kind = pick(['create','create','update','update','same','move','done']);
      const old = pick(memory.inspections);
      const command = kind === 'create' ? { type:'inspection.create', data:inspection() }
        : kind === 'update' ? { type:'inspection.update', id:old.id, data:{ ...inspection(), colonyId:old.colonyId } }
        : kind === 'same' ? { type:'inspection.update', id:old.id, data:old }
        : kind === 'move' ? { type:'colony.move', data:{ colonyId:pick(memory.colonies).id, toApiaryId:pick(memory.apiaries).id, date:day(pick([0,1,5])) } }
        : { type:'followup.complete', id:pick(memory.tasks).id, date:today };
      const op = `op_${seed}_${step}`;
      let expected, error;
      try { expected = applyCommand(memory, command, op); } catch (e) { error = e.code; }
      const execute = () => store.execute(command, { operationId:op, expectedRevision:memory.revision, expectedGeneration:gen(store) });
      if (error) { assert.throws(execute, (e) => e.code === error, `${seed}/${step}`); rejected++; continue; }
      assert.deepEqual(strip(execute().state), strip(expected), `${seed}/${step} ${command.type}`);
      memory = expected; accepted++;
    }
  }
  assert(accepted > 300 && rejected > 100, `${accepted} accepted, ${rejected} rejected`);
});

// Compound sequences: each safeguard is correct alone; these check they hold together.
test('a follow-up on a legacy future-dated inspection can still be completed today, in both modes', (t) => {
  const make = () => {
    const state = run(makeSeed(TODAY), create({ date:'2026-10-20' }), 'op_a');
    Object.assign(state.inspections.at(-1), { date:'2027-10-20' });
    return state;
  };
  const done = run(make(), complete(TODAY), 'op_c');
  assert.equal(done.tasks.find((x) => x.id === 'task_ins_op_a').status, 'done');
  // ...but a genuine inspection still cannot be completed before it happened.
  const real = run(makeSeed(TODAY), create({ date:'2026-10-22' }), 'op_a');
  assert.throws(() => run(real, complete('2026-10-21'), 'op_c'), (e) => e.code === 'CHRONOLOGY');
  const store = open(t);
  store.db.exec("PRAGMA foreign_keys=OFF");
  store.execute(create({ date:'2026-10-20' }), { operationId:'op_a', expectedRevision:0, expectedGeneration:gen(store) });
  store.db.exec("UPDATE inspections SET date='2999-10-20' WHERE id='ins_op_a'");
  assert.equal(store.execute({ type:'followup.complete', id:'task_ins_op_a', date:localToday() }, { operationId:'op_c', expectedRevision:1, expectedGeneration:gen(store) }).state.tasks.find((x) => x.id === 'task_ins_op_a').status, 'done');
});

test('a later completion never erases an earlier one from the chronology, in either mode', (t) => {
  const redate = (date) => update({ date, followUpDate:'2026-10-30' });
  const tooLate = (e) => e.code === 'CHRONOLOGY' && /\(2026-10-21\)/.test(e.message);
  // complete on the 21st, reopen, complete again on the 23rd
  let state = run(run(makeSeed(TODAY), create(), 'op_a'), complete('2026-10-21'), 'op_c1');
  state = run(state, update({ followUpDate:'2026-10-30' }), 'op_r');
  state = run(state, complete('2026-10-23'), 'op_c2');
  assert.throws(() => run(state, redate('2026-10-22'), 'op_d'), tooLate);
  assert.doesNotThrow(() => run(state, redate('2026-10-21'), 'op_e'));
  // the later completion recorded first, then an earlier one: the earlier date governs
  let other = run(run(makeSeed(TODAY), create(), 'op_a'), complete('2026-10-23'), 'op_c1');
  other = run(other, update({ followUpDate:'2026-10-30' }), 'op_r');
  other = run(other, complete('2026-10-21'), 'op_c2');
  assert.throws(() => run(other, redate('2026-10-22'), 'op_d'), tooLate);

  const store = open(t);
  const send = (command, op) => store.execute(command, { operationId:op, expectedRevision:store.read().revision, expectedGeneration:gen(store) });
  send(create(), 'op_a'); send(complete('2026-10-21'), 'op_c1'); send(update({ followUpDate:'2026-10-30' }), 'op_r'); send(complete('2026-10-23'), 'op_c2');
  assert.equal(store.read().tasks.find((x) => x.id === 'task_ins_op_a').completedDate, '2026-10-21');
  assert.throws(() => send(redate('2026-10-22'), 'op_d'), tooLate);
});

test('operation IDs mean the same in both modes: reserved by any accepted command, replayed only when identical', (t) => {
  const store = open(t);
  let memory = store.read();
  const both = (command, op) => {
    let browser, api;
    try { browser = applyCommand(memory, command, op, { today:localToday() }); } catch (e) { browser = e.code; }
    try { api = store.execute(command, { operationId:op, expectedRevision:memory.revision, expectedGeneration:gen(store) }).state; } catch (e) { api = e.code; }
    return [browser, api];
  };
  const base = { colonyId:'col_101', date:localToday(), queenEvidence:'seen', broodFrames:3, stores:'high', temperament:'calm', notes:'n', followUpDate:null };
  const first = { type:'inspection.create', data:base };
  let [b, a] = both(first, 'op_1'); memory = b; assert.equal(a.revision, 1);
  const noop = { type:'inspection.update', id:'ins_op_1', data:base };
  [b, a] = both(noop, 'op_2');                       // changes nothing, still reserves op_2
  assert.equal(b.revision, 1); assert.equal(a.revision, 1); memory = b;
  const other = { type:'colony.move', data:{ colonyId:'col_102', toApiaryId:'api_hill', date:localToday() } };
  assert.deepEqual(both(other, 'op_2'), ['CONFLICT', 'CONFLICT']);   // different command, reserved ID
  assert.deepEqual(both(other, 'op_1'), ['CONFLICT', 'CONFLICT']);
  const [replayB, replayA] = both(noop, 'op_2');     // identical command replays
  assert.equal(replayB, memory); assert.equal(replayA.revision, 1);
  // replay still works after the data moved on
  [b, a] = both(other, 'op_3'); memory = b;
  assert.equal(b.revision, 2); assert.equal(a.revision, 2);
  const again = applyCommand(memory, noop, 'op_2', { today:localToday() });
  assert.equal(again, memory);
  assert.equal(store.execute(noop, { operationId:'op_2', expectedRevision:1, expectedGeneration:gen(store) }).replayed, true);
});
test('an operation ID that exists only as an audit event (pre-receipt data) counts as taken', () => {
  const state = run(makeSeed(TODAY), create(), 'op_a');
  delete state.receipts;
  assert.throws(() => run(state, create(), 'op_a'), (e) => e.code === 'CONFLICT');
});

test('the response snapshot comes from the committing transaction, so a failing later read cannot hide a commit', (t) => {
  const store = open(t);
  const generation = gen(store);
  store.read = () => { throw Object.assign(new Error('injected'), { code:'BUSY' }); };
  const result = store.execute(create(), { operationId:'op_a', expectedRevision:0, expectedGeneration:generation });
  assert.equal(result.state.revision, 1);
  assert(result.state.inspections.some((i) => i.id === 'ins_op_a'));
  assert.equal(store.execute(create(), { operationId:'op_a', expectedRevision:0, expectedGeneration:generation }).replayed, true);
  delete store.read;
  assert.equal(store.read().revision, 1);
});
