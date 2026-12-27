<?php
/* Branding renamed to ZFS Director on 2026-10-16; GPL-2.0-or-later. */

// Unraid saves a notification first and then waits for mail and every agent, one after another. A stuck
// agent must not stop the monitor, so the script has its own short time limit; after that it counts as
// sent, because sending it again would only repeat the saved one.
// Its file is named after the event and the second, and a second one in that second is dropped without an
// error: the next notification waits for the next second.
function zfsmMonitorNotifySeconds(): float { return 8.0; }
function zfsmUnraidNotify(array $arguments): bool {
    static $last = null;
    // Not sent and not remembered: the warning goes out after the restart instead of holding up the stop.
    if (zfsmWorkerStopRequested()) return false;
    while ($last !== null && time() === $last) usleep(20000);
    $budget = $GLOBALS['zfsm_inventory_deadline'] ?? null;
    $deadline = $GLOBALS['zfsm_inventory_deadline'] = microtime(true) + zfsmMonitorNotifySeconds();
    try { $code = runProcess('/usr/local/emhttp/webGui/scripts/notify', $arguments, null, true)['code'] ?? 1; }
    catch (RuntimeException $error) { if (microtime(true) < $deadline) throw $error; $code = 124; }
    finally {
        $last = time();
        if ($budget === null) unset($GLOBALS['zfsm_inventory_deadline']); else $GLOBALS['zfsm_inventory_deadline'] = $budget;
    }
    if ($code !== 0 && microtime(true) >= $deadline) { error_log('ZFS Director: a notification agent did not finish in time.'); return true; }
    return $code === 0;
}

// Monitor state lives on the boot flash. When that is full or read-only the state is kept in RAM until a
// write works again: otherwise the same warning would be sent on every poll, or none at all.
function zfsmMonitorFallback(string $file): string {
    $copy = zfsmJobDirectory(zfsmJobDirectory($GLOBALS['plugin_runtime']).'/monitor-state').'/'.substr(hash('sha256', dirname($file)), 0, 12).'-'.basename($file);
    if (is_link($copy)) throw new RuntimeException('Monitor state cannot be a symlink');
    return $copy;
}
function zfsmMonitorStateFile(string $file): string { $copy = zfsmMonitorFallback($file); return is_file($copy) ? $copy : $file; }
function zfsmMonitorWriteState(string $file, array $data): void {
    $copy = zfsmMonitorFallback($file);
    try { zfsmJobAtomicWrite($file, $data); }
    catch (RuntimeException $error) {
        error_log('ZFS Director: monitor state could not be saved to the boot device and is kept in memory.');
        zfsmJobAtomicWrite($copy, $data); return;
    }
    if (is_file($copy)) @unlink($copy);
}
// Damaged state is kept under another name. When that fails it stays where it is and alerts go on: on
// a read-only flash with their state in RAM, otherwise the next write replaces it.
function zfsmMonitorSetAside(string $file, string $retained): void {
    if (@rename($file, $retained)) zfsmAuditSyncDirectory(dirname($file));
    else error_log('ZFS Director: damaged monitor state could not be set aside: '.basename($file));
}
function zfsmMonitorLock(string $file) {
    $lock = @fopen($file, 'c') ?: @fopen(zfsmMonitorFallback($file), 'c');
    return $lock && flock($lock, LOCK_EX) ? $lock : null;
}

function zfsmSendPoolNotification($pool, $severity, $reasons) {
    $level = $severity === 'error' ? 'alert' : 'warning';
    $label = $severity === 'error' ? 'Error' : ($severity === 'unknown' ? 'Monitoring unavailable' : 'Warning');
    $text = implode("\n", $reasons);
    return zfsmUnraidNotify([
        '-e', 'ZFS Director', '-s', 'ZFS pool '.$pool.': '.$label,
        '-d', 'Pool '.$pool.' requires attention.', '-m', $text, '-i', $level,
        '-l', '/Main/ZFSDirector?pool='.rawurlencode($pool).'&tab=pool-status'
    ]);
}

