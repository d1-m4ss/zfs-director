<?php
/** One zfsmStreamDownload call against a fake helper; stdout is the response body. */
error_reporting(E_ALL);
set_error_handler(static function($level,$message,$file,$line){if(!(error_reporting()&$level))return false;throw new ErrorException($message,0,$level,$file,$line);});
foreach(['Error','Helpers','Audit','Jobs','RequestJobs']as$name)require '/stand/src/include/ZFSM'.$name.'.php';
[,$report,$GLOBALS['process_helper'],$request]=$argv;$request=json_decode($request,true);
$source=file_get_contents('/stand/src/include/ZFSMExplorer.php');
// The fake helper, and two seconds of silence instead of two minutes.
$source=str_replace(["return dirname(__DIR__).'/scripts/zfsm-files.pl';",'const ZFSM_STREAM_IDLE=120;'],['return $GLOBALS["process_helper"];','const ZFSM_STREAM_IDLE=2;'],$source);
eval(substr($source,5));
$GLOBALS['plugin_runtime']=dirname($report).'/runtime';$GLOBALS['plugin_state']=dirname($report).'/jobs';$GLOBALS['zfsm_boot_id']='native-test-boot';
$id=zfsmRequestJobBegin('downloadsnapshotselection',[])['id'];
$message=null;$started=microtime(true);
try{zfsmStreamDownload($request,'a.zip','application/zip');}catch(Throwable$error){$message=$error->getMessage();}
$seconds=microtime(true)-$started;clearstatcache();
$pid=is_file($request['pid'])?(int)file_get_contents($request['pid']):0;
file_put_contents($report,json_encode(['message'=>$message,'state'=>zfsmReadJob($id)['state'],'seconds'=>$seconds,'helper'=>$pid,'alive'=>$pid>0&&is_dir('/proc/'.$pid)]));
