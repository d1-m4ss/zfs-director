<?php
require '/app/harness.php';
require_once '/app/src/backend/ZFSMOperations.php';
function parse_plugin_cfg($plugin,$sections){return [];}
$GLOBALS['plugin']='zfs.master.ui';$GLOBALS['plugin_config']='/trust/config';
foreach(['/var/log/plugins','/usr/local/sbin','/etc/sanoid','/mnt/share']as$dir)if(!is_dir($dir))mkdir($dir,0755,true);
file_put_contents('/var/log/plugins/unRAID6-Sanoid.plg','<!DOCTYPE PLUGIN [<!ENTITY name "unRAID6-Sanoid">]><PLUGIN/>');chmod('/var/log/plugins/unRAID6-Sanoid.plg',0644);

const PACKAGE_DIRS=['/etc','/etc/sanoid','/usr','/usr/local','/usr/local/sbin'];
const PACKAGE_FILES=['/etc/sanoid/sanoid.conf','/etc/sanoid/sanoid.defaults.conf','/usr/local/sbin/findoid','/usr/local/sbin/sanoid','/usr/local/sbin/sleepymutex','/usr/local/sbin/syncoid'];
// The modes shipped inside sanoid.2.3.0.x86_64.tgz, or a correct installation.
function install(int $dirMode,int $fileMode){
    foreach(PACKAGE_FILES as$file){file_put_contents($file,str_ends_with($file,'.conf')?"[template_default]\n":'#!/bin/sh');chmod($file,$fileMode);}
    foreach(PACKAGE_DIRS as$dir){chmod($dir,$dirMode);}
}
function mentions(array $detection,string $text): bool {return str_contains(implode(' ',$detection['issues']),$text);}
function probes(){foreach(['sanoid','syncoid']as$name){expectProcess('/usr/local/sbin/'.$name,['--version'],"$name version 2.3.0");expectProcess('/usr/local/sbin/'.$name,['--help'],$name==='sanoid'?'--configdir --readonly --take-snapshots --prune-snapshots --cache-dir --run-dir --force-update':'--identifier --no-clone-handling --no-rollback --recvoptions --no-resume --compress --sshoption');}}

