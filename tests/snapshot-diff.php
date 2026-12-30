<?php
require_once '/app/harness.php';

// 1. Octal unescape & full-length paths (no 200-char truncation)
$longName = str_repeat('a', 260).'.txt';
$octalCyrillic = '\0320\0236\0321\0202\0321\0207\0321\0221\0321\0202\0040\0011tab.pdf';
assert(zfsmDiffUnescapePath('/mnt/tank/projects/'.$longName) === '/mnt/tank/projects/'.$longName);
assert(zfsmDiffUnescapePath($octalCyrillic) === "Отчёт \ttab.pdf");

// 2. zfsmDiffParseOutput: all 4 kinds, drop dir-M, merge -/+ into replaced, drop .zfs/.zfsm-restore-*
$sample = implode("\n", [
    "M\t/\t/mnt/tank/projects/app",
    "+\tF\t/mnt/tank/projects/app/new\\0040file.txt",
    "M\tF\t/mnt/tank/projects/app/config.yaml",
    "-\tF\t/mnt/tank/projects/app/deleted.db",
    "-\t/\t/mnt/tank/projects/app/old-dir",
    "R\tF\t/mnt/tank/projects/app/old.sql\t/mnt/tank/projects/app/new.sql",
    "-\tF\t/mnt/tank/projects/app/replaced.bin",
    "+\tF\t/mnt/tank/projects/app/replaced.bin",
    "+\t@\t/mnt/tank/projects/app/current-link",
    "+\tF\t/mnt/tank/projects/.zfs/snapshot/s1/ignored.txt",
    "+\tF\t/mnt/tank/projects/.zfsm-restore-123/ignored.txt",
    "M\tF\t/mnt/tank/projects/docs/readme.md",
]);
$parsed = zfsmDiffParseOutput($sample, '/mnt/tank/projects');
assert($parsed['truncated'] === false);
assert($parsed['counts']['total'] === 8);
assert($parsed['counts']['added'] === 2);      // new file.txt + current-link
assert($parsed['counts']['modified'] === 3);   // config.yaml + replaced.bin + readme.md
assert($parsed['counts']['deleted'] === 2);    // deleted.db + old-dir
assert($parsed['counts']['renamed'] === 1);    // new.sql <- old.sql
$byPath = [];
foreach ($parsed['entries'] as $e) $byPath[$e['path']] = $e;
assert(isset($byPath['app/new file.txt']) && $byPath['app/new file.txt']['kind'] === 'added');
assert(isset($byPath['app/replaced.bin']) && $byPath['app/replaced.bin']['kind'] === 'modified' && $byPath['app/replaced.bin']['replaced'] === true);
assert(isset($byPath['app/new.sql']) && $byPath['app/new.sql']['old_path'] === 'app/old.sql');
assert(isset($byPath['app/current-link']) && $byPath['app/current-link']['entry_type'] === 'symlink');
assert(!isset($byPath['.zfs/snapshot/s1/ignored.txt']));
assert(!isset($byPath['.zfsm-restore-123/ignored.txt']));

// 3. Overflow limit (100,000 default; tested with limit=4) + folder drill-down prefix
$over = zfsmDiffParseOutput($sample, '/mnt/tank/projects', '', 4);
assert($over['truncated'] === true);
assert($over['entries'] === []);
assert($over['counts']['total'] === 9); // after truncation by_path is freed to bound RAM, so -/+ lines count individually
assert($over['top_folders'][0]['name'] === 'app' && $over['top_folders'][0]['count'] === 8);
assert($over['top_folders'][1]['name'] === 'docs' && $over['top_folders'][1]['count'] === 1);

$drilled = zfsmDiffParseOutput($sample, '/mnt/tank/projects', 'docs', 4);
assert($drilled['truncated'] === false);
assert($drilled['counts']['total'] === 1);
assert($drilled['entries'][0]['path'] === 'docs/readme.md');

// 4. Command registry checks
foreach (['snapshotdiffinfo','snapshotdiffpage','startsnapshotdiff','cancelsnapshotdiff','deletesnapshotdiff'] as $cmd) {
    $spec = zfsmCommand($cmd);
    assert(is_array($spec), "Missing command $cmd");
    assert($spec['destructive'] === false, "Diff command $cmd must not require destructive mode");
}

