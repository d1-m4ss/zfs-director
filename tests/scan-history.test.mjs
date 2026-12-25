import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {runtime} from './php-runtime.mjs';

test('observed scan history records only changed non-idle native states and bounds entries',async()=>{
 const php=await runtime();
 try{
  const r=await php.run({code:`<?php require '/app/harness.php';
   $dir='/scan-monitor';
   $idle=['pool'=>'cache','scan'=>['state'=>'idle','kind'=>null,'text'=>'none requested','percent'=>null,'errors'=>null,'repaired'=>null]];
   zfsmRecordScanHistory($dir,$idle,1000);
   $afterIdle=zfsmReadScanHistory($dir,'cache');
   $fileExists=is_file(zfsmScanHistoryFile($dir,'cache'));
   $running1=['pool'=>'cache','scan'=>['state'=>'running','kind'=>'scrub','text'=>"scrub in progress since Sun Dec 20 01:00:00 2026\\n10G / 100G scanned at 200M/s, 10G / 100G issued at 200M/s\\n0B repaired, 10.00% done, 00:07:30 to go",'percent'=>10.0,'errors'=>null,'repaired'=>null]];
   $running2=['pool'=>'cache','scan'=>['state'=>'running','kind'=>'scrub','text'=>"scrub in progress since Sun Dec 20 01:00:00 2026\\n45G / 100G scanned at 250M/s, 45G / 100G issued at 250M/s\\n0B repaired, 45.00% done, 00:03:40 to go",'percent'=>45.0,'errors'=>null,'repaired'=>null]];
   $paused=['pool'=>'cache','scan'=>['state'=>'paused','kind'=>'scrub','text'=>"scrub paused since Sun Dec 20 01:05:00 2026\\n45G / 100G scanned, 45.00% done",'percent'=>45.0,'errors'=>null,'repaired'=>null]];
   zfsmRecordScanHistory($dir,$running1,1001);
   $file=zfsmScanHistoryFile($dir,'cache');$beforeIno=stat($file)['ino'];
   zfsmRecordScanHistory($dir,$running2,1061);
   $sameFileAfterProgress=stat($file)['ino']===$beforeIno;
   zfsmRecordScanHistory($dir,$paused,1121);
   $finished=['pool'=>'cache','scan'=>['state'=>'finished','kind'=>'scrub','text'=>'scrub repaired 0B in 00:10:00 with 0 errors on Sun Dec 20 01:10:00 2026','percent'=>100,'errors'=>0,'repaired'=>'0B']];
   zfsmRecordScanHistory($dir,$finished,1600);
   $history=zfsmReadScanHistory($dir,'cache');
   // A corrupt entry inside an otherwise valid wrapper must rotate to .corrupt-* on next record.
   file_put_contents($file,json_encode(['version'=>1,'pool'=>'cache','fingerprint'=>'old','entries'=>[['state'=>'bogus']]]));
   $corruptBefore=zfsmReadScanHistory($dir,'cache');
   zfsmRecordScanHistory($dir,$finished,1700);
   $recovered=zfsmReadScanHistory($dir,'cache');
   $corruptBackups=glob($file.'.corrupt-*')?:[];
   // Corrupt percent "1e309" (would cast to INF) or missing keys must return unknown, never throw JsonException.
   file_put_contents($file,json_encode(['version'=>1,'pool'=>'cache','fingerprint'=>'inf','entries'=>[['state'=>'running','kind'=>'scrub','observed_at'=>'2026-12-20T01:00:00Z','errors'=>null,'repaired'=>null,'percent'=>'1e309','text'=>'scrub in progress']]]));
   $infReject=zfsmReadScanHistory($dir,'cache');
   file_put_contents($file,json_encode(['version'=>1,'pool'=>'cache','fingerprint'=>'missing','entries'=>[['state'=>'running','kind'=>'scrub','observed_at'=>'2026-12-20T01:00:00Z','errors'=>null,'text'=>'missing keys']]]));
   $missingKeysReject=zfsmReadScanHistory($dir,'cache');
   set_error_handler(function($s,$m,$f,$l){if(!(error_reporting()&$s))return false;throw new ErrorException($m,0,$s,$f,$l);});
   file_put_contents($file,json_encode(['version'=>1,'pool'=>'cache','fingerprint'=>'nokind','entries'=>[['state'=>'running','observed_at'=>'2026-12-20T01:00:00Z','errors'=>null,'repaired'=>null,'percent'=>null,'text'=>'missing kind']]]));
   $missingKindReject=zfsmReadScanHistory($dir,'cache');
   restore_error_handler();
   // Paused scrub followed by active resilver must fingerprint the resilver (matching zfsmParsePoolScan).
   $resilverDir='/scan-resilver';
   $resilver1=['pool'=>'tank','scan'=>['state'=>'resilvering','kind'=>'resilver','text'=>"scrub paused since Sun Dec 20 01:00:00 2026\\nresilver in progress since Sun Dec 20 02:00:00 2026\\n10G / 100G scanned, 10% done",'percent'=>10.0,'errors'=>null,'repaired'=>null]];
   $resilver2=['pool'=>'tank','scan'=>['state'=>'resilvering','kind'=>'resilver','text'=>"scrub paused since Sun Dec 20 01:00:00 2026\\nresilver in progress since Sun Dec 20 04:00:00 2026\\n5G / 100G scanned, 5% done",'percent'=>5.0,'errors'=>null,'repaired'=>null]];
   zfsmRecordScanHistory($resilverDir,$resilver1,2000);
   zfsmRecordScanHistory($resilverDir,$resilver2,2500);
   $resilverHistory=zfsmReadScanHistory($resilverDir,'tank');
   // Multi-byte UTF-8 text >400 bytes truncates cleanly without breaking JSON encoding.
   $utf8=['pool'=>'tank','scan'=>['state'=>'finished','kind'=>'scrub','text'=>str_repeat('Ж',250),'percent'=>100,'errors'=>0,'repaired'=>'0B']];
   zfsmRecordScanHistory($resilverDir,$utf8,2600);
   $utf8History=zfsmReadScanHistory($resilverDir,'tank');
   // Dangling symlink must read as unknown and refuse writes.
   @mkdir('/scan-link',0700,true);symlink('/nonexistent/target','/scan-link/scan-history-linkpool.json');
   $danglingRead=zfsmReadScanHistory('/scan-link','linkpool');
   $danglingThrew=false;try{zfsmRecordScanHistory('/scan-link',['pool'=>'linkpool','scan'=>['state'=>'finished','kind'=>'scrub','text'=>'done','percent'=>100,'errors'=>0,'repaired'=>'0B']],2700);}catch(RuntimeException $e){$danglingThrew=true;}
   echo json_encode(['afterIdle'=>$afterIdle,'fileExists'=>$fileExists,'sameFileAfterProgress'=>$sameFileAfterProgress,'history'=>$history,'corruptBefore'=>$corruptBefore,'recovered'=>$recovered,'corruptBackupCount'=>count($corruptBackups),'infReject'=>$infReject,'missingKeysReject'=>$missingKeysReject,'missingKindReject'=>$missingKindReject,'resilverCount'=>count($resilverHistory['entries']??[]),'utf8Status'=>$utf8History['status'],'danglingRead'=>$danglingRead,'danglingThrew'=>$danglingThrew],JSON_THROW_ON_ERROR);`});
  assert.equal(r.errors,'',r.text);assert.equal(r.exitCode,0,r.text);
  const out=JSON.parse(r.text);
  assert.deepEqual(out.afterIdle,{status:'known',entries:[]});
  assert.equal(out.fileExists,false);
  assert.equal(out.sameFileAfterProgress,true,'ongoing scrub progress poll must not rewrite scan-history file');
  assert.equal(out.history.status,'known');
  assert.deepEqual(out.history.entries.map(e=>[e.state,e.kind,e.observed_at]),[
   ['finished','scrub','1970-01-01T00:26:40+00:00'],
   ['paused','scrub','1970-01-01T00:18:41+00:00'],
   ['running','scrub','1970-01-01T00:16:41+00:00']
  ]);
  assert.equal(out.history.entries[0].errors,0);
  assert.equal(out.history.entries[0].repaired,'0B');
  assert.equal(out.corruptBefore.status,'unknown');
  assert.equal(out.recovered.status,'known');
  assert.equal(out.recovered.entries.length,1);
  assert.equal(out.corruptBackupCount,1);
  assert.equal(out.infReject.status,'unknown');
  assert.equal(out.missingKeysReject.status,'unknown');
  assert.equal(out.missingKindReject.status,'unknown');
  assert.equal(out.resilverCount,2,'distinct resilver timestamps beneath a paused scrub must record separately');
  assert.equal(out.utf8Status,'known');
  assert.equal(out.danglingRead.status,'unknown');
  assert.equal(out.danglingThrew,true);
 }finally{php.exit();}
});

