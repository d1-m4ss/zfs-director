import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runtime} from './php-runtime.mjs';

test('restore plan validation accepts only internal relative symbolic links and rejects malformed plans',async()=>{
 const php=await runtime();try{
  const r=await php.run({code:`<?php require '/app/harness.php';
 function refusal($fn,$pattern){try{$fn();}catch(Throwable $e){if(!preg_match($pattern,$e->getMessage()))throw $e;return;}throw new RuntimeException('Expected refusal');}
 check('safe link targets stay inside the snapshot root',function(){
  same(true,zfsmValidateLinkTargetPath('folder/link','../notes.txt'));
  same(true,zfsmValidateLinkTargetPath('folder/link','sub/../notes.txt'));
  same(true,zfsmValidateLinkTargetPath('a/link','b'));
  same(true,zfsmValidateLinkTargetPath('a/link','..'));
  same(false,zfsmValidateLinkTargetPath('link','/etc/passwd'));
  same(false,zfsmValidateLinkTargetPath('link','../outside'));
  same(false,zfsmValidateLinkTargetPath('folder/link','../../outside'));
  same(false,zfsmValidateLinkTargetPath('folder/link','sub/../../../outside'));
  same(false,zfsmValidateLinkTargetPath('folder/link','.zfs/snapshot/base'));
  same(false,zfsmValidateLinkTargetPath('folder/link','..\\\\outside'));
  same(false,zfsmValidateLinkTargetPath('folder/link','C:/outside'));
  same(false,zfsmValidateLinkTargetPath('folder/link','C:outside'));
  same(false,zfsmValidateLinkTargetPath('folder/link','.. '));
  same(false,zfsmValidateLinkTargetPath('folder/link','trail.'));
  same(false,zfsmValidateLinkTargetPath('folder/link','CON'));
  same(false,zfsmValidateLinkTargetPath('folder/link','folder:stream'));
  same(false,zfsmValidateLinkTargetPath('folder/link','bad<name'));
  same(false,zfsmValidateLinkTargetPath('folder/link','.zfsm-restore-job/data'));
  same(false,zfsmValidateLinkTargetPath('link',''));
  same(false,zfsmValidateLinkTargetPath('link',str_repeat('x',4097)));
  same(false,zfsmValidateLinkTargetPath('link',"bad\\xff"));
 });
 check('valid plan with a safe symlink is accepted',function(){
  $plan=['selection'=>['folder/link'],'target'=>'restored','mode'=>'new','bytes'=>0,'files'=>0,'links'=>[['path'=>'folder/link','target'=>'../notes.txt']],'conflicts'=>[],'entries'=>[['path'=>'folder','type'=>'directory'],['path'=>'folder/link','type'=>'symlink','link_target'=>'../notes.txt']]];
  same($plan,zfsmValidateRestorePlan($plan));
  $plain=['selection'=>['notes.txt'],'target'=>'','mode'=>'overwrite','bytes'=>4,'files'=>1,'links'=>[],'conflicts'=>['notes.txt'],'entries'=>[['path'=>'notes.txt','type'=>'file']]];
  same($plain,zfsmValidateRestorePlan($plain));
 });
 check('malformed symlink plans and escapes are refused',function(){
  $base=['selection'=>['folder/link'],'target'=>'restored','mode'=>'new','bytes'=>0,'files'=>0,'links'=>[['path'=>'folder/link','target'=>'../notes.txt']],'conflicts'=>[],'entries'=>[['path'=>'folder','type'=>'directory'],['path'=>'folder/link','type'=>'symlink','link_target'=>'../notes.txt']]];
  $cases=[];
  $cases['missing links']=array_diff_key($base,['links'=>1]);
  $bad=$base;$bad['links'][0]['target']='/etc';$cases['absolute']=$bad;
  $bad=$base;$bad['links'][0]['target']='../../outside';$bad['entries'][1]['link_target']='../../outside';$cases['escape']=$bad;
  $bad=$base;$bad['entries'][1]['link_target']='other';$cases['mismatch']=$bad;
  $bad=$base;$bad['entries'][1]['type']='special';$cases['special type']=$bad;
  $bad=$base;unset($bad['entries'][1]['link_target']);$cases['missing entry target']=$bad;
  $bad=$base;$bad['entries'][]=['path'=>'folder/link','type'=>'symlink','link_target'=>'../notes.txt'];$cases['duplicate path']=$bad;
  $bad=$base;$bad['links'][]=['path'=>'missing','target'=>'x'];$cases['unlisted symlink']=$bad;
  $bad=$base;$bad['links'][0]['target']=42;$cases['non-string target']=$bad;
  $bad=$base;$bad['entries'][0]['type']='file';$bad['entries'][0]['link_target']='x';$cases['file with link target']=$bad;
  $bad=$base;$bad['selection']=['../outside'];$cases['bad selection']=$bad;
  $bad=$base;$bad['conflicts']=['../outside'];$cases['bad conflict']=$bad;
  $accepted=[];foreach($cases as $name=>$plan){try{zfsmValidateRestorePlan($plan);$accepted[]=$name;}catch(Throwable $e){if(!preg_match('/restore plan|symbolic link|Invalid relative path/i',$e->getMessage()))throw $e;}}if($accepted)throw new RuntimeException('accepted: '.implode(', ',$accepted));
 });
 finishTests();
 `});assert.equal(r.errors,'',r.text);assert.equal(r.exitCode,0,r.text);console.log(r.text);
 }finally{php.exit();}
});
