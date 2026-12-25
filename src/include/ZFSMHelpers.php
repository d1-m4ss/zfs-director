<?php
/* Branding renamed to ZFS Director on 2026-10-16; GPL-2.0-or-later. */

// The inode persists between operations. Never unlink a lock to recover it:
// replacing it can create two independent kernel locks for the same pathname.
function zfsmOperationLockFailure($code,$owner=null) {
    $id=$GLOBALS['zfsm_audit_current_id']??null;
    if($id&&isset($GLOBALS['zfsm_audit_operations'][$id]))$GLOBALS['zfsm_audit_operations'][$id]['failure_details']=['stage'=>'acquiring_lock','error_code'=>$code];
    if($code==='lock_busy'&&$owner!==null&&$id&&isset($GLOBALS['zfsm_audit_operations'][$id]))$GLOBALS['zfsm_audit_operations'][$id]['failure_details']['lock_owner']=$owner;
    $messages=['lock_busy'=>'Another operation is running: the operation lock is held. Wait for it to finish and retry.',
        'lock_open_failed'=>'Operation lock unavailable: cannot open its file. Check backend permissions and lock storage.',
        'lock_unavailable'=>'Operation lock unavailable: file identity or kernel locking could not be verified.'];
    $held=$code==='lock_busy'&&is_array($owner)?"\nHeld by: ".($owner['comm']??'process').' (PID '.$owner['pid'].')':'';
    $running=$code==='lock_busy'&&is_array($owner)?zfsmOperationLockRunningNow($owner):null;
    return new RuntimeException($messages[$code].$held.($running!==null?"\n".$running:''));
}
// Best-effort description of the command/job currently holding the operation
// lock, for a human-readable busy message. Never a source of truth for
// locking itself; a mismatched or unreadable file is silently ignored.
function zfsmOperationLockDescribe($label,$subject=null,$job=null) {
    try{
        $dir=$GLOBALS['plugin_runtime']??null;if(!is_string($dir)||$dir==='')return;
        if(!is_dir($dir)&&!@mkdir($dir,0700,true))return;
        if(is_link($dir))return;
        $file=$dir.'/lock-owner.json';if(is_link($file))return;
        @file_put_contents($file,json_encode(['label'=>(string)$label,'subject'=>$subject!==null?(string)$subject:null,'job'=>is_string($job)&&preg_match('/^[0-9]{8}-[0-9]{6}-[a-f0-9]{12}$/D',$job)?$job:null,'pid'=>getmypid(),'started'=>time()],JSON_THROW_ON_ERROR),LOCK_EX);
    }catch(Throwable$error){}
}
function zfsmOperationLockForget() {
    $dir=$GLOBALS['plugin_runtime']??null;if(!is_string($dir)||$dir==='')return;
    $file=$dir.'/lock-owner.json';if(!is_file($file)||is_link($file)||filesize($file)>4096)return;
    // Remove only our own description, never another holder's.
    $data=json_decode((string)@file_get_contents($file),true);
    if(is_array($data)&&($data['pid']??null)===getmypid())@unlink($file);
}
/** Only trusted when the file's PID matches the real kernel lock owner. */
function zfsmOperationLockRunningNow($owner) {
    try{
        if(!is_array($owner)||!is_int($owner['pid']??null))return null;
        $dir=$GLOBALS['plugin_runtime']??null;if(!is_string($dir)||$dir==='')return null;
        $file=$dir.'/lock-owner.json';
        if(is_link($file)||!is_file($file)||filesize($file)>4096)return null;
        $data=json_decode(file_get_contents($file),true,4,JSON_THROW_ON_ERROR);
        if(!is_array($data)||($data['pid']??null)!==$owner['pid']||!is_string($data['label']??null)||$data['label']===''||!is_int($data['started']??null))return null;
        $minutes=max(0,(int)round((time()-$data['started'])/60));
        $subject=is_string($data['subject']??null)&&$data['subject']!==''?' '.$data['subject']:'';
        return 'Running now: '.$data['label'].$subject.' ('.$minutes.' min)';
    }catch(Throwable$error){return null;}
}
// UX-012: who holds the operation lock right now, for the "operation running" bar. Read-only:
// it never takes the lock, so it cannot delay the operation it describes. The description is
// used only when its PID is the real kernel lock owner. Null when the lock is free or unknown.
function zfsmOperationLockStatus(): ?array {
    try{
        $file=$GLOBALS['plugin_lock']??null;if(!is_string($file)||is_link($file)||!is_file($file))return null;
        $h=@fopen($file,'r');if(!$h)return null;$opened=fstat($h);fclose($h);
        $owner=zfsmOperationLockOwner($opened);if($owner===null)return null;
        $status=['label'=>null,'subject'=>null,'job'=>null,'minutes'=>null];
        $dir=$GLOBALS['plugin_runtime']??null;$desc=is_string($dir)?$dir.'/lock-owner.json':null;
        if($desc&&!is_link($desc)&&is_file($desc)&&filesize($desc)<=4096){
            $data=json_decode((string)file_get_contents($desc),true,4);
            if(is_array($data)&&($data['pid']??null)===$owner['pid']&&is_string($data['label']??null)&&$data['label']!==''&&is_int($data['started']??null))
                $status=['label'=>$data['label'],'subject'=>is_string($data['subject']??null)&&$data['subject']!==''?$data['subject']:null,'job'=>is_string($data['job']??null)?$data['job']:null,'minutes'=>max(0,(int)floor((time()-$data['started'])/60))];
        }
        return $status;
    }catch(Throwable$error){return null;}
}
// The worker takes the same lock briefly for each pending job. A user request
// waits a few seconds for such a short hold instead of failing at once.
function zfsmAcquireOperationLockWaiting($file,$seconds=5.0) {
    $deadline=microtime(true)+$seconds;
    while(microtime(true)<$deadline){$h=zfsmAcquireOperationLock($file,true);if($h!==null)return $h;usleep(100000);}
    return zfsmAcquireOperationLock($file);
}
/** Match an observed Linux whole-file flock, never a waiter or another inode. */
function zfsmOperationLockPid($locks,$opened) {
    if(!is_string($locks)||strlen($locks)>1048576||PHP_INT_SIZE<8||!is_int($opened['dev']??null)||!isset($opened['ino']))return null;
    $dev=$opened['dev'];$major=(($dev>>8)&0xfff)|(($dev>>32)&0xfffff000);$minor=($dev&0xff)|(($dev>>12)&0xffffff00);
    foreach(explode("\n",$locks)as$line){
        if(!preg_match('/^[0-9]+: +FLOCK +ADVISORY +WRITE +([1-9][0-9]{0,9}) +([0-9a-f]{1,8}):([0-9a-f]{1,8}):([0-9]+) +0 +EOF$/iD',$line,$m))continue;
        if(hexdec($m[2])===$major&&hexdec($m[3])===$minor&&$m[4]===(string)$opened['ino']&&(int)$m[1]<=2147483647)return (int)$m[1];
    }
    return null;
}
/** Best-effort snapshot only; never changes locking or reads process arguments. */
function zfsmOperationLockOwner($opened) {
    try{
        if(PHP_OS_FAMILY!=='Linux')return null;
        $pid=zfsmOperationLockPid(@file_get_contents('/proc/locks',false,null,0,1048577),$opened);
        if($pid===null)return null;
        $comm=@file_get_contents('/proc/'.$pid.'/comm',false,null,0,17);
        $comm=is_string($comm)?rtrim($comm,"\n"):null;
        if(!is_string($comm)||!preg_match('/^[A-Za-z0-9_.+-]{1,15}$/D',$comm))$comm=null;
        // Release/exit during inspection must not manufacture a stale owner.
        if(zfsmOperationLockPid(@file_get_contents('/proc/locks',false,null,0,1048577),$opened)!==$pid)return null;
        return ['pid'=>$pid,'comm'=>$comm];
    }catch(Throwable$error){return null;}
}
function zfsmAcquireOperationLock($file,$allowBusy=false) {
    if(!is_string($file)||$file===''||str_contains($file,"\0"))throw zfsmOperationLockFailure('lock_open_failed');
    clearstatcache(true,$file);$before=@lstat($file);
    if(is_link($file)||($before&&($before['mode']&0170000)!==0100000))throw zfsmOperationLockFailure('lock_unavailable');
    // e prevents unrelated exec children retaining this descriptor. Owned
    // mutation subprocesses deliberately receive FD3 from their supervisor.
    $h=@fopen($file,'ce');if(!$h)throw zfsmOperationLockFailure('lock_open_failed');
    try{
        clearstatcache(true,$file);$path=@lstat($file);$opened=fstat($h);
        if(!$path||!$opened||($path['mode']&0170000)!==0100000||$path['dev']!==$opened['dev']||$path['ino']!==$opened['ino']||($before&&($before['dev']!==$path['dev']||$before['ino']!==$path['ino'])))throw zfsmOperationLockFailure('lock_unavailable');
        $blocked=0;if(!@flock($h,LOCK_EX|LOCK_NB,$blocked)){if($blocked&&$allowBusy){fclose($h);return null;}throw zfsmOperationLockFailure($blocked?'lock_busy':'lock_unavailable',$blocked?zfsmOperationLockOwner($opened):null);}
        clearstatcache(true,$file);$after=@lstat($file);if(!$after||$after['dev']!==$opened['dev']||$after['ino']!==$opened['ino']||($after['mode']&0170000)!==0100000)throw zfsmOperationLockFailure('lock_unavailable');
        return $h;
    }catch(Throwable$e){fclose($h);throw $e;}
}