// 5. Mock ZFS process via harness expectProcess (volume/unmounted/locked refusals, side swapping, written=0)
@mkdir('/mnt/tank/projects', 0755, true);
@mkdir('/proc/self', 0755, true);
file_put_contents('/proc/self/mountinfo', "1 0 0:1 / / rw - rootfs rootfs rw\n31 1 0:30 / /mnt/tank/projects rw - zfs tank/projects rw\n");

$dsPropsArgs = ['get', '-H', '-p', '-o', 'property,value', 'type,mounted,mountpoint,guid,readonly,encryption,keystatus', 'tank/projects'];
$volPropsArgs = ['get', '-H', '-p', '-o', 'property,value', 'type,mounted,mountpoint,guid,readonly,encryption,keystatus', 'tank/vol'];
$secPropsArgs = ['get', '-H', '-p', '-o', 'property,value', 'type,mounted,mountpoint,guid,readonly,encryption,keystatus', 'tank/secure'];
$okDsOut = "type\tfilesystem\nmounted\tyes\nmountpoint\t/mnt/tank/projects\nguid\t1001\nreadonly\toff\nencryption\toff\nkeystatus\tnone";

expectProcess('zfs', $volPropsArgs, "type\tvolume\nmounted\t-\nmountpoint\t-\nguid\t1001\nreadonly\toff\nencryption\toff\nkeystatus\tnone");
$err = '';
try { zfsmDiffDatasetState('tank/vol'); } catch (Throwable $e) { $err = $e->getMessage(); }
assert($err === 'Volumes cannot be compared', "Got: $err");

expectProcess('zfs', $dsPropsArgs, "type\tfilesystem\nmounted\tno\nmountpoint\t/mnt/tank/projects\nguid\t1001\nreadonly\toff\nencryption\toff\nkeystatus\tnone");
$err = '';
try { zfsmDiffDatasetState('tank/projects'); } catch (Throwable $e) { $err = $e->getMessage(); }
assert($err === 'The dataset is not mounted', "Got: $err");

expectProcess('zfs', $secPropsArgs, "type\tfilesystem\nmounted\tno\nmountpoint\t/mnt/tank/secure\nguid\t1002\nreadonly\toff\nencryption\taes-256-gcm\nkeystatus\tunavailable");
$err = '';
try { zfsmDiffDatasetState('tank/secure'); } catch (Throwable $e) { $err = $e->getMessage(); }
assert($err === 'The encryption key is not loaded', "Got: $err");

// Side swap when newer snapshot passed as left (including same-second createtxg tie-breaker)
expectProcess('zfs', $dsPropsArgs, $okDsOut);
expectProcess('zfs', ['get', '-H', '-p', '-o', 'property,value', 'guid,creation,createtxg', 'tank/projects@s2'], "guid\t2002\ncreation\t1700001000\ncreatetxg\t502");
expectProcess('zfs', ['get', '-H', '-p', '-o', 'property,value', 'guid,creation,createtxg', 'tank/projects@s1'], "guid\t2001\ncreation\t1700001000\ncreatetxg\t501");
expectProcess('zfs', ['get', '-H', '-p', '-o', 'value', 'written@s1', 'tank/projects@s2'], '2480343941');
expectProcess('zfs', ['list', '-H', '-d', '1', '-t', 'filesystem,volume', '-o', 'name', 'tank/projects'], "tank/projects\ntank/projects/design");
$info = zfsmDiffInfo('tank/projects@s2', '2002', 'tank/projects@s1', '2001');
assert($info['swapped'] === true);
assert($info['from'] === 'tank/projects@s1' && $info['to'] === 'tank/projects@s2');
assert($info['written'] === 2480343941 && $info['zero_written'] === false);
assert($info['child_datasets'] === ['tank/projects/design']);

// Zero written
expectProcess('zfs', $dsPropsArgs, $okDsOut);
expectProcess('zfs', ['get', '-H', '-p', '-o', 'property,value', 'guid,creation,createtxg', 'tank/projects@s1'], "guid\t2001\ncreation\t1700001000\ncreatetxg\t501");
expectProcess('zfs', ['get', '-H', '-p', '-o', 'property,value', 'guid,creation,createtxg', 'tank/projects@s2'], "guid\t2002\ncreation\t1700002000\ncreatetxg\t502");
expectProcess('zfs', ['get', '-H', '-p', '-o', 'value', 'written@s1', 'tank/projects@s2'], '0');
expectProcess('zfs', ['list', '-H', '-d', '1', '-t', 'filesystem,volume', '-o', 'name', 'tank/projects'], "tank/projects");
$zinfo = zfsmDiffInfo('tank/projects@s1', '2001', 'tank/projects@s2', '2002');
assert($zinfo['zero_written'] === true && $zinfo['written'] === 0);

