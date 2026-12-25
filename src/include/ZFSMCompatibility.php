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
function zfsmDiagnosticBundle(): array {
    $bundle = [
        'schema' => 1,
        'generated_at' => gmdate('c'),
        'compatibility' => zfsmCompatibilityReport(),
        'pools' => [],
        'jobs' => ['counts' => ['active' => 0, 'needs_attention' => 0, 'completed' => 0], 'items' => []],
        'audit' => ['entries' => []],
    ];
    // Pool diagnostics: parsed fields only, never raw native text.
    try {
        $had = array_key_exists('zfsm_inventory_deadline', $GLOBALS);
        $previous = $GLOBALS['zfsm_inventory_deadline'] ?? null;
        $GLOBALS['zfsm_inventory_deadline'] = $previous === null ? microtime(true) + 12.0 : min($previous, microtime(true) + 12.0);
        try { $list = runProcess('zpool', ['list', '-H', '-o', 'name']); }
        finally { if ($had) $GLOBALS['zfsm_inventory_deadline'] = $previous; else unset($GLOBALS['zfsm_inventory_deadline']); }
        if (($list['code'] ?? 1) === 0) {
            $names = [];
            foreach (preg_split('/\r\n|\r|\n/', trim((string)($list['output'] ?? '')), -1, PREG_SPLIT_NO_EMPTY) ?: [] as $name) if (zfsmValidPoolName($name)) $names[] = $name;
            foreach (array_slice($names, 0, 8) as $pool) {
                try {
                    $d = zfsmReadPoolDiagnostics($pool);
                    $statusFields = is_array($d['status'] ?? null) ? array_intersect_key($d['status'], array_flip(['state','rows','errors'])) : null;
                    $infoFields = is_array($d['information'] ?? null) ? array_intersect_key($d['information'], array_flip(['columns','rows'])) : null;
                    $bundle['pools'][] = [
                        'pool' => $pool,
                        'health' => zfsmCompatSanitize(is_string($d['health'] ?? null) ? $d['health'] : 'UNKNOWN', 40),
                        'severity' => zfsmCompatSanitize(is_string($d['severity'] ?? null) ? $d['severity'] : 'unknown', 20),
                        'reasons' => array_slice(array_map(fn($reason) => zfsmCompatSanitize($reason, 300), is_array($d['reasons'] ?? null) ? $d['reasons'] : []), 0, 50),
                        'status' => zfsmCompatSanitizeValue($statusFields),
                        'information' => zfsmCompatSanitizeValue($infoFields),
                        'scan' => zfsmCompatSanitizeValue($d['scan'] ?? null),
                        'trim' => zfsmCompatSanitizeValue($d['trim'] ?? null),
                        'capacity' => zfsmCompatSanitizeValue($d['capacity'] ?? null),
                        'maintenance' => zfsmCompatSanitizeValue($d['maintenance'] ?? null),
                    ];
                } catch (Throwable $error) { $bundle['pools'][] = ['pool' => $pool, 'error' => 'Pool diagnostics unavailable']; }
            }
        }
    } catch (Throwable $error) { $bundle['pools_error'] = 'Pool inventory unavailable'; }
    // Jobs: summaries only, never raw journal payloads or errors.
    try {
        $page = zfsmJobPage(1, 50, ['listed' => true, 'filter' => 'all', 'type' => 'all', 'sort' => 'newest']);
        $bundle['jobs']['counts'] = $page['counts'] ?? $bundle['jobs']['counts'];
        foreach (array_slice($page['jobs'] ?? [], 0, 50) as $job) {
            if (!is_array($job)) continue;
            $bundle['jobs']['items'][] = array_intersect_key($job, array_flip(['id', 'type', 'state', 'stage', 'trigger', 'created', 'updated', 'finished_at', 'verified_outcome']));
        }
    } catch (Throwable $error) { $bundle['jobs_error'] = 'Job summaries unavailable'; }
    // Audit entries are already allowlisted and redacted by ZFSMAudit.
    try {
        $audit = zfsmAuditPage(100, '');
        $bundle['audit']['entries'] = array_slice($audit['entries'] ?? [], 0, 100);
    } catch (Throwable $error) { $bundle['audit_error'] = 'Audit history unavailable'; }
    return $bundle;
}
