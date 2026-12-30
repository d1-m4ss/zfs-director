<?php
/* ZFS Director Snapshot Diff engine, streaming parser, RAM cache, Jobs integration and Unraid notify; GPL-2.0-or-later. */

const ZFSM_DIFF_ENTRY_LIMIT = 100000;
const ZFSM_DIFF_TIMEOUT = 600;
const ZFSM_DIFF_NOTIFY_SECONDS = 30;
const ZFSM_DIFF_TTL_SNAP = 86400;
const ZFSM_DIFF_TTL_LIVE = 3600;
const ZFSM_DIFF_MAX_CACHED = 20;

/**
 * Decode OpenZFS `zfs diff -H` octal escape sequences (\0ooo) without truncating length.
 * Preserves full paths (including spaces, tabs, newlines, Cyrillic/UTF-8).
 */
function zfsmDiffUnescapePath(string $raw): string {
    return preg_replace_callback('/\\\\([0-7]{4})/', static fn($m) => chr(octdec($m[1]) & 255), $raw);
}

/**
 * Convert an absolute mountpoint-prefixed path from `zfs diff` into a safe relative path.
 * Returns null for dataset root itself or reserved internal paths (.zfs, .zfsm-restore-*, .zfsm-archive-*).
 */
function zfsmDiffNormalizeRelPath(string $absPath, string $mountpoint): ?string {
    $mount = rtrim($mountpoint, '/');
    if ($absPath === $mount || $absPath === $mount.'/') return null;
    $prefix = $mount.'/';
    if (!str_starts_with($absPath, $prefix)) return null;
    $rel = substr($absPath, strlen($prefix));
    $rel = ltrim($rel, '/');
    if ($rel === '' || str_contains($rel, "\0")) return null;
    $parts = explode('/', $rel);
    foreach ($parts as $part) {
        if ($part === '' || $part === '.' || $part === '..' || $part === '.zfs' || preg_match('/^\.zfsm-(restore|archive)-/', $part)) {
            return null;
        }
    }
    return $rel;
}

function zfsmDiffEntryType(string $code): string {
    return match ($code) {
        'F' => 'file',
        '/' => 'directory',
        '@' => 'symlink',
        default => 'special',
    };
}

function zfsmDiffMatchesPrefix(string $rel, string $prefix): bool {
    if ($prefix === '') return true;
    return $rel === $prefix || str_starts_with($rel, $prefix.'/');
}

function zfsmDiffTopFolder(string $rel): string {
    $slash = strpos($rel, '/');
    return $slash === false ? '(root files)' : substr($rel, 0, $slash);
}

/**
 * Streaming-capable state machine for parsing `zfs diff -FH` lines with bounded memory.
 * - Drops directory-M lines.
 * - Merges `-` and `+` on the same relative path into `modified` with `replaced: true`.
 * - Enforces entry limit (default 100,000); on overflow keeps top-level folder counts only.
 */
function zfsmDiffParserInit(string $mountpoint, string $prefix = '', int $limit = ZFSM_DIFF_ENTRY_LIMIT): array {
    return [
        'mountpoint' => rtrim($mountpoint, '/'),
        'prefix' => trim($prefix, '/'),
        'limit' => max(1, $limit),
        'truncated' => false,
        'by_path' => [],
        'renamed_dirs' => [],
        'entries' => [],
        'top_folders' => [],
        'counts' => ['total' => 0, 'added' => 0, 'modified' => 0, 'deleted' => 0, 'renamed' => 0],
    ];
}

function zfsmDiffParserFeed(array &$state, string $line): void {
    $line = rtrim($line, "\r\n");
    if ($line === '') return;
    $parts = explode("\t", $line);
    if (count($parts) < 3) return;
    $change = $parts[0];
    $ftype = $parts[1];
    if (!in_array($change, ['+', '-', 'M', 'R'], true)) return;

    $entryType = zfsmDiffEntryType($ftype);
    // Drop directory "M" rows: a directory is reported modified whenever its children change.
    if ($change === 'M' && $entryType === 'directory') return;

    $rawPath = zfsmDiffUnescapePath($parts[2]);
    $rel = zfsmDiffNormalizeRelPath($rawPath, $state['mountpoint']);
    if ($rel === null) return;

    $oldRel = null;
    if ($change === 'R') {
        if (!isset($parts[3])) return;
        $rawNew = zfsmDiffUnescapePath($parts[3]);
        $newRel = zfsmDiffNormalizeRelPath($rawNew, $state['mountpoint']);
        if ($newRel === null) return;
        $oldRel = $rel;
        $rel = $newRel;
    }

    $prefix = $state['prefix'];
    if ($change === 'R' && $entryType === 'directory' && $oldRel !== null && !$state['truncated']) {
        if ($prefix === '' || zfsmDiffMatchesPrefix($rel, $prefix) || str_starts_with($prefix, $rel.'/')) {
            $state['renamed_dirs'][$rel] = $oldRel;
        }
    }
    if ($prefix !== '' && !zfsmDiffMatchesPrefix($rel, $prefix) && ($oldRel === null || !zfsmDiffMatchesPrefix($oldRel, $prefix))) {
        return;
    }

    $kind = match ($change) {
        '+' => 'added',
        '-' => 'deleted',
        'M' => 'modified',
        'R' => 'renamed',
    };

    $utf8Ok = preg_match('//u', $rel) === 1 && ($oldRel === null || preg_match('//u', $oldRel) === 1);
    $safeRel = $utf8Ok ? $rel : mb_convert_encoding($rel, 'UTF-8', 'UTF-8');
    $safeOld = $oldRel === null ? null : ($utf8Ok ? $oldRel : mb_convert_encoding($oldRel, 'UTF-8', 'UTF-8'));

    // Combine `-` and `+` on the exact same raw path bytes into a single `modified` (`replaced: true`) item.
    // Keying by raw bytes prevents lossy UTF-8 replacement from merging distinct non-UTF-8 paths (or colliding with real `?`).
    if (!$state['truncated'] && isset($state['by_path'][$rel])) {
        $idx = $state['by_path'][$rel];
        $prev = $state['entries'][$idx];
        if (($prev['kind'] === 'deleted' && $kind === 'added') || ($prev['kind'] === 'added' && $kind === 'deleted')) {
            $state['counts'][$prev['kind']]--;
            $state['counts']['modified']++;
            $state['entries'][$idx]['kind'] = 'modified';
            $state['entries'][$idx]['entry_type'] = $entryType;
            $state['entries'][$idx]['replaced'] = true;
            $state['entries'][$idx]['available'] = $utf8Ok && $entryType !== 'special';
            return;
        }
        if ($prev['kind'] === $kind) return;
    }

    $state['counts']['total']++;
    $state['counts'][$kind]++;
    $topKey = $prefix !== '' && str_starts_with($safeRel, $prefix.'/')
        ? zfsmDiffTopFolder(substr($safeRel, strlen($prefix) + 1))
        : zfsmDiffTopFolder($safeRel);
    $state['top_folders'][$topKey] = ($state['top_folders'][$topKey] ?? 0) + 1;

    if ($state['truncated']) return;
    if ($state['counts']['total'] > $state['limit']) {
        $state['truncated'] = true;
        $state['entries'] = [];
        $state['by_path'] = [];
        $state['renamed_dirs'] = [];
        return;
    }

    $idx = count($state['entries']);
    $item = [
        'path' => $safeRel,
        'kind' => $kind,
        'entry_type' => $entryType,
        'replaced' => false,
        'available' => $utf8Ok && $entryType !== 'special',
    ];
    if ($safeOld !== null) $item['old_path'] = $safeOld;
    if (!$utf8Ok) $item['non_utf8'] = true;
    $state['entries'][] = $item;
    if ($kind !== 'renamed') $state['by_path'][$rel] = $idx;
}

