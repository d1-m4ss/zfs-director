import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runtime} from './php-runtime.mjs';

test('compatibility report returns read-only versions and Unknown when probe fails',async()=>{
 const php=await runtime();
 try{
  const r=await php.run({code:`<?php require '/app/harness.php';
   @mkdir('/etc',0755,true);file_put_contents('/etc/unraid-version',"version=\\"7.3.3\\"\\n");
   file_put_contents('/app/src/release.json',json_encode(['version'=>'2026.12.23.2']));
   expectProcess('zfs',['version'],"zfs-2.4.4-1\\nzfs-kmod-2.4.4-1");
   $ok=zfsmCompatibilityReport();
   expectProcess('zfs',['version'],'pool busy',1);
   $unknown=zfsmCompatibilityReport();
   echo json_encode(['ok'=>$ok,'unknown'=>$unknown],JSON_THROW_ON_ERROR);`});
  assert.equal(r.errors,'',r.text);assert.equal(r.exitCode,0,r.text);
  const out=JSON.parse(r.text);
  assert.equal(out.ok.unraid,'7.3.3');
  assert.equal(out.ok.plugin,'2026.12.23.2');
  assert.equal(out.ok.openzfs,'2.4.4-1');
  assert.equal(out.ok.php,out.ok.php.trim());
  assert.match(out.ok.kernel,/./);
  assert.equal(out.ok.sanoid,'Unknown');
  assert.equal(out.ok.syncoid,'Unknown');
  assert.equal(out.unknown.openzfs,'Unknown');
 }finally{php.exit();}
});
test('diagnostic bundle has bounded sanitized sections and handles empty storage',async()=>{
 const php=await runtime();
 try{
  const r=await php.run({code:`<?php require '/app/harness.php';
   $GLOBALS['plugin_state']='/bundle-jobs';$GLOBALS['plugin_runtime']='/bundle-runtime';$GLOBALS['plugin_audit']='/bundle-audit';
   @mkdir('/etc',0755,true);file_put_contents('/etc/unraid-version',"version=\\"7.3.3\\"\\n");
   expectProcess('zfs',['version'],'zfs-2.4.4-1',0);
   expectProcess('zpool',['list','-H','-o','name'],'',0);
   $bundle=zfsmDiagnosticBundle();
   echo json_encode($bundle,JSON_THROW_ON_ERROR);`});
  assert.equal(r.errors,'',r.text);assert.equal(r.exitCode,0,r.text);
  const out=JSON.parse(r.text);
  assert.equal(out.schema,1);
  assert.equal(out.compatibility.openzfs,'2.4.4-1');
  assert.deepEqual(out.pools,[]);
  assert.equal(typeof out.jobs.counts.active,'number');
  assert.deepEqual(out.jobs.items,[]);
  assert.deepEqual(out.audit.entries,[]);
  assert.equal(JSON.stringify(out).includes('passphrase'),false);
 }finally{php.exit();}
});

test('diagnostic bundle omits raw native text from pool diagnostics',async()=>{
 const php=await runtime();
 try{
  const r=await php.run({code:`<?php require '/app/harness.php';
   $GLOBALS['plugin_state']='/bundle2-jobs';$GLOBALS['plugin_runtime']='/bundle2-runtime';$GLOBALS['plugin_audit']='/bundle2-audit';
   @mkdir('/etc',0755,true);file_put_contents('/etc/unraid-version',"version=\\"7.3.3\\"\\n");
   expectProcess('zfs',['version'],'zfs-2.4.4-1',0);
   expectProcess('zpool',['list','-H','-o','name'],"cache",0);
   expectProcess('zpool',['status','-p','-t','cache'],statusFixture());
   expectProcess('zpool',['list','-v','-p','cache'],infoFixture()."\nRAW-BUNDLE-SECRET-PATH /mnt/private/file");
   $bundle=zfsmDiagnosticBundle();
   echo json_encode($bundle,JSON_THROW_ON_ERROR);`});
  assert.equal(r.errors,'',r.text);assert.equal(r.exitCode,0,r.text);
  const out=JSON.parse(r.text);
  assert.equal(out.pools.length,1);
  const json=JSON.stringify(out);
  assert.equal(json.includes('RAW-BUNDLE-SECRET-PATH'),false);
  assert.equal(json.includes('scrub repaired'),false);
  assert.equal(Object.prototype.hasOwnProperty.call(out.pools[0].status,'text'),false);
  assert.equal(Object.prototype.hasOwnProperty.call(out.pools[0].information,'text'),false);
  assert.equal(out.pools[0].health,'ONLINE');
 }finally{php.exit();}
});
