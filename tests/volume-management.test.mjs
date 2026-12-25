import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {runtime} from './php-runtime.mjs';

async function withPhp(fn){const php=await runtime();try{return await fn(php);}finally{php.exit();}}

test('volume create validation builds native -V arguments and verifies geometry readback', async () => {
    await withPhp(async php => {
        const r = await php.run({code: `<?php
require '/app/harness.php';
$out=[];
$clean=cleanZFSCreateDatasetParams(['type'=>'volume','zpool'=>'cache','name'=>'vol','volsize'=>'10G','volblocksize'=>'16K','sparse'=>'1','compression'=>'lz4','primarycache'=>'metadata']);
$out['clean']=$clean;
$encrypted=cleanZFSCreateDatasetParams(['type'=>'volume','volsize'=>'1G','encryption'=>'new-root','passphrase'=>'secretsecret']);
$out['encrypted']=$encrypted;
$rejected=0;
foreach([
 ['type'=>'volume'],
 ['type'=>'filesystem','volsize'=>'10G'],
 ['type'=>'volume','volsize'=>'1G','mountpoint'=>'/mnt/cache/vol'],
 ['type'=>'volume','volsize'=>'0'],
 ['type'=>'volume','volsize'=>'10G;id'],
 ['type'=>'volume','volsize'=>'1K','volblocksize'=>'16K'],
 ['type'=>'volume','volsize'=>'20000','volblocksize'=>'16K'],
 ['type'=>'volume','volsize'=>'1G','volblocksize'=>'3000'],
 ['type'=>'volume','volsize'=>'1G','sparse'=>'maybe'],
 ['type'=>'bad','volsize'=>'1G'],
 ['type'=>'volume','volsize'=>'1G','volblocksize'=>[]]
] as $bad){try{cleanZFSCreateDatasetParams($bad);}catch(InvalidArgumentException $error){$rejected++;}}
$out['rejected']=$rejected;
expectProcess('zfs',['create','-p','-V','10737418240','-b','16384','-s','-o','compression=lz4','-o','primarycache=metadata','cache/vol'],'');
expectProcess('zfs',['get','-H','-p','-o','property,value','type,volsize,volblocksize,guid','cache/vol'],"type\\tvolume\\nvolsize\\t10737418240\\nvolblocksize\\t16384\\nguid\\t555");
$out['created']=createDataset('cache/vol',$clean);
$clean=cleanZFSCreateDatasetParams(['type'=>'volume','zpool'=>'cache','name'=>'bad','volsize'=>'1G']);
expectProcess('zfs',['create','-p','-V','1073741824','cache/bad'],'');
expectProcess('zfs',['get','-H','-p','-o','property,value','type,volsize,volblocksize,guid','cache/bad'],"type\\tvolume\\nvolsize\\t1\\nvolblocksize\\t16384\\nguid\\t556");
$out['mismatch']=createDataset('cache/bad',$clean);
$extra=0;
foreach([
 ['type\\tfilesystem\\nvolsize\\t1073741824\\nvolblocksize\\t16384\\nguid\\t557',0],
 ['type\\tvolume\\nvolsize\\t1073741824\\nvolblocksize\\t16384\\nguid\\tbad',0],
 ['type\\tvolume\\nvolsize\\t1073741824\\nvolblocksize\\t8192\\nguid\\t558',0],
 ['',1]
] as $i=>$case){
 $clean=cleanZFSCreateDatasetParams(['type'=>'volume','volsize'=>'1G','volblocksize'=>'16K']);
 expectProcess('zfs',['create','-p','-V','1073741824','-b','16384','cache/case'.$i],'');
 expectProcess('zfs',['get','-H','-p','-o','property,value','type,volsize,volblocksize,guid','cache/case'.$i],$case[0],$case[1]);
 $a=createDataset('cache/case'.$i,$clean);if(!empty($a['failed']))$extra++;
}
$out['readback_rejections']=$extra;
echo json_encode($out,JSON_THROW_ON_ERROR);
`});
        assert.equal(r.errors, '', r.text);
        assert.equal(r.exitCode, 0, r.text);
        const out = JSON.parse(r.text);
        assert.deepEqual(out.clean, {volsize: '10737418240', volblocksize: '16384', sparse: '1', compression: 'lz4', primarycache: 'metadata'});
        assert.equal(out.encrypted.encryption, 'on');
        assert.equal(out.encrypted.keyformat, 'passphrase');
        assert.equal(out.encrypted.keylocation, 'prompt');
        assert.equal(out.encrypted.passphrase, 'secretsecret');
        assert.equal(out.rejected, 11);
        assert.equal(Object.keys(out.created.failed).length, 0);
        assert.match(out.created.succeeded['cache/vol'], /Volume created; native size and identity verified/);
        assert.deepEqual(Object.keys(out.mismatch.succeeded), []);
        assert.match(out.mismatch.failed['cache/bad'], /geometry could not be verified/);
        assert.equal(out.readback_rejections, 4);
    });
});