function zfsmDiffParserFinish(array $state): array {
    unset($state['by_path']);
    $renamedDirs = $state['renamed_dirs'] ?? [];
    unset($state['renamed_dirs']);
    $entries = $state['truncated'] ? [] : $state['entries'];
    unset($state['entries']);

    // Resolve `old_path` for modified files/symlinks inside renamed folders.
    // `zfs diff -FH` may emit the parent directory `R` line either before or after child `M` lines,
    // so prefix resolution runs here after all lines are collected.
    if (!$state['truncated'] && $renamedDirs) {
        foreach ($entries as &$entry) {
            if (($entry['kind'] ?? '') !== 'modified' || isset($entry['old_path'])) continue;
            $p = $entry['path'];
            $pos = strrpos($p, '/');
            while ($pos !== false) {
                $dir = substr($p, 0, $pos);
                if (isset($renamedDirs[$dir])) {
                    $oldPath = $renamedDirs[$dir].'/'.substr($p, $pos + 1);
                    if (preg_match('//u', $oldPath) === 1) {
                        $entry['old_path'] = $oldPath;
                    } else {
                        $entry['old_path'] = mb_convert_encoding($oldPath, 'UTF-8', 'UTF-8');
                        $entry['non_utf8'] = true;
                        $entry['available'] = false;
                    }
                    break;
                }
                $pos = $pos > 0 ? strrpos($dir, '/') : false;
            }
        }
        unset($entry);
    }

    arsort($state['top_folders'], SORT_NUMERIC);
    $topFolders = [];
    foreach ($state['top_folders'] as $folder => $count) {
        $topFolders[] = ['name' => $folder, 'count' => $count];
    }
    return [
        'truncated' => $state['truncated'],
        'limit' => $state['limit'],
        'prefix' => $state['prefix'],
        'counts' => $state['counts'],
        'top_folders' => $topFolders,
        'entries' => $entries,
    ];
}

function zfsmDiffParseOutput(string $output, string $mountpoint, string $prefix = '', int $limit = ZFSM_DIFF_ENTRY_LIMIT): array {
    $state = zfsmDiffParserInit($mountpoint, $prefix, $limit);
    foreach (preg_split('/\r?\n/', $output) as $line) {
        if ($line !== '') zfsmDiffParserFeed($state, $line);
    }
    return zfsmDiffParserFinish($state);
}

/**
 * Inspect dataset suitability for `zfs diff` with exact user-facing refusal texts.
 */
function zfsmDiffDatasetState(string $dataset): array {
    if (!zfsmValidDatasetName($dataset)) throw new InvalidArgumentException('Invalid dataset');
    $r = runProcess('zfs', ['get', '-H', '-p', '-o', 'property,value', 'type,mounted,mountpoint,guid,readonly,encryption,keystatus', $dataset]);
    if (($r['code'] ?? 1) !== 0) throw new RuntimeException('Unable to read dataset properties');
    $props = [];
    foreach (explode("\n", trim((string)($r['output'] ?? ''))) as $line) {
        $p = explode("\t", $line, 2);
        if (count($p) === 2) $props[$p[0]] = $p[1];
    }
    if (($props['type'] ?? '') !== 'filesystem') throw new RuntimeException('Volumes cannot be compared');
    if (($props['encryption'] ?? 'off') !== 'off' && ($props['keystatus'] ?? '') === 'unavailable') {
        throw new RuntimeException('The encryption key is not loaded');
    }
    if (($props['mounted'] ?? '') !== 'yes') throw new RuntimeException('The dataset is not mounted');
    $mount = $props['mountpoint'] ?? '';
    if (!str_starts_with($mount, '/') || $mount === '/' || zfsmPathHasSymlink($mount) || !zfsmLiveZfsMount($mount, $dataset, zfsmMountInfo())) {
        throw new RuntimeException('Dataset mount identity could not be verified');
    }
    if (!preg_match('/^[1-9][0-9]*$/D', $props['guid'] ?? '')) throw new RuntimeException('Dataset identity is unavailable');
    return [
        'dataset' => $dataset,
        'guid' => $props['guid'],
        'mountpoint' => $mount,
        'readonly' => $props['readonly'] ?? 'on',
    ];
}

function zfsmDiffSnapshotMeta(string $snapshot, string $expected_guid = ''): array {
    if (!zfsmValidSnapshotName($snapshot)) throw new InvalidArgumentException('Invalid snapshot');
    $r = runProcess('zfs', ['get', '-H', '-p', '-o', 'property,value', 'guid,creation,createtxg', $snapshot]);
    if (($r['code'] ?? 1) !== 0) throw new RuntimeException('Snapshot is no longer available');
    $props = [];
    foreach (explode("\n", trim((string)($r['output'] ?? ''))) as $line) {
        $p = explode("\t", $line, 2);
        if (count($p) === 2) $props[$p[0]] = $p[1];
    }
    $guid = $props['guid'] ?? '';
    if (!preg_match('/^[1-9][0-9]*$/D', $guid)) throw new RuntimeException('Snapshot identity is unavailable');
    if ($expected_guid !== '' && !hash_equals($guid, $expected_guid)) {
        throw new RuntimeException('Snapshot was replaced; reopen it before accessing files');
    }
    $creation = isset($props['creation']) && ctype_digit($props['creation']) ? (int)$props['creation'] : 0;
    $createtxg = isset($props['createtxg']) && ctype_digit($props['createtxg']) ? (int)$props['createtxg'] : 0;
    return ['snapshot' => $snapshot, 'guid' => $guid, 'creation' => $creation, 'createtxg' => $createtxg];
}

function zfsmDiffChildDatasets(string $dataset): array {
    $r = runProcess('zfs', ['list', '-H', '-d', '1', '-t', 'filesystem,volume', '-o', 'name', $dataset]);
    if (($r['code'] ?? 1) !== 0) return [];
    $children = [];
    foreach (explode("\n", trim((string)($r['output'] ?? ''))) as $line) {
        $name = trim($line);
        if ($name !== '' && $name !== $dataset && str_starts_with($name, $dataset.'/')) $children[] = $name;
    }
    return $children;
}

function zfsmDiffWrittenBytes(string $fromSnapshot, string $toTarget): ?int {
    [, $short] = explode('@', $fromSnapshot, 2);
    $r = runProcess('zfs', ['get', '-H', '-p', '-o', 'value', 'written@'.$short, $toTarget]);
    if (($r['code'] ?? 1) !== 0) return null;
    $val = trim((string)($r['output'] ?? ''));
    return ctype_digit($val) ? (int)$val : null;
}

function zfsmDiffCacheDirectory(): string {
    return zfsmJobDirectory(zfsmJobDirectory($GLOBALS['plugin_runtime'] ?? '/var/tmp/zfs.master.ui/jobs').'/diff-cache');
}

