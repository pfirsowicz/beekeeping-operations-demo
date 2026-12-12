/**
 * Simplified public implementation of workflows from an existing privately used
 * beekeeping app. No private source code, live data, or production connection.
 */
export class DomainError extends Error {
  constructor(message, code = 'INVALID_OPERATION') {
    super(message);
    this.name = 'DomainError';
    this.code = code;
  }
}

export const QUEEN_EVIDENCE = Object.freeze({ seen: 'Queen seen', eggs: 'Eggs observed', 'not-seen': 'Not seen', unknown: 'Not assessed' });
export const STORES = Object.freeze({ low: 'Low', adequate: 'Adequate', high: 'High', unknown: 'Not assessed' });
export const TEMPERAMENT = Object.freeze({ calm: 'Calm', average: 'Average', defensive: 'Defensive', unknown: 'Not assessed' });

/** Calendar date on this device (YYYY-MM-DD); "today" for field records. */
export function localToday(now = new Date()) {
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(d.valueOf()) && d.toISOString().slice(0, 10) === value && value >= '2000-01-01' && value <= '2100-12-31';
}
const fail = (message, code) => { throw new DomainError(message, code); };
const oneOf = (value, object, label) => typeof value === 'string' && Object.hasOwn(object, value) ? value : fail(`Choose a valid ${label}.`);
const date = (value, label = 'date') => validDate(value) ? value : fail(`Enter a valid ${label} (YYYY-MM-DD).`);
const text = (value, max = 500) => {
  if (typeof value !== 'string') fail('Text must be a string.');
  if (value.length > max) fail(`Text cannot exceed ${max} characters.`);
  return value.trim();
};
const idCheck = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{3,80}$/.test(id) ? id : fail('Invalid record identifier.');
// Stored record ids prefix an operation id (e.g. task_ins_<80 chars>), so allow longer than idCheck.
const recordId = (id) => typeof id === 'string' && /^[a-zA-Z0-9_-]{3,100}$/.test(id) ? id : fail('Invalid record identifier.');
// Record times only move forward, so recording order stays unambiguous within a millisecond or after a clock correction.
const nextTimestamp = (state) => {
  const newest = Math.max(0, ...[...state.events.map((e) => e.createdAt), ...state.inspections.map((i) => i.updatedAt)].map((t) => Date.parse(t) || 0));
  return new Date(Math.max(Date.now(), newest + 1)).toISOString();
};
const notFuture = (value, today, label) => value <= today ? value : fail(`${label} cannot be in the future.`, 'CHRONOLOGY');
const broodCount = (value) => {
  if (value === '' || value === null || value === undefined) return null;
  const n = typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)) ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 0 && n <= 10 ? n : fail('Brood frames must be 0–10, or unknown.');
};
const getColony = (state, id) => state.colonies.find((c) => c.id === idCheck(id)) ?? fail('Colony not found.', 'NOT_FOUND');
// Earlier versions accepted future dates. Such records stay in history but must not block today's work.
const movesUpTo = (state, colonyId, today) => state.events.filter((e) => e.colonyId === colonyId && e.type === 'move' && e.date <= today)
  .sort((a,b) => a.date.localeCompare(b.date) || (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
const latestOtherActivity = (state, colonyId, today) => [
  ...state.inspections.filter((i) => i.colonyId === colonyId && i.date <= today).map((i) => i.date),
  ...movesUpTo(state, colonyId, today).map((e) => e.date)
].sort().at(-1);

export function validateInspection(state, payload, editingId = null, today = localToday()) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) fail('Inspection data is required.');
  const colony = getColony(state, payload.colonyId);
  if (colony.status !== 'active') fail('Cannot inspect an inactive colony.');
  const original = editingId ? state.inspections.find((x) => x.id === editingId) : null;
  if (editingId && !original) fail('Inspection not found.', 'NOT_FOUND');
  const requested = date(payload.date, 'inspection date');
  // An already stored future date may be kept while other fields are corrected.
  const onDate = requested === original?.date ? requested : notFuture(requested, today, 'Inspection date');
  const moves = movesUpTo(state, colony.id, today);
  if (original) {
    // A future date says nothing about position among moves; use when it was recorded instead.
    const placed = original.date > today ? localToday(new Date(original.createdAt)) : original.date;
    // On a shared date, recording order says whether the inspection preceded the move.
    const followsInspection = (m) => m.date > placed || (m.date === placed && (m.createdAt ?? '') >= original.createdAt);
    const priorMove = moves.filter((m) => !followsInspection(m)).at(-1);
    const subsequentMove = moves.find(followsInspection);
    if ((priorMove && onDate < priorMove.date) || (subsequentMove && onDate > subsequentMove.date))
      fail('Inspection date cannot cross a recorded colony move.', 'CHRONOLOGY');
  } else {
    const moved = moves.at(-1);
    if (moved && onDate < moved.date) fail(`Inspection cannot predate this colony's last move (${moved.date}).`, 'CHRONOLOGY');
  }
  const frames = broodCount(payload.broodFrames);
  const followUpDate = payload.followUpDate ? date(payload.followUpDate, 'follow-up date') : null;
  if (followUpDate && followUpDate < onDate) fail('Follow-up cannot be before the inspection.', 'CHRONOLOGY');
  if (editingId && !state.inspections.some((i) => i.id === editingId && i.colonyId === colony.id)) fail('Inspection not found.', 'NOT_FOUND');
  return {
    colonyId: colony.id,
    date: onDate,
    queenEvidence: oneOf(payload.queenEvidence, QUEEN_EVIDENCE, 'queen observation'),
    broodFrames: frames,
    stores: oneOf(payload.stores, STORES, 'stores level'),
    temperament: oneOf(payload.temperament, TEMPERAMENT, 'temperament'),
    notes: text(payload.notes ?? '', 1000),
    followUpDate
  };
}

