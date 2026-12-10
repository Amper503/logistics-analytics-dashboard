'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createApp, dateRange } = require('../server');
const { createSource, statement } = require('../lib/database');
const { createSnapshots } = require('../lib/snapshots');
const { order, sample, delay } = require('./fixtures');
const from='2025-11-30',to='2026-11-30';
const quiet={error(){}};
async function serve(t, opts) {
  const server = createApp({logger:quiet,...opts}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>{server.close(resolve); server.closeAllConnections();}));
  return 'http://127.0.0.1:' + server.address().port;
}
test('consulta T-SQL del contrato demo y fechas reales parametrizadas',()=>{
  assert.doesNotMatch(statement,/,\s*FROM\b/i);
  assert.match(statement,/fch_registro >= @desde AND a\.fch_registro < DATEADD\(day, 1, @hasta\)/);
  assert.match(statement,/demo\.analytics_orders/); assert.doesNotMatch(statement,/ROW_NUMBER|EsMaximo/i);
  for (const bad of [ {from,to:'2026-02-30'}, {from:'x',to}, {from:to,to:from}, {from}, {from:['2025-01-01'],to}]) assert.equal(dateRange(bad),null);
  assert.deepEqual(dateRange({from,to}),{from,to});
});
test('arranque real sin variables, salud y rutas privadas',async t=>{
  const url=await serve(t,{source:createSource({})});
  for(const path of ['/','/index.html','/api/health','/assets/app.js','/assets/metrics.js','/assets/chart.js']) assert.equal((await fetch(url+path)).status,200);
  for(const path of ['/server.js','/sql/ordenes.sql','/SQL_DIAGNOSTICO_PDV_RESUMEN.sql','/.env','/test/fixtures.js']) assert.equal((await fetch(url+path)).status,404);
  const failed=await fetch(url+'/api/aduanas/ordenes');assert.equal(failed.status,503);
  const body=await failed.json(); assert.match(body.error,/SYNAPSE_USER/); assert.equal(body.ordenes,undefined);
  assert.equal((await fetch(url+'/api/aduanas/ordenes?from=invalid')).status,400);
});
test('lectura HTTP compartida, duplicados, 304, gzip y compatibilidad file://',async t=>{
  let calls=0;
  const source={configured:true,async *rows(range){calls++;await delay(15);for(const r of sample()) if(r.fch_registro>=range.from && r.fch_registro<=range.to) yield r;}};
  const url=await serve(t,{source});
  const uri=url+'/api/aduanas/ordenes?from='+from+'&to='+to;
  const [a,b]=await Promise.all([fetch(uri),fetch(uri)]);
  assert.equal(calls,1); assert.equal(a.status,200);assert.equal(b.status,200);
  assert.equal(a.headers.get('content-encoding'),'gzip');
  const items=(await a.json()).ordenes; assert.equal(items.length,7);
  assert.equal(items.filter(r=>r.orden_aduana==='2026 / 00000001').length,2);
  const same=await fetch(uri,{headers:{'If-None-Match':a.headers.get('etag'),Origin:'null'}});
  assert.equal(same.status,304);assert.equal(await same.text(),'');assert.equal(same.headers.get('access-control-allow-origin'),'null');
  const raw=await fetch(uri,{headers:{'Accept-Encoding':'identity'}}); assert.deepEqual((await raw.json()).ordenes,items);
  const pre=await fetch(uri,{method:'OPTIONS',headers:{Origin:'null','Access-Control-Request-Headers':'if-none-match'}});assert.equal(pre.status,204);
});
test('carga larga devuelve 202, nunca ceros antes de terminar',async t=>{
  let release; const gate = new Promise(resolve=>{release=resolve;});
  const url=await serve(t,{source:{configured:true,async *rows(){await gate;}}});
  const uri=url+'/api/aduanas/ordenes';
  const loading=await fetch(uri);
  assert.equal(loading.status,202); assert.equal((await loading.json()).ordenes,undefined);
  release(); await delay(15);
  assert.deepEqual((await (await fetch(uri)).json()).ordenes,[]);
});
test('fallo temporal preserva la instantánea y el siguiente éxito la sustituye',async()=>{
  let time=1, mode='ok', amount=2;
  const source={async *rows(){if(mode==='bad') throw Object.assign(new Error('bad'),{code:'ETIMEOUT'});yield order({consultas_tecnicas:amount});}};
  const cache=createSnapshots(source,{now:()=>time,interval:10,logger:quiet});
  let e=cache.read({from,to}); await e.pending; const first=e.snapshot.etag;
  time+=12; mode='bad';e=cache.read({from,to});await e.pending;assert.equal(e.snapshot.etag,first);assert.match(e.error,/tiempo/);
  time+=12;mode='ok';amount=3;e=cache.read({from,to});await e.pending;assert.notEqual(e.snapshot.etag,first);assert.equal(e.error,null);
  time+=12;e=cache.read({from,to});await e.pending;const same=e.snapshot.etag;
  time+=12;e=cache.read({from,to});await e.pending;assert.equal(e.snapshot.etag,same);
});