function zfsmDiffCacheFile(string $id): string {
    return zfsmDiffCacheDirectory().'/'.zfsmJobId($id).'.json';
}

function zfsmDiffWriteCache(string $file, array $data): void {
    $dir = dirname($file);
    $tmp = $dir.'/.'.basename($file).'.'.bin2hex(random_bytes(6)).'.tmp';
    $entries = isset($data['entries']) && is_array($data['entries']) ? $data['entries'] : [];
    unset($data['entries']);
    $data['version'] = 2;
    if (count($entries) > 1) {
        usort($entries, static fn($a, $b) => strcmp((string)($a['path'] ?? ''), (string)($b['path'] ?? '')));
    }
    $flags = JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE | JSON_THROW_ON_ERROR;
    $fh = @fopen($tmp, 'xb');
    if ($fh === false) throw new RuntimeException('Unable to create temporary diff cache file');
    try {
        if (@chmod($tmp, 0600) === false) {
            throw new RuntimeException('Unable to secure temporary diff cache file');
        }
        $header = json_encode($data, $flags)."\n";
        if (fwrite($fh, $header) !== strlen($header)) {
            throw new RuntimeException('Unable to write diff cache header');
        }
        foreach ($entries as $entry) {
            $line = json_encode($entry, $flags)."\n";
            if (fwrite($fh, $line) !== strlen($line)) {
                throw new RuntimeException('Unable to write diff cache entry');
            }
        }
        unset($entries);
        if (!fflush($fh)) throw new RuntimeException('Unable to flush diff cache');
        fclose($fh);
        $fh = null;
        if (!@rename($tmp, $file)) throw new RuntimeException('Unable to publish diff cache');
    } catch (Throwable $e) {
        if (is_resource($fh)) @fclose($fh);
        @unlink($tmp);
        throw $e;
    }
}

function zfsmDiffFindReusableJob(string $datasetGuid, string $fromGuid, ?string $toGuid, bool $isLive, string $prefix = ''): ?array {
    $dir = zfsmJobDirectory($GLOBALS['plugin_state']);
    $files = @scandir($dir);
    if (!is_array($files)) return null;
    rsort($files, SORT_STRING);
    $now = time();
    foreach ($files as $name) {
        if (!str_ends_with($name, '.json')) continue;
        $id = basename($name, '.json');
        try { $job = zfsmReadJob($id); } catch (Throwable $e) { continue; }
        if (($job['schema'] ?? null) !== 8 || ($job['type'] ?? null) !== 'diff') continue;
        if (($job['dataset_guid'] ?? null) !== $datasetGuid || ($job['from_guid'] ?? null) !== $fromGuid) continue;
        if ((bool)($job['is_live'] ?? false) !== $isLive) continue;
        if (!$isLive && ($job['to_guid'] ?? null) !== $toGuid) continue;
        if ((string)($job['prefix'] ?? '') !== $prefix) continue;
        if (in_array($job['state'] ?? '', ['queued', 'running'], true)) return $job;
        if (($job['state'] ?? '') === 'completed' && empty($job['cache_removed']) && (int)($job['expires'] ?? 0) > $now) {
            $cache = zfsmDiffCacheFile($id);
            if (!is_link($cache) && is_file($cache)) return $job;
        }
    }
    return null;
}

/**
 * Resolve and order a comparison pair (Older always on left), read `written@from`,
 * and report any cached/running job for instant reuse.
 */
function zfsmDiffInfo(string $snapshot, string $snapshot_guid, string $compare_with, string $compare_guid = '', string $prefix = ''): array {
    if (!zfsmValidSnapshotName($snapshot)) throw new InvalidArgumentException('Invalid snapshot');
    $prefix = $prefix === '' ? '' : zfsmExplorerPath($prefix);
    [$dataset] = explode('@', $snapshot, 2);
    $ds = zfsmDiffDatasetState($dataset);
    $left = zfsmDiffSnapshotMeta($snapshot, $snapshot_guid);

    $isLive = $compare_with === '__live__' || $compare_with === '';
    $swapped = false;
    if ($isLive) {
        $from = $left;
        $to = null;
        $toTarget = $dataset;
    } else {
        if (!zfsmValidSnapshotName($compare_with)) throw new InvalidArgumentException('Invalid target snapshot');
        [$toDataset] = explode('@', $compare_with, 2);
        if ($toDataset !== $dataset) throw new InvalidArgumentException('Snapshots must belong to the same dataset');
        if ($compare_with === $snapshot) throw new InvalidArgumentException('Choose two different snapshots or Current data');
        $right = zfsmDiffSnapshotMeta($compare_with, $compare_guid);
        $leftNewer = $left['creation'] > $right['creation']
            || ($left['creation'] === $right['creation'] && $left['createtxg'] > $right['createtxg']);
        if ($leftNewer) {
            $from = $right;
            $to = $left;
            $swapped = true;
        } else {
            $from = $left;
            $to = $right;
        }
        $toTarget = $to['snapshot'];
    }

    $written = zfsmDiffWrittenBytes($from['snapshot'], $toTarget);
    $reusable = zfsmDiffFindReusableJob($ds['guid'], $from['guid'], $to['guid'] ?? null, $isLive, $prefix);

    return [
        'dataset' => $dataset,
        'dataset_guid' => $ds['guid'],
        'readonly' => $ds['readonly'] === 'on',
        'from' => $from['snapshot'],
        'from_guid' => $from['guid'],
        'from_creation' => $from['creation'],
        'to' => $isLive ? null : $to['snapshot'],
        'to_guid' => $isLive ? null : $to['guid'],
        'to_creation' => $isLive ? null : $to['creation'],
        'is_live' => $isLive,
        'swapped' => $swapped,
        'written' => $written,
        'zero_written' => $written === 0,
        'child_datasets' => zfsmDiffChildDatasets($dataset),
        'reusable_job' => $reusable ? [
            'id' => $reusable['id'],
            'state' => $reusable['state'],
            'summary' => $reusable['summary'] ?? null,
            'expires' => $reusable['expires'] ?? null,
        ] : null,
    ];
}