test('volume resize preview checks geometry block size and consumers, and commit consumes the preview', async () => {
    await withPhp(async php => {
        const r = await php.run({code: `<?php
require '/app/harness.php';
$GLOBALS['plugin_runtime']='/test-volume-runtime';
$GLOBALS['zfsm_inventory_deadline']=microtime(true)+30;
function volumeExpect($volsize='10737418240') {
    expectProcess('zfs',['list','-H','-p','-o','name,type,guid','-t','filesystem,volume,snapshot','cache/vol'],"cache/vol\\tvolume\\t90");
    expectProcess('zfs',['get','-H','-p','-o','property,value,source','volsize,volblocksize','cache/vol'],"volsize\\t".$volsize."\\tlocal\\nvolblocksize\\t16384\\tlocal");
}
volumeExpect();
$grow=zfsmVolumeSizeScope('cache/vol','20G');
$x=[];$threw='';try{volumeExpect();zfsmVolumeSizeScope('cache/vol','10737418241');}catch(InvalidArgumentException $e){$threw=$e->getMessage();}
volumeExpect();
$shrinkUnknown=zfsmVolumeSizeScope('cache/vol','5G');
$knownIo=zfsmUsageIO([
 'deadline'=>microtime(true)+10,
 'tool'=>fn($name)=>$name==='zfs'?'/usr/sbin/zfs':($name==='virsh'?'/usr/bin/virsh':null),
 'process'=>function($tool,$args){
  if(str_ends_with($tool,'zfs'))return ['code'=>0,'output'=>"cache/vol\\t90\\tvolume"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','list','--all','--name'])return ['code'=>0,'output'=>''];
  return ['code'=>1,'output'=>'unexpected'];
 },
 'mounts'=>fn()=>[],
 'realpath'=>fn($path)=>'/dev/zd0',
]);
volumeExpect();
$shrinkOk=zfsmVolumeSizeScope('cache/vol','5G',$knownIo);
$vmIo=zfsmUsageIO([
 'deadline'=>microtime(true)+10,
 'tool'=>fn($name)=>$name==='zfs'?'/usr/sbin/zfs':($name==='virsh'?'/usr/bin/virsh':null),
 'process'=>function($tool,$args){
  if(str_ends_with($tool,'zfs'))return ['code'=>0,'output'=>"cache/vol\\t90\\tvolume"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','list','--all','--name'])return ['code'=>0,'output'=>"vm1\\n"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','dumpxml','vm1'])return ['code'=>0,'output'=>'<domain><devices><disk type="file"><source dev="/dev/zvol/cache/vol"/></disk></devices></domain>'];
  return ['code'=>1,'output'=>'unexpected'];
 },
 'mounts'=>fn()=>[],
 'realpath'=>fn($path)=>'/dev/zd0',
 'stat'=>fn($path)=>['mode'=>0060000,'rdev'=>1,'ino'=>2,'dev'=>3],
]);
volumeExpect();
$vmBlocked=zfsmVolumeSizeScope('cache/vol','20G',$vmIo);
// Confirmed VM consumer must still block grow even when another block disk leaves VM status unknown.
$vmMixedIo=zfsmUsageIO([
 'deadline'=>microtime(true)+10,
 'tool'=>fn($name)=>$name==='zfs'?'/usr/sbin/zfs':($name==='virsh'?'/usr/bin/virsh':null),
 'process'=>function($tool,$args){
  if(str_ends_with($tool,'zfs'))return ['code'=>0,'output'=>"cache/vol\\t90\\tvolume"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','list','--all','--name'])return ['code'=>0,'output'=>"vm1\\n"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','dumpxml','vm1'])return ['code'=>0,'output'=>'<domain><devices><disk type="block"><source dev="/dev/zvol/cache/vol"/></disk><disk type="block"><source dev="/dev/zd9"/></disk></devices></domain>'];
  return ['code'=>1,'output'=>'unexpected'];
 },
 'mounts'=>fn()=>[],
 'realpath'=>fn($path)=>match($path){'/dev/zvol/cache/vol'=>'/dev/zd0','/dev/zd9'=>'/dev/zd9',default=>false},
 'stat'=>fn($path)=>['mode'=>0060000,'rdev'=>1,'ino'=>2,'dev'=>3],
]);
volumeExpect();
$vmMixedBlocked=zfsmVolumeSizeScope('cache/vol','20G',$vmMixedIo);
// VM attaching a partition of the Zvol must be blocked.
$vmPartIo=zfsmUsageIO([
 'deadline'=>microtime(true)+10,
 'tool'=>fn($name)=>$name==='zfs'?'/usr/sbin/zfs':($name==='virsh'?'/usr/bin/virsh':null),
 'process'=>function($tool,$args){
  if(str_ends_with($tool,'zfs'))return ['code'=>0,'output'=>"cache/vol\\t90\\tvolume"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','list','--all','--name'])return ['code'=>0,'output'=>"vm-part\\n"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','dumpxml','vm-part'])return ['code'=>0,'output'=>'<domain><devices><disk type="block"><source dev="/dev/zvol/cache/vol-part1"/></disk></devices></domain>'];
  return ['code'=>1,'output'=>'unexpected'];
 },
 'mounts'=>fn()=>[],
 'realpath'=>fn($path)=>match($path){'/dev/zvol/cache/vol'=>'/dev/zd0','/dev/zvol/cache/vol-part1'=>'/dev/zd0p1',default=>false},
 'stat'=>fn($path)=>['mode'=>0060000,'rdev'=>1,'ino'=>2,'dev'=>3],
]);
volumeExpect();
$vmPartBlocked=zfsmVolumeSizeScope('cache/vol','20G',$vmPartIo);
// Unrelated file-backed VM (.img/.iso) must not make an unused Zvol unshrinkable.
$vmFileOnlyIo=zfsmUsageIO([
 'deadline'=>microtime(true)+10,
 'tool'=>fn($name)=>$name==='zfs'?'/usr/sbin/zfs':($name==='virsh'?'/usr/bin/virsh':null),
 'process'=>function($tool,$args){
  if(str_ends_with($tool,'zfs'))return ['code'=>0,'output'=>"cache/vol\\t90\\tvolume"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','list','--all','--name'])return ['code'=>0,'output'=>"ubuntu\\n"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','dumpxml','ubuntu'])return ['code'=>0,'output'=>'<domain><devices><disk type="file"><source file="/mnt/cache/domains/ubuntu/vdisk1.img"/></disk></devices></domain>'];
  return ['code'=>1,'output'=>'unexpected'];
 },
 'mounts'=>fn()=>[],
 'realpath'=>fn($path)=>match($path){'/dev/zvol/cache/vol'=>'/dev/zd0','/mnt/cache/domains/ubuntu/vdisk1.img'=>'/mnt/cache/domains/ubuntu/vdisk1.img',default=>false},
 'stat'=>fn($path)=>str_starts_with($path,'/dev/')?['mode'=>0060000,'rdev'=>1,'ino'=>2,'dev'=>3]:['mode'=>0100644,'rdev'=>0,'ino'=>9,'dev'=>4],
]);
volumeExpect();
$shrinkWithFileVm=zfsmVolumeSizeScope('cache/vol','5G',$vmFileOnlyIo);
// Symlink outside /dev/ pointing to the Zvol must still block grow as a confirmed VM consumer.
$vmSymlinkIo=zfsmUsageIO([
 'deadline'=>microtime(true)+10,
 'tool'=>fn($name)=>$name==='zfs'?'/usr/sbin/zfs':($name==='virsh'?'/usr/bin/virsh':null),
 'process'=>function($tool,$args){
  if(str_ends_with($tool,'zfs'))return ['code'=>0,'output'=>"cache/vol\\t90\\tvolume"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','list','--all','--name'])return ['code'=>0,'output'=>"vm-link\\n"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','dumpxml','vm-link'])return ['code'=>0,'output'=>'<domain><devices><disk type="file"><source file="/mnt/cache/zvol-alias"/></disk></devices></domain>'];
  return ['code'=>1,'output'=>'unexpected'];
 },
 'mounts'=>fn()=>[],
 'realpath'=>fn($path)=>match($path){'/dev/zvol/cache/vol'=>'/dev/zd0','/mnt/cache/zvol-alias'=>'/dev/zd0',default=>false},
 'stat'=>fn($path)=>['mode'=>0060000,'rdev'=>1,'ino'=>2,'dev'=>3],
]);
volumeExpect();
$vmSymlinkBlocked=zfsmVolumeSizeScope('cache/vol','20G',$vmSymlinkIo);
volumeExpect();
$scope=zfsmVolumeSizeScope('cache/vol','20G');
$preview=zfsmOperationPreview($scope,'secret');
volumeExpect();
expectProcess('zfs',['set','volsize=21474836480','cache/vol'],'');
volumeExpect('21474836480');
$commit=zfsmCommitVolumeSize(['zdataset'=>'cache/vol','value'=>'20G','preview_id'=>$preview['preview_id'],'token'=>$preview['token']],'secret');
$mountIo=zfsmUsageIO([
 'deadline'=>microtime(true)+10,
 'tool'=>fn($name)=>$name==='zfs'?'/usr/sbin/zfs':($name==='virsh'?'/usr/bin/virsh':null),
 'process'=>function($tool,$args){
  if(str_ends_with($tool,'zfs'))return ['code'=>0,'output'=>"cache/vol\t90\tvolume"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','list','--all','--name'])return ['code'=>0,'output'=>''];
  return ['code'=>1,'output'=>'unexpected'];
 },
 'mounts'=>fn()=>[['source'=>'/dev/zd0p1','path'=>'/mnt/vol-part','fs'=>'ext4']],
 'realpath'=>fn($path)=>'/dev/zd0',
]);
volumeExpect();
$mountBlocked=zfsmVolumeSizeScope('cache/vol','20G',$mountIo);
$symlinkMountIo=zfsmUsageIO([
 'deadline'=>microtime(true)+10,
 'tool'=>fn($name)=>$name==='zfs'?'/usr/sbin/zfs':($name==='virsh'?'/usr/bin/virsh':null),
 'process'=>function($tool,$args){
  if(str_ends_with($tool,'zfs'))return ['code'=>0,'output'=>"cache/vol\t90\tvolume"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','list','--all','--name'])return ['code'=>0,'output'=>''];
  return ['code'=>1,'output'=>'unexpected'];
 },
 'mounts'=>fn()=>[['source'=>'/dev/disk/by-uuid/vol-part-uuid','path'=>'/mnt/vol-uuid','fs'=>'ext4'],['source'=>'/dev/disk/by-uuid/other-uuid','path'=>'/mnt/other','fs'=>'ext4']],
 'realpath'=>fn($path)=>match($path){'/dev/zvol/cache/vol'=>'/dev/zd0','/dev/disk/by-uuid/vol-part-uuid'=>'/dev/zd0p1','/dev/disk/by-uuid/other-uuid'=>'/dev/sda1',default=>false},
]);
volumeExpect();
$symlinkMountBlocked=zfsmVolumeSizeScope('cache/vol','20G',$symlinkMountIo);
$zvolPartMountIo=zfsmUsageIO([
 'deadline'=>microtime(true)+10,
 'tool'=>fn($name)=>$name==='zfs'?'/usr/sbin/zfs':($name==='virsh'?'/usr/bin/virsh':null),
 'process'=>function($tool,$args){
  if(str_ends_with($tool,'zfs'))return ['code'=>0,'output'=>"cache/vol\t90\tvolume"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','list','--all','--name'])return ['code'=>0,'output'=>''];
  return ['code'=>1,'output'=>'unexpected'];
 },
 'mounts'=>fn()=>[['source'=>'/dev/zvol/cache/vol-part1','path'=>'/mnt/vol-part1','fs'=>'ext4']],
 'realpath'=>fn($path)=>$path==='/dev/zvol/cache/vol'?'/dev/zd0':false,
]);
volumeExpect();
$zvolPartBlocked=zfsmVolumeSizeScope('cache/vol','20G',$zvolPartMountIo);
// /dev/block/* symlink resolves to /dev/zd0; unrelated vol-party must not false-match; DM holders and active swap block resize.
$devBlockAndPrefixIo=zfsmUsageIO([
 'deadline'=>microtime(true)+10,
 'tool'=>fn($name)=>$name==='zfs'?'/usr/sbin/zfs':($name==='virsh'?'/usr/bin/virsh':null),
 'process'=>function($tool,$args){
  if(str_ends_with($tool,'zfs'))return ['code'=>0,'output'=>"cache/vol\\t90\\tvolume"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','list','--all','--name'])return ['code'=>0,'output'=>''];
  return ['code'=>1,'output'=>'unexpected'];
 },
 'mounts'=>fn()=>[['source'=>'/dev/block/230:0','path'=>'/mnt/block-alias','fs'=>'ext4'],['source'=>'/dev/zvol/cache/vol-party','path'=>'/mnt/party','fs'=>'ext4']],
 'realpath'=>fn($path)=>match($path){'/dev/zvol/cache/vol'=>'/dev/zd0','/dev/block/230:0'=>'/dev/zd0','/dev/zvol/cache/vol-party'=>'/dev/zd1',default=>false},
 'holders'=>fn($zd)=>['dm-0'],
 'swaps'=>fn()=>['/dev/zd0p2'],
]);
volumeExpect();
$devBlockAndHolders=zfsmVolumeSizeScope('cache/vol','20G',$devBlockAndPrefixIo);
$prefixOnlyIo=zfsmUsageIO([
 'deadline'=>microtime(true)+10,
 'tool'=>fn($name)=>$name==='zfs'?'/usr/sbin/zfs':($name==='virsh'?'/usr/bin/virsh':null),
 'process'=>function($tool,$args){
  if(str_ends_with($tool,'zfs'))return ['code'=>0,'output'=>"cache/vol\\t90\\tvolume"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','list','--all','--name'])return ['code'=>0,'output'=>''];
  return ['code'=>1,'output'=>'unexpected'];
 },
 'mounts'=>fn()=>[['source'=>'/dev/zvol/cache/vol-party','path'=>'/mnt/party','fs'=>'ext4']],
 'realpath'=>fn($path)=>match($path){'/dev/zvol/cache/vol'=>'/dev/zd0','/dev/zvol/cache/vol-party'=>'/dev/zd1',default=>false},
 'holders'=>fn($zd)=>[],
 'swaps'=>fn()=>[],
]);
volumeExpect();
$prefixOnlyOk=zfsmVolumeSizeScope('cache/vol','20G',$prefixOnlyIo);
$unknownMountIo=zfsmUsageIO([
 'deadline'=>microtime(true)+10,
 'tool'=>fn($name)=>$name==='zfs'?'/usr/sbin/zfs':($name==='virsh'?'/usr/bin/virsh':null),
 'process'=>function($tool,$args){
  if(str_ends_with($tool,'zfs'))return ['code'=>0,'output'=>"cache/vol\t90\tvolume"];
  if(str_ends_with($tool,'virsh')&&$args===['--readonly','--connect','qemu:///system','list','--all','--name'])return ['code'=>0,'output'=>''];
  return ['code'=>1,'output'=>'unexpected'];
 },
]);
@unlink('/proc/self/mountinfo');
volumeExpect();
$mountUnknown=zfsmVolumeSizeScope('cache/vol','5G',$unknownMountIo);
$GLOBALS['plugin']='test';$GLOBALS['test_destructive_mode']='0';
if(!function_exists('parse_plugin_cfg')){function parse_plugin_cfg($plugin,$sections){return ['general'=>['destructive_mode'=>$GLOBALS['test_destructive_mode']??'0']];}}
volumeExpect();
$shrinkScope=zfsmVolumeSizeScope('cache/vol','5G',$knownIo);
$shrinkPreview=zfsmOperationPreview($shrinkScope,'secret');
volumeExpect();
$shrinkDisabled=zfsmCommitVolumeSize(['zdataset'=>'cache/vol','value'=>'5G','preview_id'=>$shrinkPreview['preview_id'],'token'=>$shrinkPreview['token']],'secret',$knownIo);
// Refusing shrink due to Destructive Mode off must not consume the preview token.
$GLOBALS['test_destructive_mode']='1';
volumeExpect();
expectProcess('zfs',['set','volsize=5368709120','cache/vol'],'');
volumeExpect('5368709120');
$shrinkAllowed=zfsmCommitVolumeSize(['zdataset'=>'cache/vol','value'=>'5G','preview_id'=>$shrinkPreview['preview_id'],'token'=>$shrinkPreview['token']],'secret',$knownIo);
$replay='';try{volumeExpect();zfsmCommitVolumeSize(['zdataset'=>'cache/vol','value'=>'20G','preview_id'=>$preview['preview_id'],'token'=>$preview['token']],'secret');}catch(Throwable $e){$replay=$e->getMessage();}
echo json_encode(['grow'=>$grow,'malformed'=>$threw,'shrinkUnknown'=>$shrinkUnknown,'shrinkOk'=>$shrinkOk,'vmBlocked'=>$vmBlocked,'vmMixedBlocked'=>$vmMixedBlocked,'vmPartBlocked'=>$vmPartBlocked,'shrinkWithFileVm'=>$shrinkWithFileVm,'vmSymlinkBlocked'=>$vmSymlinkBlocked,'commit'=>$commit,'mountBlocked'=>$mountBlocked,'symlinkMountBlocked'=>$symlinkMountBlocked,'zvolPartBlocked'=>$zvolPartBlocked,'devBlockAndHolders'=>$devBlockAndHolders,'prefixOnlyOk'=>$prefixOnlyOk,'mountUnknown'=>$mountUnknown,'shrinkDisabled'=>$shrinkDisabled,'shrinkAllowed'=>$shrinkAllowed,'replay'=>$replay],JSON_THROW_ON_ERROR);
`});
        assert.equal(r.errors, '', r.text);
        assert.equal(r.exitCode, 0, r.text);
        const out = JSON.parse(r.text);
        assert.equal(out.grow.expected, '21474836480');
        assert.equal(out.grow.shrinking, false);
        assert.equal(out.grow.can_proceed, true);
        assert.deepEqual(out.grow.blockers, []);
        assert.match(out.grow.warning, /could not be checked/);
        assert.match(out.malformed, /multiple of the volume block size/);
        assert.equal(out.shrinkUnknown.shrinking, true);
        assert.equal(out.shrinkUnknown.can_proceed, false);
        assert.match(out.shrinkUnknown.blockers.join(' '), /VM disk usage could not be verified/);
        assert.equal(out.shrinkOk.shrinking, true);
        assert.equal(out.shrinkOk.can_proceed, true);
        assert.deepEqual(out.shrinkOk.blockers, []);
        assert.match(out.shrinkOk.warning, /Shrinking a volume can destroy data/);
        assert.equal(out.vmBlocked.can_proceed, false);
        assert.match(out.vmBlocked.blockers.join(' '), /VM disk uses this volume: vm1/);
        assert.equal(out.vmMixedBlocked.can_proceed, false);
        assert.match(out.vmMixedBlocked.blockers.join(' '), /VM disk uses this volume: vm1/);
        assert.equal(out.vmPartBlocked.can_proceed, false);
        assert.match(out.vmPartBlocked.blockers.join(' '), /VM disk uses this volume: vm-part/);
        assert.equal(out.shrinkWithFileVm.can_proceed, true);
        assert.deepEqual(out.shrinkWithFileVm.blockers, []);
        assert.equal(out.vmSymlinkBlocked.can_proceed, false);
        assert.match(out.vmSymlinkBlocked.blockers.join(' '), /VM disk uses this volume: vm-link/);
        assert.equal(out.devBlockAndHolders.can_proceed, false);
        assert.deepEqual(out.devBlockAndHolders.blockers, [
            'Mounted block device: /dev/block/230:0 at /mnt/block-alias',
            'Block device holder uses this volume: dm-0',
            'Active swap uses this volume: /dev/zd0p2'
        ]);
        assert.equal(out.prefixOnlyOk.can_proceed, true);
        assert.deepEqual(out.prefixOnlyOk.blockers, []);
        assert.equal(Object.keys(out.commit.failed).length, 0);
        assert.match(out.commit.succeeded.volsize, /applied and readback verified/);
        assert.equal(out.mountBlocked.can_proceed, false);
        assert.match(out.mountBlocked.blockers.join(' '), /Mounted block device: \/dev\/zd0p1/);
        assert.equal(out.symlinkMountBlocked.can_proceed, false);
        assert.deepEqual(out.symlinkMountBlocked.blockers, ['Mounted block device: /dev/disk/by-uuid/vol-part-uuid at /mnt/vol-uuid']);
        assert.equal(out.zvolPartBlocked.can_proceed, false);
        assert.deepEqual(out.zvolPartBlocked.blockers, ['Mounted block device: /dev/zvol/cache/vol-part1 at /mnt/vol-part1']);
        assert.equal(out.mountUnknown.can_proceed, false);
        assert.match(out.mountUnknown.blockers.join(' '), /Mounted block-device usage could not be verified/);
        assert.equal(Object.keys(out.shrinkDisabled.succeeded).length, 0);
        assert.match(out.shrinkDisabled.failed.volsize, /Destructive Mode is disabled/);
        assert.equal(Object.keys(out.shrinkAllowed.failed).length, 0);
        assert.match(out.shrinkAllowed.succeeded.volsize, /applied and readback verified/);
        assert.match(out.replay, /Preview is unavailable or already consumed|review/i);
    });
});

