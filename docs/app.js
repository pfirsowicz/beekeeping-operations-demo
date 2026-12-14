import { applyCommand, receiptStatus, DomainError, QUEEN_EVIDENCE, STORES, TEMPERAMENT, colonyInspections, colonyTimeline, findApiary, findColony, localToday, attentionList, INSPECTION_INTERVAL_DAYS } from './domain.js';
import { makeSeed } from './seed.js';

const STORE_KEY = 'hiveledger-synthetic-v1';
const backend = ['localhost','127.0.0.1'].includes(location.hostname) && ['http:','https:'].includes(location.protocol) && !new URLSearchParams(location.search).has('offline');
const content = document.querySelector('#content');
const nav = document.querySelector('#navigation');
const dialog = document.querySelector('#editor');
const form = document.querySelector('#editor-form');
const fields = document.querySelector('#form-fields');
let state;
let view = 'overview';
let selectedColony = null;
let selectedApiary = '';
let filterText = '';
let editor = null;
let saving = false;
let storageBlocked = false;
let memoryState = null;
let recovered = false;
const pendingTaskOps = new Map();

const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dateLabel = iso => iso ? new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-NZ',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}) : 'Never';
const nameOf = id => findApiary(state,id)?.name ?? 'Unknown apiary';
const codeOf = id => findColony(state,id)?.code ?? 'Unknown colony';
const newest = id => colonyInspections(state,id)[0];
const query = (endpoint,options) => fetch(`./api/${endpoint}`, options).then(async r => { const data=await r.json(); if(!r.ok) throw Object.assign(new DomainError(data.error || 'Request failed',data.code),{status:r.status}); return data; });
const id = () => crypto.randomUUID();
// Does a failure prove the operation was NOT applied? Only the server's own rejections do (4xx other than a timeout-like
// verdict) and local domain errors raised before anything was written. A network failure, BUSY, INTERNAL, any 5xx or an
// unreadable response may follow a successful commit, so the operation stays pinned until the server answers for it.
const isDefinitive = e => e instanceof DomainError && e.code!==undefined && e.code!=='BUSY' && e.code!=='INTERNAL' && (e.status===undefined || (e.status>=400 && e.status<500));