function zfsmValidateDiffJobShape(array $job): void {
    if (($job['schema'] ?? null) !== 8 || ($job['type'] ?? null) !== 'diff') {
        throw new RuntimeException('Invalid diff journal type');
    }
    $id = zfsmJobId($job['id'] ?? null);
    if (!in_array($job['state'] ?? null, ['queued', 'running', 'completed', 'failed', 'cancelled', 'recovery_required'], true)
        || !in_array($job['stage'] ?? null, ['planned', 'validating', 'comparing', 'completed', 'cancelled_before_start'], true)) {
        throw new RuntimeException('Invalid diff journal state');
    }
    if (!zfsmValidDatasetName($job['dataset'] ?? null) || !zfsmValidSnapshotName($job['from_snapshot'] ?? null)
        || explode('@', $job['from_snapshot'], 2)[0] !== $job['dataset']) {
        throw new RuntimeException('Invalid diff journal dataset or snapshot');
    }
    foreach (['dataset_guid', 'from_guid'] as $k) {
        if (!is_string($job[$k] ?? null) || !preg_match('/^[1-9][0-9]{0,19}$/D', $job[$k])) {
            throw new RuntimeException('Invalid diff journal identity');
        }
    }
    if (!is_bool($job['is_live'] ?? null)) throw new RuntimeException('Invalid diff live flag');
    if (!$job['is_live']) {
        if (!zfsmValidSnapshotName($job['to_snapshot'] ?? null) || explode('@', $job['to_snapshot'], 2)[0] !== $job['dataset']
            || !is_string($job['to_guid'] ?? null) || !preg_match('/^[1-9][0-9]{0,19}$/D', $job['to_guid'])) {
            throw new RuntimeException('Invalid diff target snapshot');
        }
    }
    if (($job['hold_tag'] ?? null) !== 'zfsm_diff_'.$id || !is_bool($job['hold_owned'] ?? null) || !is_bool($job['cancel_requested'] ?? null)) {
        throw new RuntimeException('Invalid diff protection fields');
    }
    if (isset($job['hold_snapshots'])) {
        if (!is_array($job['hold_snapshots'])) throw new RuntimeException('Invalid diff hold snapshot list');
        foreach ($job['hold_snapshots'] as $snapName => $snapGuid) {
            if (!is_string($snapName) || !zfsmValidSnapshotName($snapName) || explode('@', $snapName, 2)[0] !== $job['dataset']
                || !is_string($snapGuid) || !preg_match('/^[1-9][0-9]{0,19}$/D', $snapGuid)) {
                throw new RuntimeException('Invalid diff hold snapshot entry');
            }
        }
    }
    if (isset($job['prefix']) && $job['prefix'] !== '') zfsmExplorerPath((string)$job['prefix']);
}

function zfsmQueueDiff(string $snapshot, string $snapshot_guid, string $compare_with, string $compare_guid = '', string $prefix = '', bool $force = false): array {
    $info = zfsmDiffInfo($snapshot, $snapshot_guid, $compare_with, $compare_guid, $prefix);
    $prefix = $prefix === '' ? '' : zfsmExplorerPath($prefix);
    if (!$force && !empty($info['reusable_job'])) {
        $existing = zfsmReadJob($info['reusable_job']['id']);
        return $existing;
    }
    $id = gmdate('Ymd-His').'-'.bin2hex(random_bytes(6));
    $heldSnaps = [$info['from'] => $info['from_guid']];
    if (!$info['is_live'] && $info['to'] !== null) $heldSnaps[$info['to']] = $info['to_guid'];

    $now = gmdate('c');
    $job = [
        'schema' => 8,
        'type' => 'diff',
        'id' => $id,
        'state' => 'queued',
        'stage' => 'planned',
        'dataset' => $info['dataset'],
        'dataset_guid' => $info['dataset_guid'],
        'source' => $info['from'],
        'target' => $info['is_live'] ? 'Current data' : $info['to'],
        'from_snapshot' => $info['from'],
        'from_guid' => $info['from_guid'],
        'from_creation' => $info['from_creation'],
        'to_snapshot' => $info['to'],
        'to_guid' => $info['to_guid'],
        'to_creation' => $info['to_creation'],
        'is_live' => $info['is_live'],
        'swapped' => $info['swapped'],
        'prefix' => $prefix,
        'written' => $info['written'],
        'hold_tag' => 'zfsm_diff_'.$id,
        'hold_owned' => false,
        'hold_snapshots' => $heldSnaps,
        'cancel_requested' => false,
        'cache_removed' => false,
        'notify_sent' => false,
        'ack_boot' => zfsmBootId(),
        'created' => $now,
        'updated' => $now,
    ];
    $job = zfsmJobInitializeHistory($job);
    zfsmJobAtomicWrite(zfsmJobFile($id), $job);
    return $job;
}

function zfsmCancelDiff(string $id): array {
    return zfsmJobUpdate($id, static function ($job) {
        if (($job['schema'] ?? null) !== 8 || ($job['type'] ?? null) !== 'diff') {
            throw new InvalidArgumentException('This is not a diff job');
        }
        zfsmValidateDiffJobShape($job);
        if (!in_array($job['state'], ['queued', 'running'], true)) return [];
        return ['cancel_requested' => true] + ($job['state'] === 'queued'
            ? ['state' => 'cancelled', 'stage' => 'cancelled_before_start', 'finished_at' => gmdate('c')]
            : []);
    });
}

function zfsmCleanupDiffCache(array $job): void {
    if (($job['schema'] ?? null) !== 8 || ($job['type'] ?? null) !== 'diff') return;
    $file = zfsmDiffCacheFile($job['id']);
    if (!is_link($file) && is_file($file)) @unlink($file);
}

function zfsmDeleteDiffJob(string $id): array {
    $id = zfsmJobId($id);
    $job = zfsmReadJob($id);
    if (($job['schema'] ?? null) !== 8 || ($job['type'] ?? null) !== 'diff') {
        throw new InvalidArgumentException('This is not a diff job');
    }
    if (in_array($job['state'] ?? '', ['queued', 'running'], true)) {
        throw new RuntimeException('Cancel the running comparison before deleting it');
    }
    if (!empty($job['hold_owned'])) {
        throw new RuntimeException('This comparison still holds a snapshot; wait for automatic release before deleting');
    }
    return zfsmJobDeleteFinished([$id => true]);
}

function zfsmDiffCleanupExpired(?int $now = null): int {
    $now = $now ?? time();
    $dir = zfsmJobDirectory($GLOBALS['plugin_state']);
    $files = @scandir($dir);
    if (!is_array($files)) return 0;
    $snapCached = [];
    $removed = 0;
    foreach ($files as $name) {
        if (!str_ends_with($name, '.json')) continue;
        $id = basename($name, '.json');
        try { $job = zfsmReadJob($id); } catch (Throwable $e) { continue; }
        if (($job['schema'] ?? null) !== 8 || ($job['type'] ?? null) !== 'diff') continue;
        if (($job['state'] ?? '') !== 'completed' || !empty($job['cache_removed'])) continue;
        $cache = zfsmDiffCacheFile($id);
        $expires = (int)($job['expires'] ?? 0);
        if ($expires > 0 && $expires <= $now) {
            if (!is_link($cache) && is_file($cache)) @unlink($cache);
            zfsmJobUpdate($id, ['cache_removed' => true]);
            $removed++;
        } elseif (empty($job['is_live']) && !is_link($cache) && is_file($cache)) {
            $snapCached[] = ['id' => $id, 'created' => (string)($job['created'] ?? '')];
        }
    }
    if (count($snapCached) > ZFSM_DIFF_MAX_CACHED) {
        usort($snapCached, static fn($a, $b) => strcmp($b['created'], $a['created']) ?: strcmp($b['id'], $a['id']));
        foreach (array_slice($snapCached, ZFSM_DIFF_MAX_CACHED) as $old) {
            $cache = zfsmDiffCacheFile($old['id']);
            if (!is_link($cache) && is_file($cache)) @unlink($cache);
            zfsmJobUpdate($old['id'], ['cache_removed' => true]);
            $removed++;
        }
    }
    return $removed;
}

/**
 * Invalidate cached diff results for a dataset (e.g. after rollback: all diffs on rollback -r,
 * or live diffs on normal rollback that rewrites current data).
 */