// 6. Queue diff job, write RAM cache, test zfsmDiffReadPage (folders + flat + filter + kinds=none + cache missing),
//    zfsmDiffMaybeNotify (>=30s vs <30s anti-spam + exact counts), and zfsmDeleteDiffJob
expectProcess('zfs', $dsPropsArgs, $okDsOut);
expectProcess('zfs', ['get', '-H', '-p', '-o', 'property,value', 'guid,creation,createtxg', 'tank/projects@s1'], "guid\t2001\ncreation\t1700001000\ncreatetxg\t501");
expectProcess('zfs', ['get', '-H', '-p', '-o', 'property,value', 'guid,creation,createtxg', 'tank/projects@s2'], "guid\t2002\ncreation\t1700002000\ncreatetxg\t502");
expectProcess('zfs', ['get', '-H', '-p', '-o', 'value', 'written@s1', 'tank/projects@s2'], '2480343941');
expectProcess('zfs', ['list', '-H', '-d', '1', '-t', 'filesystem,volume', '-o', 'name', 'tank/projects'], "tank/projects");
$job = zfsmQueueDiff('tank/projects@s1', '2001', 'tank/projects@s2', '2002');
assert($job['schema'] === 8 && $job['type'] === 'diff' && $job['state'] === 'queued');
assert(zfsmJobProblem($job) === null);
assert(zfsmJobListed($job) === true);

$expires = time() + ZFSM_DIFF_TTL_SNAP;
$cacheDoc = [
    'id' => $job['id'],
    'dataset' => 'tank/projects',
    'dataset_guid' => '1001',
    'mountpoint' => '/mnt/tank/projects',
    'from_snapshot' => 'tank/projects@s1',
    'from_guid' => '2001',
    'to_snapshot' => 'tank/projects@s2',
    'to_guid' => '2002',
    'is_live' => false,
    'prefix' => '',
    'truncated' => false,
    'limit' => ZFSM_DIFF_ENTRY_LIMIT,
    'counts' => $parsed['counts'],
    'top_folders' => $parsed['top_folders'],
    'entries' => $parsed['entries'],
    'created_at' => time(),
    'expires' => $expires,
];
zfsmDiffWriteCache(zfsmDiffCacheFile($job['id']), $cacheDoc);
$job = zfsmJobUpdate($job['id'], [
    'state' => 'completed',
    'stage' => 'completed',
    'summary' => $parsed['counts'] + ['truncated' => false, 'limit' => ZFSM_DIFF_ENTRY_LIMIT],
    'expires' => $expires,
    'elapsed_seconds' => 45,
]);

// Variant 2 folder view at root: should show `app` (7 changes) and `docs` (1 change)
$rootPage = zfsmDiffReadPage($job['id'], '', 'folders', '', '', 0, 200, false);
assert($rootPage['ready'] === true && $rootPage['total'] === 2);
assert($rootPage['entries'][0]['name'] === 'app' && $rootPage['entries'][0]['is_nav_folder'] === true && $rootPage['entries'][0]['change_count'] === 7);
assert($rootPage['entries'][1]['name'] === 'docs' && $rootPage['entries'][1]['change_count'] === 1);

// Drill into `app` folder with kind filter `renamed`
$appRenamed = zfsmDiffReadPage($job['id'], 'app', 'folders', 'renamed', '', 0, 200, false);
assert($appRenamed['total'] === 1 && $appRenamed['entries'][0]['path'] === 'app/new.sql');

// Flat view with name filter and kinds='none' returning 0 rows
$flat = zfsmDiffReadPage($job['id'], '', 'flat', '', 'readme', 0, 200, false);
assert($flat['total'] === 1 && $flat['entries'][0]['path'] === 'docs/readme.md');
$none = zfsmDiffReadPage($job['id'], '', 'flat', 'none', '', 0, 200, false);
assert($none['total'] === 0 && $none['entries'] === []);

