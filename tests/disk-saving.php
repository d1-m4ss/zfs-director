<?php
// Disk saving mode, server side: settings migration, the stored record and the commands each mode runs.
require '/app/harness.php';
if (!is_dir('/proc/self')) mkdir('/proc/self', 0755, true); file_put_contents('/proc/self/mounts', "rootfs / rootfs rw 0 0\n");
$GLOBALS['plugin_runtime'] = '/var/tmp/zfs.master.ui/jobs';
$GLOBALS['zfsm_boot_id'] = 'boot-a';
// tank is solid state, vault has no sysfs entry and therefore counts as a hard disk pool.
mkdir('/sys/class/block/nvme0n1/queue', 0755, true); file_put_contents('/sys/class/block/nvme0n1/queue/rotational', "0\n");
const RECORDS = '/var/tmp/zfs.master.ui/inventory';
$config = ['dataset_exclusion'=>'', 'directory_listing'=>[], 'refresh_hdd'=>0, 'refresh_ssd'=>30];

function row(array $columns, array $values) { return implode("\t", array_map(fn($c) => $values[$c] ?? '-', $columns)); }
function expectList(array $pools = ['tank'=>'222', 'vault'=>'111']) {
    $lines = [];
    foreach ($pools as $name => $guid) $lines[] = "$name\t1000\t100\t900\tONLINE\t$guid";
    expectProcess('zpool', ['list','-H','-p','-o','name,size,alloc,free,health,guid'], implode("\n", $lines));
}
function expectStatus($pool) {
    $device = $pool === 'tank' ? 'nvme0n1' : 'sda';
    expectProcess('zpool', ['status',$pool], "  pool: $pool\nconfig:\n\n        NAME STATE READ WRITE CKSUM\n        $pool ONLINE 0 0 0\n          $device ONLINE 0 0 0\n\nerrors: No known data errors\n");
}
function expectDatasets($pool, $code = 0, array $extra = []) {
    $columns = zfsmDatasetColumns(); $rows = [];
    foreach (array_merge([$pool], $extra) as $i => $name) $rows[] = row($columns, ['name'=>$name, 'type'=>'filesystem', 'guid'=>(string)(500+$i), 'mountpoint'=>'none', 'used'=>'10', 'encryption'=>'off']);
    expectProcess('zfs', ['list','-H','-p','-r','-t','filesystem,volume','-o',implode(',', $columns),$pool], $code ? 'dataset read failed' : implode("\n", $rows), $code);
}
function expectSnapshots($pool, $label = 'one', $code = 0) {
    $columns = zfsmSnapshotColumns();
    expectProcess('zfs', ['list','-H','-p','-r','-t','snapshot','-o',implode(',', $columns),$pool], $code ? 'snapshot read failed' : row($columns, ['name'=>"$pool@$label", 'guid'=>'900', 'used'=>'1', 'creation'=>'1000', 'userrefs'=>'0']), $code);
    // A failed listing with clones is retried once without them.
    if ($code) expectProcess('zfs', ['list','-H','-p','-r','-t','snapshot','-o',implode(',', array_values(array_diff($columns, ['clones']))),$pool], 'snapshot read failed', $code);
}
function expectPool($pool, $label = 'one') { expectStatus($pool); expectDatasets($pool); expectSnapshots($pool, $label); }
function liveBoth($config) { expectList(); expectPool('tank'); expectPool('vault'); return zfsmReadInventory($config, true); }
function stored($config, array $pools = ['tank'=>'222', 'vault'=>'111']) {
    $GLOBALS['test_calls'] = [];
    expectList($pools); foreach (array_keys($pools) as $name) expectStatus($name);
    $answer = zfsmReadStoredInventory($config);
    foreach ($GLOBALS['test_calls'] as $call) same('zpool', $call[0]);
    return $answer;
}
function reset_records() { foreach (glob(RECORDS.'/*') ?: [] as $file) unlink($file); }
function label($answer, $pool) { return $answer['data']['datasets'][$pool]['snapshots'][0]['name'] ?? null; }