// Changed warning lists for the same pool are debounced: same-severity content changes within the window
// are delivered once; a severity change is delivered immediately. A transient refresh diagnostic never notifies.
function zfsmMonitorNotifyWindowSeconds(): int { return 300; }
function zfsmMonitorTransientDiagnostic(array $diagnostic): bool {
    if (($diagnostic['severity'] ?? 'unknown') !== 'unknown') return false;
    $reasons = array_values(array_filter(array_map('strval', $diagnostic['reasons'] ?? []), static fn($reason) => $reason !== ''));
    if (!$reasons) return false;
    foreach ($reasons as $reason) if (!str_contains($reason, 'refresh to collect a consistent result')) return false;
    return true;
}
// Persist only transitions, not every poll. The lock also prevents two
// overlapping monitor processes from sending the same warning.
function zfsmMonitorTransition($directory, $diagnostic, $send = null, $now = null) {
    $pool = $diagnostic['pool'] ?? '';
    if (!zfsmValidPoolName($pool)) throw new InvalidArgumentException('Invalid monitored pool');
    $now = $now ?? time();
    zfsmJobDirectory($directory);
    $file = $directory.'/health.json'; $notifyfile = $directory.'/notify.json'; $lockfile = $directory.'/health.lock';
    if (is_link($file) || is_link($lockfile) || is_link($notifyfile)) throw new RuntimeException('Monitor state cannot be a symlink');
    $lock = zfsmMonitorLock($lockfile);
    if (!$lock) throw new RuntimeException('Unable to lock monitor state');
    try {
        $savedfile = $file; $savednotify = $notifyfile;
        $file = zfsmMonitorStateFile($file); $notifyfile = zfsmMonitorStateFile($notifyfile);
        $state = []; $resetNotifications = false;
        if (is_file($file)) {
            try {
                if (filesize($file)>1048576) throw new RuntimeException('Monitor state is too large');
                $state = json_decode(file_get_contents($file), true, 512, JSON_THROW_ON_ERROR);
                if (!is_array($state)) throw new RuntimeException('Invalid monitor state');
                foreach ($state as $name=>$fingerprint) if (!zfsmValidPoolName($name) || !is_string($fingerprint) || preg_match('/^[a-f0-9]{64}$/D',$fingerprint)!==1) throw new RuntimeException('Invalid monitor transition');
            } catch (Throwable $error) {
                // A damaged dedup journal must not disable all future alerts.
                // Preserve its exact bytes, then rebuild transitions from fresh diagnostics.
                $retained=$file.'.corrupt-'.gmdate('Ymd-His').'-'.bin2hex(random_bytes(6));
                zfsmMonitorSetAside($file,$retained); $state=[]; $resetNotifications=true;
            }
        }
        $notifications = [];
        if (!$resetNotifications && is_file($notifyfile)) {
            try {
                if (filesize($notifyfile)>262144) throw new RuntimeException('Monitor notification state is too large');
                $notifications = json_decode(file_get_contents($notifyfile), true, 32, JSON_THROW_ON_ERROR);
                if (!is_array($notifications)) throw new RuntimeException('Invalid monitor notification state');
                foreach ($notifications as $name=>$entry) if (!zfsmValidPoolName($name) || !is_array($entry) || !is_int($entry['time'] ?? null) || !in_array($entry['severity'] ?? null,['unknown','warning','error'],true)) throw new RuntimeException('Invalid monitor notification state');
            } catch (Throwable $error) {
                $retained=$notifyfile.'.corrupt-'.gmdate('Ymd-His').'-'.bin2hex(random_bytes(6));
                zfsmMonitorSetAside($notifyfile,$retained); $notifications=[];
            }
        } elseif ($resetNotifications && is_file($notifyfile)) {
            $retained=$notifyfile.'.discarded-'.gmdate('Ymd-His').'-'.bin2hex(random_bytes(6));
            zfsmMonitorSetAside($notifyfile,$retained);
        }
        $severity = $diagnostic['severity'] ?? 'unknown';
        // A partial diagnostic must not downgrade an already observed fault.
        if ($severity === 'unknown') {
            if (!in_array($diagnostic['health'] ?? 'UNKNOWN',['ONLINE','UNKNOWN'],true)) $severity='error';
            foreach ($diagnostic['status']['rows'] ?? [] as $row) {
                foreach (['read','write','cksum'] as $key) if (zfsmPoolDiagnosticPositive($row[$key] ?? '0')) $severity='error';
            }
            if (preg_match('/Permanent errors|\b[1-9][0-9]*\s+(?:data\s+)?errors?\b/i', $diagnostic['status']['errors'] ?? '')) $severity='error';
        }
        // Two zpool reads that disagreed during a refresh are retried on the next poll; never notify or change state.
        if (zfsmMonitorTransientDiagnostic(['severity'=>$severity,'reasons'=>$diagnostic['reasons'] ?? []])) return false;
        $reasons = array_values(array_unique(array_map('strval', $diagnostic['reasons'] ?? []))); sort($reasons, SORT_STRING);
        $fingerprint = $severity === 'ok' ? null : hash('sha256', json_encode([$severity,$diagnostic['health'] ?? 'UNKNOWN',$reasons], JSON_THROW_ON_ERROR));
        if (($state[$pool] ?? null) === $fingerprint) return false;
        $deliver = $send ?? static function($pool,$severity,$reasons) { return zfsmSendPoolNotification($pool,$severity,$reasons); };
        $delivered = false;
        if ($fingerprint !== null) {
            $last = $notifications[$pool] ?? null;
            $recent = is_array($last) && $now >= (int)$last['time'] && $now - (int)$last['time'] < zfsmMonitorNotifyWindowSeconds();
            // Trailing debounce: a same-severity change within the window is not stored or delivered yet, so the
            // first poll after the window delivers the latest settled warning list exactly once.
            if ($recent && ($last['severity'] ?? null) === $severity) return false;
            if (!$deliver($pool,$severity,$reasons)) return false;
            $notifications[$pool] = ['time'=>$now,'severity'=>$severity];
            zfsmMonitorWriteState($savednotify,$notifications);
            $delivered = true;
        }
        if ($fingerprint === null) unset($state[$pool]); else $state[$pool] = $fingerprint;
        zfsmMonitorWriteState($savedfile,$state);
        try{zfsmRecordMaintenanceTransition($directory,$diagnostic,$severity,$reasons);}catch(Throwable $error){error_log('ZFS Director maintenance history could not be persisted; health dedup remains intact.');}
        return $delivered;
    } finally { flock($lock, LOCK_UN); fclose($lock); }
}