function zfsmDiffInvalidateForDataset(string $dataset, bool $liveOnly = false): int {
    if ($dataset === '') return 0;
    $dir = zfsmJobDirectory($GLOBALS['plugin_state']);
    $files = @scandir($dir);
    if (!is_array($files)) return 0;
    $removed = 0;
    foreach ($files as $name) {
        if (!str_ends_with($name, '.json')) continue;
        $id = basename($name, '.json');
        try { $job = zfsmReadJob($id); } catch (Throwable $e) { continue; }
        if (($job['schema'] ?? null) !== 8 || ($job['type'] ?? null) !== 'diff') continue;
        if (($job['state'] ?? '') !== 'completed' || !empty($job['cache_removed'])) continue;
        if ((string)($job['dataset'] ?? '') !== $dataset) continue;
        if ($liveOnly && empty($job['is_live'])) continue;
        $cache = zfsmDiffCacheFile($id);
        if (!is_link($cache) && is_file($cache)) @unlink($cache);
        try { zfsmJobUpdate($id, ['cache_removed' => true]); } catch (Throwable $e) {}
        $removed++;
    }
    return $removed;
}

/**
 * Invalidate cached diff results referencing any of the destroyed snapshot names or GUIDs.
 * Runs right after snapshot deletion without waking any disks on subsequent read/open calls.
 */
function zfsmDiffInvalidateForSnapshots(array $snapshots, array $guids = []): int {
    $snapSet = [];
    foreach ($snapshots as $s) {
        if (is_string($s) && $s !== '') $snapSet[$s] = true;
    }
    $guidSet = [];
    foreach ($guids as $g) {
        if (is_string($g) && $g !== '') $guidSet[$g] = true;
    }
    if (!$snapSet && !$guidSet) return 0;
    $dir = zfsmJobDirectory($GLOBALS['plugin_state']);
    $files = @scandir($dir);
    if (!is_array($files)) return 0;
    $removed = 0;
    foreach ($files as $name) {
        if (!str_ends_with($name, '.json')) continue;
        $id = basename($name, '.json');
        try { $job = zfsmReadJob($id); } catch (Throwable $e) { continue; }
        if (($job['schema'] ?? null) !== 8 || ($job['type'] ?? null) !== 'diff') continue;
        if (($job['state'] ?? '') !== 'completed' || !empty($job['cache_removed'])) continue;
        $matches = isset($snapSet[(string)($job['from_snapshot'] ?? '')])
            || isset($snapSet[(string)($job['to_snapshot'] ?? '')])
            || isset($guidSet[(string)($job['from_guid'] ?? '')])
            || isset($guidSet[(string)($job['to_guid'] ?? '')]);
        if (!$matches) continue;
        $cache = zfsmDiffCacheFile($id);
        if (!is_link($cache) && is_file($cache)) @unlink($cache);
        try { zfsmJobUpdate($id, ['cache_removed' => true]); } catch (Throwable $e) {}
        $removed++;
    }
    return $removed;
}

/**
 * Release our owned temporary hold tag from all held snapshots matching immutable GUIDs.
 * Queries across the entire pool so a renamed or moved dataset still releases its hold.
 */
function zfsmReleaseDiffHold(array $job, array $changes = []): void {
    zfsmValidateDiffJobShape($job);
    if (empty($job['hold_owned'])) return;
    $pool = explode('/', $job['dataset'], 2)[0];
    $r = runProcess('zfs', ['list', '-H', '-p', '-r', '-t', 'snapshot', '-o', 'name,guid', $pool]);
    if (($r['code'] ?? 1) !== 0) {
        throw new RuntimeException('Temporary hold on '.$job['from_snapshot'].' could not be released yet. Director will try again automatically.');
    }
    $guidToName = [];
    foreach (zfsmParseTable((string)$r['output'], ['name', 'guid']) as $row) {
        if (zfsmValidSnapshotName($row['name'])) {
            $guidToName[$row['guid']] = $row['name'];
        }
    }
    $targets = is_array($job['hold_snapshots'] ?? null) ? $job['hold_snapshots'] : [$job['from_snapshot'] => $job['from_guid']];
    foreach ($targets as $origName => $guid) {
        $currentName = $guidToName[$guid] ?? null;
        if ($currentName === null) continue;
        $holds = runProcess('zfs', ['holds', '-H', $currentName]);
        if (($holds['code'] ?? 1) !== 0) {
            throw new RuntimeException('Temporary hold on '.$currentName.' could not be inspected. Director will try again automatically.');
        }
        $owned = false;
        foreach (preg_split('/\r?\n/', trim((string)$holds['output']), -1, PREG_SPLIT_NO_EMPTY) as $line) {
            $p = explode("\t", $line);
            if (count($p) === 3 && $p[1] === $job['hold_tag']) { $owned = true; break; }
        }
        if ($owned) {
            $rel = runProcess('zfs', ['release', $job['hold_tag'], $currentName]);
            if (($rel['code'] ?? 1) !== 0) {
                throw new RuntimeException('Temporary hold on '.$currentName.' could not be released yet. Director will try again automatically.');
            }
        }
    }
    zfsmJobUpdate($job['id'], ['hold_owned' => false] + $changes);
}

/**
 * Send a single normal Unraid notification when a diff finishes and took >= 30 seconds.
 * Injectable $send callback allows deterministic unit tests without invoking Unraid notify.
 */
function zfsmDiffMaybeNotify(array $job, float $elapsed, ?callable $send = null): bool {
    if (($job['schema'] ?? null) !== 8 || ($job['type'] ?? null) !== 'diff') return false;
    if (($job['state'] ?? '') !== 'completed') return false;
    if (!empty($job['notify_sent'])) return false;
    if ($elapsed < ZFSM_DIFF_NOTIFY_SECONDS) return false;
    $summary = is_array($job['summary'] ?? null) ? $job['summary'] : [];
    $total = (int)($summary['total'] ?? 0);
    $added = (int)($summary['added'] ?? 0);
    $modified = (int)($summary['modified'] ?? 0);
    $deleted = (int)($summary['deleted'] ?? 0);
    $renamed = (int)($summary['renamed'] ?? 0);
    $truncated = !empty($summary['truncated']);
    $countText = $truncated
        ? 'More than '.number_format((int)($summary['limit'] ?? ZFSM_DIFF_ENTRY_LIMIT)).' changes'
        : number_format($total).' changes ('.$added.' added, '.$modified.' modified, '.$deleted.' deleted, '.$renamed.' renamed)';
    $subject = 'Snapshot Diff finished: '.$job['dataset'];
    $desc = $countText;
    $msg = ($job['from_snapshot'] ?? '').' -> '.($job['is_live'] ? 'Current data' : ($job['to_snapshot'] ?? ''))."\n".$countText.' · '.(int)round($elapsed).' s';
    $args = [
        '-e', 'ZFS Director',
        '-s', $subject,
        '-d', $desc,
        '-m', $msg,
        '-i', 'normal',
        '-l', '/Main/ZFSDirector?section=jobs',
    ];
    $ok = $send !== null ? (bool)$send($args) : (function_exists('zfsmUnraidNotify') ? zfsmUnraidNotify($args) : false);
    if ($ok && isset($job['id']) && is_file(zfsmJobFile($job['id']))) {
        zfsmJobUpdate($job['id'], ['notify_sent' => true]);
    }
    return $ok;
}