// Notify tests: anti-spam < 30s, exact counts >= 30s, no duplicate after notify_sent, no notify on failed
$sent = [];
$fakeSend = function ($args) use (&$sent) { $sent[] = $args; return true; };
assert(zfsmDiffMaybeNotify($job, 29.9, $fakeSend) === false);
assert(count($sent) === 0, 'Must not notify under 30s');
assert(zfsmDiffMaybeNotify($job, 30.0, $fakeSend) === true);
assert(count($sent) === 1, 'Must notify once at >= 30s');
$sentStr = implode(' ', $sent[0]);
assert(str_contains($sentStr, '-i normal'));
assert(str_contains($sentStr, '8 changes (2 added, 3 modified, 2 deleted, 1 renamed)'));
// Duplicate guard
$jobAfter = zfsmReadJob($job['id']);
assert($jobAfter['notify_sent'] === true);
assert(zfsmDiffMaybeNotify($jobAfter, 120.0, $fakeSend) === false);
assert(count($sent) === 1, 'Must not send duplicate notification');
// Failed job must not notify
$failedJob = $job;
$failedJob['state'] = 'failed';
$failedJob['notify_sent'] = false;
assert(zfsmDiffMaybeNotify($failedJob, 120.0, $fakeSend) === false);
assert(count($sent) === 1);

// Single-job delete removes BOTH durable job record AND RAM cache file
assert(is_file(zfsmDiffCacheFile($job['id'])));
$del = zfsmDeleteDiffJob($job['id']);
assert($del['deleted'] === 1);
assert(!is_file(zfsmJobFile($job['id'])));
assert(!is_file(zfsmDiffCacheFile($job['id'])));

// 7. Lazy visible-page lstat enrichment: attributes_only, renamed_modified, symlink safety (never follows symlink)
@mkdir('/mnt/tank/projects/.zfs/snapshot/s1/app', 0755, true);
@mkdir('/mnt/tank/projects/.zfs/snapshot/s2/app', 0755, true);
file_put_contents('/mnt/tank/projects/.zfs/snapshot/s1/app/attr.txt', 'same-bytes');
file_put_contents('/mnt/tank/projects/.zfs/snapshot/s2/app/attr.txt', 'same-bytes');
touch('/mnt/tank/projects/.zfs/snapshot/s1/app/attr.txt', 1700001000);
touch('/mnt/tank/projects/.zfs/snapshot/s2/app/attr.txt', 1700001000);
file_put_contents('/mnt/tank/projects/.zfs/snapshot/s1/app/old.sql', 'v1');
file_put_contents('/mnt/tank/projects/.zfs/snapshot/s2/app/new.sql', 'v2-longer');
@symlink('/etc/passwd', '/mnt/tank/projects/.zfs/snapshot/s2/app/current-link');

expectProcess('zfs', $dsPropsArgs, $okDsOut);
expectProcess('zfs', ['get', '-H', '-p', '-o', 'property,value', 'guid,creation,createtxg', 'tank/projects@s1'], "guid\t2001\ncreation\t1700001000\ncreatetxg\t501");
expectProcess('zfs', ['get', '-H', '-p', '-o', 'property,value', 'guid,creation,createtxg', 'tank/projects@s2'], "guid\t2002\ncreation\t1700002000\ncreatetxg\t502");
expectProcess('zfs', ['get', '-H', '-p', '-o', 'value', 'written@s1', 'tank/projects@s2'], '1024');
expectProcess('zfs', ['list', '-H', '-d', '1', '-t', 'filesystem,volume', '-o', 'name', 'tank/projects'], "tank/projects");
$job2 = zfsmQueueDiff('tank/projects@s1', '2001', 'tank/projects@s2', '2002', '', true);
$lstatEntries = [
    ['kind' => 'modified', 'entry_type' => 'file', 'path' => 'app/attr.txt', 'old_path' => null, 'replaced' => false],
    ['kind' => 'renamed', 'entry_type' => 'file', 'path' => 'app/new.sql', 'old_path' => 'app/old.sql', 'replaced' => false],
    ['kind' => 'added', 'entry_type' => 'symlink', 'path' => 'app/current-link', 'old_path' => null, 'replaced' => false],
    ['kind' => 'modified', 'entry_type' => 'file', 'path' => 'app/bad?.txt', 'old_path' => null, 'replaced' => false, 'non_utf8' => true],
];
zfsmDiffWriteCache(zfsmDiffCacheFile($job2['id']), [
    'id' => $job2['id'], 'dataset' => 'tank/projects', 'dataset_guid' => '1001', 'mountpoint' => '/mnt/tank/projects',
    'from_snapshot' => 'tank/projects@s1', 'from_guid' => '2001', 'to_snapshot' => 'tank/projects@s2', 'to_guid' => '2002',
    'is_live' => false, 'prefix' => '', 'truncated' => false, 'limit' => ZFSM_DIFF_ENTRY_LIMIT,
    'counts' => ['total' => 4, 'added' => 1, 'modified' => 2, 'deleted' => 0, 'renamed' => 1],
    'top_folders' => [['name' => 'app', 'count' => 4]], 'entries' => $lstatEntries,
    'created_at' => time(), 'expires' => time() + ZFSM_DIFF_TTL_SNAP,
]);
zfsmJobUpdate($job2['id'], ['state' => 'completed', 'stage' => 'completed', 'expires' => time() + ZFSM_DIFF_TTL_SNAP]);
$enriched = zfsmDiffReadPage($job2['id'], 'app', 'folders', '', '', 0, 200, true);
$byName = [];
foreach ($enriched['entries'] as $row) $byName[$row['name']] = $row;
assert($byName['attr.txt']['attributes_only'] === true, 'Identical size+mtime modified file should be attributes_only');
assert($byName['new.sql']['renamed_modified'] === true, 'Renamed file with changed size should be renamed_modified');
assert($byName['current-link']['entry_type'] === 'symlink' && $byName['current-link']['size'] === null && $byName['current-link']['available'] === false);
assert($byName['bad?.txt']['available'] === false, 'non_utf8 mangled entry must not be marked available');

