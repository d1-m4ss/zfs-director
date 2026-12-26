<?php
// Writes valid job journals of each schema with the live code's own shapes:
// php activation-journals.php <kind> <state> <boot: old|now> <number> [changes JSON]
require '/usr/local/emhttp/plugins/zfs.master.ui/backend/ZFSMOperations.php';
[, $kind, $state, $age, $n] = $argv;
$id = sprintf('20261226-010101-%012d', $n); $boot = $age === 'now' ? zfsmBootId() : 'earlier-boot'; $now = gmdate('c');
$base = ['id' => $id, 'state' => $state, 'created' => $now, 'updated' => $now, 'ack_boot' => $boot];
if ($kind === 'replication') {
    $d = ['id' => 'abc', 'owner' => 'managed', 'source' => 'tank/data', 'target' => 'backup/data', 'source_guid' => '100', 'name' => 'Backup'];
    $job = $base + ['schema' => 4, 'type' => 'replication', 'definition_id' => 'abc', 'definition' => $d, 'definition_hash' => hash('sha256', json_encode($d)), 'stage' => 'transferring', 'source' => 'tank/data', 'target' => 'backup/data', 'source_guid' => '100', 'cancel_requested' => false];
} elseif ($kind === 'conversion' || $kind === 'legacyconversion') {
    $job = $base + ['schema' => 1, 'stage' => 'planned', 'source' => '/mnt/tank/data/dir', 'source_identity' => ['dev' => '1', 'ino' => '2'], 'recovery' => '/mnt/tank/data/dir_zfsm_recovery_' . $id, 'dataset' => 'tank/data/dir', 'owner_dataset' => 'tank/data', 'owner_guid' => '100', 'owner_mountpoint' => '/mnt/tank/data', 'pool' => 'tank', 'cancel_requested' => false];
    if ($kind === 'conversion') $job = ['method' => 'confined-v1', 'stage' => 'copying', 'staging' => zfsmConfinedStagingPath($id)] + $job;
} elseif ($kind === 'deletion') {
    $job = $base + ['schema' => 6, 'type' => 'deletion', 'kind' => 'dataset', 'source' => 'tank/old', 'rejected' => false, 'recursive' => false, 'stage' => 'planned', 'owner_guid' => '100', 'scope' => ['target' => 'tank/old', 'recursive' => false, 'can_destroy' => true, 'objects' => [['name' => 'tank/old', 'guid' => '100']], 'dependencies' => []]];
} elseif ($kind === 'request') {
    $job = ['schema' => 7, 'type' => 'operation', 'command' => 'holdsnapshot', 'label' => 'Hold snapshot', 'source' => 'tank/data', 'stage' => 'validating_request', 'owner_boot' => $boot] + $base;
    unset($job['ack_boot']);
} else {
    $mount = '/mnt/tank/data';
    $job = $base + ['schema' => 2, 'type' => $kind, 'stage' => $state === 'completed' ? 'completed' : 'planned', 'snapshot' => 'tank/data@s', 'snapshot_guid' => '101', 'dataset' => 'tank/data', 'owner_guid' => '100', 'owner_mountpoint' => $mount, 'source' => 'tank/data@s', 'staging' => $mount . '/.zfsm-' . $kind . '-' . $id, 'hold_tag' => 'zfsm_' . $kind . '_' . $id, 'hold_owned' => false, 'cancel_requested' => false];
    $job += $kind === 'archive'
        ? ['target' => 'ZIP download', 'archive_removed' => false, 'destination_identity' => ['dev' => '1', 'ino' => '2'], 'expires' => time() + 3600, 'archive_identity' => ['dev' => '1', 'ino' => '3', 'type' => 'file'], 'archive_size' => 10]
        : ['target' => $mount, 'mode' => 'new', 'bytes' => 1, 'files' => 1, 'conflicts' => 0, 'recovery' => ''];
}
$job = array_replace($job, json_decode($argv[5] ?? '{}', true));
if (!in_array($kind, ['request'], true) && ($problem = zfsmJobProblem($job))) { fwrite(STDERR, "invalid fixture: {$problem[1]}\n"); exit(1); }
file_put_contents('/boot/config/plugins/zfs.master.ui/jobs/' . $id . '.json', json_encode($job));