function zfsmMonitorPools() {
    $directory = dirname($GLOBALS['plugin_state']).'/monitor';
    $config=loadConfig(@parse_ini_file($GLOBALS['plugin_config'],true,INI_SCANNER_RAW)?:[]);
    $GLOBALS['zfsm_inventory_deadline'] = microtime(true)+8;
    try {
        $list = runProcess('zpool',['list','-H','-o','name']);
        if (($list['code'] ?? 1) !== 0) throw new RuntimeException('Unable to list ZFS pools');
        $pools = preg_split('/\r\n|\r|\n/',trim($list['output'] ?? ''),-1,PREG_SPLIT_NO_EMPTY) ?: [];
    } finally { unset($GLOBALS['zfsm_inventory_deadline']); }
    foreach ($pools as $pool) {
        if (zfsmWorkerStopRequested()) break;
        if (!zfsmValidPoolName($pool)) throw new RuntimeException('Invalid ZFS pool inventory');
        $GLOBALS['zfsm_inventory_deadline'] = microtime(true)+8;
        $diagnostic=null;
        // A failure of one pool must not hide the pools after it.
        try { $diagnostic=zfsmReadMaintenanceDiagnostics($pool,$config); zfsmMonitorTransition($directory,$diagnostic); }
        catch (Throwable $error) { error_log('ZFS Director monitor: '.$pool.': '.$error->getMessage()); }
        finally {
            if(is_array($diagnostic))try{zfsmRecordScanHistory($directory,$diagnostic);}catch(Throwable$error){error_log('ZFS Director: scan history could not be persisted; current diagnostics remain independent.');}
            unset($GLOBALS['zfsm_inventory_deadline']);
        }
    }
}