// Single source of truth for settings fields: default, type and (for the
// couple of fields whose .cfg/runtime name differs from the settings field
// name) the mapping between them. Used by loadConfig, zfsmSettingsFields,
// zfsmValidateSettings (ZFSMSettings.php) and zfsmProtectionSettings
// (ZFSMProtection.php) so a new field cannot be hand-listed in one place and
// silently dropped in another.
function zfsmSettingsSchema(): array {
	return [
		'refresh_hdd'            => ['type' => 'int',    'default' => 0],
		'refresh_ssd'            => ['type' => 'int',    'default' => 30],
		'lazy_load'              => ['type' => 'int',    'default' => 0],
		'sanoid_integration'     => ['type' => 'bool',   'default' => 0],
		'destructive_mode'       => ['type' => 'int',    'default' => 0],
		'exclusion'              => ['type' => 'string', 'default' => '', 'runtime_key' => 'dataset_exclusion', 'legacy_key' => 'exclussion', 'blank_is_empty' => true],
		'directory_listing'      => ['type' => 'list',   'default' => []],
		'snap_max_days_alert'    => ['type' => 'int',    'default' => 30],
		'snap_prefix'            => ['type' => 'string', 'default' => ''],
		'snap_pattern'           => ['type' => 'string', 'default' => 'Y-m-d-His'],
		'space_warning_percent'  => ['type' => 'int',    'default' => 80, 'optional' => true],
		'space_critical_percent' => ['type' => 'int',    'default' => 90, 'optional' => true],
		'replication_lag_hours'  => ['type' => 'int',    'default' => 24, 'optional' => true],
		// How long finished jobs are kept: 1, 7 or 30 days, or 0 = always.
		'job_retention_days'     => ['type' => 'int',    'default' => 7,  'optional' => true],
		'menu_location'          => ['type' => 'string', 'default' => 'Main:2', 'optional' => true, 'values' => ['Main:2', 'Utilities']],
	];
}

