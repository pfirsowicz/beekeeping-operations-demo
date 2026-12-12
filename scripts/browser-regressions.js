// Failure and recovery paths, run in both browser-storage and local SQLite modes.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {chromium} from 'playwright-core';
import {createApp} from '../src/server.js';

const {server}=createApp();
server.listen(0,'127.0.0.1');await once(server,'listening');
const base=`http://127.0.0.1:${server.address().port}/`;
const executablePath=process.env.CHROME_EXECUTABLE||(process.platform==='win32'?'C:/Program Files/Google/Chrome/Application/chrome.exe':'/usr/bin/google-chrome');
const browser=await chromium.launch({headless:true,executablePath,args:['--no-sandbox']});
const openColony=async(p,id)=>{await p.locator('#navigation button[data-view="colonies"]').click();await p.locator(`button[data-action="colony"][data-id="${id}"]`).click();};
const focused=p=>p.evaluate(()=>document.activeElement.id);
const reset=async p=>{p.once('dialog',d=>d.accept());await p.locator('#reset-demo').click();await p.getByText('Synthetic sample data restored.').waitFor();};
async function session(url,options={}) {
  const ctx=await browser.newContext(options),p=await ctx.newPage(),errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.goto(url,{waitUntil:'networkidle'});
  return {ctx,p,errors};
}
try{
  for(const [mode,url] of [['browser storage',`${base}?offline=1`],['SQLite API',base]]) {
    const {ctx,p,errors}=await session(url,{viewport:{width:390,height:800}});
    // Reset is reachable on a phone.
    await reset(p);
    // Attention list is derived from records and follows new observations.
    const attention=p.locator('#attention');
    await attention.getByText('COL-102').waitFor();
    await openColony(p,'col_102');
    await p.locator('.detail-actions button[data-action="new-inspection"]').click();
    await p.locator('#f-stores').selectOption('adequate');
    await p.locator('#submit-form').click();await p.getByText('Inspection saved').waitFor();
    await p.locator('#navigation button[data-view="overview"]').click();
    assert.equal(await attention.getByText('Stores low').count(),0);
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await reset(p);
    // The top-bar button follows the open colony.
    await openColony(p,'col_202');
    await p.locator('.header-actions button[data-action="new-inspection"]').click();
    assert.equal(await p.locator('#f-colonyId').inputValue(),'col_202');
    // A rejected save explains itself inside the modal and leaves keyboard focus on Save.
    await p.locator('#f-followUpDate').fill('2000-01-01');
    await p.locator('#submit-form').press('Enter');
    await p.locator('#editor #form-error').filter({hasText:'Follow-up cannot be before'}).waitFor();
    assert.equal(await focused(p),'submit-form');
    await p.locator('#cancel-dialog').click();
    // Keyboard focus survives in-page navigation.
    await p.locator('#navigation button[data-view="overview"]').click();
    await p.locator('.content button[data-view="apiaries"]').focus();await p.keyboard.press('Enter');
    assert.equal(await p.evaluate(()=>document.activeElement.id),'page-title');
    assert.equal(await p.locator('#navigation [aria-current="page"]').getAttribute('data-view'),'apiaries');

    // A conflicting write from a second tab refreshes this one and keeps the typed entry.
    const other=await ctx.newPage();await other.goto(url,{waitUntil:'networkidle'});
    await openColony(p,'col_101');
    await p.locator('.detail-actions button[data-action="new-inspection"]').click();
    await p.locator('#f-notes').fill('Kept after conflict');
    await openColony(other,'col_102');
    await other.locator('.detail-actions button[data-action="new-inspection"]').click();
    await other.locator('#submit-form').click();await other.getByText('Inspection saved').waitFor();
    await p.locator('#submit-form').click();
    await p.locator('#form-error').filter({hasText:'has been refreshed'}).waitFor();
    assert.equal(await p.locator('#f-notes').inputValue(),'Kept after conflict');
    await p.locator('#submit-form').click();await p.getByText('Inspection saved').waitFor();

    // A stale edit is blocked rather than overwriting the other tab's change.
    await p.locator('button[data-action="edit-inspection"]').first().click();
    await p.locator('#f-notes').fill('Stale edit');
    await other.reload({waitUntil:'networkidle'});await openColony(other,'col_101');
    await other.locator('button[data-action="edit-inspection"]').first().click();
    await other.locator('#f-notes').fill('Newer edit');
    await other.locator('#submit-form').click();await other.getByText('Inspection updated; audit').waitFor();
    await p.locator('#submit-form').click();
    await p.locator('#form-error').filter({hasText:'reopen it'}).waitFor();
    assert.equal(await p.locator('#submit-form').isDisabled(),true);
    assert.equal(await focused(p),'cancel-dialog'); // Save is unavailable, so focus moves to the way out.
    assert.deepEqual(errors,[]);
    console.log(`PASS recovery workflows (${mode})`);
    await ctx.close();
  }
  // Ambiguous saves. `deliver` says what happened to the first send: it reached the server and committed
  // before its response was lost ('landed'), or it never reached the server yet ('inflight', delivered later).
  const api=async(path,init)=>(await fetch(`${base}api/${path}`,init)).json();
  const count=async notes=>(await api('state')).inspections.filter(i=>i.notes===notes).length;
  const newEntry=async(p,notes)=>{await p.locator('.header-actions button[data-action="new-inspection"]').click();await p.locator('#f-notes').fill(notes);};
  const lostFirstSend=async(p,mode)=>{
    const held={};
    await p.route('**/api/commands',async route=>{
      if(held.body!==undefined) return route.continue();
      held.body=route.request().postData();
      if(mode==='landed') await route.fetch();
      await route.abort();
    });
    return held;
  };
  const deliverLater=held=>fetch(`${base}api/commands`,{method:'POST',headers:{'Content-Type':'application/json'},body:held.body}).then(r=>r.json());
  for(const mode of ['landed','inflight']) {
    for(const confirmationReadsFail of [false,true]) {
      const {ctx,p}=await session(base);
      await reset(p);
      const held=await lostFirstSend(p,mode);
      if(confirmationReadsFail) await p.route('**/api/state',route=>route.abort());
      await newEntry(p,'Original entry');
      await p.locator('#submit-form').click();
      await p.locator('#form-error:not([hidden])').waitFor();
      assert.equal(await focused(p),'submit-form'); // "Press Save again" is one keypress away.
      // The form is edited while the outcome is unknown; those edits must never create a second record.
      await p.locator('#f-notes').fill('Edited entry');
      if(mode==='inflight') assert.equal(await count('Original entry'),0);
      await p.locator('#submit-form').click();
      await p.getByText('earlier save is confirmed').waitFor();
      if(mode==='inflight') assert.equal((await deliverLater(held)).replayed,true); // the late original must not apply twice
      assert.equal(await count('Original entry'),1,`${mode} reads-fail=${confirmationReadsFail}`);
      assert.equal(await count('Edited entry'),0);
      console.log(`PASS ambiguous save, first send ${mode}, confirmation reads ${confirmationReadsFail?'fail':'work'}`);
      await ctx.close();
    }
  }
  { // The original reaches the server only after the retry did.
    const {ctx,p}=await session(base);
    await reset(p);
    const held=await lostFirstSend(p,'inflight');
    await newEntry(p,'Original entry');
    await p.locator('#submit-form').click();await p.locator('#form-error:not([hidden])').waitFor();
    assert.equal((await deliverLater(held)).replayed,false); // lands now, before the retry
    await p.locator('#f-notes').fill('Edited entry');
    await p.locator('#submit-form').click();await p.getByText('earlier save is confirmed').waitFor();
    assert.equal(await count('Original entry'),1);assert.equal(await count('Edited entry'),0);
    console.log('PASS ambiguous save, original delivered before retry');
    await ctx.close();
  }
  { // An unchanged edit is committed (no-op receipt) and its response is lost: the retry succeeds quietly.
    const {ctx,p}=await session(base);
    await reset(p);
    await openColony(p,'col_102');
    const before=(await api('state')).revision;
    await lostFirstSend(p,'landed');
    await p.locator('button[data-action="edit-inspection"][data-id="ins_seed_3"]').click();
    await p.locator('#submit-form').click();await p.locator('#form-error:not([hidden])').waitFor();
    await p.locator('#submit-form').click();await p.getByText('No changes to save').waitFor();
    assert.equal((await api('state')).revision,before);
    console.log('PASS ambiguous unchanged edit');
    await ctx.close();
  }
  // A failure response is not proof of a failed transaction: the server may commit and then report BUSY or INTERNAL.
  for(const [status,code,commits] of [[503,'BUSY',true],[500,'INTERNAL',true],[503,'BUSY',false],[500,'INTERNAL',false]]) {
    const {ctx,p}=await session(base);
    await reset(p);
    const total=async()=>(await api('state')).inspections.length;
    const seedCount=await total();
    let sent=0;
    await p.route('**/api/commands',async route=>{
      if(sent++>0) return route.continue();
      if(commits) await route.fetch();
      await route.fulfill({status,contentType:'application/json',body:JSON.stringify({error:'injected fault',code})});
    });
    await newEntry(p,'Original entry');
    await p.locator('#submit-form').click();await p.locator('#form-error:not([hidden])').waitFor();
    await p.locator('#f-notes').fill('Edited entry');       // edited while the outcome is unknown
    await p.locator('#submit-form').click();await p.getByText('earlier save is confirmed').waitFor();
    assert.equal(await count('Original entry'),1,`${code} commits=${commits}`);
    assert.equal(await count('Edited entry'),0);
    assert.equal(await total(),seedCount+1,'exactly one inspection persisted');
    console.log(`PASS ${code} after ${commits?'a committed':'an uncommitted'} operation keeps it pinned`);
    await ctx.close();
  }
  { // A definitive rejection discards the attempt, so a corrected form is a new, single submission.
    const {ctx,p}=await session(base);
    await reset(p);
    const seedCount=(await api('state')).inspections.length;
    await newEntry(p,'Corrected entry');
    await p.locator('#f-followUpDate').fill('2000-01-01');
    await p.locator('#submit-form').click();
    await p.locator('#form-error').filter({hasText:'Follow-up cannot be before'}).waitFor();
    assert.equal((await api('state')).inspections.length,seedCount,'rejected save persisted nothing');
    await p.locator('#f-followUpDate').fill('');
    await p.locator('#submit-form').click();await p.getByText('Inspection saved').waitFor();
    const after=(await api('state')).inspections;
    assert.equal(after.length,seedCount+1);
    assert.deepEqual(after.filter(i=>i.notes==='Corrected entry').map(i=>i.followUpDate),[null]);
    console.log('PASS definitive rejection then corrected submission');
    await ctx.close();
  }
  { // The first send never arrived and the data then moved on: the retry is refused, nothing is recorded, and a fresh save works.
    const {ctx,p}=await session(base);
    await reset(p);
    const held=await lostFirstSend(p,'inflight');
    await newEntry(p,'Original entry');
    await p.locator('#submit-form').click();await p.locator('#form-error:not([hidden])').waitFor();
    const other=await ctx.newPage();await other.goto(base,{waitUntil:'networkidle'});
    await openColony(other,'col_102');
    await other.locator('.detail-actions button[data-action="new-inspection"]').click();
    await other.locator('#submit-form').click();await other.getByText('Inspection saved').waitFor();
    await p.locator('#f-notes').fill('Edited entry');
    await p.locator('#submit-form').click();
    await p.locator('#form-error').filter({hasText:'earlier save was not recorded'}).waitFor();
    assert.equal(await count('Original entry'),0);
    await p.locator('#submit-form').click();await p.getByText('Inspection saved').waitFor();
    assert.equal(await count('Edited entry'),1);
    // The late original is now refused rather than applied behind the user's back.
    const late=await fetch(`${base}api/commands`,{method:'POST',headers:{'Content-Type':'application/json'},body:held.body});
    assert.equal(late.status,409);assert.equal(await count('Original entry'),0);
    console.log('PASS ambiguous save then conflicting write');
    await ctx.close();
  }
  for(const [mode,url] of [['browser storage',`${base}?offline=1`],['SQLite API',base]]) { // Another tab reset the data at the same revision number.
    const {ctx,p}=await session(url);
    const other=await ctx.newPage();await other.goto(url,{waitUntil:'networkidle'});
    await reset(p);
    await p.locator('.header-actions button[data-action="new-inspection"]').click();
    await p.locator('#f-notes').fill('Written by stale tab');
    await reset(other);
    await p.locator('#submit-form').click();
    await p.locator('#form-error').filter({hasText:'refreshed'}).waitFor();
    await p.locator('#cancel-dialog').click();
    assert.equal(await p.getByText('Written by stale tab').count(),0);
    // Saving an edit form without changing anything records nothing and says so.
    await reset(p);
    await openColony(p,'col_102');
    await p.locator('button[data-action="edit-inspection"][data-id="ins_seed_3"]').click();
    await p.locator('#submit-form').click();
    await p.getByText('No changes to save').waitFor();
    console.log(`PASS stale session after reset and no-op edit (${mode})`);
    await ctx.close();
  }
  { // A replayed "done" must not be reported as success after the task was reopened.
    const {ctx,p}=await session(base);
    await reset(p);
    let dropped=false;
    await p.route('**/api/commands',async route=>{if(dropped) return route.continue();dropped=true;await route.fetch();await route.abort();});
    const done=()=>p.locator('button[data-action="complete-task"][data-id="task_ins_seed_3"]');
    await p.locator('#navigation button[data-view="followups"]').click();
    await done().click();await p.locator('#notice.error').waitFor();
    await openColony(p,'col_102');
    await p.locator('button[data-action="edit-inspection"][data-id="ins_seed_3"]').click();
    const later=new Date(Date.now()+30*86400000).toISOString().slice(0,10);
    await p.locator('#f-followUpDate').fill(later);
    await p.locator('#submit-form').click();await p.locator('#form-error:not([hidden])').waitFor();
    await p.locator('#cancel-dialog').click();
    await p.locator('button[data-action="edit-inspection"][data-id="ins_seed_3"]').click();
    await p.locator('#f-followUpDate').fill(later);
    await p.locator('#submit-form').click();await p.getByText('Inspection updated; audit').waitFor();
    await p.locator('#navigation button[data-view="followups"]').click();
    await done().click();await p.getByText('Mark it done again').waitFor();
    await done().click();await p.getByText('Follow-up completed; audit').waitFor();
    console.log('PASS stale follow-up replay');
    await ctx.close();
  }
  { // State-replacing operations (reset, first-run seeding) honour the same write lock as saves.
    const url=`${base}?offline=1`;
    const {ctx,p}=await session(url);
    const holder=await ctx.newPage();await holder.goto(url,{waitUntil:'networkidle'});
    // evaluate() resolves once the lock callback has run, so the lock is held when it returns.
    await holder.evaluate(()=>new Promise(ready=>{navigator.locks.request('hiveledger-write',()=>new Promise(r=>{window.release=r;ready();}));}));
    await newEntry(p,'Marker entry');
    await p.locator('#submit-form').click();
    await p.waitForTimeout(400);
    assert.equal(await p.getByText('Inspection saved').count(),0,'save must wait for the lock');
    await holder.evaluate(()=>window.release());
    await p.getByText('Inspection saved').waitFor();
    // reset waits too
    await holder.evaluate(()=>new Promise(ready=>{navigator.locks.request('hiveledger-write',()=>new Promise(r=>{window.release=r;ready();}));}));
    p.once('dialog',d=>d.accept());
    await p.locator('#reset-demo').click();
    await p.waitForTimeout(500);
    assert.equal(await p.getByText('Synthetic sample data restored.').count(),0,'reset must wait for the lock');
    assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('hiveledger-synthetic-v1')).inspections.some(i=>i.notes==='Marker entry')),true,'data untouched while locked');
    await holder.evaluate(()=>window.release());
    await p.getByText('Synthetic sample data restored.').waitFor();
    assert.equal(await p.evaluate(()=>JSON.parse(localStorage.getItem('hiveledger-synthetic-v1')).inspections.some(i=>i.notes==='Marker entry')),false);
    // first-run seeding waits as well
    await p.evaluate(()=>localStorage.removeItem('hiveledger-synthetic-v1'));
    await holder.evaluate(()=>new Promise(ready=>{navigator.locks.request('hiveledger-write',()=>new Promise(r=>{window.release=r;ready();}));}));
    const fresh=await ctx.newPage();await fresh.goto(url,{waitUntil:'domcontentloaded'});
    await fresh.waitForTimeout(500);
    assert.equal(await fresh.evaluate(()=>localStorage.getItem('hiveledger-synthetic-v1')),null,'seeding must wait for the lock');
    await holder.evaluate(()=>window.release());
    await fresh.locator('.metric-value').first().waitFor();
    console.log('PASS write lock covers save, reset and seeding');
    await ctx.close();
  }
  { // Partial saved data is replaced with a visible explanation.
    const {ctx,p,errors}=await session(`${base}?offline=1`);
    await p.evaluate(()=>localStorage.setItem('hiveledger-synthetic-v1','{"schemaVersion":1,"colonies":[],"events":[]}'));
    await p.reload({waitUntil:'networkidle'});
    await p.getByText('Saved demo data was unreadable').waitFor();
    assert.equal(await p.locator('.metric-value').first().textContent(),'6');
    assert.deepEqual(errors,[]);
    console.log('PASS unreadable storage recovery');
    await ctx.close();
  }
  { // Storage blocked entirely: workflows still run in memory.
    const ctx=await browser.newContext(),p=await ctx.newPage(),errors=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.addInitScript(()=>Object.defineProperty(window,'localStorage',{get(){throw new DOMException('blocked','SecurityError');}}));
    await p.goto(`${base}?offline=1`,{waitUntil:'networkidle'});
    await p.getByText('Browser storage is unavailable').waitFor();
    await p.locator('.header-actions button[data-action="new-inspection"]').click();
    await p.locator('#f-notes').fill('Unsaved field note');
    await p.locator('#submit-form').click();await p.getByText('Unsaved field note').waitFor();
    await p.locator('#navigation button[data-view="colonies"]').click();
    assert.match(await p.locator('#mode-label').textContent(),/NOT SAVED/);
    await reset(p);
    assert.deepEqual(errors,[]);
    console.log('PASS blocked storage');
    await ctx.close();
  }
}finally{await browser.close();server.close();}