function zfsmPolicyAlertLine(array $alert): string {
    $dataset = trim((string)($alert['dataset'] ?? ''));
    $name = function_exists('zfsmReplicationAlertWord') ? zfsmReplicationAlertWord($alert['name'] ?? '') : trim((string)($alert['name'] ?? ''));
    $label = ($name !== '' && $dataset !== '' && strcasecmp($name, $dataset) !== 0)
        ? '"'.$name.'" ('.$dataset.')'
        : ($dataset !== '' ? $dataset : ($name !== '' ? '"'.$name.'"' : (string)($alert['id'] ?? 'policy')));
    $reason = preg_replace('/[\x00-\x1F\x7F]+/', ' ', trim((string)($alert['reason'] ?? ''))) ?? '';
    $reason = rtrim(function_exists('zfsmAlertTextCut') ? zfsmAlertTextCut($reason, 300) : substr($reason, 0, 300), '. ');
    if ($reason === '') $reason = 'The check did not complete';
    return 'Snapshot policy '.$label.': '.$reason.'.';
}

function zfsmSendPolicyNotification(array $alerts): bool {
    if (!$alerts) return false;
    $count = count($alerts);
    $subject = $count === 1 ? 'ZFS snapshot policy requires attention' : 'ZFS snapshot policies require attention';
    $first = trim((string)($alerts[0]['dataset'] ?? ''));
    if ($first === '') $first = trim((string)($alerts[0]['name'] ?? ''));
    $first = preg_replace('/[\x00-\x1F\x7F]+/', ' ', $first) ?? '';
    $first = function_exists('zfsmAlertTextCut') ? zfsmAlertTextCut($first, 120) : substr($first, 0, 120);
    $description = $count === 1
        ? ($first !== '' ? 'Scheduled snapshot check failed for '.$first.'.' : 'Scheduled snapshot check failed for 1 policy.')
        : 'Scheduled snapshot check failed for '.$count.' policies.';
    $lines = [];
    foreach (array_slice($alerts, 0, 20) as $alert) $lines[] = zfsmPolicyAlertLine($alert);
    if ($count > 20) $lines[] = '… and '.($count - 20).' more policy(ies).';
    return zfsmUnraidNotify([
        '-e', 'ZFS Director', '-s', $subject,
        '-d', $description, '-m', implode("\n", $lines), '-i', 'warning',
        '-l', '/Main/ZFSDirector?section=protection'
    ]);
}

function zfsmPolicyAlertSince($value): ?int {
    if (is_int($value)) return $value;
    if (is_string($value) && trim($value) !== '') {
        $ts = strtotime($value);
        return $ts === false ? null : $ts;
    }
    return null;
}

function zfsmPolicyAlertResolvedMatch(array $item, array $resolved, int $now): bool {
    $entry = $resolved[$item['id']] ?? null;
    if (!is_array($entry)) return false;
    // A recovery in the future was recorded while the clock was wrong: it says nothing about the order.
    $resSince = is_int($entry['since'] ?? null) && $entry['since'] <= $now ? $entry['since'] : null;
    // A repeated refusal keeps the record of the first one: seen again after the recovery it is a new failure.
    if ($resSince !== null && $item['seen'] !== null && $item['seen'] > $resSince) return false;
    $resJob = is_string($entry['job_id'] ?? null) && $entry['job_id'] !== '' ? $entry['job_id'] : null;
    $jobId = $item['job_id'];
    if ($jobId !== '') {
        if ($resJob !== null && $jobId === $resJob) return true;
        return $resSince !== null && $item['since'] !== null && $item['since'] < $resSince;
    }
    return $resSince !== null && $item['since'] !== null && $item['since'] <= $resSince;
}

