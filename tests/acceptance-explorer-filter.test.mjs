import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {test} from 'node:test';
import {runtime} from './php-runtime.mjs';
test('file type filtering happens before pagination in the actual helper pure function',()=>{
 const code=`require './src/scripts/zfsm-files.pl'; my @rows=map {{name=>'folder-'.$_,path=>'folder-'.$_,type=>'directory',size=>0,mtime=>1}} 1..205; push @rows,{name=>'notes.txt',path=>'notes.txt',type=>'file',size=>1,mtime=>1}; my $r=filter_page(\\@rows,'','name','asc',0,0,'file'); print JSON::PP->new->encode($r);`;
 const r=JSON.parse(execFileSync('/usr/bin/perl',['-e',code],{encoding:'utf8'}));
 assert.equal(r.total,1);assert.equal(r.entries[0].name,'notes.txt');
});
test('overlong snapshot file filters are rejected before any ZFS lookup or helper call',async()=>{
 const php=await runtime();
 try{
  const r=await php.run({code:`<?php require '/app/harness.php';
   foreach([255,256,1024,1025] as $length){
    $GLOBALS['test_calls']=[];$GLOBALS['test_responses']=[];
    $filter=str_repeat('a',$length);
    try{zfsmExplorerList('cache/data@base','',$filter,'name','asc','0','0');$result='unexpected';}
    catch(InvalidArgumentException $e){$result='invalid';}
    catch(Throwable $e){$result='lookup';}
    $out[$length]=[$result,count($GLOBALS['test_calls']),count($GLOBALS['test_responses'])];
   }
   $filterLengths=[strlen(str_repeat('a',255)),strlen(str_repeat('a',256))];
   echo json_encode(['bounds'=>$filterLengths,'calls'=>$out],JSON_THROW_ON_ERROR);`});
  assert.equal(r.errors,'',r.text);assert.equal(r.exitCode,0,r.text);
  const out=JSON.parse(r.text);
  assert.deepEqual(out.bounds,[255,256]);
  assert.deepEqual(out.calls['255'],['lookup',1,0]);
  for(const length of ['256','1024','1025'])assert.deepEqual(out.calls[length],['invalid',0,0],length);
 }finally{php.exit();}
});
