<?php
require '/app/harness.php';
function rejectReplication($fn){try{$fn();}catch(InvalidArgumentException|RuntimeException$e){return;}throw new LogicException('Expected rejection');}
function replicationTree($guid,$snapshot='11',$child=false){$tree=[''=>['guid'=>$guid,'snapshots'=>[$snapshot=>['name'=>'snap','creation'=>100]],'resume'=>false]];if($child)$tree['/child']=['guid'=>$guid.'2','snapshots'=>['21'=>['name'=>'child-snap','creation'=>100]],'resume'=>false];return $tree;}
function replicationBefore($child=false){return ['source'=>replicationTree('100','11',$child),'target'=>replicationTree('200','10',$child),'expected'=>$child?[''=>'11','/child'=>'21']:[''=>'11']];}
function syncoidCaps(){return ['flags'=>['--no-clone-handling','--no-rollback','--recvoptions','--sshoption','--no-resume','--recursive','--exclude-datasets','--use-hold','--no-sync-snap','--create-bookmark','--compress','--source-bwlimit','--sshkey','--sshport','--identifier'],'resume'=>true];}
check('default argv never permits rollback or mounting and uses native resume only with capability',function(){
 $j=zfsmSyncoidJob(['name'=>'Test','source'=>'cache/a','target'=>'backup/a']);$a=zfsmSyncoidArgv($j,syncoidCaps());same(true,in_array('--no-rollback',$a,true));same(true,in_array('--recvoptions=u',$a,true));same(false,in_array('-F',$a,true));same(false,in_array('--no-resume',$a,true));$c=syncoidCaps();$c['resume']=false;rejectReplication(fn()=>zfsmSyncoidArgv($j,$c));$j['resume']=false;same(true,in_array('--no-resume',zfsmSyncoidArgv($j,$c),true));
});
check('host credentials schedule bandwidth and data paths are validated without shell interpolation',function(){
 foreach([['source'=>'cache/a;id'],['target'=>'cache/a/child'],['host'=>'bad;id','mode'=>'remote'],['schedule'=>'* * * * * curl bad'],['bandwidth'=>'1m;id'],['credential'=>'../../key','mode'=>'remote','host'=>'backup.example']]as$bad)rejectReplication(fn()=>zfsmSyncoidJob(array_replace(['name'=>'Test','source'=>'cache/a','target'=>'backup/a'],$bad)));
 rejectReplication(fn()=>zfsmSyncoidJob(['name'=>'R','source'=>'cache/a','target'=>'backup/a','mode'=>'remote','host'=>'backup.example']));
});
check('bookmark requires no-sync-snap and all advanced flags require detected support',function(){
 rejectReplication(fn()=>zfsmSyncoidJob(['source'=>'cache/a','target'=>'backup/a','bookmark'=>'1']));$j=zfsmSyncoidJob(['source'=>'cache/a','target'=>'backup/a','use_hold'=>'1']);$c=syncoidCaps();$c['flags']=array_diff($c['flags'],['--use-hold']);rejectReplication(fn()=>zfsmSyncoidArgv($j,$c));
});
check('different dataset GUIDs with delivered matching snapshot GUID are completed',function(){
 $b=replicationBefore();$a=['source'=>$b['source'],'target'=>replicationTree('200','11')];$r=zfsmSyncoidVerify($b,$a,0);same('completed',$r['outcome']);same('11',$r['checkpoints']['']['guid']);same(0,$r['lag_seconds']);
});
check('exit zero with expected snapshot absent is blocked rather than successful',function(){same('blocked',zfsmSyncoidVerify(replicationBefore(),['source'=>replicationTree('100'),'target'=>replicationTree('200','10')],0)['outcome']);});
check('already present checkpoint is up to date not a false failure',function(){
 $b=replicationBefore();$b['target']=replicationTree('200');same('up_to_date',zfsmSyncoidVerify($b,['source'=>$b['source'],'target'=>$b['target']],0)['outcome']);
});
check('every recursive child must be delivered',function(){
 $b=replicationBefore(true);$b['target']=replicationTree('200','10');same('blocked',zfsmSyncoidVerify($b,['source'=>$b['source'],'target'=>replicationTree('200')],0)['outcome']);
});
check('dataset identity change requires recovery and incomplete readback stays unknown',function(){
 $b=replicationBefore();same('recovery_required',zfsmSyncoidVerify($b,['source'=>replicationTree('101'),'target'=>replicationTree('200')],0)['outcome']);same('recovery_required',zfsmSyncoidVerify($b,['source'=>replicationTree('100'),'target'=>replicationTree('201')],0)['outcome']);same('unknown',zfsmSyncoidVerify($b,['source'=>null,'target'=>null],0)['outcome']);
});
check('post-checkpoint writes do not invalidate a delivered frozen checkpoint',function(){
 $b=replicationBefore();$a=['source'=>replicationTree('100'),'target'=>replicationTree('200')];$a['source']['']['snapshots']['12']=['name'=>'concurrent','creation'=>200];same('completed',zfsmSyncoidVerify($b,$a,0)['outcome']);
});
check('nonzero and resumable partial results never appear completed',function(){
 $b=replicationBefore();$a=['source'=>$b['source'],'target'=>$b['target']];same('failed',zfsmSyncoidVerify($b,$a,1)['outcome']);$a['target']['']['resume']=true;same('interrupted',zfsmSyncoidVerify($b,$a,1)['outcome']);
});
check('remote unknown credentials cannot produce an SSH command',function(){
 $GLOBALS['plugin_config']='/config/director.cfg';$j=zfsmSyncoidJob(['source'=>'cache/a','target'=>'backup/a','mode'=>'remote','host'=>'backup.example','credential'=>'backup']);rejectReplication(fn()=>zfsmSyncoidSsh($j,['list']));
});
check('native failure reasons are actionable without returning credential or CLI output',function(){
 $r=zfsmSyncoidFailure('private key SECRET: cannot receive: out of space',1);same('insufficient_space',$r['error_code']);same(false,str_contains(json_encode($r),'SECRET'));same('host_identity',zfsmSyncoidFailure('Host key verification failed.',255)['error_code']);same('ssh_timeout',zfsmSyncoidFailure('Connection timed out',255)['error_code']);
});
check('progress counter counts only dataset starts, across split chunks, and keeps no text',function(){
 $buffer='';$total=0;
 foreach(["INFO: Sending oldest full snapshot cache/a@x to new target filesystem backup/a (~ 1.2 MB):\n","INFO: Sending incremen","tal cache/a/b@x ... y to backup/a/b (~ 4 KB):\nWARN: something\n","INFO: Skipping dataset (syncoid:sync=false): cache/a/c...\nINFO: Resuming interrupted zfs send/receive from cache/a/d to backup/a/d (~ 1 MB remaining):\nDEBUG: NEWEST SNAPSHOT: x\n"] as $chunk)$total+=zfsmProtectionProgressLines($buffer,$chunk);
 same(4,$total);same('',$buffer);
 $buffer='';same(0,zfsmProtectionProgressLines($buffer,"user@host: ssh key SECRET without newline"));same(true,strlen($buffer)>0);
 $buffer=str_repeat('x',9000);zfsmProtectionProgressLines($buffer,'y');same('',$buffer);
});
// Replication scenarios on simulated `zfs list` output (no ZFS runs locally; real syncoid is not executed).
function inspectScenario($sourceLines,$destinationLines,$tokens=null,$target='backup/a',$extra=[]){
 $j=zfsmSyncoidJob(array_merge(['name'=>'R','source'=>'cache/a','target'=>$target,'recursive'=>true],$extra));
 $list=['list','-H','-p','-r','-t','filesystem,volume,snapshot','-o','name,type,guid,creation,createtxg'];
 expectProcess('zfs',array_merge($list,['cache/a']),$sourceLines);
 expectProcess('zfs',array_merge($list,[$target]),$destinationLines===null?'cannot open \''.$target.'\': dataset does not exist':$destinationLines,$destinationLines===null?1:0);
 if($destinationLines!==null)expectProcess('zfs',['get','-H','-r','-t','filesystem,volume','-o','name,value','receive_resume_token',$target],$tokens??($target."\t-\n"));
 return zfsmSyncoidInspect($j);
}
$sourceFull="cache/a\tfilesystem\t100\t1\t1\ncache/a@s1\tsnapshot\t11\t10\t5\ncache/a@s2\tsnapshot\t12\t20\t6\ncache/a/child\tfilesystem\t101\t1\t2\ncache/a/child@s1\tsnapshot\t21\t10\t5\n";
$sourceEmpty="cache/a\tfilesystem\t100\t1\t1\n";
$emptyDestination="backup/a\tfilesystem\t200\t2\t2\n";
check('scenario: destination that does not exist yet is allowed and is created by the first run',function()use($sourceFull){
 $r=inspectScenario($sourceFull,null);same([],$r['blockers']);same([],$r['target']);same([''=>'12','/child'=>'21'],$r['expected']);
});
check('scenario: empty source (no snapshots) into a new destination is allowed and does not crash',function()use($sourceEmpty){
 $r=inspectScenario($sourceEmpty,null);same([],$r['blockers']);same([],$r['expected']);same([],$r['source']['']['snapshots']);
});
check('scenario: existing destination without snapshots is a hazard for that dataset (root or child), never a blocker, whether the source is empty or not',function()use($sourceFull,$sourceEmpty,$emptyDestination){
 foreach([$sourceFull,$sourceEmpty]as$source){$r=inspectScenario($source,$emptyDestination);same([],$r['blockers']);same(1,count($r['hazards']));same(true,str_contains($r['hazards'][0],'backup/a already exists but has no snapshots'));same(true,str_contains($r['hazards'][0],'this part will fail'));}
 $childOnly="backup/a\tfilesystem\t200\t2\t2\nbackup/a@s1\tsnapshot\t11\t10\t5\nbackup/a@s2\tsnapshot\t12\t20\t6\nbackup/a/child\tfilesystem\t201\t2\t3\n";
 $r=inspectScenario($sourceFull,$childOnly,"backup/a\t-\nbackup/a/child\t-\n");same([],$r['blockers']);same(1,count($r['hazards']));same(true,str_contains($r['hazards'][0],'backup/a/child already exists'));
});
check('scenario: a root that never gets its own snapshot by design (only children replicated, no sync snapshot) is not flagged',function(){
 $src="cache/a\tfilesystem\t100\t1\t1\ncache/a/child\tfilesystem\t101\t1\t2\ncache/a/child@s1\tsnapshot\t21\t10\t5\n";
 $dst="backup/a\tfilesystem\t200\t2\t2\nbackup/a/child\tfilesystem\t201\t2\t3\nbackup/a/child@s1\tsnapshot\t21\t10\t5\n";
 $r=inspectScenario($src,$dst,"backup/a\t-\nbackup/a/child\t-\n",'backup/a',['no_sync_snap'=>true]);same([],$r['blockers']);same([],$r['hazards']);
 $r=inspectScenario($src,$dst,"backup/a\t-\nbackup/a/child\t-\n",'backup/a',['no_sync_snap'=>false]);same(1,count($r['hazards']));
});
check('scenario: an empty destination holding an interrupted first receive (resume token) is not flagged',function()use($sourceFull,$emptyDestination){
 $r=inspectScenario($sourceFull,$emptyDestination,"backup/a\t1-abcdef-token\n");same([],$r['blockers']);same([],$r['hazards']);same(true,$r['target']['']['resume']);
});
check('syncoid refusing an existing empty destination is reported as an actionable failure without raw output',function(){
 $r=zfsmSyncoidFailure("CRITICAL ERROR: Target backup/a exists but has no snapshots matching with cache/a!\n  Replication to target would require destroying existing\n  target. Cancelling.\nssh key SECRET",2);
 same('destination_without_snapshots',$r['error_code']);same(false,str_contains(json_encode($r),'SECRET'));same(true,str_contains($r['reason'],'cannot receive into it'));
});
check('scenario: normal incremental run, destination has a common lineage, is not blocked',function()use($sourceFull){
 $dst="backup/a\tfilesystem\t200\t2\t2\nbackup/a@s1\tsnapshot\t11\t10\t5\nbackup/a/child\tfilesystem\t201\t2\t3\nbackup/a/child@s1\tsnapshot\t21\t10\t5\n";
 $r=inspectScenario($sourceFull,$dst,"backup/a\t-\nbackup/a/child\t-\n");same([],$r['blockers']);same([],$r['hazards']);
});
check('scenario: older destination snapshots that the source has since deleted do not block; newer destination-only ones do',function()use($sourceFull){
 // s0 was replicated earlier and then removed from the source by its retention; s1 is the newest common snapshot.
 $dst="backup/a\tfilesystem\t200\t2\t2\nbackup/a@s0\tsnapshot\t10\t5\t4\nbackup/a@s1\tsnapshot\t11\t10\t5\nbackup/a/child\tfilesystem\t201\t2\t3\nbackup/a/child@s0\tsnapshot\t20\t5\t4\nbackup/a/child@s1\tsnapshot\t21\t10\t5\n";
 $r=inspectScenario($sourceFull,$dst,"backup/a\t-\nbackup/a/child\t-\n");same([],$r['blockers']);same([],$r['outside_lineage']);
 $diverged="backup/a\tfilesystem\t200\t2\t2\nbackup/a@s0\tsnapshot\t10\t5\t4\nbackup/a@s1\tsnapshot\t11\t10\t5\nbackup/a@local\tsnapshot\t99\t15\t9\nbackup/a/child\tfilesystem\t201\t2\t3\nbackup/a/child@s1\tsnapshot\t21\t10\t5\nbackup/a/child@local-child\tsnapshot\t98\t16\t10\n";
 $r=inspectScenario($sourceFull,$diverged,"backup/a\t-\nbackup/a/child\t-\n");same(['Destination has a snapshot outside source lineage: @local','Destination has a snapshot outside source lineage: /child@local-child'],$r['blockers']);
 same([['dataset'=>'backup/a','snapshot'=>'local'],['dataset'=>'backup/a/child','snapshot'=>'local-child']],$r['outside_lineage']);
});
check('scenario: choosing another source for a destination that already holds different data never overwrites: it is blocked',function()use($sourceFull){
 $other="backup/a\tfilesystem\t200\t2\t2\nbackup/a@older-other-dataset\tsnapshot\t999\t10\t5\nbackup/a@another\tsnapshot\t998\t11\t6\n";
 $r=inspectScenario($sourceFull,$other);
 same(['Destination has a snapshot outside source lineage: @older-other-dataset','Destination has a snapshot outside source lineage: @another'],array_map(fn($b)=>str_replace('Destination has a snapshot outside source lineage: ','Destination has a snapshot outside source lineage: ',$b),$r['blockers']));
 same([['dataset'=>'backup/a','snapshot'=>'older-other-dataset'],['dataset'=>'backup/a','snapshot'=>'another']],$r['outside_lineage']);
});
check('scenario: foreign child datasets on the destination are blocked, not deleted',function()use($sourceFull){
 $dst="backup/a\tfilesystem\t200\t2\t2\nbackup/a@s1\tsnapshot\t11\t10\t5\nbackup/a/mine\tfilesystem\t300\t2\t3\n";
 $r=inspectScenario($sourceFull,$dst,"backup/a\t-\nbackup/a/mine\t-\n");same(['Foreign destination dataset /mine'],$r['blockers']);
});
check('scenario: destination and source with the same dataset identity are rejected',function()use($sourceFull){
 rejectReplication(fn()=>inspectScenario($sourceFull,"backup/a\tfilesystem\t100\t2\t2\nbackup/a@s1\tsnapshot\t11\t10\t5\n"));
});
check('scenario: destination inside the source, equal to it, or overlapping another job is refused',function(){
 foreach(['cache/a','cache/a/backup']as$target)rejectReplication(fn()=>zfsmSyncoidJob(['name'=>'R','source'=>'cache/a','target'=>$target]));
 same(true,zfsmProtectionScopeOverlap('backup/a','backup/a'));same(true,zfsmProtectionScopeOverlap('backup/a','backup/a/b'));same(true,zfsmProtectionScopeOverlap('backup/a/b','backup/a'));same(false,zfsmProtectionScopeOverlap('backup/a','backup/ab'));
});
check('scenario: no run argument can delete, roll back or overwrite the destination',function(){
 foreach([[],['recursive'=>true],['resume'=>false],['use_hold'=>true],['no_sync_snap'=>true],['bookmark'=>true,'no_sync_snap'=>true],['recursive'=>true,'exclusions'=>['cache/a/skip']]]as$extra){
  $a=zfsmSyncoidArgv(zfsmSyncoidJob(array_merge(['name'=>'R','source'=>'cache/a','target'=>'backup/a'],$extra)),syncoidCaps());
  same(false,in_array('--force-delete',$a,true));same(true,in_array('--no-rollback',$a,true));same(true,in_array('--recvoptions=u',$a,true));
 }
});
// The copy on the destination: read-only by default, and an own cleanup by ZFS must not stop the replication.
function protectScenario($rows,$steps,$target=null,$extra=[]){
 $j=zfsmSyncoidJob(array_merge(['name'=>'R','source'=>'cache/a','target'=>'backup/a','recursive'=>true],$extra));
 $text='';foreach($rows as[$name,$value,$source,$written])$text.="$name\treadonly\t$value\t$source\n$name\twritten\t$written\t-\n";
 expectProcess('zfs',['get','-H','-p','-r','-t','filesystem,volume','-o','name,property,value,source','readonly,written','backup/a'],$text);
 foreach($steps as$step)expectProcess('zfs',$step[0],$step[1]??'',$step[2]??0);
 return zfsmSyncoidProtectTarget($j,$target??replicationTree('200','11',true));
}
$set=fn($name)=>[['set','readonly=on',$name]];$diff=fn($name,$out='',$code=0)=>[['diff','-H',$name.'@snap',$name],$out,$code];$isOn=fn($name,$value='on')=>[['get','-H','-o','value','readonly',$name],$value];
check('a writable copy becomes read-only once; its children inherit it',function()use($set){
 $r=protectScenario([['backup/a','off','default','0'],['backup/a/child','off','default','0']],[$set('backup/a')]);same(['notes'=>[],'changed'=>[],'unchecked'=>[]],$r);
 $r=protectScenario([['backup/a','on','local','0'],['backup/a/child','on','inherited from backup/a','0']],[]);same(['notes'=>[],'changed'=>[],'unchecked'=>[]],$r);
});
check('readonly=off set on the copy by its owner is respected, also below it; the same value from a parent is not a choice for this copy',function()use($set){
 foreach(['inherited from backup/a','received']as$source)protectScenario([['backup/a','off','local','0'],['backup/a/child','off',$source,'0']],[]);
 protectScenario([['backup/a','off','default','0'],['backup/a/child','off','local','4096']],[$set('backup/a')]);
 protectScenario([['backup/a','off','inherited from backup','0'],['backup/a/child','off','inherited from backup','0']],[$set('backup/a')]);
});
check('datasets below the copy that the job does not manage never become read-only',function()use($set){
 $r=protectScenario([['backup/a','off','default','0'],['backup/a/child','off','default','0'],['backup/a/live','off','default','0']],[$set('backup/a/child')]);
 same(1,count($r['notes']));same(true,str_starts_with($r['notes'][0],'backup/a stays writable'));
 $r=protectScenario([['backup/a','off','default','0'],['backup/a/live','off','default','0']],[],replicationTree('200','11'),['recursive'=>false]);same(1,count($r['notes']));
});
check('a copy changed only by ZFS itself returns to its last snapshot, after it became read-only',function()use($set,$diff,$isOn){
 $r=protectScenario([['backup/a','off','default','229376'],['backup/a/child','off','default','0']],[$set('backup/a'),$isOn('backup/a'),$diff('backup/a'),[['rollback','backup/a@snap']]]);
 same([],$r['changed']);same(true,str_contains($r['notes'][0],'no file differed'));
});
check('changed files on a copy are never rolled back; the job names them and an alert only counts them',function()use($diff,$isOn){
 $r=protectScenario([['backup/a','on','local','229376'],['backup/a/child','on','inherited from backup/a','0']],[$isOn('backup/a'),$diff('backup/a',"+\t/mnt/backup/a/\\0320\\0244\\0040x\nM\t/mnt/backup/a/\nM\t/3\nM\t/4\n")]);
 same([],$r['notes']);$reason=zfsmSyncoidChangedReason($r);same(true,str_contains($reason,'backup/a: 4 changed.'));same(true,str_ends_with($reason,' Changed files: /mnt/backup/a/Ф x; /mnt/backup/a/; /3; …'));
 $job=['id'=>'j','schema'=>4,'type'=>'replication','definition_id'=>'abc','source'=>'cache/a','target'=>'backup/a','state'=>'failed','verified_outcome'=>'failed','verification'=>['reason'=>'Changed.'.$reason],'finished_at'=>gmdate('c'),'updated'=>gmdate('c'),'created'=>gmdate('c')];
 $definition=zfsmSyncoidJob(['id'=>'abc','name'=>'R','source'=>'cache/a','target'=>'backup/a']);$alerts=implode(' ',zfsmProtectionLagAlerts('cache',['replications'=>['abc'=>$definition]],[$job],24));
 same(true,str_contains($alerts,'4 changed'));same(false,str_contains($alerts,'/mnt/backup'));
});
check('a file name that is not UTF-8 or is very long stays readable',function(){
 same('/a\\0377b',zfsmSyncoidDiffName("M\t/a\\0377b"));same(200,preg_match_all('/./u',zfsmSyncoidDiffName("M\t".str_repeat('\\0320\\0244',300)))-1);
});
check('without proof that nothing differs there is no rollback: failed diff, writable copy, no snapshot',function()use($diff,$isOn){
 $r=protectScenario([['backup/a','on','local','229376']],[$isOn('backup/a'),$diff('backup/a','cannot diff',1)]);same(['backup/a'],$r['unchecked']);same(true,str_contains(zfsmSyncoidChangedReason($r),'must be mounted'));
 $r=protectScenario([['backup/a','on','local','229376']],[$isOn('backup/a','off')]);same(['backup/a'],$r['unchecked']);
 protectScenario([['backup/a','off','local','229376']],[]);
 $t=replicationTree('200','11');$t['']['snapshots']=[];protectScenario([['backup/a','on','local','229376']],[],$t);
});
check('a child whose own received or temporary value ignores the parent is made read-only itself',function()use($set){
 foreach(['received','temporary']as$source)same([],protectScenario([['backup/a','off','default','0'],['backup/a/child','off',$source,'0']],[$set('backup/a'),$set('backup/a/child')])['notes']);
});
check('one dataset that cannot be checked in time does not keep the next one from being repaired',function()use($diff,$isOn){
 $j=zfsmSyncoidJob(['name'=>'R','source'=>'cache/a','target'=>'backup/a','recursive'=>true]);
 expectProcess('zfs',['get','-H','-p','-r','-t','filesystem,volume','-o','name,property,value,source','readonly,written','backup/a'],"backup/a\treadonly\ton\tlocal\nbackup/a\twritten\t4096\t-\nbackup/a/child\treadonly\ton\tinherited from backup/a\nbackup/a/child\twritten\t4096\t-\n");
 expectProcess('zfs',$isOn('backup/a')[0],'on');$GLOBALS['test_responses'][]=['zfs',['diff','-H','backup/a@snap','backup/a'],new RuntimeException('ZFS inventory timed out')];
 expectProcess('zfs',$isOn('backup/a/child')[0],'on');expectProcess('zfs',['diff','-H','backup/a/child@child-snap','backup/a/child']);expectProcess('zfs',['rollback','backup/a/child@child-snap']);
 $r=zfsmSyncoidProtectTarget($j,replicationTree('200','11',true));same(['backup/a'],$r['unchecked']);same(1,count($r['notes']));
});
check('a destination that refuses the property is still replicated and says so; a new destination is not queried',function()use($isOn){
 $r=protectScenario([['backup/a','off','default','229376']],[[['set','readonly=on','backup/a'],'permission denied',1],$isOn('backup/a','off')]);same(true,str_contains($r['notes'][0],'could not be made read-only'));
 $r=protectScenario([['backup/a','off','default','0'],['backup/a/child','off','default','0']],[[['set','readonly=on','backup/a'],'permission denied',1],$isOn('backup/a','off')]);same(1,count($r['notes']));
 $r=protectScenario([['backup/a','off','default','0']],[[['set','readonly=on','backup/a'],'property may be set but unable to remount filesystem',1],$isOn('backup/a')]);same([],$r['notes']);
 $GLOBALS['test_calls']=[];same(['notes'=>[],'changed'=>[],'unchecked'=>[]],zfsmSyncoidProtectTarget(zfsmSyncoidJob(['source'=>'cache/a','target'=>'backup/a']),[]));same([],$GLOBALS['test_calls']);
});
check('a changed destination and an unknown zfs refusal are named, other output stays private',function(){
 $r=zfsmSyncoidFailure("INFO: Sending\ncannot receive incremental stream: destination backup/a has been modified\nsince most recent snapshot\nmbuffer: error",2);same('destination_modified',$r['error_code']);
 $r=zfsmSyncoidFailure("ssh key SECRET\ncannot receive new filesystem stream: something odd\nroot@host SECRET",2);same('native_failure',$r['error_code']);
 same('Native transfer failed (exit 2). ZFS reported: cannot receive new filesystem stream: something odd. Inspect source, receiver and retained partial state before retrying.',$r['reason']);
 same('Native transfer failed (exit 2). Inspect source, receiver and retained partial state before retrying.',zfsmSyncoidFailure('ssh key SECRET',2)['reason']);
});
check('blocked replication reasons group destination snapshots and normalize older raw reasons',function(){
 $outside=[['dataset'=>'backup/a','snapshot'=>'2026-12-19-161012'],['dataset'=>'backup/a/child','snapshot'=>'2026-12-19-161012']];
 same('Destination has snapshots outside the source lineage: 2026-12-19-161012 — backup/a and 1 child dataset (child).',zfsmSyncoidOutsideLineageReason($outside,'backup/a'));
 same('Destination has a snapshot outside the source lineage: old — backup/a.',zfsmSyncoidOutsideLineageReason([['dataset'=>'backup/a','snapshot'=>'old']],'backup/a'));
 same('Destination has a snapshot outside the source lineage: old — backup/a.',zfsmSyncoidOutsideLineageReason([['dataset'=>'backup/a','snapshot'=>'old'],['dataset'=>'backup/a','snapshot'=>'old']],'backup/a'));
 same('Destination has a snapshot outside the source lineage: old — backup/a/child.',zfsmSyncoidOutsideLineageReason([['dataset'=>'backup/a/child','snapshot'=>'old']],'backup/a'));
 same('Destination has snapshots outside the source lineage: 2026-12-19-161012 — backup/a and 1 child dataset (child).',zfsmSyncoidLegacyLineageReason('Destination has a snapshot outside source lineage: @2026-12-19-161012 Destination has a snapshot outside source lineage: /child@2026-12-19-161012','backup/a'));
 same('Destination has a snapshot outside the source lineage: old — backup/a.',zfsmSyncoidLegacyLineageReason('Destination has a snapshot outside source lineage: @old','backup/a'));
 same('Native transfer failed (exit 2).',zfsmSyncoidLegacyLineageReason('Native transfer failed (exit 2).','backup/a'));
});
check('live blocked state rechecks only lineage blockers and groups the current reason',function()use($sourceFull){
 $list=['list','-H','-p','-r','-t','filesystem,volume,snapshot','-o','name,type,guid,creation,createtxg'];
 $definition=zfsmSyncoidJob(['name'=>'R','source'=>'cache/a','target'=>'backup/a','recursive'=>true]);
 $reason='Destination has a snapshot outside source lineage: @local';
 $dst="backup/a\tfilesystem\t200\t2\t2\nbackup/a@s1\tsnapshot\t11\t10\t5\nbackup/a/child\tfilesystem\t201\t2\t3\nbackup/a/child@s1\tsnapshot\t21\t10\t5\n";
 expectProcess('zfs',array_merge($list,['cache/a']),$sourceFull);
 expectProcess('zfs',array_merge($list,['backup/a']),$dst);
 expectProcess('zfs',['get','-H','-r','-t','filesystem,volume','-o','name,value','receive_resume_token','backup/a'],"backup/a\t-\n");
 $live=zfsmSyncoidLiveBlockedState($definition,['verified_outcome'=>'blocked','verification'=>['reason'=>$reason]]);
 same([],$live['blockers']);same('',$live['reason']);
 $diverged="backup/a\tfilesystem\t200\t2\t2\nbackup/a@s1\tsnapshot\t11\t10\t5\nbackup/a@local\tsnapshot\t99\t15\t9\nbackup/a/child\tfilesystem\t201\t2\t3\nbackup/a/child@s1\tsnapshot\t21\t10\t5\n";
 expectProcess('zfs',array_merge($list,['cache/a']),$sourceFull);
 expectProcess('zfs',array_merge($list,['backup/a']),$diverged);
 expectProcess('zfs',['get','-H','-r','-t','filesystem,volume','-o','name,value','receive_resume_token','backup/a'],"backup/a\t-\n");
 $live=zfsmSyncoidLiveBlockedState($definition,['verified_outcome'=>'blocked','verification'=>['reason'=>$reason]]);
 same(['Destination has a snapshot outside source lineage: @local'],$live['blockers']);
 same('Destination has a snapshot outside the source lineage: local — backup/a.',$live['reason']);
 $GLOBALS['test_calls']=[];
 same(null,zfsmSyncoidLiveBlockedState($definition,['verified_outcome'=>'blocked','verification'=>['reason'=>'Native transfer failed (exit 2).']]));
 same([],$GLOBALS['test_calls']);
});
// Issue #7: a large tree on slow or busy disks needs more than the interactive 15 s per probe.
function inventoryProbes(){
 $list=['list','-H','-p','-r','-t','filesystem,volume,snapshot','-o','name,type,guid,creation,createtxg'];
 return [
  'source snapshot inventory'=>[array_merge($list,['cache/a']),"cache/a\tfilesystem\t100\t1\t1\ncache/a@s1\tsnapshot\t11\t10\t5\n"],
  'destination snapshot inventory'=>[array_merge($list,['backup/a']),"backup/a\tfilesystem\t200\t2\t2\nbackup/a@s1\tsnapshot\t11\t10\t5\n"],
  'destination resume-state query'=>[['get','-H','-r','-t','filesystem,volume','-o','name,value','receive_resume_token','backup/a'],"backup/a\t1-SECRETTOKEN\n"],
 ];
}
function budgetsNear($want){same(count($want),count($GLOBALS['test_budgets']));foreach($want as$k=>$seconds){$got=$GLOBALS['test_budgets'][$k];if($got===null||$got>$seconds||$got<$seconds-5)throw new RuntimeException('Probe '.$k.' budget '.json_encode($got).', expected about '.$seconds);}}
check('worker inventory probes get their own bounded budgets while interactive inspection keeps the short one',function(){
 $j=zfsmSyncoidJob(['source'=>'cache/a','target'=>'backup/a','recursive'=>true]);
 foreach([[true,[90,90,45]],[false,[15,15,15]]]as[$worker,$want]){$GLOBALS['test_budgets']=[];foreach(inventoryProbes()as[$args,$output])expectProcess('zfs',$args,$output);$r=zfsmSyncoidInspect($j,$worker);same(true,$r['target']['']['resume']);same([],$r['blockers']);budgetsNear($want);}
 same(false,isset($GLOBALS['zfsm_inventory_deadline']));
});
check('a tighter outer deadline still limits every worker probe and is restored',function(){
 $j=zfsmSyncoidJob(['source'=>'cache/a','target'=>'backup/a','recursive'=>true]);$outer=microtime(true)+7;$GLOBALS['zfsm_inventory_deadline']=$outer;$GLOBALS['test_budgets']=[];
 try{foreach(inventoryProbes()as[$args,$output])expectProcess('zfs',$args,$output);zfsmSyncoidInspect($j,true);budgetsNear([7,7,7]);same($outer,$GLOBALS['zfsm_inventory_deadline']);}finally{unset($GLOBALS['zfsm_inventory_deadline']);}
});
check('an inventory timeout names the failing probe and never a token value',function(){
 $j=zfsmSyncoidJob(['source'=>'cache/a','target'=>'backup/a','recursive'=>true]);$probes=inventoryProbes();
 foreach(array_keys($probes)as$failing)foreach(['ZFS inventory timed out while running zfs','ZFS inventory timed out']as$native){
  foreach($probes as$name=>[$args,$output]){if($name===$failing){$GLOBALS['test_responses'][]=['zfs',$args,new RuntimeException($native)];break;}expectProcess('zfs',$args,$output);}
  $message=null;try{zfsmSyncoidInspect($j,true);}catch(RuntimeException$e){$message=$e->getMessage();}
  same($native.' ('.$failing.')',$message);same(false,isset($GLOBALS['zfsm_inventory_deadline']));
 }
});
check('a failed resume-state query does not expose the token value',function(){
 $j=zfsmSyncoidJob(['source'=>'cache/a','target'=>'backup/a','recursive'=>true]);
 foreach([["1-SECRETTOKEN permission denied",1],["backup/a\t1-SECRETTOKEN\textra",0]]as[$output,$code]){
  foreach(inventoryProbes()as$name=>[$args,$good])expectProcess('zfs',$args,$name==='destination resume-state query'?$output:$good,$name==='destination resume-state query'?$code:0);
  $message='';try{zfsmSyncoidInspect($j,true);}catch(RuntimeException$e){$message=$e->getMessage();}same(true,$message!=='');same(false,str_contains($message,'SECRETTOKEN'));
 }
});
finishTests();
