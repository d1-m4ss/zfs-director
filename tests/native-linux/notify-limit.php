<?php
// The real process path of a notification: a stuck agent ends at the time limit, also when it left a
// child that holds the output open, and does not count as a failure; a script that fails does.
$GLOBALS['plugin_runtime']='/tmp/notify-limit-runtime';
require '/stand/src/backend/ZFSMOperations.php';
$script='/usr/local/emhttp/webGui/scripts/notify';@mkdir(dirname($script),0755,true);
function ensure($ok,$message){if(!$ok){fwrite(STDERR,$message."\n");exit(1);}}
foreach(['sleep 40','(sleep 40 &) ; exit 0','exit 3','exit 0']as$n=>$body){
    file_put_contents($script,"#!/bin/bash\n$body\n");chmod($script,0755);
    $start=microtime(true);$sent=zfsmUnraidNotify(['-e','ZFS Director','-s','test']);$took=microtime(true)-$start;
    ensure($sent===($n!==2),$body.': unexpected result');ensure($took<($n===0?11.5:4),$body.': took '.round($took,1).' s');
}
unlink($script);
echo json_encode(['pass'=>true])."\n";