const isStoredState = s => s?.schemaVersion === 1 && Number.isInteger(s.revision) && ['apiaries','colonies','inspections','events','tasks'].every(k=>Array.isArray(s[k]));
// Without usable browser storage the demo still runs, holding changes in memory only.
function useMemory() { storageBlocked = true; return memoryState ??= makeSeed(); }
// Every browser-storage write, including re-seeding and reset, runs inside this lock (where Web Locks exist);
// without it, cross-tab protection is best-effort (revision and generation checks only). Locks are not reentrant,
// so code already inside it calls storedOrSeed() directly rather than loadState().
const withWriteLock = (work) => navigator.locks ? navigator.locks.request('hiveledger-write',work) : Promise.resolve().then(work);
// Synchronous. Callers that may write (the seeding paths) must hold the write lock.
function storedOrSeed() {
  if (storageBlocked) return useMemory();
  let raw;
  try { raw = localStorage.getItem(STORE_KEY); } catch { return useMemory(); }
  if (raw !== null) {
    try { const saved = JSON.parse(raw); if (isStoredState(saved)) return saved; } catch { /* unreadable: replaced below */ }
    recovered = true;
  }
  const fresh = makeSeed();
  try { localStorage.setItem(STORE_KEY,JSON.stringify(fresh)); } catch { memoryState = fresh; return useMemory(); }
  return fresh;
}
async function loadState() {
  if (backend) return await query('state');
  return withWriteLock(storedOrSeed);
}
// `attempt` pins what an earlier, unresolved send used, so a retry is the same operation byte for byte.
async function saveCommand(command,op,{expectedRevision=state.revision,expectedGeneration=state.generation}={}) {
  if(backend) {
    const r = await query('commands',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({command,expectedRevision,expectedGeneration,operationId:op})});
    return r.state;
  }
  return withWriteLock(() => {
    const current = storedOrSeed();
    // Same order as the SQLite store: generation, then receipt (replay or conflict), then revision.
    if(current.generation !== expectedGeneration) throw new DomainError('Demo data changed in another tab.','REVISION_CONFLICT');
    const status = receiptStatus(current,op,command);
    if(status === 'conflict') throw new DomainError('Operation ID was already used for a different command.','CONFLICT');
    if(status === 'replay') return current;
    if(current.revision !== expectedRevision) throw new DomainError('Demo data changed in another tab.','REVISION_CONFLICT');
    const updated = applyCommand(current,command,op);
    if(storageBlocked) return memoryState = updated;
    try { localStorage.setItem(STORE_KEY,JSON.stringify(updated)); }
    catch { throw new DomainError('This browser could not store the change (storage full or blocked).'); }
    return updated;
  });
}
function formError(message) {
  const node = document.querySelector('#form-error');
  node.textContent = message;
  node.hidden = !message;
}
function notify(message,error=false) {
  const node = document.querySelector('#notice');
  node.textContent = message;
  node.classList.toggle('error',error);
  node.hidden = false;
}
const pill = (text,variant='') => `<span class="pill ${variant}">${esc(text)}</span>`;
function inspectionPill(inspection) {
  if(!inspection) return pill('Not assessed','neutral');
  return pill(QUEEN_EVIDENCE[inspection.queenEvidence], ['seen','eggs'].includes(inspection.queenEvidence)?'':'caution');
}
const section = (title,subtitle) => `<h2 class="section-title">${esc(title)}</h2><p class="section-subtitle">${esc(subtitle)}</p>`;
const empty = message => `<div class="empty"><div class="empty-icon">◇</div>${esc(message)}</div>`;
function eventRows(max=8,colonyId=null) {
  const items = [
    ...state.inspections.filter(i=>!colonyId||i.colonyId===colonyId).map(i=>({...i,kind:'inspection',detail:`${QUEEN_EVIDENCE[i.queenEvidence]} · ${i.broodFrames===null?'Brood unknown':`${i.broodFrames} brood frames`}`})),
    ...state.events.filter(e=>['move','inspection-edit','followup-done'].includes(e.type)&&(!colonyId||e.colonyId===colonyId)).map(e=>({...e,kind:e.type==='move'?'move':e.type==='followup-done'?'done':'edit',detail:e.type==='move'?`${nameOf(e.fromApiaryId)} → ${nameOf(e.toApiaryId)}`:e.type==='inspection-edit'?`${Object.keys(e.changes??{}).join(', ')||'No fields'} recorded in audit`:'Follow-up closed'}))
  ].sort((a,b)=>b.date.localeCompare(a.date) || (b.createdAt??'').localeCompare(a.createdAt??'')).slice(0,max);
  if(!items.length) return empty('No activity recorded');
  return items.map(e=>`<div class="activity-row"><span class="event-icon ${e.kind==='move'?'move':''}" aria-hidden="true">${e.kind==='move'?'⇄':'✎'}</span><div class="activity-copy"><strong>${esc(codeOf(e.colonyId))} · ${e.kind==='move'?'Colony moved':e.kind==='edit'?'Inspection edited':e.kind==='done'?'Follow-up completed':'Inspection recorded'}</strong><span>${esc(e.detail)}</span></div><time class="activity-date" datetime="${esc(e.date)}">${dateLabel(e.date)}</time></div>`).join('');
}
function taskRows(limit=20) {
  const list = state.tasks.filter(t=>t.status==='open').sort((a,b)=>a.dueDate.localeCompare(b.dueDate)).slice(0,limit);
  if(!list.length) return empty('No open follow-ups');
  return list.map(t=>`<div class="task-row"><span class="event-icon" aria-hidden="true">◷</span><div class="activity-copy"><strong>${esc(codeOf(t.colonyId))} · ${esc(t.title)}</strong><span>Due ${dateLabel(t.dueDate)}</span><button class="inline-link" type="button" data-action="colony" data-id="${esc(t.colonyId)}">View colony →</button> <button class="inline-link" type="button" data-action="complete-task" data-id="${esc(t.id)}">Mark done ✓</button></div><span class="task-tag">${t.dueDate<localToday()?'OVERDUE':'OPEN'}</span></div>`).join('');
}
function attentionRows() {
  const list=attentionList(state);
  if(!list.length) return empty('No colony currently matches an attention rule');
  return list.map(c=>`<div class="task-row attention-row"><span class="event-icon" aria-hidden="true">!</span><div class="activity-copy"><strong>${esc(c.code)} · ${esc(nameOf(findColony(state,c.colonyId).apiaryId))}</strong>${c.reasons.map(r=>`<span>${esc(r.replace(/\d{4}-\d{2}-\d{2}/,dateLabel))}</span>`).join('')}<button class="inline-link" type="button" data-action="colony" data-id="${esc(c.colonyId)}">View colony →</button></div></div>`).join('');
}
function apiaryCards(apiaries=state.apiaries) {
  return `<div class="apiary-grid">${apiaries.map(a=>{
    const n=state.colonies.filter(c=>c.apiaryId===a.id&&c.status==='active').length;
    return `<button class="apiary-card" type="button" data-action="apiary" data-id="${esc(a.id)}"><div class="apiary-top"><span class="apiary-icon" aria-hidden="true">◇</span><span class="apiary-count">${n} ${n===1?'colony':'colonies'}</span></div><h3>${esc(a.name)}</h3><p>${esc(a.description)}</p><div class="apiary-meta">${esc(a.region)} &nbsp;→</div></button>`;
  }).join('')}</div>`;
}
function overview() {
  const recent=state.inspections.filter(i=>i.date>=localToday(new Date(Date.now()-30*86400000))).length;
  const tasks=state.tasks.filter(t=>t.status==='open').length;
  return `<section class="hero"><div><span class="eyebrow">FIELD OPERATIONS · PUBLIC DEMO</span><h2>A clearer picture of every colony.</h2><p>Record inspections, track follow-up work and maintain an auditable history of moves between apiaries.</p></div><div class="hero-stat"><b>${state.colonies.filter(c=>c.status==='active').length}</b><small>Active colonies tracked</small></div></section>
  <div class="metric-grid"><div class="metric-card"><span class="metric-label">Active colonies</span><strong class="metric-value">${state.colonies.filter(c=>c.status==='active').length}</strong><span class="metric-foot">Across all sample locations</span></div><div class="metric-card"><span class="metric-label">Apiaries</span><strong class="metric-value">${state.apiaries.length}</strong><span class="metric-foot">Sample sites</span></div><div class="metric-card"><span class="metric-label">Inspections · last 30d</span><strong class="metric-value">${recent}</strong><span class="metric-foot">Structured observations</span></div><div class="metric-card"><span class="metric-label">Open follow-ups</span><strong class="metric-value">${tasks}</strong><span class="metric-foot">Generated from inspections</span></div></div>
  <div class="content-grid"><div><div class="panel" id="attention"><div class="panel-head"><div><h2>Needs attention</h2><p>Overdue follow-ups, low stores, queen not seen, or no inspection in ${INSPECTION_INTERVAL_DAYS} days. A record-keeping prompt, not husbandry advice.</p></div></div>${attentionRows()}</div><div class="panel"><div class="panel-head"><div><h2>Apiary overview</h2><p>Choose a site to explore its colonies</p></div><button class="inline-link" data-view="apiaries">All apiaries →</button></div>${apiaryCards()}</div><div class="panel"><div class="panel-head"><div><h2>Recent field activity</h2><p>Inspections and traceable lifecycle events</p></div><button class="inline-link" data-view="activity">View history →</button></div>${eventRows(5)}</div></div><div><div class="panel"><div class="panel-head"><div><h2>Follow-ups</h2><p>Outstanding checks from recent inspections</p></div><button class="inline-link" data-view="followups">See all →</button></div>${taskRows(5)}</div><div class="panel"><div class="panel-head"><div><h2>What this demo shows</h2></div></div><p class="section-subtitle">Stable colony identity, structured validation, immutable move history, optimistic concurrency and a local SQLite-backed API.</p><button class="button secondary" data-view="colonies">Explore colonies →</button></div></div></div>`;
}
function apiariesView() {return `${section('Apiary sites','Synthetic locations; selecting a site opens its colony list.')}${apiaryCards()}`;}
function coloniesView() {
  const list=state.colonies.filter(c=>(!selectedApiary||c.apiaryId===selectedApiary)&&(!filterText||`${c.code} ${nameOf(c.apiaryId)}`.toLowerCase().includes(filterText.toLowerCase())));
  return `<div class="toolbar"><div><h2 class="section-title">Colony register</h2><p class="section-subtitle">Stable IDs across inspections and apiary transfers</p></div><div class="filters"><input id="colony-search" class="search-input" type="search" placeholder="Search colony or apiary" aria-label="Search colonies" value="${esc(filterText)}" /><select class="filter-select" id="apiary-filter" aria-label="Filter by apiary"><option value="">All apiaries</option>${state.apiaries.map(a=>`<option value="${esc(a.id)}" ${selectedApiary===a.id?'selected':''}>${esc(a.name)}</option>`).join('')}</select></div></div><div class="colony-grid">${list.map(c=>{
    const last=newest(c.id);
    return `<button type="button" class="colony-card" data-action="colony" data-id="${esc(c.id)}"><span class="pill">ACTIVE</span><strong class="colony-number">${esc(c.code)}</strong><span class="colony-location">${esc(nameOf(c.apiaryId))} · ${esc(c.hiveType)}</span><div class="colony-bottom"><div><small>QUEEN EVIDENCE</small>${inspectionPill(last)}</div><div><small>LAST INSPECTED</small><strong>${dateLabel(last?.date)}</strong></div></div></button>`;
  }).join('')}</div>${list.length?'':empty('No colonies match these filters')}`;
}
function detailView() {
  const colony=findColony(state,selectedColony);
  if(!colony){view='colonies'; return coloniesView();}
  const last=newest(colony.id);
  const history=[...colonyTimeline(state,colony.id),...state.events.filter(e=>['inspection-edit','followup-done'].includes(e.type)&&e.colonyId===colony.id)].sort((a,b)=>b.date.localeCompare(a.date)||(b.createdAt??'').localeCompare(a.createdAt??''));
  return `<button type="button" class="inline-link" data-view="colonies">← Back to colonies</button><div class="detail-head detail-after-back"><div><span class="eyebrow">COLONY RECORD</span><h2>${esc(colony.code)}</h2><p>${esc(nameOf(colony.apiaryId))} · ${esc(colony.hiveType)}</p></div><div class="detail-actions"><button type="button" class="button secondary" data-action="move" data-id="${esc(colony.id)}">⇄ Move colony</button><button type="button" class="button primary" data-action="new-inspection" data-id="${esc(colony.id)}">+ Inspect colony</button></div></div>
  <div class="detail-facts"><div class="fact"><small>Current apiary</small><strong>${esc(nameOf(colony.apiaryId))}</strong></div><div class="fact"><small>Latest queen observation</small><strong>${esc(last?QUEEN_EVIDENCE[last.queenEvidence]:'Not assessed')}</strong></div><div class="fact"><small>Latest brood frames</small><strong>${last?.broodFrames===null||last===undefined?'Unknown':last.broodFrames}</strong></div></div>
  <div class="panel"><div class="panel-head"><div><h2>Colony history</h2><p>Past inspections and location moves are retained under the same stable colony ID</p></div></div>${history.length?history.map(x=>{
    const moved=x.type==='move'; const edited=x.type==='inspection-edit'; const followup=x.type==='followup-done';
    return `<div class="timeline-row"><div class="timeline-indicator"></div><div class="timeline-item"><div class="timeline-heading"><strong>${moved?'Colony moved':edited?'Inspection updated':followup?'Follow-up completed':'Inspection'}</strong><time datetime="${esc(x.date)}">${dateLabel(x.date)}</time></div>${moved?`<p><strong>${esc(nameOf(x.fromApiaryId))} → ${esc(nameOf(x.toApiaryId))}</strong></p><p>${esc(x.summary)}</p>`:edited?`<p>Audit event: ${esc(Object.keys(x.changes??{}).join(', ')||'No values')} changed. Previous and updated values are retained in the audit event.</p>`:followup?`<p>Outstanding follow-up marked completed.</p>`:`<p>${esc(QUEEN_EVIDENCE[x.queenEvidence])} · ${x.broodFrames===null?'Unknown brood':`${x.broodFrames} brood frames`} · Stores: ${esc(STORES[x.stores])} · Temperament: ${esc(TEMPERAMENT[x.temperament])}</p><p>${esc(x.notes||'No notes recorded.')}</p>${x.followUpDate?`<p class="metadata">Follow-up: ${dateLabel(x.followUpDate)}</p>`:''}<button type="button" class="inline-link" data-action="edit-inspection" data-id="${esc(x.id)}">Edit inspection →</button>`}</div></div>`;
  }).join(''):empty('This colony has no recorded history')}</div>`;
}
function activityView() {return `${section('Activity history','Inspection records and moves in the sample dataset, newest first.')}<div class="panel">${eventRows(100)}</div>`;}
function tasksView() {return `${section('Follow-up queue','Due dates derive from structured inspections. Edit an inspection to change its follow-up.')}<div class="panel">${taskRows(100)}</div>`;}
function render() {
  const title={overview:'Overview',apiaries:'Apiaries',colonies:'Colonies',detail:'Colony details',activity:'Activity',followups:'Follow-ups'}[view]||'Overview';
  document.querySelector('#page-title').textContent=title;
  nav.querySelectorAll('button').forEach(btn=>{
    const current=btn.dataset.view===(view==='detail'?'colonies':view);
    btn.classList.toggle('active',current);
    if(current) btn.setAttribute('aria-current','page'); else btn.removeAttribute('aria-current');
  });
  if(storageBlocked) document.querySelector('#mode-label').textContent='NOT SAVED · MEMORY ONLY';
  content.innerHTML={overview,apiaries:apiariesView,colonies:coloniesView,detail:detailView,activity:activityView,followups:tasksView}[view]?.()??overview();
}
// User-initiated navigation: drop old messages and keep keyboard focus when the clicked control is replaced.
function openView() {
  document.querySelector('#notice').hidden=true;
  render();
  if(!document.activeElement || document.activeElement===document.body) document.querySelector('#page-title').focus();
}
function selectOptions(source,selected) {
  return Object.entries(source).map(([value,label])=>`<option value="${esc(value)}" ${value===selected?'selected':''}>${esc(label)}</option>`).join('');
}
function field(label,name,value,type='text',extras='') {
  return `<div class="field"><label for="f-${esc(name)}">${esc(label)}</label><input id="f-${esc(name)}" name="${esc(name)}" type="${esc(type)}" value="${esc(value??'')}" ${extras}></div>`;
}
function choose(label,name,options,selected) {
  return `<div class="field"><label for="f-${esc(name)}">${esc(label)}</label><select id="f-${esc(name)}" name="${esc(name)}">${selectOptions(options,selected)}</select></div>`;
}
function openEditor(kind,entityId) {
  editor={kind,entityId};
  const editing = kind==='edit-inspection' ? state.inspections.find(i=>i.id===entityId) : null;
  if(kind==='edit-inspection' && !editing){notify('Inspection not found.',true);return;}
  editor.openedAt = editing?.updatedAt;
  formError('');
  document.querySelector('#submit-form').disabled = false;
  const colonyId = editing?.colonyId || (kind==='new-inspection'&&state.colonies.some(c=>c.id===entityId)?entityId:state.colonies[0]?.id);
  const on = editing?.date || localToday();
  const isMove = kind==='move';
  document.querySelector('#dialog-title').textContent=isMove?'Move colony':editing?'Edit inspection':'Record inspection';
  document.querySelector('#submit-form').textContent=isMove?'Confirm move':editing?'Save changes':'Save inspection';
  fields.innerHTML=isMove?`
    <div class="form-fields"><p class="form-hint">The move updates the current site and preserves an immutable source→destination history event.</p>
    ${field('Colony','colony',codeOf(entityId),'text','disabled')}
    <div class="field-grid">${field('Move date','date',localToday(),'date',`required max="${localToday()}"`)}${choose('Destination apiary','toApiaryId',Object.fromEntries(state.apiaries.filter(a=>a.id!==findColony(state,entityId)?.apiaryId).map(a=>[a.id,a.name])),state.apiaries.find(a=>a.id!==findColony(state,entityId)?.apiaryId)?.id)}</div>
    <div class="field"><label for="f-reason">Reason</label><textarea id="f-reason" name="reason" maxlength="300" placeholder="Reason for relocation"></textarea></div></div>` : `
    <div class="form-fields"><div class="field-grid">${choose('Colony','colonyId',Object.fromEntries(state.colonies.map(c=>[c.id,`${c.code} · ${nameOf(c.apiaryId)}`])),colonyId)}${field('Inspection date','date',on,'date',on>localToday()?'required':`required max="${localToday()}"`)}</div>
    <div class="field-grid">${choose('Queen observation','queenEvidence',QUEEN_EVIDENCE,editing?.queenEvidence??'unknown')}${field('Brood frames (0–10)','broodFrames',editing?.broodFrames??'','number','min="0" max="10" step="1" placeholder="Unknown"')}</div>
    <div class="field-grid">${choose('Stores','stores',STORES,editing?.stores??'unknown')}${choose('Temperament','temperament',TEMPERAMENT,editing?.temperament??'unknown')}</div>
    <div class="field"><label for="f-notes">Inspection notes</label><textarea id="f-notes" name="notes" maxlength="1000" placeholder="Observed conditions, next actions…">${esc(editing?.notes??'')}</textarea></div>
    ${field('Follow-up date (optional)','followUpDate',editing?.followUpDate??'','date')}
    <p class="form-hint">Observations are evidence, not inferred queen identities. Empty brood count means unknown, not zero.</p></div>`;
  fields.querySelector('.form-fields')?.classList.add('form-fields');
  if(editing) fields.querySelector('#f-colonyId').disabled=true;
  dialog.showModal();
}
async function handleSubmit(event) {
  event.preventDefault();
  const current=editor;
  if(!current || current.stale || saving) return;
  const submit=document.querySelector('#submit-form');
  const data=new FormData(form);
  // Disabling the focused Save button drops keyboard focus out of the form; remember to give it back.
  const saveHadFocus=document.activeElement===submit;
  saving=true;submit.disabled=true;formError('');
  // An earlier send with no verdict (network drop) may or may not have been applied, and may still be in flight.
  // Until the server answers for that operation ID, only that exact operation is sent again: it is replayed
  // if it was applied, applied now if not, and rejected if the data moved on. Edited form contents wait.
  const retrying=current.attempt??null;
  try {
    const command=retrying?.command??(current.kind==='move' ? {type:'colony.move',data:{colonyId:current.entityId,toApiaryId:data.get('toApiaryId'),date:data.get('date'),reason:data.get('reason')}} : {
      type:current.kind==='edit-inspection'?'inspection.update':'inspection.create',
      ...(current.kind==='edit-inspection'?{id:current.entityId}:{}),
      data:{colonyId:current.kind==='edit-inspection'?state.inspections.find(i=>i.id===current.entityId).colonyId:data.get('colonyId'),date:data.get('date'),queenEvidence:data.get('queenEvidence'),broodFrames:data.get('broodFrames'),stores:data.get('stores'),temperament:data.get('temperament'),notes:data.get('notes'),followUpDate:data.get('followUpDate')}
    });
    const attempt=retrying??{command,op:`op_${id()}`,expectedRevision:state.revision,expectedGeneration:state.generation};
    current.attempt=attempt;
    const revisionBefore=state.revision;
    state=await saveCommand(attempt.command,attempt.op,attempt);
    current.attempt=null;
    const unchanged=state.revision===revisionBefore;
    if(current.kind==='move') selectedColony=current.entityId;
    else selectedColony=command.data.colonyId;
    view='detail';
    if(editor===current){dialog.close();editor=null;}
    render();
    notify(unchanged?'No changes to save; nothing was recorded.':retrying?'Your earlier save is confirmed and was recorded as originally submitted. Reopen the entry to edit it further.':command.type==='colony.move'?'Colony moved; original site preserved in the timeline.':command.type==='inspection.update'?'Inspection updated; audit event retained.':'Inspection saved and follow-up updated.');
  }catch(e){
    let message;
    if(!isDefinitive(e)) {
      // No verdict: keep the attempt pinned and say what will happen next.
      message='The save may not have reached the demo data. Press Save again to retry it exactly as submitted; changes made to the form since are not sent until it is confirmed.';
    } else {
      current.attempt=null;
      message=e.code==='REVISION_CONFLICT'?await refreshAfterConflict(current):e.message||'Save failed.';
      if(retrying) message=`Your earlier save was not recorded. ${message}`;
    }
    if(editor===current && dialog.open) formError(message); else notify(message,true);
  }finally{
    saving=false;submit.disabled=Boolean(editor?.stale);
    // Only while this form is still open, and never away from a control the user has since moved to.
    if(saveHadFocus && editor===current && dialog.open && [submit,dialog,document.body].includes(document.activeElement))
      (submit.disabled?document.querySelector('#cancel-dialog'):submit).focus();
  }
}
async function refreshAfterConflict(current) {
  try { state=await loadState(); render(); }
  catch { return 'Data changed elsewhere and could not be refreshed. Reload the page before saving.'; }
  if(current?.kind==='edit-inspection' && state.inspections.find(i=>i.id===current.entityId)?.updatedAt!==current.openedAt) {
    current.stale=true;
    return 'This inspection changed elsewhere. Close this form and reopen it to see the latest values.';
  }
  return 'Data changed elsewhere and has been refreshed. Check your entry and save again.';
}
document.body.addEventListener('click',async event=>{
  const button=event.target.closest('button[data-view],button[data-action]');
  if(!button) return;
  if(button.dataset.view){view=button.dataset.view;selectedApiary='';filterText='';openView();return;}
  const action=button.dataset.action;
  if(action==='apiary'){selectedApiary=button.dataset.id;filterText='';view='colonies';openView();}
  else if(action==='colony'){selectedColony=button.dataset.id;view='detail';openView();}
  else if(action==='complete-task') {
    const taskId=button.dataset.id;
    if(!pendingTaskOps.has(taskId)) pendingTaskOps.set(taskId,`op_${id()}`);
    button.disabled=true;
    try {state=await saveCommand({type:'followup.complete',id:taskId,date:localToday()},pendingTaskOps.get(taskId));pendingTaskOps.delete(taskId);render();
      // A replayed earlier attempt succeeds even if the task has since been reopened.
      if(state.tasks.find(t=>t.id===taskId)?.status==='done') notify('Follow-up completed; audit event retained.');
      else notify('This follow-up changed since your last attempt. Mark it done again.',true);}
    catch(e){button.disabled=false;if(e.code==='CONFLICT') pendingTaskOps.delete(taskId);notify(e.code==='REVISION_CONFLICT'?await refreshAfterConflict():e.message||'Unable to complete follow-up.',true);}
  }
  else if(['new-inspection','edit-inspection','move'].includes(action)) openEditor(action,button.dataset.id??(view==='detail'?selectedColony:undefined));
});
content.addEventListener('input', e=>{
  if(e.target.id==='colony-search'){
    const pos=e.target.selectionStart;
    filterText=e.target.value;
    render();
    const input=document.querySelector('#colony-search');input?.focus();input?.setSelectionRange(pos,pos);
  }
});
content.addEventListener('change',e=>{
  if(e.target.id==='apiary-filter'){selectedApiary=e.target.value;render();}
});
document.querySelector('#close-dialog').addEventListener('click',()=>dialog.close());
document.querySelector('#cancel-dialog').addEventListener('click',()=>dialog.close());
form.addEventListener('submit',handleSubmit);
document.querySelector('#reset-demo').addEventListener('click',async()=>{
  if(!confirm('Reset every change and restore the sample data?')) return;
  try{
    if(backend) state=await query('reset',{method:'POST'});
    else state=await withWriteLock(()=>{
      memoryState=null;
      try { localStorage.removeItem(STORE_KEY); } catch { storageBlocked=true; }
      return storedOrSeed();
    });
    selectedApiary='';selectedColony=null;filterText='';view='overview';render();notify('Synthetic sample data restored.');
  }catch(e){notify(e.message,true);}
});
window.addEventListener('storage',e=>{if(!backend && e.key===STORE_KEY) notify('Demo data changed in another tab. Refresh this page before saving.',true);});
(async()=>{
  try{state=await loadState();document.querySelector('#mode-label').textContent=backend?'LOCAL SQLITE API':'BROWSER-LOCAL DEMO';render();
    if(storageBlocked) notify('Browser storage is unavailable: changes last only until this page is closed.',true);
    else if(recovered) notify('Saved demo data was unreadable, so the sample data was restored.',true);
  }
  catch(e){content.textContent=`Unable to load demo data: ${e.message}`;notify('Local demo startup failed.',true);}
})();