// 7b. Live diff symlink validation checks older snapshot side and refuses intermediate parent symlinks
@symlink('attr.txt', '/mnt/tank/projects/.zfs/snapshot/s1/app/safe-link');
@mkdir('/mnt/tank/projects/app', 0755, true);
@symlink('/etc/passwd', '/mnt/tank/projects/app/safe-link'); // unsafe in live, safe in older snapshot
$liveRow = zfsmDiffEnrichRow(
    ['kind' => 'modified', 'entry_type' => 'symlink', 'path' => 'app/safe-link', 'old_path' => null, 'replaced' => false],
    '/mnt/tank/projects', 's1', null, true
);
assert($liveRow['available'] === true, 'Live modified symlink availability must validate the restorable snapshot side');
@symlink('/etc', '/mnt/tank/projects/escape-dir');
$escapedRow = zfsmDiffEnrichRow(
    ['kind' => 'added', 'entry_type' => 'file', 'path' => 'escape-dir/passwd', 'old_path' => null, 'replaced' => false],
    '/mnt/tank/projects', 's1', null, true
);
assert($escapedRow['size'] === null && $escapedRow['mtime'] === null, 'Live enrichment must not traverse intermediate parent symlinks');

// 8. Cache expiration (zfsmDiffCleanupExpired) + cache_missing response
$expiredAt = time() - 10;
zfsmJobUpdate($job2['id'], ['expires' => $expiredAt]);
$removed = zfsmDiffCleanupExpired(time());
assert($removed === 1, "Expected 1 expired cache removed, got $removed");
assert(!is_file(zfsmDiffCacheFile($job2['id'])));
$missing = zfsmDiffReadPage($job2['id'], '', 'folders', '', '', 0, 200, false);
assert($missing['cache_missing'] === true && $missing['ready'] === false);

// 8b. Non-UTF-8 raw-byte keying (no lossy collision) + available=false persisted without enrichment
$rawState = zfsmDiffParserInit('/mnt/tank/projects', '', 100);
zfsmDiffParserFeed($rawState, "-\tF\t/mnt/tank/projects/foo\\0377");
zfsmDiffParserFeed($rawState, "+\tF\t/mnt/tank/projects/foo\\0376");
zfsmDiffParserFeed($rawState, "+\tF\t/mnt/tank/projects/foo?");
zfsmDiffParserFeed($rawState, "+\t|\t/mnt/tank/projects/pipe.fifo");
$rawRes = zfsmDiffParserFinish($rawState);
assert($rawRes['counts']['total'] === 4, 'Distinct raw non-UTF-8 names must not merge or collide with real foo?');
assert($rawRes['counts']['modified'] === 0 && $rawRes['counts']['deleted'] === 1 && $rawRes['counts']['added'] === 3);
$nonUtfRows = array_values(array_filter($rawRes['entries'], static fn($e) => !empty($e['non_utf8'])));
assert(count($nonUtfRows) === 2 && $nonUtfRows[0]['available'] === false && $nonUtfRows[1]['available'] === false);
$specialRows = array_values(array_filter($rawRes['entries'], static fn($e) => $e['entry_type'] === 'special'));
assert(count($specialRows) === 1 && $specialRows[0]['available'] === false);
$realQ = array_values(array_filter($rawRes['entries'], static fn($e) => $e['path'] === 'foo?' && empty($e['non_utf8'])));
assert(count($realQ) === 1 && $realQ[0]['available'] === true);