function zfsmRunDiffJob(string $id): void {
    $job = zfsmReadJob($id);
    if (($job['schema'] ?? null) !== 8 || ($job['type'] ?? null) !== 'diff') return;
    if (zfsmJobProblem($job)) return;

    // Deferred hold-release retry path after a finished job.
    if (!in_array($job['state'], ['queued', 'running'], true)) {
        if (!empty($job['hold_owned'])) {
            try {
                zfsmReleaseDiffHold($job, ['cleanup_error' => null, 'cleanup_retry_after' => null]);
            } catch (Throwable $e) {
                zfsmJobUpdate($id, ['cleanup_retry_after' => time() + 60, 'cleanup_error' => zfsmExplorerShortText($e->getMessage(), 1500)]);
            }
        }
        return;
    }

    $state = 'failed';
    $error = null;
    $elapsed = 0.0;
    $startedAt = microtime(true);
    try {
        if ($job['state'] === 'running') {
            throw new RuntimeException('Comparison was interrupted before finishing. Compare again.');
        }
        if (!zfsmJobBootApproved($job)) {
            throw new RuntimeException('Server restarted before comparison started. Compare again.');
        }
        if (!empty($job['cancel_requested'])) {
            $state = 'cancelled';
            return;
        }
        $job = zfsmJobUpdate($id, ['state' => 'running', 'stage' => 'validating', 'started_at' => gmdate('c'), 'finished_at' => null]);

        $ds = zfsmDiffDatasetState($job['dataset']);
        if ($ds['guid'] !== $job['dataset_guid']) throw new RuntimeException('Dataset identity changed; reopen Snapshot Diff.');
        zfsmDiffSnapshotMeta($job['from_snapshot'], $job['from_guid']);
        if (!$job['is_live']) zfsmDiffSnapshotMeta($job['to_snapshot'], $job['to_guid']);

        // Record ownership before creating holds so crash recovery always cleans them up.
        $job = zfsmJobUpdate($id, ['hold_owned' => true, 'stage' => 'comparing']);
        $holdTargets = [$job['from_snapshot'] => $job['from_guid']];
        if (!$job['is_live'] && is_string($job['to_snapshot'] ?? null)) $holdTargets[$job['to_snapshot']] = $job['to_guid'];
        foreach ($holdTargets as $snapName => $snapGuid) {
            $hr = runProcess('zfs', ['hold', $job['hold_tag'], $snapName]);
            if (($hr['code'] ?? 1) !== 0) {
                throw new RuntimeException('Unable to protect snapshot '.$snapName.' during comparison: '.trim((string)($hr['output'] ?? '')));
            }
        }

        $parser = zfsmDiffParserInit($ds['mountpoint'], (string)($job['prefix'] ?? ''), ZFSM_DIFF_ENTRY_LIMIT);
        $lineBuf = '';
        $deadline = $startedAt + ZFSM_DIFF_TIMEOUT;
        $timedOut = false;
        $arrayStopping = false;
        $lastTick = 0.0;

        $diffArgs = ['diff', '-FH', $job['from_snapshot'], $job['is_live'] ? $job['dataset'] : $job['to_snapshot']];
        $res = zfsmStreamProcess(
            'zfs',
            $diffArgs,
            static function (string $chunk) use ($id, &$parser, &$lineBuf, $startedAt, &$lastTick): void {
                if ($chunk !== '') {
                    $lineBuf .= $chunk;
                    while (($pos = strpos($lineBuf, "\n")) !== false) {
                        $line = substr($lineBuf, 0, $pos);
                        $lineBuf = substr($lineBuf, $pos + 1);
                        zfsmDiffParserFeed($parser, $line);
                    }
                }
                $now = microtime(true);
                if ($now - $lastTick >= 1.0) {
                    $lastTick = $now;
                    zfsmWriteJobProgress($id, [
                        'phase' => 'comparing',
                        'elapsed' => (int)floor($now - $startedAt),
                        'counted' => $parser['counts']['total'],
                    ]);
                }
            },
            static function () use ($id, $deadline, &$timedOut, &$arrayStopping): bool {
                if (zfsmWorkerStopRequested()) { $arrayStopping = true; return true; }
                if (microtime(true) >= $deadline) { $timedOut = true; return true; }
                return !empty(zfsmReadJob($id)['cancel_requested']);
            },
            null,
            null,
            true
        );

        if ($lineBuf !== '') zfsmDiffParserFeed($parser, $lineBuf);
        $elapsed = microtime(true) - $startedAt;

        if ($arrayStopping) {
            $state = 'cancelled';
            $error = 'The array is stopping. The comparison was stopped and temporary snapshot holds were released.';
            return;
        }
        if ($timedOut) {
            $state = 'failed';
            $error = 'The comparison took longer than the limit (10 min) and was stopped.';
            return;
        }
        if (!empty($res['cancelled']) || !empty(zfsmReadJob($id)['cancel_requested'])) {
            $state = 'cancelled';
            return;
        }
        if (($res['code'] ?? 1) !== 0) {
            $reason = trim((string)($res['output'] ?? ''));
            throw new RuntimeException($reason !== '' ? $reason : 'zfs diff failed with exit code '.($res['code'] ?? 1));
        }

        $parsed = zfsmDiffParserFinish($parser);
        unset($parser);
        $ttl = $job['is_live'] ? ZFSM_DIFF_TTL_LIVE : ZFSM_DIFF_TTL_SNAP;
        $expires = time() + $ttl;
        $cacheDoc = [
            'id' => $id,
            'dataset' => $job['dataset'],
            'dataset_guid' => $job['dataset_guid'],
            'mountpoint' => $ds['mountpoint'],
            'from_snapshot' => $job['from_snapshot'],
            'from_guid' => $job['from_guid'],
            'to_snapshot' => $job['to_snapshot'],
            'to_guid' => $job['to_guid'],
            'is_live' => $job['is_live'],
            'prefix' => $parsed['prefix'],
            'truncated' => $parsed['truncated'],
            'limit' => $parsed['limit'],
            'counts' => $parsed['counts'],
            'top_folders' => $parsed['top_folders'],
            'entries' => $parsed['entries'],
            'created_at' => time(),
            'expires' => $expires,
        ];
        unset($parsed['entries']);
        zfsmDiffWriteCache(zfsmDiffCacheFile($id), $cacheDoc);
        unset($cacheDoc);
        $summary = $parsed['counts'] + ['truncated' => $parsed['truncated'], 'limit' => $parsed['limit']];
        zfsmJobUpdate($id, [
            'summary' => $summary,
            'expires' => $expires,
            'elapsed_seconds' => (int)round($elapsed),
            'cache_removed' => false,
        ]);
        $state = 'completed';
    } catch (Throwable $e) {
        $error = $e->getMessage();
        $state = 'failed';
    } finally {
        $elapsed = max($elapsed, microtime(true) - $startedAt);
        $stage = $state === 'completed' ? 'completed' : ($job['stage'] ?? 'comparing');
        $finalChanges = [
            'state' => $state,
            'stage' => $stage,
            'finished_at' => gmdate('c'),
            'elapsed_seconds' => (int)round($elapsed),
            'error' => $error,
        ];
        $latest = zfsmReadJob($id);
        if (!empty($latest['hold_owned'])) {
            try {
                zfsmReleaseDiffHold($latest, $finalChanges);
            } catch (Throwable $re) {
                zfsmJobUpdate($id, $finalChanges + [
                    'cleanup_error' => zfsmExplorerShortText($re->getMessage(), 1500),
                    'cleanup_retry_after' => time() + 60,
                ]);
            }
        } else {
            zfsmJobUpdate($id, $finalChanges);
        }
        $progressFile = zfsmJobDirectory($GLOBALS['plugin_runtime'] ?? '/var/tmp/zfs.master.ui/jobs').'/'.zfsmJobId($id).'.json';
        if (!is_link($progressFile) && is_file($progressFile)) @unlink($progressFile);
        if ($state === 'completed') {
            try { zfsmDiffMaybeNotify(zfsmReadJob($id), $elapsed); } catch (Throwable $ne) { error_log('ZFS Director: diff notify failed'); }
            try { zfsmDiffCleanupExpired(); } catch (Throwable $ce) {}
        }
    }
}

