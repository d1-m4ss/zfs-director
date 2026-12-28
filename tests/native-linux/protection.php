<?php
require __DIR__.'/protection-bootstrap.php';
$src='director_it_1018';$dst='director_rt_1018';
nativeCheck('installed native engine capabilities',function(){ $d=zfsmProtectionRequire(false);return ['sanoid'=>$d['sanoid']['version'],'syncoid'=>$d['syncoid']['version']];});
nativeCheck('Sanoid real snapshot creation and ownership provenance',function()use($src){
 $p=zfsmSanoidPolicy(['id'=>'a1','name'=>'Native policy','dataset'=>$src.'/policy','source_guid'=>zfsmReadIdentity($src.'/policy')['guid'],'hourly'=>2,'daily'=>1]);$s=zfsmProtectionReadStore();$s['policies']['a1']=$p;zfsmProtectionWriteStore($s);$j=nativeJob('policy','a1');nativeExpect(in_array($j['verified_outcome'],['completed','up_to_date'],true),json_encode($j['verification']));nativeExpect(count(zfsmProtectionReadStore()['owned_snapshots'])>0,'No native snapshot ownership recorded');return $j['verification'];
});
nativeCheck('initial local replication verified by GUID with unmounted receiver',function()use($src,$dst){
 $r=zfsmSyncoidJob(['id'=>'a2','source'=>$src.'/send','target'=>$dst.'/recv','source_guid'=>zfsmReadIdentity($src.'/send')['guid']]);$s=zfsmProtectionReadStore();$s['replications']['a2']=$r;zfsmProtectionWriteStore($s);$j=nativeJob('replication','a2');nativeExpect($j['verified_outcome']==='completed',json_encode($j['verification']));nativeExpect(nativeCommand(['get','-H','-o','value','mounted',$dst.'/recv'])==='no','Receiver was mounted');return $j['verification'];
});
nativeCheck('incremental local replication advances verified checkpoint',function()use($src){
 $mount=nativeCommand(['get','-H','-o','value','mountpoint',$src.'/send']);file_put_contents($mount.'/delta.txt','incremental payload '.random_bytes(24));
 // syncoid names its snapshots to the second; a run in the same second as the previous one collides.
 sleep(1);$j=nativeJob('replication','a2');nativeExpect($j['verified_outcome']==='completed',json_encode($j['verification']));return $j['verification'];
});
nativeCheck('source and receiver frozen checkpoint SHA256 match',function()use($src,$dst){
 $s=zfsmProtectionReadStore();$r=$s['replications']['a2'];$i=zfsmSyncoidInspect($r);$common=array_intersect_key($i['source']['']['snapshots'],$i['target']['']['snapshots']);nativeExpect((bool)$common,'No common GUID');$checkpoint=end($common)['name'];$mount=nativeCommand(['get','-H','-o','value','mountpoint',$src.'/send']);$targetMount='/var/lib/zfs-director-native-20261018/verify-target';if(!is_dir($targetMount))mkdir($targetMount,0700,true);
 // Read directly through a temporary clone with a verified source origin;
 // leave it retained for inspection, never mount the replication receiver.
 $clone=$dst.'/verify';$probe=runProcess('zfs',['list','-H','-o','name',$clone]);if($probe['code']!==0)nativeCommand(['clone','-o','mountpoint='.$targetMount,$dst.'/recv@'.$checkpoint,$clone]);
 $hash=hash_file('sha256',$mount.'/.zfs/snapshot/'.$checkpoint.'/payload.bin');$other=hash_file('sha256',$targetMount.'/payload.bin');nativeExpect($hash===$other,'Payload hash mismatch');return ['snapshot'=>$checkpoint,'sha256'=>$hash];
});
nativeCheck('foreign receiver snapshot blocks without rollback or deletion',function()use($dst){
 nativeCommand(['snapshot',$dst.'/recv@foreign-manual']);$before=nativeCommand(['get','-H','-o','value','guid',$dst.'/recv@foreign-manual']);$j=nativeJob('replication','a2');nativeExpect($j['verified_outcome']==='blocked',json_encode($j['verification']));nativeExpect(nativeCommand(['get','-H','-o','value','guid',$dst.'/recv@foreign-manual'])===$before,'Foreign snapshot changed');return $j['verification'];
});
nativeCheck('recursive delivery verifies root and child GUIDs',function()use($src,$dst){
 $r=zfsmSyncoidJob(['id'=>'a3','source'=>$src.'/tree','target'=>$dst.'/tree','source_guid'=>zfsmReadIdentity($src.'/tree')['guid'],'recursive'=>true]);$s=zfsmProtectionReadStore();$s['replications']['a3']=$r;zfsmProtectionWriteStore($s);$j=nativeJob('replication','a3');nativeExpect($j['verified_outcome']==='completed',json_encode($j['verification']));nativeExpect(count($j['verification']['checkpoints'])===2,'Child checkpoint was not verified');return $j['verification'];
});
// A file that is deleted but still open while the snapshot is taken: ZFS finishes the removal in a mounted
// writable copy and then refuses every later snapshot.
function nativeOpenDeleted(string $dataset,string $snapshot): void {
 $path=nativeCommand(['get','-H','-o','value','mountpoint',$dataset]).'/open-'.$snapshot;$f=fopen($path,'w+b');fwrite($f,random_bytes(300000));fflush($f);fsync($f);unlink($path);nativeCommand(['snapshot',$dataset.'@'.$snapshot]);fclose($f);
}
function nativeWritten(string $dataset): int { nativeCommand(['list',$dataset]);runProcess('zpool',['sync',explode('/',$dataset)[0]]);return (int)nativeCommand(['get','-H','-p','-o','value','written',$dataset]); }
function nativeReadonly(string $dataset): string { return nativeCommand(['get','-H','-o','value','readonly',$dataset]); }
nativeCheck('a copy is read-only after its first replication and stays usable with open deleted files at the source',function()use($src,$dst){
 nativeCommand(['create',$src.'/ro']);nativeCommand(['create',$src.'/ro/child']);$r=zfsmSyncoidJob(['id'=>'a4','source'=>$src.'/ro','target'=>$dst.'/ro','source_guid'=>zfsmReadIdentity($src.'/ro')['guid'],'recursive'=>true]);$s=zfsmProtectionReadStore();$s['replications']['a4']=$r;zfsmProtectionWriteStore($s);
 $j=nativeJob('replication','a4');nativeExpect($j['verified_outcome']==='completed',json_encode($j['verification']));foreach(['','/child']as$c)nativeExpect(nativeReadonly($dst.'/ro'.$c)==='on','Copy is writable: '.$c);
 foreach(['','/child']as$c)nativeCommand(['mount',$dst.'/ro'.$c]);$mount=nativeCommand(['get','-H','-o','value','mountpoint',$dst.'/ro']);nativeExpect(@file_put_contents($mount.'/mine','x')===false,'A file was written into the copy');
 foreach(['one','two']as$n){nativeOpenDeleted($src.'/ro',$n);nativeOpenDeleted($src.'/ro/child',$n);sleep(1);$j=nativeJob('replication','a4');nativeExpect($j['verified_outcome']==='completed',$n.': '.json_encode($j['verification']));}
 return $j['verification'];
});
nativeCheck('a writable copy that ZFS changed by itself is repaired by the next run',function()use($src,$dst){
 // The state older versions left behind: writable, mounted, and cleaned up by ZFS after the last receive.
 nativeCommand(['set','readonly=off',$dst.'/ro']);nativeOpenDeleted($src.'/ro','three');$from=zfsmSyncoidInspect(zfsmProtectionReadStore()['replications']['a4']);$last=end($from['target']['']['snapshots'])['name'];
 $send=proc_open('zfs send -I '.escapeshellarg($src.'/ro@'.$last).' '.escapeshellarg($src.'/ro@three').' | zfs receive -u '.escapeshellarg($dst.'/ro'),[],$pipes);nativeExpect(proc_close($send)===0,'Preparation failed');sleep(2);
 $written=nativeWritten($dst.'/ro');nativeExpect($written>0,'The fixture did not reproduce the self-made change');
 nativeCommand(['inherit','readonly',$dst.'/ro']);$j=nativeJob('replication','a4');nativeExpect($j['verified_outcome']==='completed',json_encode($j['verification']));nativeExpect(str_contains($j['verification']['reason'],'no file differed'),$j['verification']['reason']);nativeExpect(nativeReadonly($dst.'/ro')==='on','Copy is writable');return ['written'=>$written]+$j['verification'];
});
nativeCheck('Sanoid-style retention still works on a read-only copy',function()use($dst){
 $r=runProcess('zfs',['snapshot',$dst.'/ro@retention-probe']);nativeExpect($r['code']===0,$r['output']);$r=runProcess('zfs',['destroy',$dst.'/ro@retention-probe']);nativeExpect($r['code']===0,$r['output']);$r=runProcess('zfs',['destroy',$dst.'/ro@one']);nativeExpect($r['code']===0,$r['output']);sleep(1);$j=nativeJob('replication','a4');nativeExpect($j['verified_outcome']==='completed',json_encode($j['verification']));return $j['verification'];
});
nativeCheck('files changed on the copy are kept, named, and never rolled back; readonly=off set by the owner stays',function()use($src,$dst){
 nativeCommand(['set','readonly=off',$dst.'/ro']);$mount=nativeCommand(['get','-H','-o','value','mountpoint',$dst.'/ro']);file_put_contents($mount.'/mine','keep me');nativeWritten($dst.'/ro');sleep(1);
 $j=nativeJob('replication','a4');nativeExpect($j['verified_outcome']==='failed'&&($j['verification']['error_code']??'')==='destination_modified',json_encode($j['verification']));nativeExpect(nativeReadonly($dst.'/ro')==='off','The owner setting was changed');nativeExpect(file_get_contents($mount.'/mine')==='keep me','The file was lost');
 nativeCommand(['inherit','readonly',$dst.'/ro']);sleep(1);$j=nativeJob('replication','a4');nativeExpect(($j['verification']['error_code']??'')==='destination_modified'&&str_contains($j['verification']['reason'],'/mine'),json_encode($j['verification']));nativeExpect(file_get_contents($mount.'/mine')==='keep me','The file was lost');return $j['verification'];
});
nativeCheck('an unmounted changed copy is reported as not comparable; a new child of a read-only copy still replicates and mounts',function()use($src,$dst){
 $mount=nativeCommand(['get','-H','-o','value','mountpoint',$dst.'/ro']);nativeCommand(['unmount','-f',$dst.'/ro']);sleep(1);$j=nativeJob('replication','a4');nativeExpect(str_contains($j['verification']['reason'],'must be mounted'),json_encode($j['verification']));
 nativeCommand(['mount',$dst.'/ro']);nativeExpect(file_get_contents($mount.'/mine')==='keep me','The file was lost');$t=zfsmSyncoidInspect(zfsmProtectionReadStore()['replications']['a4'])['target']['']['snapshots'];nativeCommand(['rollback',$dst.'/ro@'.end($t)['name']]);
 nativeCommand(['create',$src.'/ro/late']);sleep(1);$j=nativeJob('replication','a4');nativeExpect($j['verified_outcome']==='completed',json_encode($j['verification']));nativeExpect(nativeReadonly($dst.'/ro/late')==='on','New child is writable');nativeCommand(['mount',$dst.'/ro/late']);return $j['verification'];
});
nativeCheck('retention prunes owned GUIDs while preserving manual Sanoid-looking snapshot',function()use($src){
 $name=$src.'/policy@autosnap_2000-01-01_00:00:00_hourly';$probe=runProcess('zfs',['list','-H','-o','name',$name]);if($probe['code']!==0)nativeCommand(['snapshot',$name]);$guid=zfsmReadIdentity($name)['guid'];
 $s=zfsmProtectionReadStore();$original=$s['policies']['a1'];$p=$original;$p['autosnap']=false;$p['autoprune']=true;foreach(zfsmSanoidTiers()as$t)$p[$t]=0;$s['policies']['a1']=$p;zfsmProtectionWriteStore($s);
 try{$j=nativeJob('policy','a1');$out=$j['verification'];
 // Sanoid 2.2.0 proposes the manual snapshot for pruning and Director keeps it with a warning;
 // Sanoid 2.3.0 no longer proposes it. Either way the manual snapshot must survive.
 $proposed=in_array($name,array_column($out['retention']['protected']??[],'name'),true);
 nativeExpect($out['outcome']===($proposed?'completed_with_warnings':'completed'),json_encode($out));nativeExpect(!empty($out['snapshots_pruned']),'No owned snapshot was pruned');nativeExpect(zfsmReadIdentity($name)['guid']===$guid,'Manual snapshot was changed or destroyed');return $out;}finally{$s=zfsmProtectionReadStore();$s['policies']['a1']=$original;zfsmProtectionWriteStore($s);}
});
file_put_contents($base.'/'.(getenv('RESULT_LABEL')?:'results').'.json',json_encode(['provenance'=>'Real ZFS and installed engine binaries; Unraid manifest/scan roots are explicit isolated fixtures. No test-host.','results'=>$results],JSON_PRETTY_PRINT|JSON_UNESCAPED_SLASHES)."\n");
exit(array_filter($results,fn($r)=>$r['status']!=='PASS')?1:0);