// 8c. Snapshot deletion invalidates cached diff immediately
zfsmDiffWriteCache(zfsmDiffCacheFile($job2['id']), [
    'id' => $job2['id'], 'dataset' => 'tank/projects', 'dataset_guid' => '1001', 'mountpoint' => '/mnt/tank/projects',
    'from_snapshot' => 'tank/projects@s1', 'from_guid' => '2001', 'to_snapshot' => 'tank/projects@s2', 'to_guid' => '2002',
    'is_live' => false, 'prefix' => '', 'truncated' => false, 'limit' => ZFSM_DIFF_ENTRY_LIMIT,
    'counts' => ['total' => 4, 'added' => 3, 'modified' => 0, 'deleted' => 1, 'renamed' => 0],
    'top_folders' => [['name' => '(root files)', 'count' => 4]], 'entries' => $rawRes['entries'],
    'created_at' => time(), 'expires' => time() + ZFSM_DIFF_TTL_SNAP,
]);
zfsmJobUpdate($job2['id'], ['cache_removed' => false, 'expires' => time() + ZFSM_DIFF_TTL_SNAP]);
$noEnrich = zfsmDiffReadPage($job2['id'], '', 'flat', '', '', 0, 200, false);
foreach ($noEnrich['entries'] as $r) {
    if (!empty($r['non_utf8']) || $r['entry_type'] === 'special') {
        assert($r['available'] === false, 'non_utf8/special must stay available=false even when enrich=false');
    }
}
$invCount = zfsmDiffInvalidateForSnapshots(['tank/projects@s2'], ['2002']);
assert($invCount === 1 && !is_file(zfsmDiffCacheFile($job2['id'])));
assert(zfsmDiffReadPage($job2['id'], '', 'folders', '', '', 0, 200, false)['cache_missing'] === true);

// 8d. Dataset-level invalidation (rollback -r and deletion jobs)
zfsmDiffWriteCache(zfsmDiffCacheFile($job2['id']), [
    'id' => $job2['id'], 'dataset' => 'tank/projects', 'dataset_guid' => '1001', 'mountpoint' => '/mnt/tank/projects',
    'from_snapshot' => 'tank/projects@s1', 'from_guid' => '2001', 'to_snapshot' => 'tank/projects@s2', 'to_guid' => '2002',
    'is_live' => false, 'prefix' => '', 'truncated' => false, 'limit' => ZFSM_DIFF_ENTRY_LIMIT,
    'counts' => ['total' => 1, 'added' => 1, 'modified' => 0, 'deleted' => 0, 'renamed' => 0],
    'top_folders' => [['name' => '(root files)', 'count' => 1]], 'entries' => [],
    'created_at' => time(), 'expires' => time() + ZFSM_DIFF_TTL_SNAP,
]);
zfsmJobUpdate($job2['id'], ['cache_removed' => false, 'expires' => time() + ZFSM_DIFF_TTL_SNAP]);
// Normal rollback (liveOnly=true) keeps snapshot-to-snapshot cache; rollback -r (liveOnly=false) invalidates it
assert(zfsmDiffInvalidateForDataset('tank/projects', true) === 0 && is_file(zfsmDiffCacheFile($job2['id'])));
assert(zfsmDiffInvalidateForDataset('tank/projects', false) === 1 && !is_file(zfsmDiffCacheFile($job2['id'])));

// 9. Hold release matches by immutable GUID even if snapshot AND parent dataset were renamed
$heldJob = zfsmJobUpdate($job2['id'], [
    'hold_owned' => true,
    'hold_snapshots' => ['tank/projects@s1' => '2001', 'tank/projects@s2' => '2002'],
]);
expectProcess('zfs', ['list', '-H', '-p', '-r', '-t', 'snapshot', '-o', 'name,guid', 'tank'], "tank/renamed@s1-renamed\t2001\ntank/renamed@s2\t2002");
expectProcess('zfs', ['holds', '-H', 'tank/renamed@s1-renamed'], "tank/renamed@s1-renamed\t".$heldJob['hold_tag']."\tMon");
expectProcess('zfs', ['release', $heldJob['hold_tag'], 'tank/renamed@s1-renamed'], '');
expectProcess('zfs', ['holds', '-H', 'tank/renamed@s2'], "tank/renamed@s2\t".$heldJob['hold_tag']."\tMon");
expectProcess('zfs', ['release', $heldJob['hold_tag'], 'tank/renamed@s2'], '');
zfsmReleaseDiffHold($heldJob);
assert(zfsmReadJob($job2['id'])['hold_owned'] === false);