check('world-writable package names every path, offers one repair and runs nothing',function(){
    install(0777,0777);$d=zfsmProtectionDetection();
    same([],$GLOBALS['test_calls']);same(false,$d['compatible']);same(null,$d['sanoid']);
    same('untrusted',$d['trust']['files']['sanoid']['status']);same('/usr/local/sbin/syncoid',$d['trust']['files']['syncoid']['path']);
    $all=array_merge(PACKAGE_DIRS,PACKAGE_FILES);sort($all,SORT_STRING);
    same($all,array_column($d['trust']['problems'],'path'));
    same('chmod go-w '.implode(' ',$all),$d['trust']['command']);same(false,$d['trust']['manual']);
    same(true,mentions($d,'Both trusted Sanoid and Syncoid executables are required.'));
    same(true,mentions($d,'/usr/local/sbin/sanoid is writable by group or others (mode 0777)'));
});
check('applying the offered repair makes the backend trusted',function(){
    install(0777,0777);$command=zfsmProtectionDetection()['trust']['command'];
    foreach(array_slice(explode(' ',$command),2)as$path)chmod($path,(fileperms($path)&07777)&~0022);
    probes();$d=zfsmProtectionDetection();same(true,$d['compatible']);same(null,$d['trust']);same('/etc/sanoid/sanoid.defaults.conf',zfsmSanoidDefaultsFile());
});
check('healthy installation reports nothing to repair',function(){install(0755,0755);probes();$d=zfsmProtectionDetection();same(null,$d['trust']);same(false,mentions($d,'Untrusted'));});
check('loose defaults are reported although the executables are trusted',function(){
    install(0755,0755);chmod('/etc/sanoid/sanoid.defaults.conf',0666);probes();$d=zfsmProtectionDetection();
    same(true,$d['compatible']);same('trusted',$d['trust']['files']['sanoid']['status']);
    same('chmod go-w /etc/sanoid/sanoid.defaults.conf',$d['trust']['command']);same(true,mentions($d,'sanoid.defaults.conf is writable'));
});
check('a loose user configuration alone is not reported',function(){install(0755,0755);chmod('/etc/sanoid/sanoid.conf',0666);probes();same(null,zfsmProtectionDetection()['trust']);});
check('loose package programs that Director never runs are not reported alone',function(){
    install(0755,0755);chmod('/usr/local/sbin/findoid',0777);chmod('/usr/local/sbin/sleepymutex',0777);probes();same(null,zfsmProtectionDetection()['trust']);
});
check('a fault chmod go-w cannot repair gets no command',function(){
    install(0755,0755);chmod('/usr/local/sbin/syncoid',0644);$d=zfsmProtectionDetection();
    same('trusted',$d['trust']['files']['sanoid']['status']);same('untrusted',$d['trust']['files']['syncoid']['status']);
    same([['path'=>'/usr/local/sbin/syncoid','reason'=>'is not executable']],$d['trust']['problems']);
    same(null,$d['trust']['command']);same(true,$d['trust']['manual']);
});
check('a missing executable is reported as missing, not as untrusted',function(){
    install(0755,0755);unlink('/usr/local/sbin/syncoid');$d=zfsmProtectionDetection();
    same('missing',$d['trust']['files']['syncoid']['status']);same([],$d['trust']['problems']);same(null,$d['trust']['command']);
    same(true,mentions($d,'syncoid was not found. Looked for: /usr/local/sbin/syncoid, '));
});
check('a link into user data is reported without a command that would change it',function(){
    install(0755,0755);file_put_contents('/mnt/share/syncoid','#!/bin/sh');chmod('/mnt/share/syncoid',0777);chmod('/mnt/share',0777);
    unlink('/usr/local/sbin/syncoid');symlink('/mnt/share/syncoid','/usr/local/sbin/syncoid');$d=zfsmProtectionDetection();
    same(true,in_array('/mnt/share/syncoid',array_column($d['trust']['problems'],'path'),true));
    same(null,$d['trust']['command']);same(true,$d['trust']['manual']);same([],$GLOBALS['test_calls']);
});
check('the offered command saved in the go file does not block managed schedules',function(){
    // The packaged sanoid.conf has a script hook, which makes any External Sanoid entry need review.
    install(0777,0777);$command=zfsmProtectionDetection()['trust']['command'];
    install(0755,0755);file_put_contents('/etc/sanoid/sanoid.conf',"[template_scripts]\npre_snapshot_script = /path/to/script.sh\n");
    if(!is_dir('/boot/config'))mkdir('/boot/config',0755,true);
    $GLOBALS['zfsm_protection_scan_roots']=[];$GLOBALS['zfsm_protection_scan_patterns']=[];
    file_put_contents('/boot/config/go',"#!/bin/bash\n$command\n");
    $schedules=zfsmProtectionSchedules();same([],$schedules['external']);zfsmProtectionCheckSchedules('pool/data',$schedules);
    foreach(['/usr/local/sbin/sanoid --cron',$command.'; /usr/local/sbin/sanoid --cron',$command.' && /usr/local/sbin/sanoid --cron']as$line){
        file_put_contents('/boot/config/go',"#!/bin/bash\n$line\n");same(1,count(zfsmProtectionSchedules()['external']));
    }
    // After a trailing backslash the chmod words are arguments of the previous command.
    file_put_contents('/boot/config/go',"#!/bin/bash\nwrapper \\\nchmod 755 /usr/local/sbin/sanoid\n");same(1,count(zfsmProtectionSchedules()['external']));
    unlink('/boot/config/go');
});
check('only a bare chmod of absolute paths is treated as harmless',function(){
    foreach(['chmod go-w /usr/local/sbin/sanoid','/bin/chmod 755 /etc/sanoid /usr/local/sbin/syncoid','chmod -R u+rwX,go-w /etc/sanoid']as$line)same(true,zfsmProtectionPermissionOnly($line));
    foreach(['chmod go-w /etc/sanoid | sanoid','chmod go-w $(sanoid) /etc','chmod go-w /etc/sanoid > /tmp/syncoid','chmod +x /boot/syncoid.sh & /boot/syncoid.sh','chmod go-w sanoid','chmod --reference=/etc/sanoid /usr','syncoid tank/a backup/a','* * * * * chmod go-w /etc/sanoid',"chmod go-w /etc/sanoid\nsanoid --cron"]as$line)same(false,zfsmProtectionPermissionOnly($line));
});
check('an unusually named target gets no command',function(){
    install(0755,0755);if(!is_dir('/usr/local/odd dir'))mkdir('/usr/local/odd dir',0755);
    file_put_contents('/usr/local/odd dir/syncoid','#!/bin/sh');chmod('/usr/local/odd dir/syncoid',0777);
    unlink('/usr/local/sbin/syncoid');symlink('/usr/local/odd dir/syncoid','/usr/local/sbin/syncoid');$d=zfsmProtectionDetection();
    same(null,$d['trust']['command']);same(true,$d['trust']['manual']);unlink('/usr/local/sbin/syncoid');
});
check('nothing is explained when the Sanoid plugin is not installed',function(){
    install(0777,0777);unlink('/var/log/plugins/unRAID6-Sanoid.plg');same(null,zfsmProtectionDetection()['trust']);
});
finishTests();
