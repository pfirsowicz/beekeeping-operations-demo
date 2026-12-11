import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCommand, localToday } from '../docs/domain.js';
import { makeSeed } from '../docs/seed.js';

const TODAY = '2026-10-23';
const data = (over = {}) => ({ colonyId:'col_101', date:TODAY, queenEvidence:'seen', broodFrames:3, stores:'high', temperament:'calm', notes:'n', followUpDate:'2026-10-25', ...over });
const run = (state, command, op) => applyCommand(state, command, op, { today:TODAY });
const create = (state, over, op = 'op_a') => run(state, { type:'inspection.create', data:data(over) }, op);
const update = (state, over, op, id = 'ins_op_a') => run(state, { type:'inspection.update', id, data:data(over) }, op);
const move = (state, date, op = 'op_m', toApiaryId = 'api_hill') => run(state, { type:'colony.move', data:{ colonyId:'col_101', toApiaryId, date } }, op);
const task = (state) => state.tasks.find((t) => t.inspectionId === 'ins_op_a');
const seeded = () => create(makeSeed(TODAY));
const done = () => run(seeded(), { type:'followup.complete', id:'task_ins_op_a', date:TODAY }, 'op_done');

test('correcting notes does not reopen a completed follow-up', () => {
  assert.equal(task(update(done(), { notes:'typo fixed' }, 'op_e')).status, 'done');
});
test('clearing the date keeps completed work completed', () => {
  assert.equal(task(update(done(), { followUpDate:null }, 'op_e')).status, 'done');
});
test('a new follow-up date opens the task again', () => {
  const t = task(update(done(), { followUpDate:'2026-10-30' }, 'op_e'));
  assert.deepEqual([t.status, t.dueDate], ['open', '2026-10-30']);
});
test('inspections, moves and completions cannot be future dated', () => {
  const future = '2026-10-24';
  const chronology = (e) => e.code === 'CHRONOLOGY';
  assert.throws(() => create(makeSeed(TODAY), { date:future }), chronology);
  assert.throws(() => move(makeSeed(TODAY), future), chronology);
  assert.throws(() => run(seeded(), { type:'followup.complete', id:'task_ins_op_a', date:future }, 'op_f'), chronology);
});
test('the default "today" is the device calendar date', () => {
  assert.equal(localToday(new Date(2026, 0, 2, 0, 30)), '2026-01-02');
  assert.equal(localToday(new Date(2026, 0, 2, 23, 30)), '2026-01-02');
});
test('non-numeric brood values are rejected rather than stored as a count', () => {
  for (const broodFrames of [' ', false, true, [], '0x3', '1e1']) {
    assert.throws(() => create(makeSeed(TODAY), { broodFrames }), /Brood frames/, JSON.stringify(broodFrames));
  }
  assert.equal(create(makeSeed(TODAY), { broodFrames:'0' }).inspections.at(-1).broodFrames, 0);
});
test('a same-day inspection recorded before a move cannot be redated after it', () => {
  const state = move(create(makeSeed(TODAY), { date:'2026-10-21', followUpDate:null }), '2026-10-21');
  assert.throws(() => update(state, { date:'2026-10-22', followUpDate:null }, 'op_e'), (e) => e.code === 'CHRONOLOGY');
  const earlier = update(state, { date:'2026-10-20', followUpDate:null }, 'op_f');
  assert.equal(earlier.inspections.at(-1).date, '2026-10-20');
});
test('records created with maximum-length operation IDs stay editable', () => {
  const op = 'x'.repeat(80);
  const state = create(makeSeed(TODAY), {}, op);
  assert.doesNotThrow(() => update(state, { notes:'edit' }, 'op_e', `ins_${op}`));
  assert.doesNotThrow(() => run(state, { type:'followup.complete', id:`task_ins_${op}`, date:TODAY }, 'op_c'));
});
test('an operation ID cannot create duplicate audit events', () => {
  assert.throws(() => move(seeded(), TODAY, 'op_a'), (e) => e.code === 'CONFLICT');
});