// 10. Diff runs in its own lane without acquiring global plugin_lock
assert(zfsmJobLane(['schema' => 8, 'type' => 'diff']) === 'diff', 'Diff jobs must use dedicated diff lane');
$workerSrc = file_get_contents('/app/src/scripts/zfsm-worker.php');
$diffPos = strpos($workerSrc, "if((\$job['schema']??null)===8)");
$lockPos = strpos($workerSrc, "zfsmAcquireOperationLock(\$GLOBALS['plugin_lock']");
assert($diffPos !== false && $lockPos !== false && $diffPos < $lockPos, 'Worker must dispatch schema===8 before acquiring plugin_lock');

// 11. Modified file inside renamed folder: both R-before-M and M-before-R resolve old_path + enrich from older side
$rmBefore = implode("\n", [
    "R\t/\t/mnt/tank/projects/dir\t/mnt/tank/projects/dir2",
    "M\tF\t/mnt/tank/projects/dir2/child.txt",
    "R\t/\t/mnt/tank/projects/dir2/sub\t/mnt/tank/projects/dir2/sub2",
    "M\tF\t/mnt/tank/projects/dir2/sub2/deep.txt",
]);
$rmAfter = implode("\n", [
    "M\tF\t/mnt/tank/projects/dir2/child.txt",
    "R\t/\t/mnt/tank/projects/dir\t/mnt/tank/projects/dir2",
]);
$pBefore = zfsmDiffParseOutput($rmBefore, '/mnt/tank/projects');
$byBefore = [];
foreach ($pBefore['entries'] as $e) $byBefore[$e['path']] = $e;
assert(($byBefore['dir2/child.txt']['old_path'] ?? null) === 'dir/child.txt', 'R before M must set old_path');
assert(($byBefore['dir2/sub2/deep.txt']['old_path'] ?? null) === 'dir2/sub/deep.txt', 'Longest renamed dir prefix must win');

$pAfter = zfsmDiffParseOutput($rmAfter, '/mnt/tank/projects');
$byAfter = [];
foreach ($pAfter['entries'] as $e) $byAfter[$e['path']] = $e;
assert(($byAfter['dir2/child.txt']['old_path'] ?? null) === 'dir/child.txt', 'M before R must set old_path');

// Drilled prefix inside a renamed folder still resolves parent rename
$pDrilled = zfsmDiffParseOutput($rmBefore, '/mnt/tank/projects', 'dir2');
$byDrilled = [];
foreach ($pDrilled['entries'] as $e) $byDrilled[$e['path']] = $e;
assert(($byDrilled['dir2/child.txt']['old_path'] ?? null) === 'dir/child.txt', 'Prefix inside renamed dir must still set old_path');

// Enrich live modified file inside renamed folder reads immutable older snapshot at old_path
@mkdir('/mnt/tank/projects/.zfs/snapshot/s1/dir', 0755, true);
file_put_contents('/mnt/tank/projects/.zfs/snapshot/s1/dir/child.txt', 'older-content-123');
$enrichedRenamed = zfsmDiffEnrichRow($byBefore['dir2/child.txt'], '/mnt/tank/projects', 's1', null, true);
assert($enrichedRenamed['size'] === 17 && $enrichedRenamed['available'] === true, 'Older snapshot lstat must use old_path');