function loadConfig($config) {
	$config = is_array($config) ? $config : [];
	$general = is_array($config['general'] ?? null) ? $config['general'] : [];
	$zfsm_ret = [];
	// A saved single refresh_interval applies to both disk types until they are set. The old key stays for a downgrade.
	if (isset($general['refresh_interval'])) $general += ['refresh_hdd' => $general['refresh_interval'], 'refresh_ssd' => $general['refresh_interval']];
	foreach (zfsmSettingsSchema() as $field => $spec) {
		$key = $field;
		if (isset($spec['legacy_key']) && !isset($general[$key]) && isset($general[$spec['legacy_key']]) && $general[$spec['legacy_key']] !== '') {
			$general[$key] = $general[$spec['legacy_key']];
		}
		$raw = $general[$key] ?? null;
		$runtime_key = $spec['runtime_key'] ?? $field;
		switch ($spec['type']) {
			case 'int': $zfsm_ret[$runtime_key] = isset($raw) ? intval($raw) : $spec['default']; break;
			case 'bool': $zfsm_ret[$runtime_key] = (string)($raw ?? '0') === '1' ? 1 : 0; break;
			case 'list': $zfsm_ret[$runtime_key] = (!isset($raw) || $raw === '') ? [] : preg_split('/\r\n|\r|\n/', $raw); break;
			default:
				$value = (!isset($raw) || $raw === '' || (!empty($spec['blank_is_empty']) && $raw === ' ')) ? $spec['default'] : $raw;
				$zfsm_ret[$runtime_key] = (isset($spec['values']) && !in_array($value, $spec['values'], true)) ? $spec['default'] : $value;
		}
	}
	return $zfsm_ret;
}


	  
	
