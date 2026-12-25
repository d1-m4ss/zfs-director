// Disk type of a pool, read from sysfs and Unraid's disks.ini only: nothing may wake a disk.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runtime} from './php-runtime.mjs';
import {startIntegration} from './integration/server.mjs';

// A sysfs tree as Linux lays it out: class/block entries link into the device tree.
async function sysfs(php){
 const disk=async(name,rotational,{partitions=[],slaves=[]}={})=>{
  const path='/fake/sys/devices/x/block/'+name;php.mkdir(path+'/queue');php.mkdir(path+'/slaves');
  if(rotational!==null)php.writeFile(path+'/queue/rotational',rotational+'\n');
  php.symlink(path,'/fake/sys/class/block/'+name);
  for(const part of partitions){php.mkdir(path+'/'+part);php.writeFile(path+'/'+part+'/partition','1\n');php.symlink(path+'/'+part,'/fake/sys/class/block/'+part);}
  for(const slave of slaves)php.symlink('/fake/sys/class/block/'+slave,path+'/slaves/'+slave);
 };
 php.mkdir('/fake/sys/class/block');
 await disk('sda',1,{partitions:['sda1']});await disk('sdb',0,{partitions:['sdb1']});await disk('nvme0n1',0,{partitions:['nvme0n1p1']});
 await disk('dm-0',0,{slaves:['sdb1']});await disk('dm-1',0,{slaves:['sda1']});await disk('loop0',0);await disk('sdc',null);await disk('zd0',0);
 php.writeFile('/fake/disks.ini','["disk1"]\ndevice="sdb"\ndeviceSb="md1p1"\n["disk2"]\ndevice="sda"\n');
}

test('a pool is ssd only when every member resolves and none rotates',async()=>{
 const php=await runtime();
 try{
  await sysfs(php);
  const cases=[
   ['mirror-0\nnvme0n1p1\nsdb1','ssd'],['sdb\nnvme0n1','ssd'],['raidz1-0\nsdb1\nsda1','hdd'],['draid2:4d:11c:1s-0\nsdb1\ndraid2-0-0','ssd'],
   ['md1p1','ssd'],['md2p1','hdd'],['md9p1','unknown'],['dm-0','ssd'],['dm-1','hdd'],
   ['nvme0n1p1\nloop0','unknown'],['zd0','unknown'],['sdc','unknown'],['sdz1','unknown'],['/mnt/cache/vdev.img','unknown'],['12345678901234567','unknown'],['../sdb','unknown'],['ata-Disk_123','unknown'],
   ['12345678901234567\nsda1','hdd'],['','unknown'],['mirror-0','unknown'],
  ];
  const run=await php.run({code:`<?php require '/app/src/include/ZFSMHelpers.php';$out=[];foreach(json_decode(${JSON.stringify(JSON.stringify(cases.map(c=>c[0])))},true) as $devices)$out[]=zfsmPoolMedia($devices,'/fake/sys','/fake/disks.ini');echo json_encode($out);`});
  const answers=JSON.parse(run.text);
  cases.forEach(([devices,media],i)=>assert.equal(answers[i],media,JSON.stringify(devices)));
 }finally{php.exit();}
});

test('the inventory reports the disk type of each pool without another zfs or zpool call',async t=>{
 const s=await startIntegration();t.after(()=>s.close());
 const inventory=async()=>{
  const before=s.readModel().calls.length;
  const response=await fetch(s.url+'/plugins/zfs.master.ui/backend/ZFSMAdmin.php',{method:'POST',body:new URLSearchParams({csrf_token:'integration-token',cmd:'inventory'})});
  const text=await response.text(),answer=JSON.parse(text.slice(text.indexOf('{"')));
  return {media:answer.data.pools.cache.Media,calls:s.readModel().calls.slice(before)};
 };
 const unknown=await inventory();assert.equal(unknown.media,'unknown');
 s.php.mkdir('/sys/class/block/disk1/queue');s.php.writeFile('/sys/class/block/disk1/queue/rotational','0\n');
 const ssd=await inventory();assert.equal(ssd.media,'ssd');assert.deepEqual(ssd.calls,unknown.calls);
});