// 12. NDJSON v2 streaming format: header version=2, entries sorted by path, offset>=total wraps to 0, legacy v1 fallback
$ndjsonId = '20261230-140000-0000000000ab';
$ndjsonJob = [
    'schema' => 8, 'type' => 'diff', 'id' => $ndjsonId, 'state' => 'completed', 'stage' => 'completed',
    'dataset' => 'tank/projects', 'dataset_guid' => '1001',
    'from_snapshot' => 'tank/projects@s1', 'from_guid' => '2001',
    'to_snapshot' => 'tank/projects@s2', 'to_guid' => '2002', 'is_live' => false,
    'hold_tag' => 'zfsm_diff_'.$ndjsonId, 'hold_owned' => false, 'cancel_requested' => false,
    'cache_removed' => false, 'expires' => time() + ZFSM_DIFF_TTL_SNAP,
];
zfsmJobAtomicWrite(zfsmJobFile($ndjsonId), $ndjsonJob);
$unsortedEntries = [
    ['path' => 'z/last.txt', 'kind' => 'added', 'entry_type' => 'file', 'replaced' => false, 'available' => true],
    ['path' => 'a/first.txt', 'kind' => 'modified', 'entry_type' => 'file', 'replaced' => false, 'available' => true],
    ['path' => 'm/mid.txt', 'kind' => 'deleted', 'entry_type' => 'file', 'replaced' => false, 'available' => true],
];
zfsmDiffWriteCache(zfsmDiffCacheFile($ndjsonId), [
    'id' => $ndjsonId, 'dataset' => 'tank/projects', 'dataset_guid' => '1001', 'mountpoint' => '/mnt/tank/projects',
    'from_snapshot' => 'tank/projects@s1', 'from_guid' => '2001', 'to_snapshot' => 'tank/projects@s2', 'to_guid' => '2002',
    'is_live' => false, 'prefix' => '', 'truncated' => false, 'limit' => ZFSM_DIFF_ENTRY_LIMIT,
    'counts' => ['total' => 3, 'added' => 1, 'modified' => 1, 'deleted' => 1, 'renamed' => 0],
    'top_folders' => [['name' => 'a', 'count' => 1], ['name' => 'm', 'count' => 1], ['name' => 'z', 'count' => 1]],
    'entries' => $unsortedEntries, 'created_at' => time(), 'expires' => time() + ZFSM_DIFF_TTL_SNAP,
]);
$rawLines = file(zfsmDiffCacheFile($ndjsonId), FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES);
assert(count($rawLines) === 4, 'NDJSON v2 cache must have 1 header + 3 entry lines');
$hdr = json_decode($rawLines[0], true);
assert(($hdr['version'] ?? null) === 2 && !isset($hdr['entries']), 'NDJSON header must have version=2 and no entries array');
assert(json_decode($rawLines[1], true)['path'] === 'a/first.txt');
assert(json_decode($rawLines[2], true)['path'] === 'm/mid.txt');
assert(json_decode($rawLines[3], true)['path'] === 'z/last.txt');

$wrapPage = zfsmDiffReadPage($ndjsonId, '', 'flat', '', '', 999, 2, false);
assert($wrapPage['total'] === 3 && $wrapPage['offset'] === 0 && count($wrapPage['entries']) === 2 && $wrapPage['entries'][0]['path'] === 'a/first.txt');
$folderPage = zfsmDiffReadPage($ndjsonId, '', 'folders', '', '', 0, 2, false);
assert($folderPage['total'] === 3 && count($folderPage['entries']) === 2 && $folderPage['entries'][0]['name'] === 'a' && $folderPage['entries'][1]['name'] === 'm');

// Legacy v1 single-JSON cache compatibility
$legacyDoc = [
    'id' => $ndjsonId, 'dataset' => 'tank/projects', 'dataset_guid' => '1001', 'mountpoint' => '/mnt/tank/projects',
    'from_snapshot' => 'tank/projects@s1', 'from_guid' => '2001', 'to_snapshot' => 'tank/projects@s2', 'to_guid' => '2002',
    'is_live' => false, 'prefix' => '', 'truncated' => false, 'limit' => ZFSM_DIFF_ENTRY_LIMIT,
    'counts' => ['total' => 3, 'added' => 1, 'modified' => 1, 'deleted' => 1, 'renamed' => 0],
    'top_folders' => [], 'entries' => $unsortedEntries, 'created_at' => time(), 'expires' => time() + ZFSM_DIFF_TTL_SNAP,
];
file_put_contents(zfsmDiffCacheFile($ndjsonId), json_encode($legacyDoc, JSON_UNESCAPED_SLASHES));
$legacyFlat = zfsmDiffReadPage($ndjsonId, '', 'flat', '', '', 0, 200, false);
$legacyFolders = zfsmDiffReadPage($ndjsonId, '', 'folders', '', '', 0, 200, false);
assert($legacyFlat['total'] === 3 && $legacyFolders['total'] === 3 && $legacyFolders['entries'][0]['name'] === 'a');

echo "DIFF_BACKEND_TESTS_OK\n";