/** Immutable command application shared by the browser and local REST backend. */
/**
 * Operation-ID semantics, identical in browser storage and SQLite:
 * the first command submitted under an ID reserves it, even if that command changed nothing.
 * Submitting the identical command again is a replay (the current state comes back, nothing changes);
 * any different command under that ID is a CONFLICT. Reservations end when the data is reset.
 * Browser mode keeps them in `state.receipts`; SQLite keeps them in its `operations` table.
 * Data stored before receipts existed has none: an ID seen only in an audit event is treated as taken.
 */
export function receiptStatus(state, operationId, command) {
  const recorded = state.receipts?.[operationId];
  if (recorded === undefined) return state.events.some((e) => e.operationId === operationId) ? 'conflict' : 'new';
  return recorded === JSON.stringify(command) ? 'replay' : 'conflict';
}
const withReceipt = (next, operationId, command) => { next.receipts = { ...next.receipts, [operationId]: JSON.stringify(command) }; return next; };

export function applyCommand(state, command, operationId, { today = localToday() } = {}) {
  if (!state || state.schemaVersion !== 1) fail('Unsupported demo data version.');
  if (!command || typeof command !== 'object' || Array.isArray(command)) fail('Command is required.');
  idCheck(operationId);
  if (!['inspection.create', 'inspection.update', 'colony.move', 'followup.complete'].includes(command.type)) fail('Unsupported command.');
  const status = receiptStatus(state, operationId, command);
  if (status === 'conflict') fail('Operation ID was already used for a different command.', 'CONFLICT');
  if (status === 'replay') return state;
  const next = structuredClone(state);
  const time = nextTimestamp(state);
  if (command.type === 'inspection.create') {
    const input = validateInspection(next, command.data, null, today);
    const id = `ins_${operationId}`;
    if (next.inspections.some((i) => i.id === id)) fail('Duplicate inspection.','CONFLICT');
    next.inspections.push({ id, ...input, createdAt: time, updatedAt: time });
    if (input.followUpDate) next.tasks.push({ id: `task_${id}`, inspectionId: id, colonyId: input.colonyId, dueDate: input.followUpDate, title: 'Review inspection findings', status: 'open' });
    next.events.push({ id: `evt_${operationId}`, colonyId: input.colonyId, type: 'inspection', date: input.date, summary: 'Inspection recorded', operationId, createdAt: time });
  } else if (command.type === 'inspection.update') {
    const id = recordId(command.id);
    const existing = next.inspections.find((i) => i.id === id);
    if (!existing) fail('Inspection not found.', 'NOT_FOUND');
    const input = validateInspection(next, command.data, id, today);
    if (input.colonyId !== existing.colonyId) fail('An inspection cannot be moved to another colony.');
    const changed = Object.fromEntries(Object.keys(input).filter(k=>JSON.stringify(existing[k])!==JSON.stringify(input[k])).map(k=>[k,{before:existing[k],after:input[k]}]));
    const task = next.tasks.find((t) => t.inspectionId === id);
    if (task?.completedDate && input.date > task.completedDate) fail(`Inspection cannot be after its follow-up was completed (${task.completedDate}).`, 'CHRONOLOGY');
    // Nothing differs: no audit event and no new revision.
    if (!Object.keys(changed).length) return withReceipt(next, operationId, command);
    Object.assign(existing, input, { updatedAt: time });
    // Only a changed follow-up date touches the task; other corrections must not reopen completed work.
    if (Object.hasOwn(changed, 'followUpDate')) {
      if (!input.followUpDate) { if (task?.status === 'open') task.status = 'cancelled'; }
      else if (task) { task.dueDate = input.followUpDate; task.status = 'open'; }
      else next.tasks.push({ id: `task_${id}`, inspectionId: id, colonyId: input.colonyId, dueDate: input.followUpDate, title: 'Review inspection findings', status: 'open' });
    }
    next.events.push({ id: `evt_${operationId}`, colonyId: input.colonyId, type: 'inspection-edit', date: input.date, summary: 'Inspection updated', changes:changed, operationId, createdAt: time });
  } else if (command.type === 'followup.complete') {
    const task = next.tasks.find((t) => t.id === recordId(command.id));
    if (!task) fail('Follow-up not found.', 'NOT_FOUND');
    if (task.status !== 'open') fail('Only an open follow-up can be completed.', 'CONFLICT');
    const onDate = notFuture(date(command.date, 'completion date'), today, 'Completion date');
    const source = next.inspections.find((i) => i.id === task.inspectionId);
    // A legacy future-dated inspection has no meaningful date to compare with, so it must not block completion.
    if (!source || (source.date <= today && onDate < source.date)) fail('Completion cannot predate its inspection.', 'CHRONOLOGY');
    task.status = 'done';
    // The earliest completion stays on record: reopening and completing again must not loosen the chronology.
    task.completedDate = task.completedDate && task.completedDate < onDate ? task.completedDate : onDate;
    next.events.push({ id:`evt_${operationId}`, colonyId:task.colonyId, type:'followup-done', date:onDate, summary:'Follow-up completed', operationId, createdAt:time });
  } else if (command.type === 'colony.move') {
    const input = command.data;
    if (!input || typeof input !== 'object') fail('Move data is required.');
    const colony = getColony(next, input.colonyId);
    if (colony.status !== 'active') fail('Cannot move an inactive colony.');
    const toApiaryId = idCheck(input.toApiaryId);
    if (!next.apiaries.some((a) => a.id === toApiaryId)) fail('Destination apiary not found.', 'NOT_FOUND');
    if (colony.apiaryId === toApiaryId) fail('Destination must differ from current apiary.');
    const onDate = notFuture(date(input.date, 'move date'), today, 'Move date');
    const latest = latestOtherActivity(next, colony.id, today);
    if (latest && onDate < latest) fail(`Move cannot predate later colony activity (${latest}).`, 'CHRONOLOGY');
    const fromApiaryId = colony.apiaryId;
    colony.apiaryId = toApiaryId;
    next.events.push({ id: `evt_${operationId}`, type: 'move', colonyId: colony.id, fromApiaryId, toApiaryId, date: onDate, summary: text(input.reason ?? '', 300) || 'Colony relocated', operationId, createdAt: time });
  }
  next.revision = state.revision + 1;
  return withReceipt(next, operationId, command);
}

