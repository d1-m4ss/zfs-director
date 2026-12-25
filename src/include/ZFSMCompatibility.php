<?php
// Read-only compatibility report and sanitized support bundle. Never returns
// credentials, settings values, raw job errors, passphrases or private paths.
function zfsmCompatSanitize($value, int $limit = 200): string {
    if (!is_string($value)) return 'Unknown';
    $text = preg_replace('/[\x00-\x1F\x7F]+/', ' ', trim($value));
    if (!is_string($text)) $text = '';
    if (strlen($text) > $limit) $text = substr($text, 0, $limit);
    return $text === '' ? 'Unknown' : $text;
}
function zfsmCompatUnraidVersion(): string {
    $file = '/etc/unraid-version';
    try {
        if (is_link($file) || !is_file($file) || filesize($file) > 4096) return 'Unknown';
        $content = @file_get_contents($file, false, null, 0, 4096);
        if (!is_string($content)) return 'Unknown';
        if (preg_match('/^\s*version\s*=\s*"?([A-Za-z0-9][A-Za-z0-9._-]{0,39})"?\s*$/m', $content, $match)) return $match[1];
    } catch (Throwable $error) {}
    return 'Unknown';
}
function zfsmCompatOpenZfsVersion(): string {
    $had = array_key_exists('zfsm_inventory_deadline', $GLOBALS);
    $previous = $GLOBALS['zfsm_inventory_deadline'] ?? null;
    $GLOBALS['zfsm_inventory_deadline'] = $previous === null ? microtime(true) + 4.0 : min($previous, microtime(true) + 4.0);
    try { $result = runProcess('zfs', ['version']); }
    catch (Throwable $error) { return 'Unknown'; }
    finally { if ($had) $GLOBALS['zfsm_inventory_deadline'] = $previous; else unset($GLOBALS['zfsm_inventory_deadline']); }
    if (($result['code'] ?? 1) !== 0) return 'Unknown';
    foreach (preg_split('/\r\n|\r|\n/', trim((string)($result['output'] ?? ''))) ?: [] as $line) {
        if (preg_match('/^zfs-([0-9][A-Za-z0-9._-]{0,63})/D', trim($line), $match)) return $match[1];
    }
    return 'Unknown';
}
function zfsmCompatPluginVersion(): string {
    $candidates = [dirname(__DIR__).'/release.json', dirname(__DIR__, 2).'/VERSION'];
    foreach ($candidates as $index => $file) {
        try {
            if (is_link($file) || !is_file($file) || filesize($file) > 4096) continue;
            $raw = @file_get_contents($file, false, null, 0, 4096);
            if (!is_string($raw)) continue;
            if ($index === 0) {
                $data = json_decode($raw, true, 8);
                $value = is_array($data) && is_string($data['version'] ?? null) ? trim($data['version']) : '';
            } else $value = trim($raw);
            if (preg_match('/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/D', $value) === 1) return $value;
        } catch (Throwable $error) {}
    }
    return 'Unknown';
}
// Bundles keep structured diagnostic scalars but never raw native text blocks,
// command output or arbitrary nested payloads.
function zfsmCompatSanitizeValue($value, int $depth = 0) {
    if ($depth > 8) return 'Unknown';
    if (is_string($value)) return zfsmCompatSanitize($value, 300);
    if (is_int($value) || is_float($value) || is_bool($value) || $value === null) return $value;
    if (!is_array($value)) return 'Unknown';
    if (count($value) > 500) return 'Unknown';
    $out = [];
    foreach ($value as $key => $item) {
        $name = (string)$key;
        if (preg_match('/^(?:text|raw|output|stdout|stderr)$/iD', $name) === 1) continue;
        if (!preg_match('/^[A-Za-z0-9_.:-]{1,64}$/D', $name)) continue;
        $out[$name] = zfsmCompatSanitizeValue($item, $depth + 1);
    }
    return $out;
}
function zfsmCompatibilityReport(?array $detection = null): array {
    if ($detection === null) {
        try { $detection = function_exists('zfsmProtectionDetection') ? zfsmProtectionDetection() : null; }
        catch (Throwable $error) { $detection = null; }
    }
    $sanoid = is_array($detection) ? ($detection['sanoid'] ?? null) : null;
    $syncoid = is_array($detection) ? ($detection['syncoid'] ?? null) : null;
    return [
        'collected_at' => gmdate('c'),
        'plugin' => zfsmCompatPluginVersion(),
        'php' => PHP_VERSION,
        'architecture' => zfsmCompatSanitize(php_uname('m'), 40),
        'kernel' => zfsmCompatSanitize(php_uname('r'), 80),
        'unraid' => zfsmCompatUnraidVersion(),
        'openzfs' => zfsmCompatSanitize(zfsmCompatOpenZfsVersion(), 80),
        'sanoid' => is_array($sanoid) && is_string($sanoid['version'] ?? null) ? zfsmCompatSanitize($sanoid['version'], 40) : 'Unknown',
        'syncoid' => is_array($syncoid) && is_string($syncoid['version'] ?? null) ? zfsmCompatSanitize($syncoid['version'], 40) : 'Unknown',
    ];
}
function zfsmCompatScrubPaths(string $text): string {
    $clean = preg_replace('/(?<=^|[\s"\'(\[])\/(?!dev\/)[^\s"\'\)\]]+/', '[path-redacted]', $text);
    return is_string($clean) ? $clean : $text;
}
function zfsmCompatSanitizeReason($reason): string {
    if (!is_string($reason)) return 'Unknown';
    if (preg_match('/^zpool\s+(?:status|list)\s+failed:/i', $reason) === 1) return 'zpool diagnostic command failed';
    if (preg_match('/\bPermanent errors\b/i', $reason) === 1) return 'Permanent data errors reported (paths redacted)';
    if (preg_match('/^Scan reports errors:/i', $reason) === 1) return 'Scan reports data errors';
    if (preg_match('/^(Status|Action):/i', $reason, $match) === 1) return 'Pool '.strtolower($match[1]).' notice present';
    return zfsmCompatSanitize(zfsmCompatScrubPaths($reason), 300);
}
function zfsmCompatSanitizePoolRows($rows, array $scrubFields) {
    if (!is_array($rows)) return null;
    $out = [];
    foreach (array_slice($rows, 0, 500) as $row) {
        if (!is_array($row)) continue;
        foreach ($scrubFields as $field) {
            if (is_string($row[$field] ?? null) && $row[$field] !== '' && $row[$field] !== '-') {
                if ($field === 'altroot') {
                    $row[$field] = '[path-redacted]';
                } else {
                    $value = $row[$field];
                    if ($field === 'note') {
                        $value = preg_replace('/\bwas\s+\/(?!dev\/)[^\r\n()]+/', 'was [path-redacted]', $value) ?? $value;
                    }
                    $row[$field] = zfsmCompatScrubPaths($value);
                }
            }
        }
        $out[] = $row;
    }
    return $out;
}
function zfsmCompatAuditSummary(array $entry): array {
    $item = [];
    foreach (['timestamp', 'command', 'phase', 'status', 'reason'] as $key) {
        if (array_key_exists($key, $entry)) $item[$key] = is_string($entry[$key]) ? zfsmCompatSanitize($entry[$key], 80) : $entry[$key];
    }
    if (is_array($entry['details'] ?? null)) {
        $details = array_intersect_key($entry['details'], array_flip(['operation', 'stage', 'tool', 'exit_code', 'error_code']));
        if ($details) $item['details'] = zfsmCompatSanitizeValue($details);
    }
    if (is_array($entry['succeeded'] ?? null)) $item['succeeded_count'] = count($entry['succeeded']);
    if (is_array($entry['failed'] ?? null)) $item['failed_count'] = count($entry['failed']);
    return $item;
}
function zfsmDiagnosticBundle(): array {
    $bundle = [
        'schema' => 1,
        'generated_at' => gmdate('c'),
        'compatibility' => zfsmCompatibilityReport(),
        'pools' => [],
        'jobs' => ['counts' => ['active' => 0, 'needs_attention' => 0, 'completed' => 0], 'items' => []],
        'audit' => ['entries' => []],
    ];
    // Pool diagnostics: parsed fields only, never raw native text or private paths.
    $had = array_key_exists('zfsm_inventory_deadline', $GLOBALS);
    $previous = $GLOBALS['zfsm_inventory_deadline'] ?? null;
    $GLOBALS['zfsm_inventory_deadline'] = $previous === null ? microtime(true) + 12.0 : min($previous, microtime(true) + 12.0);
    try {
        $list = runProcess('zpool', ['list', '-H', '-o', 'name']);
        if (($list['code'] ?? 1) === 0) {
            $names = [];
            foreach (preg_split('/\r\n|\r|\n/', trim((string)($list['output'] ?? '')), -1, PREG_SPLIT_NO_EMPTY) ?: [] as $name) if (zfsmValidPoolName($name)) $names[] = $name;
            foreach (array_slice($names, 0, 8) as $pool) {
                try {
                    $d = zfsmReadPoolDiagnostics($pool);
                    $statusFields = is_array($d['status'] ?? null) ? array_intersect_key($d['status'], array_flip(['state','rows','errors'])) : null;
                    if (is_array($statusFields)) {
                        if (is_string($statusFields['errors'] ?? null)) {
                            $statusFields['errors'] = preg_match('/\bPermanent errors\b/i', $statusFields['errors']) === 1
                                ? 'Permanent data errors reported (paths redacted)'
                                : zfsmCompatSanitize(zfsmCompatScrubPaths($statusFields['errors']), 300);
                        }
                        if (isset($statusFields['rows'])) $statusFields['rows'] = zfsmCompatSanitizePoolRows($statusFields['rows'], ['name', 'note']);
                    }
                    $infoFields = is_array($d['information'] ?? null) ? array_intersect_key($d['information'], array_flip(['columns','rows'])) : null;
                    if (is_array($infoFields) && isset($infoFields['rows'])) {
                        $infoFields['rows'] = zfsmCompatSanitizePoolRows($infoFields['rows'], ['name', 'altroot']);
                    }
                    $capacity = ['status' => 'unknown', 'percent' => null];
                    foreach ($d['information']['rows'] ?? [] as $row) {
                        if (($row['name'] ?? '') === $pool && ctype_digit((string)($row['size'] ?? '')) && ctype_digit((string)($row['alloc'] ?? '')) && (float)$row['size'] > 0 && (float)$row['alloc'] <= (float)$row['size']) {
                            $capacity = ['status' => 'known', 'percent' => round((float)$row['alloc'] / (float)$row['size'] * 100, 1)];
                            break;
                        }
                    }
                    $bundle['pools'][] = [
                        'pool' => $pool,
                        'health' => zfsmCompatSanitize(is_string($d['health'] ?? null) ? $d['health'] : 'UNKNOWN', 40),
                        'severity' => zfsmCompatSanitize(is_string($d['severity'] ?? null) ? $d['severity'] : 'unknown', 20),
                        'reasons' => array_slice(array_map(fn($reason) => zfsmCompatSanitizeReason($reason), is_array($d['reasons'] ?? null) ? $d['reasons'] : []), 0, 50),
                        'status' => zfsmCompatSanitizeValue($statusFields),
                        'information' => zfsmCompatSanitizeValue($infoFields),
                        'scan' => zfsmCompatSanitizeValue($d['scan'] ?? null),
                        'trim' => zfsmCompatSanitizeValue($d['trim'] ?? null),
                        'capacity' => $capacity,
                        'maintenance' => zfsmCompatSanitizeValue($d['maintenance'] ?? null),
                    ];
                } catch (Throwable $error) { $bundle['pools'][] = ['pool' => $pool, 'error' => 'Pool diagnostics unavailable']; }
            }
        }
    } catch (Throwable $error) { $bundle['pools_error'] = 'Pool inventory unavailable'; }
    finally { if ($had) $GLOBALS['zfsm_inventory_deadline'] = $previous; else unset($GLOBALS['zfsm_inventory_deadline']); }
    // Jobs: summaries only, never raw journal payloads or errors.
    try {
        $page = zfsmJobPage(1, 50, ['listed' => true, 'filter' => 'all', 'type' => 'all', 'sort' => 'newest']);
        $bundle['jobs']['counts'] = $page['counts'] ?? $bundle['jobs']['counts'];
        foreach (array_slice($page['jobs'] ?? [], 0, 50) as $job) {
            if (!is_array($job)) continue;
            $bundle['jobs']['items'][] = array_intersect_key($job, array_flip(['id', 'type', 'state', 'stage', 'trigger', 'created', 'updated', 'finished_at', 'verified_outcome']));
        }
    } catch (Throwable $error) { $bundle['jobs_error'] = 'Job summaries unavailable'; }
    // Audit summaries only: strip dataset, snapshot and filesystem path fields.
    try {
        $audit = zfsmAuditPage(100, '');
        foreach (array_slice($audit['entries'] ?? [], 0, 100) as $entry) {
            if (is_array($entry)) $bundle['audit']['entries'][] = zfsmCompatAuditSummary($entry);
        }
    } catch (Throwable $error) { $bundle['audit_error'] = 'Audit history unavailable'; }
    return $bundle;
}