check('settings: the saved single interval moves to both groups and new installations read no hard disk', function () {
    $new = loadConfig(null); same(0, $new['refresh_hdd']); same(30, $new['refresh_ssd']);
    $old = loadConfig(['general'=>['refresh_interval'=>'60']]); same(60, $old['refresh_hdd']); same(60, $old['refresh_ssd']);
    $mixed = loadConfig(['general'=>['refresh_interval'=>'60', 'refresh_hdd'=>'0']]); same(0, $mixed['refresh_hdd']); same(60, $mixed['refresh_ssd']);
});
check('settings: saving keeps the old key for a downgrade and accepts a form without the new fields', function () {
    $GLOBALS['plugin_config'] = '/settings.cfg';
    file_put_contents('/settings.cfg', "[general]\nrefresh_interval=\"60\"\n");
    $base = ['lazy_load'=>'0', 'destructive_mode'=>'0', 'exclusion'=>'', 'snap_max_days_alert'=>'30', 'snap_prefix'=>'', 'snap_pattern'=>'Y-m-d-His'];
    same([], zfsmSaveSettings($base + ['refresh_hdd'=>'0', 'refresh_ssd'=>'300'])['failed']);
    $saved = parse_ini_file('/settings.cfg', true)['general'];
    same(['60', '0', '300'], [$saved['refresh_interval'], $saved['refresh_hdd'], $saved['refresh_ssd']]);
    same([], zfsmSaveSettings($base)['failed']);
    $saved = parse_ini_file('/settings.cfg', true)['general']; same(['0', '300'], [$saved['refresh_hdd'], $saved['refresh_ssd']]);
    foreach (['refresh_hdd', 'refresh_ssd'] as $key) same(false, zfsmValidateSettings($base + [$key=>'7'])['valid']);
    same(false, zfsmValidateSettings($base + ['refresh_interval'=>'7'])['valid']);
});
check('a complete live read is stored for root only and the stored mode runs no zfs command', function () use ($config) {
    reset_records();
    $live = liveBoth($config);
    same(true, is_int($live['data']['pools']['vault']['CheckedAt']));
    same(0700, fileperms(RECORDS) & 0777);
    same(0600, fileperms(RECORDS.'/111.json.gz') & 0777);
    same([], glob(RECORDS.'/*.tmp') ?: []);
    $answer = stored($config);
    same(true, $answer['stored']);
    same($live['data']['datasets'], $answer['data']['datasets']);
    same($live['data']['pools'], $answer['data']['pools']);
    same('hdd', $answer['data']['pools']['vault']['Media'] === 'ssd' ? 'ssd' : 'hdd');
    same('ssd', $answer['data']['pools']['tank']['Media']);
});
check('a live read limited to named pools reads only them and skips a pool that is gone', function () use ($config) {
    expectList(); expectPool('vault');
    $answer = zfsmReadInventory($config, true, '', ['vault', 'gone']);
    same(['vault'], array_keys($answer['data']['pools']));
    same(['tank', 'vault'], array_keys($answer['imported']));
});
check('a partial or failed read never replaces a good record', function () use ($config) {
    reset_records(); liveBoth($config);
    $good = file_get_contents(RECORDS.'/111.json.gz');
    expectList(); expectStatus('vault'); expectDatasets('vault', 1);
    $failed = zfsmReadInventory($config, true, '', ['vault']);
    same(null, $failed['data']['pools']['vault']['CheckedAt']);
    expectList(); expectStatus('vault'); expectDatasets('vault'); expectSnapshots('vault', 'two', 1);
    zfsmReadInventory($config, true, '', ['vault']);
    expectList(); expectStatus('vault'); expectDatasets('vault');
    zfsmReadInventory($config, false, '', ['vault']);
    same($good, file_get_contents(RECORDS.'/111.json.gz'));
});
check('a record of another boot, of a renamed pool, damaged or linked is ignored', function () use ($config) {
    reset_records(); liveBoth($config);
    $GLOBALS['zfsm_boot_id'] = 'boot-b';
    $answer = stored($config);
    same(null, $answer['data']['pools']['vault']['CheckedAt']); same(null, $answer['data']['pools']['vault']['Snapshots']);
    same(true, $answer['data']['datasets']['vault'] instanceof stdClass);
    $GLOBALS['zfsm_boot_id'] = 'boot-a';
    same('vault@one', label(stored($config), 'vault'));
    same(null, stored($config, ['tank'=>'222', 'archive'=>'111'])['data']['pools']['archive']['CheckedAt']);
    $good = file_get_contents(RECORDS.'/111.json.gz');
    foreach ([substr($good, 0, 20), 'not gzip', gzencode('{"schema":1'), gzencode('[]')] as $bad) {
        file_put_contents(RECORDS.'/111.json.gz', $bad);
        same(null, stored($config)['data']['pools']['vault']['CheckedAt']);
    }
    file_put_contents('/elsewhere.gz', $good); unlink(RECORDS.'/111.json.gz'); symlink('/elsewhere.gz', RECORDS.'/111.json.gz');
    same(null, stored($config)['data']['pools']['vault']['CheckedAt']);
});
check('records of pools that are gone are removed, but not when the pool list fails', function () use ($config) {
    reset_records(); liveBoth($config);
    expectProcess('zpool', ['list','-H','-p','-o','name,size,alloc,free,health,guid'], 'kernel module is not loaded', 1);
    try { zfsmReadStoredInventory($config); throw new LogicException('no failure'); } catch (RuntimeException $error) {}
    same(true, is_file(RECORDS.'/111.json.gz'));
    stored($config, ['tank'=>'222']);
    same(false, file_exists(RECORDS.'/111.json.gz')); same(true, is_file(RECORDS.'/222.json.gz'));
});
check('an oversized result is skipped without failing the live answer', function () use ($config) {
    reset_records(); liveBoth($config);
    $good = file_get_contents(RECORDS.'/111.json.gz');
    $GLOBALS['zfsm_inventory_store_limit'] = 64;
    expectList(); expectPool('vault', 'two');
    same('vault@two', label(zfsmReadInventory($config, true, '', ['vault']), 'vault'));
    same($good, file_get_contents(RECORDS.'/111.json.gz'));
    unset($GLOBALS['zfsm_inventory_store_limit']);
});
check('nothing is written unless the runtime directory is held in RAM', function () use ($config) {
    reset_records(); rmdir(RECORDS);
    file_put_contents('/proc/self/mounts', "rootfs / rootfs rw 0 0\n/dev/sda1 /var/tmp vfat rw 0 0\n");
    liveBoth($config); same(false, file_exists(RECORDS));
    file_put_contents('/proc/self/mounts', "rootfs / rootfs rw 0 0\ntmpfs /var/tmp tmpfs rw 0 0\n");
    liveBoth($config); same(true, is_file(RECORDS.'/111.json.gz'));
    $runtime = $GLOBALS['plugin_runtime']; $GLOBALS['plugin_runtime'] = '/boot/config/plugins/x/jobs';
    mkdir('/boot/config/plugins', 0755, true);
    same(null, zfsmInventoryDirectory()); $GLOBALS['plugin_runtime'] = $runtime;
    file_put_contents('/proc/self/mounts', "rootfs / rootfs rw 0 0\n");
});
check('protection lists no dataset of a sleeping pool and marks an unchecked one as unknown', function () use ($config) {
    reset_records();
    expectList(); expectStatus('vault'); expectDatasets('vault', 0, ['vault/photos']); expectSnapshots('vault');
    zfsmReadInventory($config, true, '', ['vault']);
    $GLOBALS['test_calls'] = [];
    expectList(); expectStatus('tank'); expectStatus('vault');
    expectProcess('zfs', ['list','-H','-p','-r','-t','filesystem,volume','-o','name,guid','tank'], "tank\t1");
    $scope = zfsmProtectionDatasets([], $config);
    same([['name'=>'tank','guid'=>'1'], ['name'=>'vault','guid'=>'500'], ['name'=>'vault/photos','guid'=>'501']], $scope['datasets']);
    same([], $scope['unchecked']); same(['vault'], $scope['saving']);
    reset_records();
    expectList(); expectStatus('tank'); expectStatus('vault');
    expectProcess('zfs', ['list','-H','-p','-r','-t','filesystem,volume','-o','name,guid','tank'], "tank\t1");
    same(['vault'], zfsmProtectionDatasets([], $config)['unchecked']);
    // A pool the user has just read, or a configured interval, keeps the live listing.
    foreach ([[['vault'], $config], [[], array_merge($config, ['refresh_hdd'=>60])]] as [$pools, $settings]) {
        if (!(int)$settings['refresh_hdd']) { expectList(); expectStatus('tank'); }
        expectProcess('zfs', ['list','-H','-p','-t','filesystem,volume','-o','name,guid'], "tank\t1\nvault\t2");
        same([], zfsmProtectionDatasets($pools, $settings)['saving']);
    }
});
check('protection knows a dataset hidden by the exclusion and never calls an absent one of a stored pool missing', function () use ($config) {
    reset_records();
    expectList(); expectStatus('vault'); expectDatasets('vault', 0, ['vault/photos']); expectSnapshots('vault');
    $live = zfsmReadInventory(array_merge($config, ['dataset_exclusion'=>'photos']), true, '', ['vault']);
    same([], array_keys($live['data']['datasets']['vault']['child']));
    same(false, array_key_exists('names', $live['data']['datasets']['vault']));
    expectList(); expectStatus('tank'); expectStatus('vault');
    expectProcess('zfs', ['list','-H','-p','-r','-t','filesystem,volume','-o','name,guid','tank'], "tank\t1");
    $scope = zfsmProtectionDatasets([], $config);
    same(['tank', 'vault', 'vault/photos'], array_column($scope['datasets'], 'name'));
    same(true, zfsmProtectionDatasetPresent('vault/photos', array_fill_keys(array_column($scope['datasets'], 'name'), true), $scope['saving']));
    same(null, zfsmProtectionDatasetPresent('vault/new', ['vault'=>true], $scope['saving']));
    same(false, zfsmProtectionDatasetPresent('tank/gone', ['tank'=>true], $scope['saving']));
});
check('an older result never replaces a newer one and abandoned temporary files are removed', function () {
    reset_records();
    $data = fn($label) => ['datasets'=>['name'=>'vault', 'child'=>[], 'snapshots'=>[['name'=>"vault@$label"]]], 'mountpoint'=>'', 'snapshots'=>1];
    $now = time();
    same(true, zfsmStoreInventory('vault', '111', $now - 10, $data('new')));
    same(false, zfsmStoreInventory('vault', '111', $now - 20, $data('old')));
    same('vault@new', zfsmStoredPoolRecord('vault', '111')['datasets']['snapshots'][0]['name']);
    same(true, zfsmStoreInventory('vault', '111', $now - 5, $data('newest')));
    same('vault@newest', zfsmStoredPoolRecord('vault', '111')['datasets']['snapshots'][0]['name']);
    file_put_contents(RECORDS.'/111.json.gz.aaaaaaaaaaaa.tmp', 'x'); touch(RECORDS.'/111.json.gz.aaaaaaaaaaaa.tmp', $now - 700);
    file_put_contents(RECORDS.'/111.json.gz.bbbbbbbbbbbb.tmp', 'x');
    zfsmPruneStoredInventory(['111']);
    same([RECORDS.'/111.json.gz.bbbbbbbbbbbb.tmp'], glob(RECORDS.'/*.tmp'));
});
// Stands for a newer read that finishes while an older one is still encoding, after its early check.
final class NewerRead implements JsonSerializable {
    public function __construct(private int $at) {}
    public function jsonSerialize(): mixed { same(true, zfsmStoreInventory('vault', '111', $this->at, ['datasets'=>['name'=>'vault', 'child'=>[], 'snapshots'=>[['name'=>'vault@newer']]]])); return 1; }
}
check('a newer result stored during encoding is not replaced, and nothing is left behind', function () {
    reset_records();
    $now = time();
    same(false, zfsmStoreInventory('vault', '111', $now - 20, ['datasets'=>['name'=>'vault', 'snapshots'=>[['name'=>'vault@older']]], 'hook'=>new NewerRead($now - 10)]));
    same('vault@newer', zfsmStoredPoolRecord('vault', '111')['datasets']['snapshots'][0]['name']);
    clearstatcache(); same($now - 10, filemtime(RECORDS.'/111.json.gz'));
    same([], glob(RECORDS.'/*.tmp'));
});
check('a result is published only under a private lock, which pruning keeps', function () {
    reset_records();
    $data = fn($label) => ['datasets'=>['name'=>'vault', 'child'=>[], 'snapshots'=>[['name'=>"vault@$label"]]]];
    $now = time(); $lock = RECORDS.'/publish.lock';
    same(true, zfsmStoreInventory('vault', '111', $now - 30, $data('first')));
    clearstatcache(); same(0600, fileperms($lock) & 0777);
    zfsmPruneStoredInventory(['111']); zfsmPruneStoredInventory([]); same(true, is_file($lock));
    same(true, zfsmStoreInventory('vault', '111', $now - 30, $data('first')));
    // php-wasm does not enforce flock between handles: only a lock that cannot be opened is checked here.
    unlink($lock); mkdir($lock);
    same(false, zfsmStoreInventory('vault', '111', $now - 20, $data('blocked')));
    rmdir($lock);
    file_put_contents('/lock-target', 'x'); symlink('/lock-target', $lock);
    same(false, zfsmStoreInventory('vault', '111', $now - 10, $data('linked')));
    same('x', file_get_contents('/lock-target'));
    same('vault@first', zfsmStoredPoolRecord('vault', '111')['datasets']['snapshots'][0]['name']);
    same([], glob(RECORDS.'/*.tmp'));
    unlink($lock);
});
check('a result dated in the future blocks nothing and is not shown as checked', function () {
    reset_records();
    $data = fn($label) => ['datasets'=>['name'=>'vault', 'child'=>[], 'snapshots'=>[['name'=>"vault@$label"]]], 'mountpoint'=>'', 'snapshots'=>1];
    $now = time();
    same(true, zfsmStoreInventory('vault', '111', $now + 30, $data('skew')));
    same('vault@skew', zfsmStoredPoolRecord('vault', '111')['datasets']['snapshots'][0]['name']);
    same(true, zfsmStoreInventory('vault', '111', $now + 7200, $data('ahead')));
    same(null, zfsmStoredPoolRecord('vault', '111'));
    same(true, zfsmStoreInventory('vault', '111', $now, $data('corrected')));
    same('vault@corrected', zfsmStoredPoolRecord('vault', '111')['datasets']['snapshots'][0]['name']);
});
check('a hundred thousand snapshots are stored without harm', function () {
    reset_records();
    $snapshots = [];
    for ($i = 0; $i < 100000; $i++) $snapshots[] = ['name'=>"vault/data@autosnap_2026-12-26_00:00:00_frequently_$i", 'used'=>'12345', 'referenced'=>'123456789', 'written'=>'123', 'defer_destroy'=>'off', 'userrefs'=>'0', 'creation'=>'1798000000', 'guid'=>(string)(1000000000000+$i), 'clones'=>''];
    $tree = ['name'=>'vault', 'child'=>[], 'snapshots'=>$snapshots];
    same(true, zfsmStoreInventory('vault', '111', 1000, ['datasets'=>$tree, 'mountpoint'=>'/mnt/vault', 'snapshots'=>100000]));
    same(100000, count(zfsmStoredPoolRecord('vault', '111')['datasets']['snapshots']));
});
finishTests();