export const findColony = (state, id) => state.colonies.find((c) => c.id === id);
export const findApiary = (state, id) => state.apiaries.find((a) => a.id === id);
export const colonyInspections = (state, id) => state.inspections.filter((i) => i.colonyId === id).sort((a,b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
export const colonyTimeline = (state, id) => [
  ...state.inspections.filter((i) => i.colonyId === id).map((i) => ({...i, type: 'inspection', summary: 'Inspection'})),
  ...state.events.filter((e) => e.colonyId === id && e.type === 'move')
].sort((a,b) => b.date.localeCompare(a.date) || (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));

// Demonstration default only; not a universal beekeeping recommendation.
export const INSPECTION_INTERVAL_DAYS = 21;
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

/**
 * Active colonies with something recorded that merits a visit, most urgent first.
 * "Not assessed" never replaces an earlier observation: each reason cites the last time it was actually checked.
 */
export function attentionList(state, today = localToday()) {
  return state.colonies.filter((c) => c.status === 'active').map((colony) => {
    const history = colonyInspections(state, colony.id).filter((i) => i.date <= today);
    const latest = (key) => history.find((i) => i[key] !== 'unknown');
    const reasons = [];
    const add = (weight, text) => reasons.push({ weight, text });
    const overdue = state.tasks.filter((t) => t.colonyId === colony.id && t.status === 'open' && t.dueDate < today).map((t) => t.dueDate).sort()[0];
    if (overdue) add(4, `Follow-up overdue since ${overdue}`);
    const stores = latest('stores');
    if (stores?.stores === 'low') add(3, `Stores low (checked ${stores.date})`);
    const queen = latest('queenEvidence');
    if (queen?.queenEvidence === 'not-seen') add(2, `Queen and eggs not seen (checked ${queen.date})`);
    if (!history.length) add(2, 'No inspection recorded');
    else if (daysBetween(history[0].date, today) > INSPECTION_INTERVAL_DAYS) add(1, `Last inspected ${daysBetween(history[0].date, today)} days ago`);
    reasons.sort((a, b) => b.weight - a.weight);
    return { colonyId: colony.id, code: colony.code, score: reasons.reduce((sum, r) => sum + r.weight, 0), reasons: reasons.map((r) => r.text) };
  }).filter((c) => c.reasons.length).sort((a, b) => b.score - a.score || a.code.localeCompare(b.code));
}
