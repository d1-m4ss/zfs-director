// Disk saving mode on the server: the PHP contracts and the request forms of the real endpoint.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {runtime} from './php-runtime.mjs';
import {startIntegration} from './integration/server.mjs';

test('stored inventory, settings migration and protection scope',async()=>{
 const php=await runtime();
 try{
  php.writeFile('/app/disk-saving.php',await readFile('tests/disk-saving.php','utf8'));
  const run=await php.run({scriptPath:'/app/disk-saving.php'});
  assert.doesNotMatch(run.errors,/Fatal|Warning/,run.errors);assert.equal(run.exitCode,0,run.text);assert.match(run.text,/ 0 failures/);
 }finally{php.exit();}
});

test('the endpoint answers the stored form without a zfs command and keeps the old form',async t=>{
 const s=await startIntegration();t.after(()=>s.close());
 const ask=async fields=>{
  const before=s.readModel().calls.length;
  const response=await fetch(s.url+'/plugins/zfs.master.ui/backend/ZFSMAdmin.php',{method:'POST',body:new URLSearchParams([['csrf_token','integration-token'],...fields])});
  const text=await response.text();
  return {answer:JSON.parse(text.slice(text.indexOf('{"'))),calls:s.readModel().calls.slice(before)};
 };
 const zfs=calls=>calls.filter(call=>JSON.stringify(call).startsWith('["zfs"')||call.command==='zfs');

 const first=await ask([['cmd','inventory'],['stored','1']]);
 assert.equal(first.answer.stored,true);assert.equal(first.answer.data.pools.cache.CheckedAt,null);
 assert.deepEqual(first.answer.data.datasets.cache,{});assert.deepEqual(zfs(first.calls),[]);

 const live=await ask([['cmd','inventory']]);
 assert.equal(live.answer.stored,undefined);assert.equal(typeof live.answer.data.pools.cache.CheckedAt,'number');assert.equal(typeof live.answer.now,'number');
 assert.ok(zfs(live.calls).length>0,'the old form still reads ZFS');

 const stored=await ask([['cmd','inventory'],['stored','1']]);
 assert.equal(stored.answer.data.pools.cache.CheckedAt,live.answer.data.pools.cache.CheckedAt);
 assert.deepEqual(stored.answer.data.datasets.cache,live.answer.data.datasets.cache);
 assert.deepEqual(zfs(stored.calls),[]);

 const named=await ask([['cmd','inventory'],['pools[]','absent']]);
 assert.deepEqual(named.answer.data.pools,{});assert.ok(named.answer.imported.cache);assert.deepEqual(zfs(named.calls),[]);
 const invalid=await ask([['cmd','inventory'],['pools[]','../x']]);
 assert.match(JSON.stringify(invalid.answer.failed),/Invalid pool name/);
});