/** Feed pipes without blocking on a child that writes before reading stdin. */
function zfsmProcessInput($process, $pipes, $input, $deadline = null, $limits = [1=>67108864, 2=>65536]) {
	$output = [1=>'', 2=>'']; $offset = 0; $length = strlen($input);
	foreach ($pipes as $pipe) stream_set_blocking($pipe, false);
	while ($offset < $length) {
		if ($deadline !== null && microtime(true) >= $deadline) throw new RuntimeException('Process input timed out');
		$read = []; foreach ([1,2] as $index) if (isset($pipes[$index]) && !feof($pipes[$index])) $read[] = $pipes[$index];
		$write = [$pipes[0]]; $except = null;
		if (@stream_select($read, $write, $except, 0, 200000) === false) throw new RuntimeException('Unable to communicate with process');
		foreach ($read as $pipe) {
			$index = $pipe === $pipes[1] ? 1 : 2;
			$bytes = fread($pipe, 65536);
			if ($bytes === false) throw new RuntimeException('Unable to read process output');
			$output[$index] .= $bytes;
			if (strlen($output[$index]) > $limits[$index]) throw new RuntimeException('Process output exceeds the supported size');
		}
		if ($write) {
			$written = @fwrite($pipes[0], substr($input, $offset, 65536));
			if ($written === false || $written === 0) throw new RuntimeException('Unable to send process input');
			$offset += $written;
		}
	}
	return $output;
}

/**
 * True for a rotating disk, false for flash storage, null when the block device cannot be resolved.
 * Reads sysfs, device links and Unraid's disks.ini only, so no disk is touched or woken.
 */
function zfsmDeviceRotational(string $name, string $sys, string $disks_ini, string $dev = '/dev', int $depth = 0): ?bool {
	// A loop device or a zvol is backed by storage that this entry does not show.
	if ($depth > 8 || strlen($name) > 255 || !preg_match('/^[A-Za-z0-9][A-Za-z0-9:._+-]*$/D', $name) || preg_match('/^(loop|zd)[0-9]/', $name)) return null;
	// An Unraid array device has no sysfs link to its disk; emhttp names it in disks.ini.
	if (preg_match('/^md([0-9]+)p1$/D', $name, $md)) {
		$disks = is_file($disks_ini) ? (@parse_ini_file($disks_ini, true) ?: []) : [];
		$entry = null;
		foreach ($disks as $disk) if (($disk['deviceSb'] ?? null) === $name) $entry = $disk;
		$entry ??= $disks['disk'.$md[1]] ?? null;
		// An emulated or missing disk is read from the other array members, which this entry does not show.
		$device = ($entry['status'] ?? null) === 'DISK_OK' ? ($entry['device'] ?? null) : null;
		return is_string($device) && $device !== '' ? zfsmDeviceRotational($device, $sys, $disks_ini, $dev, $depth + 1) : null;
	}
	if (!file_exists($sys.'/class/block/'.$name)) {
		// zpool may show a udev or mapper name; follow its link to the node it stands for.
		foreach (['disk/by-id', 'disk/by-partuuid', 'disk/by-path', 'mapper'] as $directory) {
			$link = $dev.'/'.$directory.'/'.$name;
			if (!is_link($link)) continue;
			$target = realpath($link);
			return $target !== false && dirname($target) === realpath($dev) ? zfsmDeviceRotational(basename($target), $sys, $disks_ini, $dev, $depth + 1) : null;
		}
		return null;
	}
	$path = realpath($sys.'/class/block/'.$name);
	if ($path === false) return null;
	if (is_file($path.'/partition')) $path = dirname($path);
	$slaves = is_dir($path.'/slaves') ? array_values(array_diff(scandir($path.'/slaves') ?: [], ['.', '..'])) : [];
	if ($slaves) {
		$result = false;
		foreach ($slaves as $slave) {
			$one = zfsmDeviceRotational($slave, $sys, $disks_ini, $dev, $depth + 1);
			if ($one === true) return true;
			if ($one === null) $result = null;
		}
		return $result;
	}
	// A virtual device without slaves (nbd, rbd, drbd) reports nothing about its real storage.
	if (str_starts_with($path, realpath($sys).'/devices/virtual/block/')) return null;
	$value = is_file($path.'/queue/rotational') ? trim((string)file_get_contents($path.'/queue/rotational')) : '';
	return $value === '1' ? true : ($value === '0' ? false : null);
}