// Persist only transitions, not every poll, with trailing debounce and corrupt-state preservation.
// Only newly failing policies or changed reasons notify; partial or full recovery updates state
// silently and records the resolved failure identity so a reboot (which clears tmpfs protection-ok)
// never re-alerts on an already-resolved failure. Healthy steady state writes nothing to boot flash.
// $recoveries maps a policy id to ['at' => when it recovered, 'failure_since' => start of a failure
// hidden only in tmpfs, or null]; such a failure is remembered once even if it never notified.
// Policy ids can be all digits, and PHP then turns the array key into an int: do not type-check keys.
function zfsmMonitorPolicyTransition(string $directory, array $alerts, ?callable $send = null, ?int $now = null, ?array $knownIds = null, array $recoveries = []): bool {
    $now = $now ?? time();
    $file = rtrim($directory, '/').'/policy-alerts.json';
    $lockfile = rtrim($directory, '/').'/policy-alerts.lock';
    if (is_link($file) || is_link($lockfile)) throw new RuntimeException('Policy alert state cannot be a symlink');
    $normalized = [];
    foreach ($alerts as $alert) {
        if (!is_array($alert)) continue;
        $id = trim((string)($alert['id'] ?? ''));
        $dataset = preg_replace('/[\x00-\x1F\x7F]+/', ' ', trim((string)($alert['dataset'] ?? ''))) ?? '';
        $name = function_exists('zfsmReplicationAlertWord') ? zfsmReplicationAlertWord($alert['name'] ?? '') : trim((string)($alert['name'] ?? ''));
        $reason = preg_replace('/[\x00-\x1F\x7F]+/', ' ', trim((string)($alert['reason'] ?? ''))) ?? '';
        $reason = rtrim(function_exists('zfsmAlertTextCut') ? zfsmAlertTextCut($reason, 300) : substr($reason, 0, 300), '. ');
        if ($reason === '') $reason = 'The check did not complete';
        $jobId = is_string($alert['job_id'] ?? null) ? trim($alert['job_id']) : '';
        $since = zfsmPolicyAlertSince($alert['since'] ?? null);
        $seen = is_int($alert['seen'] ?? null) ? $alert['seen'] : null;
        $hash = hash('sha256', json_encode([$dataset, $reason], JSON_THROW_ON_ERROR));
        $normalized[] = ['id' => $id, 'seen' => $seen, 'name' => $name, 'dataset' => $dataset, 'reason' => $reason, 'since' => $since, 'job_id' => $jobId, 'hash' => $hash];
    }
    usort($normalized, static fn($a, $b) => strcmp($a['id'], $b['id']) ?: strcmp($a['dataset'], $b['dataset']) ?: strcmp($a['reason'], $b['reason']));
    $hidden = array_filter($recoveries, static fn($recovery) => $recovery['failure_since'] !== null);
    if (!$normalized && !$hidden && !file_exists(zfsmMonitorStateFile($file))) return false;
    zfsmJobDirectory($directory);
    $lock = zfsmMonitorLock($lockfile);
    if (!$lock) throw new RuntimeException('Unable to lock policy alert state');
    try {
        $savedfile = $file; $file = zfsmMonitorStateFile($file);
        $state = ['active' => [], 'resolved' => [], 'notified_at' => null];
        $existed = is_file($file);
        if ($existed) {
            try {
                if (filesize($file) > 262144) throw new RuntimeException('Policy alert state is too large');
                $decoded = json_decode((string)file_get_contents($file), true, 16, JSON_THROW_ON_ERROR);
                if (!is_array($decoded) || !is_array($decoded['active'] ?? null) || !is_array($decoded['resolved'] ?? null)) {
                    throw new RuntimeException('Invalid policy alert state');
                }
                $at = $decoded['notified_at'] ?? null;
                if ($at !== null && !is_int($at)) throw new RuntimeException('Invalid policy alert state');
                $active = [];
                foreach ($decoded['active'] as $pid => $entry) {
                    if (!is_array($entry) || !is_string($entry['hash'] ?? null) || preg_match('/^[a-f0-9]{64}$/D', $entry['hash']) !== 1) {
                        throw new RuntimeException('Invalid policy alert state');
                    }
                    $entrySince = $entry['since'] ?? null;
                    $entryJob = $entry['job_id'] ?? null;
                    if (($entrySince !== null && !is_int($entrySince)) || ($entryJob !== null && !is_string($entryJob))) {
                        throw new RuntimeException('Invalid policy alert state');
                    }
                    $active[$pid] = ['hash' => $entry['hash'], 'since' => $entrySince, 'job_id' => $entryJob];
                }
                $resolved = [];
                foreach ($decoded['resolved'] as $pid => $entry) {
                    if (!is_array($entry)) throw new RuntimeException('Invalid policy alert state');
                    $entrySince = $entry['since'] ?? null;
                    $entryJob = $entry['job_id'] ?? null;
                    if (($entrySince !== null && !is_int($entrySince)) || ($entryJob !== null && !is_string($entryJob))) {
                        throw new RuntimeException('Invalid policy alert state');
                    }
                    $resolved[$pid] = ['since' => $entrySince, 'job_id' => $entryJob];
                }
                $state = ['active' => $active, 'resolved' => $resolved, 'notified_at' => $at];
            } catch (Throwable $error) {
                $retained = $file.'.corrupt-'.gmdate('Ymd-His').'-'.bin2hex(random_bytes(6));
                zfsmMonitorSetAside($file, $retained);
                $state = ['active' => [], 'resolved' => [], 'notified_at' => null];
                $existed = false;
            }
        }
        $filtered = [];
        $currentById = [];
        foreach ($normalized as $item) {
            if (zfsmPolicyAlertResolvedMatch($item, $state['resolved'], $now)) continue;
            $filtered[] = $item;
            $currentById[$item['id']] = $item;
        }
        $nextActive = $state['active'];
        $nextResolved = $state['resolved'];
        $stateChanged = false;
        foreach ($state['active'] as $pid => $prev) {
            if (isset($currentById[$pid])) continue;
            unset($nextActive[$pid]);
            if ($prev['since'] !== null || ($prev['job_id'] !== null && $prev['job_id'] !== '')) {
                $existing = $nextResolved[$pid] ?? ['since' => null, 'job_id' => null];
                // The recovery time, not the poll time: a check queued in between can still fail.
                $recoveredAt = $recoveries[$pid]['at'] ?? $now;
                $mergedSince = $prev['since'] !== null ? max($recoveredAt, $prev['since']) : $recoveredAt;
                if (is_int($existing['since'] ?? null) && $existing['since'] <= $now && $existing['since'] > $mergedSince) {
                    $mergedSince = $existing['since'];
                }
                $nextResolved[$pid] = ['since' => $mergedSince, 'job_id' => ($prev['job_id'] !== null && $prev['job_id'] !== '') ? $prev['job_id'] : ($existing['job_id'] ?? null)];
            }
            $stateChanged = true;
        }
        foreach ($hidden as $pid => $recovery) {
            if (isset($state['active'][$pid]) || isset($currentById[$pid])) continue;
            $known = $nextResolved[$pid]['since'] ?? null;
            if ($known !== null && $known <= $now && $recovery['failure_since'] < $known) continue;
            $nextResolved[$pid] = ['since' => $recovery['at'], 'job_id' => $nextResolved[$pid]['job_id'] ?? null];
            $stateChanged = true;
        }
        if ($knownIds !== null) {
            $knownSet = array_fill_keys(array_map('strval', $knownIds), true);
            foreach (array_keys($nextResolved) as $pid) {
                if (!isset($knownSet[$pid])) {
                    unset($nextResolved[$pid]);
                    $stateChanged = true;
                }
            }
        }
        $hasNew = false;
        foreach ($filtered as $item) {
            $prev = $state['active'][$item['id']] ?? null;
            if ($prev === null || $prev['hash'] !== $item['hash']) {
                $hasNew = true;
            }
        }
        if (!$hasNew) {
            if ($stateChanged && ($existed || $nextActive || $nextResolved)) {
                zfsmMonitorWriteState($savedfile, ['active' => $nextActive, 'resolved' => $nextResolved, 'notified_at' => $state['notified_at']]);
            }
            return false;
        }
        $last = $state['notified_at'];
        $recent = is_int($last) && $now >= $last && ($now - $last) < zfsmMonitorNotifyWindowSeconds();
        if ($recent) {
            if ($stateChanged && ($existed || $nextActive || $nextResolved)) {
                zfsmMonitorWriteState($savedfile, ['active' => $nextActive, 'resolved' => $nextResolved, 'notified_at' => $state['notified_at']]);
            }
            return false;
        }
        $payload = array_map(static fn($item) => ['id' => $item['id'], 'name' => $item['name'], 'dataset' => $item['dataset'], 'reason' => $item['reason']], $filtered);
        $deliver = $send ?? static function(array $items): bool { return zfsmSendPolicyNotification($items); };
        if (!$deliver($payload)) {
            if ($stateChanged && ($existed || $nextActive || $nextResolved)) {
                zfsmMonitorWriteState($savedfile, ['active' => $nextActive, 'resolved' => $nextResolved, 'notified_at' => $state['notified_at']]);
            }
            return false;
        }
        $finalActive = [];
        foreach ($filtered as $item) {
            $finalActive[$item['id']] = ['hash' => $item['hash'], 'since' => $item['since'], 'job_id' => $item['job_id'] !== '' ? $item['job_id'] : null];
            unset($nextResolved[$item['id']]);
        }
        zfsmMonitorWriteState($savedfile, ['active' => $finalActive, 'resolved' => $nextResolved, 'notified_at' => $now]);
        return true;
    } finally { flock($lock, LOCK_UN); fclose($lock); }
}

