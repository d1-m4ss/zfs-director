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
   $running=['pool'=>'cache','scan'=>['state'=>'running','kind'=>'scrub','text'=>'scrub in progress since Sun Dec 20 01:00:00 2026','percent'=>16.91,'errors'=>null,'repaired'=>null]];
   zfsmRecordScanHistory($dir,$running,1001);
   zfsmRecordScanHistory($dir,$running,1002);
   $finished=['pool'=>'cache','scan'=>['state'=>'finished','kind'=>'scrub','text'=>'scrub repaired 0B in 00:10:00 with 0 errors on Sun Dec 20 01:10:00 2026','percent'=>100,'errors'=>0,'repaired'=>'0B']];
   zfsmRecordScanHistory($dir,$finished,1060);
   $history=zfsmReadScanHistory($dir,'cache');
   file_put_contents(zfsmScanHistoryFile($dir,'cache'),'{"version":1,"pool":"cache","entries":"bad"}');
   $corrupt=zfsmReadScanHistory($dir,'cache');
   echo json_encode(['afterIdle'=>$afterIdle,'fileExists'=>$fileExists,'history'=>$history,'corrupt'=>$corrupt],JSON_THROW_ON_ERROR);`});
  assert.equal(r.errors,'',r.text);assert.equal(r.exitCode,0,r.text);
  const out=JSON.parse(r.text);
  assert.deepEqual(out.afterIdle,{status:'known',entries:[]});
  assert.equal(out.fileExists,false);
  assert.equal(out.history.status,'known');
  assert.deepEqual(out.history.entries.map(e=>[e.state,e.kind,e.observed_at]),[
   ['finished','scrub','1970-01-01T00:17:40+00:00'],
   ['running','scrub','1970-01-01T00:16:41+00:00']
  ]);
  assert.equal(out.history.entries[0].errors,0);
  assert.equal(out.history.entries[0].repaired,'0B');
  assert.equal(out.corrupt.status,'unknown');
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