/**
 * Check if any parent directory component of $rel under $root is a symlink
 * (prevents live-dataset lstat/readlink from escaping the dataset mount).
 */
function zfsmDiffParentHasSymlink(string $root, string $rel): bool {
    $parts = explode('/', $rel);
    array_pop($parts);
    $cur = rtrim($root, '/');
    foreach ($parts as $seg) {
        if ($seg === '' || $seg === '.' || $seg === '..') return true;
        $cur .= '/'.$seg;
        if (@is_link($cur)) return true;
    }
    return false;
}

/**
 * Lazy visible-page lstat enrichment for a single page of Diff rows (never touches offscreen rows).
 * Only reads immutable read-only `.zfs/snapshot/*` paths (never stats writable live dataset paths,
 * eliminating TOCTOU parent-symlink races under root).
 */
function zfsmDiffEnrichRow(array $row, string $mountpoint, string $fromShort, ?string $toShort, bool $isLive): array {
    $fromRoot = rtrim($mountpoint, '/').'/.zfs/snapshot/'.$fromShort;
    $toRoot = $isLive ? null : rtrim($mountpoint, '/').'/.zfs/snapshot/'.$toShort;
    $rel = $row['path'];
    $oldRel = $row['old_path'] ?? $rel;
    $kind = $row['kind'];
    $type = $row['entry_type'];

    $fromPath = $fromRoot.'/'.$oldRel;
    $toPath = $toRoot !== null ? $toRoot.'/'.$rel : null;
    $fromBlocked = zfsmDiffParentHasSymlink($fromRoot, $oldRel);
    $toBlocked = $toRoot === null || zfsmDiffParentHasSymlink($toRoot, $rel);

    if ($isLive) {
        // Live side is writable; never follow or lstat paths under live $mountpoint.
        // For non-added rows, stat the immutable older snapshot ($fromPath) which is also the restorable copy.
        $st = ($kind === 'added' || $fromBlocked) ? false : @lstat($fromPath);
    } else {
        $statBlocked = $kind === 'deleted' ? $fromBlocked : $toBlocked;
        $statSide = $kind === 'deleted' ? $fromPath : $toPath;
        $st = ($statBlocked || $statSide === null) ? false : @lstat($statSide);
    }

    if (is_array($st)) {
        $row['size'] = ($type === 'directory' || $type === 'symlink') ? null : (int)$st['size'];
        $row['mtime'] = (int)$st['mtime'];
    } else {
        $row['size'] = null;
        $row['mtime'] = null;
    }

    if (!empty($row['non_utf8'])) {
        $row['available'] = false;
    } elseif ($isLive && $kind === 'added') {
        $row['available'] = false;
    } elseif ($type === 'symlink') {
        // Validate symlink target exclusively inside immutable snapshot roots.
        $useFrom = $kind === 'deleted' || $isLive;
        $linkPath = $useFrom ? $fromPath : $toPath;
        $linkRel = $useFrom ? $oldRel : $rel;
        $linkBlocked = $useFrom ? $fromBlocked : $toBlocked;
        $target = ($linkBlocked || $linkPath === null) ? false : @readlink($linkPath);
        $row['available'] = is_string($target) && zfsmValidateLinkTargetPath($linkRel, $target);
    } else {
        $row['available'] = $type !== 'special';
    }

    if (!$isLive && $kind === 'modified' && $type === 'file' && empty($row['replaced']) && !$fromBlocked) {
        $stFrom = @lstat($fromPath);
        if (is_array($st) && is_array($stFrom) && (int)$st['size'] === (int)$stFrom['size'] && (int)$st['mtime'] === (int)$stFrom['mtime']) {
            $row['attributes_only'] = true;
        }
    }
    if (!$isLive && $kind === 'renamed' && $type === 'file' && !$fromBlocked) {
        $stFrom = @lstat($fromPath);
        if (is_array($st) && is_array($stFrom) && ((int)$st['size'] !== (int)$stFrom['size'] || (int)$st['mtime'] !== (int)$stFrom['mtime'])) {
            $row['renamed_modified'] = true;
        }
    }
    return $row;
}

/**
 * Paginated, filtered read of a completed Diff job from its RAM cache.
 * Supports Variant 2 (`view: 'folders'`) and flat list (`view: 'flat'`).
 */
