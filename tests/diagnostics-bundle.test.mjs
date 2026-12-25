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

test('diagnostic bundle redacts private paths, audit targets, and raw pool CLI output',async()=>{
 const php=await runtime();
 try{
  const r=await php.run({code:`<?php require '/app/harness.php';
   $GLOBALS['plugin_state']='/bundle3-jobs';$GLOBALS['plugin_runtime']='/bundle3-runtime';$GLOBALS['plugin_audit']='/bundle3-audit';
   @mkdir('/etc',0755,true);file_put_contents('/etc/unraid-version',"version=\\"7.3.3\\"\\n");
   @mkdir('/bundle3-audit',0700,true);
   $auditLine=json_encode(['version'=>1,'operation_id'=>str_repeat('a',32),'timestamp'=>'2026-12-25T10:00:00Z','command'=>'movedirectory','phase'=>'outcome','status'=>'succeeded','fields'=>['directory'=>'/mnt/tank/personal/medical_records','newname'=>'/mnt/tank/personal/renamed'],'succeeded'=>['/mnt/tank/personal/medical_records'],'failed'=>[]]);
   file_put_contents('/bundle3-audit/2026-12-25.jsonl',$auditLine."\\n");
   expectProcess('zfs',['version'],'zfs-2.4.4-1',0);
   expectProcess('zpool',['list','-H','-o','name'],"cache",0);
   $statusWithErr=str_replace(['errors: No known data errors','disk1 ONLINE 0 0 0 '],["errors: Permanent errors have been detected in the following files:\\n        /mnt/cache/private/secret.doc","disk1 FAULTED 0 0 0 was /mnt/private/Client Files/vdev 1.img"],statusFixture());
   expectProcess('zpool',['status','-p','-t','cache'],$statusWithErr);
   $infoWithAlt=str_replace("ONLINE -","ONLINE /mnt/My Secret Root",infoFixture());
   expectProcess('zpool',['list','-v','-p','cache'],$infoWithAlt);
   $bundle=zfsmDiagnosticBundle();
   echo json_encode($bundle,JSON_THROW_ON_ERROR);`});
  assert.equal(r.errors,'',r.text);assert.equal(r.exitCode,0,r.text);
  const out=JSON.parse(r.text);
  const json=JSON.stringify(out);
  assert.equal(json.includes('/mnt/cache/private/secret.doc'),false,json);
  assert.equal(json.includes('/mnt/tank/personal/medical_records'),false,json);
  assert.equal(json.includes('Client Files'),false,json);
  assert.equal(json.includes('Secret Root'),false,json);
  assert.equal(out.pools[0].status.errors,'Permanent data errors reported (paths redacted)');
  assert.ok(out.pools[0].reasons.includes('Permanent data errors reported (paths redacted)'));
  assert.ok(out.pools[0].reasons.some(reason=>reason.includes('disk1 is FAULTED')));
  assert.equal(out.pools[0].capacity.status,'known');
  assert.equal(out.audit.entries.length,1);
  assert.equal(out.audit.entries[0].command,'movedirectory');
  assert.equal(out.audit.entries[0].succeeded_count,1);
  assert.equal(Object.prototype.hasOwnProperty.call(out.audit.entries[0],'fields'),false);
 }finally{php.exit();}
});