function zfsmMonitorPolicies(?callable $send = null, ?int $now = null): bool {
    $now = $now ?? time();
    $directory = dirname($GLOBALS['plugin_state']).'/monitor';
    $configFile = dirname($GLOBALS['plugin_config']).'/protection/config.json';
    $enabled = [];
    $knownIds = [];
    if (is_file($configFile) || is_link($configFile)) {
        $store = zfsmProtectionReadStore();
        foreach ($store['policies'] ?? [] as $id => $policy) {
            $knownIds[] = (string)$id;
            if (!empty($policy['enabled'])) $enabled[(string)$id] = $policy;
        }
    }
    if (!$enabled) return zfsmMonitorPolicyTransition($directory, [], $send, $now, $knownIds);
    $failures = zfsmJobPage(1, 1, ['filter' => 'all', 'listed' => true, 'for_policy_monitor' => true])['policy_failures'] ?? [];
    $alerts = [];
    $recoveries = [];
    foreach ($failures as $failure) {
        $id = (string)($failure['id'] ?? '');
        if ($id === '' || !isset($enabled[$id])) continue;
        if (isset($failure['recovery'])) { $recoveries[$id] = $failure['recovery']; continue; }
        $policy = $enabled[$id];
        $alerts[] = [
            'id' => $id,
            'name' => is_string($policy['name'] ?? null) ? $policy['name'] : '',
            'dataset' => is_string($failure['dataset'] ?? null) && $failure['dataset'] !== '' ? $failure['dataset'] : (string)($policy['dataset'] ?? ''),
            'reason' => is_string($failure['reason'] ?? null) ? $failure['reason'] : '',
            'since' => $failure['since'] ?? null,
            'seen' => $failure['seen'] ?? null,
            'job_id' => is_string($failure['job_id'] ?? null) ? $failure['job_id'] : '',
        ];
    }
    return zfsmMonitorPolicyTransition($directory, $alerts, $send, $now, $knownIds, $recoveries);
}