function zfsmDiffReadPage(
    string $id,
    string $path = '',
    string $view = 'folders',
    string $kindsCsv = '',
    string $filter = '',
    int $offset = 0,
    int $limit = 200,
    bool $enrich = true
): array {
    $id = zfsmJobId($id);
    $job = zfsmReadJob($id);
    if (($job['schema'] ?? null) !== 8 || ($job['type'] ?? null) !== 'diff') {
        throw new InvalidArgumentException('Invalid diff job');
    }
    if (!in_array($view, ['folders', 'flat'], true)) throw new InvalidArgumentException('Invalid diff view');
    $path = $path === '' ? '' : zfsmExplorerPath($path);
    if (strlen($filter) > 255) throw new InvalidArgumentException('Invalid filter');
    $offset = max(0, $offset);
    $limit = max(1, min(200, $limit));

    if (($job['state'] ?? '') !== 'completed') {
        return [
            'job' => $job,
            'ready' => false,
            'cache_missing' => false,
        ];
    }

    $cacheFile = zfsmDiffCacheFile($id);
    if (!empty($job['cache_removed']) || is_link($cacheFile) || !is_file($cacheFile)) {
        return [
            'job' => $job,
            'ready' => false,
            'cache_missing' => true,
        ];
    }

    $fh = @fopen($cacheFile, 'rb');
    if ($fh === false) throw new RuntimeException('Diff cache is unreadable');
    try {
        $firstLine = fgets($fh);
        if ($firstLine === false) throw new RuntimeException('Diff cache is unreadable');
        $doc = json_decode($firstLine, true, 64);
        $isNdjson = is_array($doc) && (($doc['version'] ?? 1) === 2);
        $legacyEntries = null;
        if (!$isNdjson) {
            // Legacy v1 single-JSON cache fallback
            $rest = stream_get_contents($fh);
            fclose($fh);
            $fh = null;
            $doc = json_decode($firstLine.($rest === false ? '' : $rest), true, 64, JSON_THROW_ON_ERROR);
            if (!is_array($doc)) throw new RuntimeException('Diff cache is unreadable');
            $legacyEntries = is_array($doc['entries'] ?? null) ? $doc['entries'] : [];
            unset($doc['entries']);
        }

        if (!empty($doc['truncated'])) {
            return [
                'job' => $job,
                'ready' => true,
                'cache_missing' => false,
                'truncated' => true,
                'limit' => (int)($doc['limit'] ?? ZFSM_DIFF_ENTRY_LIMIT),
                'counts' => $doc['counts'] ?? [],
                'top_folders' => $doc['top_folders'] ?? [],
                'entries' => [],
                'total' => 0,
                'path' => $path,
                'view' => $view,
            ];
        }

        $allowedKinds = ['added' => true, 'modified' => true, 'deleted' => true, 'renamed' => true];
        if ($kindsCsv === 'none') {
            $allowedKinds = [];
        } elseif ($kindsCsv !== '') {
            $selected = array_filter(array_map('trim', explode(',', $kindsCsv)), static fn($k) => isset($allowedKinds[$k]));
            $allowedKinds = array_fill_keys($selected, true);
        }

        $q = $filter === '' ? '' : mb_strtolower($filter, 'UTF-8');
        $matchesEntry = static function (array $entry) use ($allowedKinds, $q): bool {
            if (!isset($allowedKinds[$entry['kind'] ?? ''])) return false;
            if ($q === '') return true;
            $hay = (string)($entry['path'] ?? '').' '.(string)($entry['old_path'] ?? '');
            return str_contains(mb_strtolower($hay, 'UTF-8'), $q);
        };

        $prefix = $path === '' ? '' : $path.'/';
        $pageRows = [];
        $total = 0;

        if ($isNdjson) {
            $dataStart = ftell($fh);
            if ($view === 'flat') {
                $matchedIdx = 0;
                while (($line = fgets($fh)) !== false) {
                    $line = trim($line);
                    if ($line === '') continue;
                    $entry = json_decode($line, true, 16, JSON_THROW_ON_ERROR);
                    if (!is_array($entry) || !$matchesEntry($entry)) continue;
                    if ($matchedIdx >= $offset && count($pageRows) < $limit) $pageRows[] = $entry;
                    $matchedIdx++;
                }
                $total = $matchedIdx;
                if ($offset > 0 && $offset >= $total && $total > 0 && $dataStart !== false) {
                    $offset = 0;
                    $pageRows = [];
                    fseek($fh, $dataStart);
                    while (($line = fgets($fh)) !== false && count($pageRows) < $limit) {
                        $line = trim($line);
                        if ($line === '') continue;
                        $entry = json_decode($line, true, 16, JSON_THROW_ON_ERROR);
                        if (!is_array($entry) || !$matchesEntry($entry)) continue;
                        $pageRows[] = $entry;
                    }
                }
            } else {
                $subfolders = [];
                $direct = [];
                while (($line = fgets($fh)) !== false) {
                    $line = trim($line);
                    if ($line === '') continue;
                    $entry = json_decode($line, true, 16, JSON_THROW_ON_ERROR);
                    if (!is_array($entry) || !$matchesEntry($entry)) continue;
                    $rel = (string)($entry['path'] ?? '');
                    if ($prefix !== '' && !str_starts_with($rel, $prefix)) continue;
                    $rest = $prefix === '' ? $rel : substr($rel, strlen($prefix));
                    $slash = strpos($rest, '/');
                    if ($slash === false) {
                        $entry['name'] = $rest;
                        $direct[] = $entry;
                    } else {
                        $folderName = substr($rest, 0, $slash);
                        $subfolders[$folderName] = ($subfolders[$folderName] ?? 0) + 1;
                    }
                }
                ksort($subfolders, SORT_NATURAL | SORT_FLAG_CASE);
                usort($direct, static fn($a, $b) => strnatcasecmp($a['name'], $b['name']));
                $folderCount = count($subfolders);
                $total = $folderCount + count($direct);
                if ($offset > 0 && $offset >= $total) $offset = 0;
                $end = min($total, $offset + $limit);
                if ($offset < $folderCount) {
                    $sliceFolders = array_slice($subfolders, $offset, min($limit, $folderCount - $offset), true);
                    foreach ($sliceFolders as $folderName => $cnt) {
                        $pageRows[] = [
                            'name' => $folderName,
                            'path' => $prefix.$folderName,
                            'entry_type' => 'directory',
                            'is_nav_folder' => true,
                            'change_count' => $cnt,
                        ];
                    }
                }
                if ($end > $folderCount) {
                    $directOffset = max(0, $offset - $folderCount);
                    $directLen = $limit - count($pageRows);
                    foreach (array_slice($direct, $directOffset, $directLen) as $d) $pageRows[] = $d;
                }
            }
        } else {
            $matched = [];
            foreach ($legacyEntries as $entry) {
                if (is_array($entry) && $matchesEntry($entry)) $matched[] = $entry;
            }
            unset($legacyEntries);
            $rows = [];
            if ($view === 'flat') {
                $rows = $matched;
            } else {
                $subfolders = [];
                $direct = [];
                foreach ($matched as $entry) {
                    $rel = (string)($entry['path'] ?? '');
                    if ($prefix !== '' && !str_starts_with($rel, $prefix)) continue;
                    $rest = $prefix === '' ? $rel : substr($rel, strlen($prefix));
                    $slash = strpos($rest, '/');
                    if ($slash === false) {
                        $direct[] = $entry + ['name' => $rest];
                    } else {
                        $folderName = substr($rest, 0, $slash);
                        $subfolders[$folderName] = ($subfolders[$folderName] ?? 0) + 1;
                    }
                }
                ksort($subfolders, SORT_NATURAL | SORT_FLAG_CASE);
                foreach ($subfolders as $folderName => $cnt) {
                    $rows[] = [
                        'name' => $folderName,
                        'path' => $prefix.$folderName,
                        'entry_type' => 'directory',
                        'is_nav_folder' => true,
                        'change_count' => $cnt,
                    ];
                }
                usort($direct, static fn($a, $b) => strnatcasecmp($a['name'], $b['name']));
                foreach ($direct as $d) $rows[] = $d;
            }
            $total = count($rows);
            if ($offset > 0 && $offset >= $total) $offset = 0;
            $pageRows = array_slice($rows, $offset, $limit);
        }
    } finally {
        if (is_resource($fh)) fclose($fh);
    }

    if ($enrich && $pageRows && !empty($doc['mountpoint'])) {
        $mp = (string)$doc['mountpoint'];
        $dsName = (string)($doc['dataset'] ?? $job['dataset'] ?? '');
        if (str_starts_with($mp, '/') && $mp !== '/' && !zfsmPathHasSymlink($mp) && zfsmLiveZfsMount($mp, $dsName, zfsmMountInfo())) {
            [, $fromShort] = explode('@', (string)$doc['from_snapshot'], 2);
            $toShort = empty($doc['is_live']) && is_string($doc['to_snapshot'] ?? null)
                ? explode('@', $doc['to_snapshot'], 2)[1]
                : null;
            foreach ($pageRows as &$r) {
                if (!empty($r['is_nav_folder'])) continue;
                $r = zfsmDiffEnrichRow($r, $mp, $fromShort, $toShort, !empty($doc['is_live']));
            }
            unset($r);
        }
    }

    return [
        'job' => $job,
        'ready' => true,
        'cache_missing' => false,
        'truncated' => false,
        'counts' => $doc['counts'] ?? [],
        'path' => $path,
        'view' => $view,
        'offset' => $offset,
        'limit' => $limit,
        'total' => $total,
        'entries' => $pageRows,
    ];
}
