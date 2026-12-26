<?php
// Disk saving mode: the last complete live inventory of each pool, so that opening the page reads no disk.
// It is kept in RAM only (never on the boot flash or a pool), bound to the pool GUID and the boot.

/** The record directory, or null when the runtime directory is not provably held in RAM. */
function zfsmInventoryDirectory(): ?string {
    $directory = dirname($GLOBALS['plugin_runtime'] ?? '/var/tmp/zfs.master.ui/jobs').'/inventory';
    $existing = $directory;
    while ($existing !== '/' && $existing !== '.' && !file_exists($existing)) $existing = dirname($existing);
    $path = realpath($existing);
    if ($path === false || preg_match('~^/(boot|mnt)(/|$)~', $path)) return null;
    $mounts = @file_get_contents('/proc/self/mounts');
    if (!is_string($mounts)) return null;
    $best = ''; $type = '';
    foreach (explode("\n", $mounts) as $line) {
        $fields = explode(' ', $line);
        if (count($fields) < 3) continue;
        $point = stripcslashes($fields[1]);
        // A later mount on the same point hides the earlier one.
        if (strlen($point) >= strlen($best) && ($point === '/' || $path === $point || str_starts_with($path, $point.'/'))) { $best = $point; $type = $fields[2]; }
    }
    return in_array($type, ['rootfs', 'tmpfs', 'ramfs'], true) ? $directory : null;
}

function zfsmInventoryFile(string $directory, string $guid): ?string {
    return preg_match('/^[1-9][0-9]{0,19}$/D', $guid) ? $directory.'/'.$guid.'.json.gz' : null;
}

/** Keeps a complete result of one pool. A result that cannot be kept leaves the previous one in place. */
function zfsmStoreInventory(string $pool, string $guid, int $checked_at, array $data): bool {
    try {
        $directory = zfsmInventoryDirectory();
        $file = $directory === null || !function_exists('gzencode') ? null : zfsmInventoryFile($directory, $guid);
        if ($file === null) return false;
        // A slow read that started earlier must not replace a newer result (the file time is the read time).
        clearstatcache(true, $file);
        // A record dated in the future comes from a clock that was ahead; it must not block the new read.
        if (is_file($file) && !is_link($file) && filemtime($file) > $checked_at && filemtime($file) <= time()) return false;
        $json = json_encode(['schema'=>1, 'pool'=>$pool, 'guid'=>$guid, 'boot_id'=>zfsmBootId(), 'checked_at'=>$checked_at] + $data, JSON_INVALID_UTF8_SUBSTITUTE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        // 100000 snapshots are about 25 MB of JSON and 2 MB compressed.
        $limit = $GLOBALS['zfsm_inventory_store_limit'] ?? 134217728;
        if (strlen($json) > $limit) return false;
        $compressed = gzencode($json, 1);
        unset($json);
        if (!is_string($compressed)) return false;
        zfsmJobDirectory($directory); chmod($directory, 0700);
        $temporary = $file.'.'.bin2hex(random_bytes(6)).'.tmp';
        $handle = @fopen($temporary, 'xb');
        if (!$handle) return false;
        chmod($temporary, 0600);
        $written = fwrite($handle, $compressed) === strlen($compressed);
        $written = fclose($handle) && $written;
        if (!$written || !@rename($temporary, $file)) { @unlink($temporary); return false; }
        @touch($file, $checked_at);
        return true;
    } catch (Throwable $error) {
        error_log('ZFS Director: the inventory result was not stored');
        return false;
    }
}

/** The stored result of this pool from this boot, or null. */
function zfsmStoredPoolRecord(string $pool, string $guid): ?array {
    try {
        $directory = zfsmInventoryDirectory();
        $file = $directory === null || !function_exists('gzdecode') ? null : zfsmInventoryFile($directory, $guid);
        if ($file === null || is_link($directory) || is_link($file) || !is_file($file)) return null;
        $compressed = @file_get_contents($file);
        $json = is_string($compressed) ? @gzdecode($compressed, 134217728) : false;
        $record = is_string($json) ? json_decode($json, true) : null;
        if (!is_array($record) || ($record['schema'] ?? null) !== 1 || ($record['guid'] ?? null) !== $guid || ($record['pool'] ?? null) !== $pool
            || ($record['boot_id'] ?? null) !== zfsmBootId() || !is_int($record['checked_at'] ?? null) || $record['checked_at'] > time() + 60 || ($record['datasets']['name'] ?? null) !== $pool) return null;
        return $record;
    } catch (Throwable $error) {
        return null;
    }
}

/** Removes the records of pools that are no longer imported. Call only after a successful pool list. */
function zfsmPruneStoredInventory(array $guids): void {
    $directory = zfsmInventoryDirectory();
    if ($directory === null || is_link($directory) || !is_dir($directory)) return;
    foreach (scandir($directory) ?: [] as $name) {
        if (preg_match('/^([0-9]+)\.json\.gz$/D', $name, $match) && !in_array($match[1], $guids, true)) @unlink($directory.'/'.$name);
        // A temporary file left by a killed request.
        elseif (preg_match('/^[0-9]+\.json\.gz\.[0-9a-f]+\.tmp$/D', $name) && (int)@filemtime($directory.'/'.$name) < time() - 600) @unlink($directory.'/'.$name);
    }
}