/**
 * 'hdd' when any member rotates, 'ssd' only when every member is proven not to, otherwise 'unknown'.
 * $devices is the newline separated member list of `zpool status`.
 */
function zfsmPoolMedia($devices, string $sys = '/sys', string $disks_ini = '/var/local/emhttp/disks.ini', string $dev = '/dev'): string {
	$result = null;
	foreach (explode("\n", (string)$devices) as $name) {
		// Layout rows are not devices; a distributed spare lives on disks that are already listed.
		if ($name === '' || preg_match('/^(mirror|raidz[1-3]?|draid[1-3]?(:[0-9]+[dcs])*|spare|replacing|indirect)-[0-9]+(-[0-9]+)?$/D', $name)) continue;
		$one = zfsmDeviceRotational($name, $sys, $disks_ini, $dev);
		if ($one === true) return 'hdd';
		$result = $one === null || $result === 'unknown' ? 'unknown' : 'ssd';
	}
	return $result ?? 'unknown';
}

/** A failed transport must not leave a child holding the mutation lock. */
function zfsmAbortProcess($process, $pipes) {
	@proc_terminate($process);
	foreach ($pipes as $pipe) if (is_resource($pipe)) @fclose($pipe);
	$deadline = microtime(true) + 0.2;
	do { $status = proc_get_status($process); if (!$status['running']) break; usleep(10000); } while (microtime(true) < $deadline);
	if ($status['running']) @proc_terminate($process, 9);
	@proc_close($process);
}