test('pool view renders observed scan history as text and distinguishes unreadable history',()=>{
 const dom=new JSDOM('<main></main>',{runScripts:'outside-only'}),w=dom.window,root=w.document.querySelector('main');w.zfsmFormatDateTime=x=>String(x);w.eval(readFileSync('src/frontend/ZFSMPoolView.js','utf8'));
 const base={pool:'cache',health:'ONLINE',severity:'ok',reasons:[],status:{rows:[]},information:{rows:[]},maintenance_history:{status:'known',entries:[]}};
 try{
  w.zfsmRenderPoolDiagnostics(root,{...base,scan_history:{status:'known',entries:[{observed_at:'2026-12-20T01:00:00Z',state:'finished',kind:'scrub',errors:0,repaired:'0B',percent:100,text:'<img src=x> scrub repaired'}]}},'status');
  assert.match(root.textContent,/Observed scan history/);assert.match(root.textContent,/finished \(scrub\)/);assert.match(root.textContent,/0 errors/);assert.match(root.textContent,/<img src=x>/);assert.equal(root.querySelector('img'),null);
  w.zfsmRenderPoolDiagnostics(root,{...base,scan_history:{status:'unknown',entries:null}},'status');
  assert.match(root.textContent,/Observed scan history Unknown\./);
 }finally{w.close();}
});
