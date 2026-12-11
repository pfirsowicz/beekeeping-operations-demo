import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, attentionList, INSPECTION_INTERVAL_DAYS } from '../docs/domain.js';
import { makeSeed } from '../docs/seed.js';
import { SQLiteStore } from '../src/sqlite-store.js';

const TODAY = '2026-10-23';
const seed = () => makeSeed(TODAY);
const entry = (state, id, today = TODAY) => attentionList(state, today).find((c) => c.colonyId === id);
const inspect = (over) => ({ type:'inspection.create', data:{ colonyId:'col_102', date:TODAY, queenEvidence:'unknown', broodFrames:null, stores:'unknown', temperament:'unknown', notes:'', followUpDate:null, ...over } });
const add = (state, over, op = 'op_a') => applyCommand(state, inspect(over), op, { today:TODAY });

test('seed data flags only the colonies with a recorded concern', () => {
  assert.deepEqual(attentionList(seed(), TODAY).map((c) => c.colonyId), ['col_102', 'col_103']);
});
test('"not assessed" does not erase an earlier low-stores observation', () => {
  assert.match(entry(add(seed(), {}), 'col_102').reasons.join(), /Stores low/);
});
test('a newer assessment clears the concern', () => {
  assert.equal(entry(add(seed(), { stores:'adequate' }), 'col_102'), undefined);
});
test('a follow-up is overdue only after its due date, and not once completed', () => {
  const due = seed().tasks.find((t) => t.colonyId === 'col_102').dueDate;
  assert.doesNotMatch(entry(seed(), 'col_102', due).reasons.join(), /overdue/);
  assert.match(entry(seed(), 'col_102', '2026-10-26').reasons[0], /overdue/);
  const closed = applyCommand(seed(), { type:'followup.complete', id:'task_ins_seed_3', date:TODAY }, 'op_c', { today:TODAY });
  assert.doesNotMatch(entry(closed, 'col_102', '2026-10-26').reasons.join(), /overdue/);
});
test('inspection age is flagged only beyond the interval', () => {
  const state = seed();
  state.inspections = state.inspections.filter((i) => i.colonyId === 'col_101').slice(0, 1);
  const on = (days) => new Date(Date.parse(`${state.inspections[0].date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  assert.equal(entry(state, 'col_101', on(INSPECTION_INTERVAL_DAYS)), undefined);
  assert.match(entry(state, 'col_101', on(INSPECTION_INTERVAL_DAYS + 1)).reasons.join(), /22 days ago/);
  assert.deepEqual(entry(state, 'col_102').reasons, ['No inspection recorded']);
});
test('inactive colonies are ignored', () => {
  const state = seed();
  state.colonies.find((c) => c.id === 'col_102').status = 'inactive';
  assert.equal(entry(state, 'col_102'), undefined);
});
test('SQLite and in-browser state produce the same list', () => {
  const store = new SQLiteStore();
  try {
    store.reset(TODAY);
    assert.deepEqual(attentionList(store.read(), TODAY), attentionList(seed(), TODAY));
  } finally { store.close(); }
});
test('a stored future-dated inspection does not hide a current concern', () => {
  const state = add(seed(), { stores:'low' });
  state.inspections.push({ ...state.inspections.at(-1), id:'ins_typo', date:'2027-01-05', stores:'adequate' });
  assert.match(entry(state, 'col_102').reasons.join(), /Stores low/);
});
