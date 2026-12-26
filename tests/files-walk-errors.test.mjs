// A selected folder that cannot be read in full is refused, never reported as copied. The real helper runs
// with openat2 replaced; a folder without search permission makes lstat fail with a real EACCES.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {chmodSync,mkdirSync,mkdtempSync,realpathSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {test} from 'node:test';

const identity=path=>{const s=statSync(path,{bigint:true});return {dev:String(s.dev),ino:String(s.ino)};};
function fixture(t){
 const root=realpathSync(mkdtempSync(join(tmpdir(),'zfsm-walk-'))),source=join(root,'source'),dest=join(root,'dest');
 for(const path of ['source/folder/locked','source/folder/open','dest'])mkdirSync(join(root,path),{recursive:true});
 writeFileSync(join(source,'folder/locked/secret'),'x');writeFileSync(join(source,'folder/open/file'),'x');
 t.after(()=>{chmodSync(join(source,'folder/locked'),0o700);rmSync(root,{recursive:true,force:true});});
 return (args,env={})=>{
  const run=spawnSync('perl',['tests/helpers/files-helper.pl'],{input:JSON.stringify({source,source_identity:identity(source),destination:dest,destination_identity:identity(dest),...args}),env:{...process.env,ZFSM_HELPER:resolve('src/scripts/zfsm-files.pl'),...env},encoding:'utf8'});
  const lines=text=>text.trim().split('\n').filter(Boolean);
  return {status:run.status,error:run.status?JSON.parse(lines(run.stderr).at(-1)).error:'',answer:run.status||!run.stdout?null:JSON.parse(lines(run.stdout)[0]),source};
 };
}
const walks={'ZIP estimate':{op:'archive-estimate',selection:['folder']},'direct ZIP':{op:'archive-stream',selection:['folder']},'restore plan':{op:'plan',selection:['folder'],target:'back',mode:'new'}};
const skip=process.getuid?.()===0&&'root ignores the permissions this test uses';

test('an lstat error inside a selected folder refuses the walk and keeps the rest browsable',{skip},t=>{
 const run=fixture(t),source=run({op:'list',path:''}).source;
 chmodSync(join(source,'folder/locked'),0o400);
 for(const [name,args] of Object.entries(walks)){
  const result=run(args);
  assert.equal(result.status,1,name);assert.match(result.error,/^Unable to read folder\/locked\/secret: /,name);
 }
 const list=run({op:'list',path:'folder/locked'});
 assert.equal(list.status,0,list.error);
 assert.deepEqual(list.answer.entries.map(e=>[e.name,e.available]),[['secret',false]]);
 assert.equal(run({op:'list',path:'folder/open'}).answer.entries[0].available,true);
});

test('a folder whose reading fails part way is refused, for browsing too',t=>{
 const run=fixture(t);
 for(const [name,args] of Object.entries({...walks,browsing:{op:'list',path:'folder/open'}})){
  const result=run(args,{ZFSM_READDIR_ERROR:'file'});
  assert.equal(result.status,1,name);assert.match(result.error,/^Unable to read folder\/open: /,name);
 }
 assert.equal(run({op:'archive-estimate',selection:['folder']}).answer.files,2);
});
