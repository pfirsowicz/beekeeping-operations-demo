import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createApp } from '../src/server.js';

async function launch(t) {
  const {server,store} = createApp();
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(()=>new Promise(r=>server.close(r)));
  const {port} = server.address();
  const call = (path,{method='POST',headers={},body}={}) => new Promise((resolve,reject)=>{
    const req = http.request({host:'127.0.0.1',port,path,method,headers},res=>{
      let text=''; res.on('data',c=>text+=c); res.on('end',()=>resolve({status:res.statusCode,json:JSON.parse(text)}));
    });
    req.on('error',reject); req.end(body);
  });
  return {call,port,store};
}
const jsonType = {'Content-Type':'application/json'};

test('another web page cannot reset or write to the local database', async t => {
  const {call,store} = await launch(t);
  store.execute({type:'colony.move',data:{colonyId:'col_101',toApiaryId:'api_hill',date:store.read().inspections.map(i=>i.date).sort().at(-1)}},{operationId:'op_m',expectedRevision:0,expectedGeneration:store.read().generation});
  for (const origin of ['https://evil.example','null','http://127.0.0.1:1']) {
    const r = await call('/api/reset',{headers:{Origin:origin}});
    assert.equal(r.status,403,origin);
  }
  assert.equal(store.read().revision,1);
});
test('same-origin writes are still accepted', async t => {
  const {call,port} = await launch(t);
  for (const name of ['127.0.0.1','localhost']) {
    const r = await call('/api/reset',{headers:{Host:`${name}:${port}`,Origin:`http://${name}:${port}`}});
    assert.equal(r.status,200,name);
  }
});
test('foreign Host names are refused (DNS rebinding)', async t => {
  const {call} = await launch(t);
  for (const Host of ['evil.example','127.0.0.1.evil.example','localhost.evil.example:80']) {
    assert.equal((await call('/api/state',{method:'GET',headers:{Host}})).status,403,Host);
  }
});
test('non-object JSON bodies are a client error, not a server error', async t => {
  const {call} = await launch(t);
  for (const body of ['null','[]','7','"x"']) assert.equal((await call('/api/commands',{headers:jsonType,body})).status,400,body);
});
test('oversize bodies receive a 413 response', async t => {
  const {call} = await launch(t);
  const r = await call('/api/commands',{headers:jsonType,body:'x'.repeat(300000)});
  assert.deepEqual([r.status,r.json.code],[413,'TOO_LARGE']);
});