function runProcess($command, $args = array(), $stdin = null, $separateError = false) {
	$descriptor_spec = array(
		0 => array('pipe', 'r'),
		1 => array('pipe', 'w'),
		2 => $separateError ? array('pipe', 'w') : array('redirect', 1)
	);
	$cmd = array_merge(array($command), array_values($args));
	if (is_resource($GLOBALS['zfsm_operation_lock_handle'] ?? null)) $descriptor_spec[3]=$GLOBALS['zfsm_operation_lock_handle'];
	// HTTP inventory gets a shared wall-clock budget, including blocked ZFS CLI
	// calls. Never apply a timeout to administrative/mutating commands.
	$inventory_deadline = $GLOBALS['zfsm_inventory_deadline'] ?? null;
	if ($inventory_deadline !== null) {
		$remaining = $inventory_deadline - microtime(true);
		if ($remaining <= 0) throw new RuntimeException('ZFS inventory timed out');
		$timeout = is_executable('/usr/bin/timeout') ? '/usr/bin/timeout' : '/bin/timeout';
		if (!is_executable($timeout)) throw new RuntimeException('The system timeout utility is unavailable');
		$duration = number_format(max(0.001, $remaining), 3, '.', '').'s';
		$cmd = array_merge(array($timeout, '--signal=TERM', '--kill-after=2s', $duration), $cmd);
	}
	$pipes = array();
	$process = @proc_open($cmd, $descriptor_spec, $pipes, null, null, array('bypass_shell' => true));

	if (!is_resource($process)) {
		return array('code' => ZFSM_ERR_UNABLE_TO_CREATE_PROC, 'output' => 'Unable to start '.basename($command));
	}

	$output = ''; $captured_error = ''; $code = -1; $output_overflow = false;
	try {
		if ($separateError) {
			// Drain stdout and stderr concurrently with bounded memory. stderr is
			// discarded on success and appended (max 64 KiB) only for a failed command.
			$stdin_text = is_string($stdin) ? $stdin : ''; $offset = 0; $length = strlen($stdin_text);
			if ($length === 0) { fclose($pipes[0]); unset($pipes[0]); }
			foreach ([0, 1, 2] as $index) if (isset($pipes[$index])) stream_set_blocking($pipes[$index], false);
			$out_limit = 67108864; $err_limit = 65536; $err_drained = 0; $err_drain_limit = 16777216;
			// Allow /usr/bin/timeout (--kill-after=2s) to terminate the child group
			// cleanly before PHP aborts the wrapper process.
			$hard_deadline = $inventory_deadline !== null ? $inventory_deadline + 2.5 : null;
			while (true) {
				if ($hard_deadline !== null && microtime(true) >= $hard_deadline) throw new RuntimeException('ZFS inventory timed out');
				$read = array(); foreach ([1, 2] as $index) if (isset($pipes[$index]) && !feof($pipes[$index])) $read[] = $pipes[$index];
				$write = array(); if (isset($pipes[0]) && $offset < $length) $write[] = $pipes[0];
				$except = null;
				if ($read || $write) {
					$ready = @stream_select($read, $write, $except, 0, 100000);
					if ($ready === false) {
						$last_error = error_get_last();
						if (is_array($last_error) && str_contains((string)($last_error['message'] ?? ''), 'Interrupted system call')) continue;
						throw new RuntimeException('Unable to communicate with process');
					}
				} else usleep(10000);
				foreach ($read as $pipe) {
					$chunk = fread($pipe, 65536);
					if ($chunk === false) throw new RuntimeException('Unable to read process output');
					if ($chunk === '') continue;
					if (isset($pipes[1]) && $pipe === $pipes[1]) {
						if (strlen($output) + strlen($chunk) > $out_limit) { $output_overflow = true; throw new RuntimeException('Process output exceeds the supported size'); }
						$output .= $chunk;
					} else {
						$err_drained += strlen($chunk);
						if (strlen($captured_error) < $err_limit) $captured_error .= substr($chunk, 0, $err_limit - strlen($captured_error));
					}
				}
				if ($write) {
					$written = @fwrite($pipes[0], substr($stdin_text, $offset, 65536));
					if ($written === false || $written === 0) {
						// Child may have exited early with an error message; stop writing
						// and continue draining stdout/stderr so its real exit code survives.
						fclose($pipes[0]); unset($pipes[0]);
					} else {
						$offset += $written;
					}
				}
				if (isset($pipes[0]) && $offset >= $length) { fclose($pipes[0]); unset($pipes[0]); }
				$status = proc_get_status($process);
				if (!$status['running']) { $code = $status['exitcode']; break; }
			}
			// Bounded post-exit drain using stream_select so transient EAGAIN does
			// not truncate buffered output and a stuck descendant cannot hang stderr.
			$drain_deadline = microtime(true) + 2.0;
			if ($hard_deadline !== null) $drain_deadline = min($drain_deadline, $hard_deadline);
			while (true) {
				$read = array();
				foreach ([1, 2] as $index) {
					if (!isset($pipes[$index])) continue;
					if (feof($pipes[$index]) || ($index === 2 && $err_drained >= $err_drain_limit)) {
						fclose($pipes[$index]); unset($pipes[$index]); continue;
					}
					$read[] = $pipes[$index];
				}
				if (!$read || microtime(true) >= $drain_deadline) break;
				$write = null; $except = null;
				$ready = @stream_select($read, $write, $except, 0, 50000);
				if ($ready === false) {
					$last_error = error_get_last();
					if (is_array($last_error) && str_contains((string)($last_error['message'] ?? ''), 'Interrupted system call')) continue;
					break;
				}
				if ($ready === 0) continue;
				foreach ($read as $pipe) {
					$chunk = fread($pipe, 65536);
					if ($chunk === false) throw new RuntimeException('Unable to read process output');
					if ($chunk === '') continue;
					if (isset($pipes[1]) && $pipe === $pipes[1]) {
						if (strlen($output) + strlen($chunk) > $out_limit) { $output_overflow = true; throw new RuntimeException('Process output exceeds the supported size'); }
						$output .= $chunk;
					} else {
						$err_drained += strlen($chunk);
						if (strlen($captured_error) < $err_limit) $captured_error .= substr($chunk, 0, $err_limit - strlen($captured_error));
					}
				}
			}
			foreach ([0, 1, 2] as $index) if (isset($pipes[$index])) { fclose($pipes[$index]); unset($pipes[$index]); }
			$closed = proc_close($process); $process = null; if ($code < 0) $code = $closed;
		} else {
			$prefetched = zfsmProcessInput($process, $pipes, $stdin ?? '', $inventory_deadline);
			fclose($pipes[0]); unset($pipes[0]);
			stream_set_blocking($pipes[1], true);
			$remaining_output = stream_get_contents($pipes[1]);
			if ($remaining_output === false) throw new RuntimeException('Unable to read process output');
			$output = $prefetched[1].$remaining_output;
			fclose($pipes[1]); unset($pipes[1]);
			$code = proc_close($process); $process = null;
		}
	} catch (Throwable $error) {
		if (is_resource($process)) zfsmAbortProcess($process, $pipes);
		if ($output_overflow) {
			if ($inventory_deadline !== null) throw new RuntimeException('ZFS inventory output exceeds the supported size; output rejected');
			return ['code'=>ZFSM_ERR_UNABLE_TO_CREATE_PROC, 'output'=>'Process stdout exceeded the supported size; output rejected'];
		}
		if ($inventory_deadline !== null) throw new RuntimeException('ZFS inventory transport failed or timed out');
		// Native output and input may contain key material; expose no payload.
		return ['code'=>ZFSM_ERR_UNABLE_TO_CREATE_PROC, 'output'=>'Unable to communicate with '.basename($command)];
	}
	if ($inventory_deadline !== null && in_array($code, array(124, 137), true)) throw new RuntimeException('ZFS inventory timed out while running '.basename($command));
	if ($separateError && $code !== 0 && trim($captured_error) !== '') $output .= (($output === '' || str_ends_with($output, "\n")) ? '' : "\n").$captured_error;

	$answer=array('code' => $code, 'output' => trim((string)$output));
	if(function_exists('zfsmAuditRecordFailure'))zfsmAuditRecordFailure($command,$args,$answer);
	return $answer;
}