const settle=async()=>{for(let i=0;i<30;i++)await Promise.resolve();};

test('create dialog switches to Zvol fields and submits a volume payload without filesystem fields', async () => {
    const dom=new JSDOM('<main></main>',{url:'http://fixture.local',runScripts:'outside-only'}),w=dom.window,root=w.document.querySelector('main');
    w.eval(readFileSync('src/frontend/ZFSMForms.js','utf8'));
    const calls=[];
    const forms=w.zfsmCreateInlineForms({
        getConfig:()=>({destructive_mode:1}),
        getDatasets:()=>['cache','cache/base'],
        getDataset:name=>({name,encryption:'off'}),
        request:async data=>{calls.push(data);return data.cmd==='createdataset'?{succeeded:{[data.data.zpool+'/'+data.data.name]:0},failed:{}}:{succeeded:{},failed:{}};}
    });
    try{
        await forms.render(root,'createdataset',{pool:'cache',dataset:'cache',type:'filesystem',node:{name:'cache',guid:'1',encryption:'off'}});
        const type=root.querySelector('[name=type]');
        assert.ok(type);assert.equal(type.value,'filesystem');
        const volumeGroup=()=>[...root.querySelectorAll('fieldset')].find(group=>group.querySelector('legend')?.textContent==='Volume');
        assert.equal(volumeGroup().hidden,true);
        assert.equal(root.querySelector('[data-field=volsize]').hidden,true);
        assert.equal(root.querySelector('[data-field=volblocksize]').hidden,true);
        assert.equal(root.querySelector('[data-field=mount]').hidden,false);
        assert.equal(root.querySelector('[data-field=volsize]').querySelector('input').disabled,true);
        type.value='volume';type.dispatchEvent(new w.Event('change',{bubbles:true}));
        assert.equal(volumeGroup().hidden,false);
        assert.equal(root.querySelector('[data-field=mount]').hidden,true);
        assert.equal(root.querySelector('[data-field=mountpoint]').hidden,true);
        assert.equal(root.querySelector('[data-field=volsize]').querySelector('input').required,true);
        assert.match(root.textContent,/A Zvol is a block device\. Create it with an explicit size; existing consumers must be stopped before use\./);
        root.querySelector('[name=name]').value='vol1';
        root.querySelector('[name=volsize]').value='10G';
        root.querySelector('[name=volblocksize]').value='16K';
        root.querySelector('[name=compression]').value='lz4';
        root.querySelector('[name=sparse]').checked=true;
        root.querySelector('form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await settle();
        const confirm=root.querySelector('[data-confirm-operation]');assert.ok(confirm);
        assert.equal(root.querySelector('.zfsm-confirmation .zfsm-form-target').textContent,'Target: cache/vol1');
        const volumeConfirmLabels=[...root.querySelectorAll('.zfsm-confirmation-values dt')].map(n=>n.textContent);
        for(const fsLabel of ['Mount','Mountpoint (blank uses default)','Case sensitivity','Record size','Access time','Extended attributes','Quota unit'])assert.equal(volumeConfirmLabels.includes(fsLabel),false,'disabled filesystem field must not appear in Zvol confirmation: '+fsLabel);
        assert.equal(volumeConfirmLabels.includes('Volume size (e.g. 10G)'),true);
        confirm.click();await settle();
        const created=calls.find(call=>call.cmd==='createdataset');
        assert.ok(created);
        assert.equal(created.data.type,'volume');
        assert.equal(created.data.name,'vol1');
        assert.equal(created.data.volsize,'10G');
        assert.equal(created.data.volblocksize,'16K');
        assert.equal(created.data.sparse,'1');
        assert.equal(created.data.compression,'lz4');
        for(const key of ['mount','mountpoint','atime','casesensitivity','quota','quotaunit','recordsize','xattr'])assert.equal(created.data[key],undefined,key+' must not be sent for a volume');
        type.value='filesystem';type.dispatchEvent(new w.Event('change',{bubbles:true}));
        assert.equal(volumeGroup().hidden,true);
        assert.equal(root.querySelector('[data-field=mount]').hidden,false);
    }finally{forms.dispose();w.close();}
});

test('volume property editor previews resize, blocks consumers and marks shrink as dangerous', async () => {
    const dom=new JSDOM('<main></main>',{url:'http://fixture.local',runScripts:'outside-only'}),w=dom.window,root=w.document.querySelector('main');
    w.eval(readFileSync('src/frontend/ZFSMForms.js','utf8'));
    const properties={name:'cache/vol',type:'volume',guid:'90',volsize:10737418240,volblocksize:16384,reservation:0,refreservation:0,compression:'lz4',readonly:'off',primarycache:'all',sync:'standard',encryption:'off',_sources:{}};
    let mode='grow';const calls=[];
    const forms=w.zfsmCreateInlineForms({
        getConfig:()=>({destructive_mode:1}),
        request:async fields=>{
            calls.push(fields);
            if(fields.cmd==='getdatasetproperties')return structuredClone(properties);
            if(fields.cmd==='previewspaceproperty'){
                if(mode==='blocked')return {token:'a'.repeat(64),preview_id:'b'.repeat(32),review:{kind:'space_property',name:'cache/vol',guid:'90',property:'volsize',requested:fields.value,expected:'21474836480',previous:'10737418240',source:'local',blockers:['VM disk uses this volume: vm1'],warning:null,shrinking:false,can_proceed:false}};
                const shrink=mode==='shrink';
                return {token:'a'.repeat(64),preview_id:'b'.repeat(32),review:{kind:'space_property',name:'cache/vol',guid:'90',property:'volsize',requested:fields.value,expected:shrink?'5368709120':'21474836480',previous:'10737418240',source:'local',blockers:[],warning:shrink?'Shrinking a volume can destroy data beyond the new size. Stop all consumers and back up first.':'VM disk usage could not be checked; verify no running VM uses this volume before resizing.',shrinking:shrink,can_proceed:true}};
            }
            if(fields.cmd==='editdatasetproperty'){
                properties.volsize=Number(mode==='shrink'?5368709120:21474836480);
                return {succeeded:{volsize:'Volume size applied and readback verified'},failed:{}};
            }
            return {succeeded:{},failed:{}};
        }
    });
    try{
        await forms.render(root,'editdatasetproperty',{pool:'cache',dataset:'cache/vol',type:'volume',node:{guid:'90'}});await settle();
        const field=root.querySelector('[name=volsize]');assert.ok(field,'Volume size must be editable');assert.equal(field.value,'10737418240');
        assert.equal(root.querySelector('[name=mountpoint]'),null);
        assert.equal(root.querySelector('[data-save-property=quota]'),null);
        field.value='20G';
        root.querySelector('[data-save-property=volsize]').click();await settle();
        assert.equal(calls.filter(call=>call.cmd==='previewspaceproperty')[0].value,'20G');
        let panel=root.querySelector('.zfsm-confirmation');assert.ok(panel);
        assert.match(panel.textContent,/Verified native scope10737418240 → 21474836480 bytes/);
        assert.match(panel.textContent,/VM disk usage could not be checked/);
        const confirm=panel.querySelector('[data-confirm-operation]');
        assert.equal(confirm.textContent,'Confirm resize volume');assert.equal(confirm.classList.contains('zfsm-danger'),false);
        confirm.click();await settle();
        const edit=calls.find(call=>call.cmd==='editdatasetproperty');
        assert.ok(edit);assert.equal(edit.property,'volsize');assert.equal(edit.value,'20G');assert.equal(edit.preview_id,'b'.repeat(32));assert.equal(edit.token,'a'.repeat(64));

        mode='blocked';
        const blockedForms=w.zfsmCreateInlineForms({getConfig:()=>({destructive_mode:1}),request:async fields=>{calls.push(fields);if(fields.cmd==='getdatasetproperties')return structuredClone({...properties,volsize:10737418240});if(fields.cmd==='previewspaceproperty')return {token:'a'.repeat(64),preview_id:'b'.repeat(32),review:{kind:'space_property',name:'cache/vol',guid:'90',property:'volsize',requested:fields.value,expected:'21474836480',previous:'10737418240',source:'local',blockers:['VM disk uses this volume: vm1'],warning:null,shrinking:false,can_proceed:false}};return {succeeded:{},failed:{}};}});
        const blockedHost=w.document.createElement('main');w.document.body.append(blockedHost);
        await blockedForms.render(blockedHost,'editdatasetproperty',{pool:'cache',dataset:'cache/vol',type:'volume',node:{guid:'90'}});await settle();
        blockedHost.querySelector('[name=volsize]').value='20G';
        blockedHost.querySelector('[data-save-property=volsize]').click();await settle();
        assert.equal(blockedHost.querySelector('.zfsm-confirmation'),null);
        assert.match(blockedHost.textContent,/Volume size preview failed: VM disk uses this volume: vm1/);
        assert.equal(calls.filter(call=>call.cmd==='editdatasetproperty').length,1,'blocked preview must not submit');

        mode='shrink';
        const shrinkHost=w.document.createElement('main');w.document.body.append(shrinkHost);
        const shrinkForms=w.zfsmCreateInlineForms({getConfig:()=>({destructive_mode:1}),request:async fields=>{if(fields.cmd==='getdatasetproperties')return structuredClone({...properties,volsize:10737418240});if(fields.cmd==='previewspaceproperty')return {token:'a'.repeat(64),preview_id:'b'.repeat(32),review:{kind:'space_property',name:'cache/vol',guid:'90',property:'volsize',requested:fields.value,expected:'5368709120',previous:'10737418240',source:'local',blockers:[],warning:'Shrinking a volume can destroy data beyond the new size. Stop all consumers and back up first.',shrinking:true,can_proceed:true}};return {succeeded:{},failed:{}};}});
        await shrinkForms.render(shrinkHost,'editdatasetproperty',{pool:'cache',dataset:'cache/vol',type:'volume',node:{guid:'90'}});await settle();
        shrinkHost.querySelector('[name=volsize]').value='5G';
        shrinkHost.querySelector('[data-save-property=volsize]').click();await settle();
        const shrinkPanel=shrinkHost.querySelector('.zfsm-confirmation');assert.ok(shrinkPanel);
        const shrinkConfirm=shrinkPanel.querySelector('[data-confirm-operation]');
        assert.equal(shrinkConfirm.textContent,'Confirm shrink volume');assert.equal(shrinkConfirm.classList.contains('zfsm-danger'),true);
        assert.match(shrinkPanel.textContent,/Shrinking a volume can destroy data/);

        const disabledHost=w.document.createElement('main');w.document.body.append(disabledHost);
        const disabledForms=w.zfsmCreateInlineForms({getConfig:()=>({destructive_mode:0}),request:async fields=>{if(fields.cmd==='getdatasetproperties')return structuredClone({...properties,volsize:10737418240});if(fields.cmd==='previewspaceproperty')return {token:'a'.repeat(64),preview_id:'b'.repeat(32),review:{kind:'space_property',name:'cache/vol',guid:'90',property:'volsize',requested:fields.value,expected:'5368709120',previous:'10737418240',source:'local',blockers:[],warning:'Shrinking a volume can destroy data beyond the new size. Stop all consumers and back up first.',shrinking:true,can_proceed:true}};return {succeeded:{},failed:{}};}});
        await disabledForms.render(disabledHost,'editdatasetproperty',{pool:'cache',dataset:'cache/vol',type:'volume',node:{guid:'90'}});await settle();
        disabledHost.querySelector('[name=volsize]').value='5G';
        disabledHost.querySelector('[data-save-property=volsize]').click();await settle();
        assert.equal(disabledHost.querySelector('.zfsm-confirmation'),null,'shrink must not open confirmation while Destructive Mode is off');
        assert.match(disabledHost.textContent,/Destructive Mode is disabled\. Enable it in Settings before shrinking a volume\./);
    }finally{forms.dispose();w.close();}
});