function commandAnswer($subject, $result) {
	$answer = array('succeeded' => array(), 'failed' => array());
	if (($result['code'] ?? 1) === 0) {
		$answer['succeeded'][$subject] = 0;
	} else {
		if(function_exists('zfsmAuditRecordFailure'))zfsmAuditRecordFailure(null,[],$result);
		$message = trim((string)($result['output'] ?? ''));
		$answer['failed'][$subject] = $message !== '' ? $message : (int)($result['code'] ?? 1);
	}
	return $answer;
}
	
function zfsmExactZfsBytes($value): string {
	if (!is_string($value) || strlen($value) > 64 || !preg_match('/^(0|[1-9][0-9]{0,18})([KMGTPE]?)(?:B)?$/iD', $value, $match)) throw new InvalidArgumentException('Use whole bytes or an integer K/M/G/T/P/E size.');
	$digits = $match[1]; $power = $match[2] === '' ? 0 : strpos('KMGTPE', strtoupper($match[2])) + 1;
	for ($n = 0; $n < $power; $n++) {
		$carry = 0; $next = '';
		for ($i = strlen($digits) - 1; $i >= 0; $i--) { $v = (int)$digits[$i] * 1024 + $carry; $next = ($v % 10).$next; $carry = intdiv($v, 10); }
		while ($carry) { $next = ($carry % 10).$next; $carry = intdiv($carry, 10); }
		$digits = ltrim($next, '0') ?: '0';
	}
	if (strlen($digits) > 19 || (strlen($digits) === 19 && strcmp($digits, '9223372036854775807') > 0)) throw new InvalidArgumentException('Size exceeds the supported exact integer range.');
	return $digits;
}
function zfsmVolumeSizeBytes($value): string {
	$bytes = zfsmExactZfsBytes($value);
	if ($bytes === '0') throw new InvalidArgumentException('Volume size must be greater than zero.');
	return $bytes;
}
function zfsmDecimalModulo(string $digits, int $divisor): int {
	$remainder = 0;
	for ($i = 0, $n = strlen($digits); $i < $n; $i++) $remainder = ($remainder * 10 + (int)$digits[$i]) % $divisor;
	return $remainder;
}
function zfsmVolumeBlockSizeBytes($value): string {
	$bytes = zfsmExactZfsBytes($value);
	if (strlen($bytes) > 9 || (int)$bytes < 512 || (int)$bytes > 16777216 || (((int)$bytes) & (((int)$bytes) - 1)) !== 0) throw new InvalidArgumentException('Volume block size must be a power of two between 512 bytes and 16 MiB.');
	return $bytes;
}

function cleanZFSCreateDatasetParams($params) {
	$retParams = is_array($params) ? $params : array();
	$type = array_key_exists('type', $retParams) ? $retParams['type'] : 'filesystem';
	if (!is_string($type) || !in_array($type, ['filesystem', 'volume'], true)) throw new InvalidArgumentException('Dataset type must be filesystem or volume');
	unset($retParams['type']);
	$encryption = array_key_exists('encryption', $retParams) ? $retParams['encryption'] : 'inherit';
	if (!is_string($encryption) || !in_array($encryption, ['inherit','new-root','no','yes'], true)) throw new InvalidArgumentException('Encryption must inherit from the parent or create a new root');

	unset($retParams['zpool']);
	unset($retParams['name']);
	if ($type === 'volume') {
		foreach (['mount', 'mountpoint', 'atime', 'casesensitivity', 'quota', 'quotaunit', 'recordsize', 'xattr'] as $unsupported) {
			if (array_key_exists($unsupported, $retParams) && $retParams[$unsupported] !== '') throw new InvalidArgumentException('Filesystem property is not supported on a volume: '.$unsupported);
			unset($retParams[$unsupported]);
		}
		if (!isset($retParams['volsize']) || !is_string($retParams['volsize']) || $retParams['volsize'] === '') throw new InvalidArgumentException('Volume size is required for a volume');
		$retParams['volsize'] = zfsmVolumeSizeBytes($retParams['volsize']);
		if (array_key_exists('volblocksize', $retParams)) {
			if (!is_string($retParams['volblocksize'])) throw new InvalidArgumentException('Volume block size must be a string.');
			if ($retParams['volblocksize'] === '' || $retParams['volblocksize'] === 'inherit') unset($retParams['volblocksize']);
			else $retParams['volblocksize'] = zfsmVolumeBlockSizeBytes($retParams['volblocksize']);
		}
		if (array_key_exists('volblocksize', $retParams)) {
			if (strlen($retParams['volsize']) < 10 && (int)$retParams['volsize'] < (int)$retParams['volblocksize']) throw new InvalidArgumentException('Volume size must be at least the volume block size.');
			if (zfsmDecimalModulo($retParams['volsize'], (int)$retParams['volblocksize']) !== 0) throw new InvalidArgumentException('Volume size must be a multiple of the volume block size.');
		}
		$sparse = array_key_exists('sparse', $retParams) ? $retParams['sparse'] : false;
		if (in_array($sparse, [true, 1, '1'], true)) $retParams['sparse'] = '1';
		elseif (in_array($sparse, [false, 0, '0', '', null], true)) unset($retParams['sparse']);
		else throw new InvalidArgumentException('Sparse volume must be yes or no');
	} else {
		foreach (['volsize', 'volblocksize', 'sparse'] as $volumeOnly) if (array_key_exists($volumeOnly, $retParams)) throw new InvalidArgumentException('Volume options require type volume');
	}

	foreach ($retParams as $key => $value):
		if ($value == 'inherit'):
			unset($retParams[$key]);
		endif;
	endforeach;
		
	if ($type === 'filesystem') {
		if (($retParams['mount'] ?? 'yes') == 'no'):
			$retParams['mountpoint'] = 'none';
		else:
			if (!isset($retParams['mountpoint']) || $retParams['mountpoint'] == ''):
				unset($retParams['mountpoint']);
			endif;
		endif;
		unset($retParams['mount']);
		if (!isset($retParams['quota']) || $retParams['quota'] == '' || $retParams['quota'] == '0'):
			unset($retParams['quota']);
		else:
			$retParams['quota'] = $retParams['quota'].$retParams['quotaunit'];
		endif;
		unset($retParams['quotaunit']);
	} else unset($retParams['mount']);

	if (in_array($encryption, ['inherit','no'], true)):
		unset($retParams['encryption']);
		unset($retParams['passphrase'], $retParams['keyformat'], $retParams['keylocation']);
	else:
		$retParams['encryption'] = 'on';
		$retParams['keylocation'] = 'prompt';
		$retParams['keyformat'] = 'passphrase';
	endif;
		
	return $retParams;
}
	
function sortDatasetArray($datasetArray) {
	if (!is_array($datasetArray)) {
		return array();
	}

	if (isset($datasetArray['snapshots']) && is_array($datasetArray['snapshots']) && count($datasetArray['snapshots']) > 0):
		usort($datasetArray['snapshots'], function($item1, $item2) { 
			return ($item1['creation'] ?? 0) <=> ($item2['creation'] ?? 0);
		});
	endif;

	if (!isset($datasetArray['child']) || is_null($datasetArray['child']) || !is_array($datasetArray['child']) || count($datasetArray['child']) <= 0):
		return $datasetArray;
	endif;

	ksort($datasetArray['child']);
	
	foreach ($datasetArray['child'] as $dataset):
		if (is_array($dataset) && isset($dataset['name'])) {
			$datasetArray['child'][$dataset['name']] = sortDatasetArray($dataset);
		}
	endforeach;
	
	return $datasetArray;
}


?>
