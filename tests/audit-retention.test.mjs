import assert from 'node:assert/strict';
import {test} from 'node:test';
import {runtime} from './php-runtime.mjs';

async function withPhp(fn) {
    const php = await runtime();
    try { return await fn(php); } finally { php.exit(); }
}

test('audit retention removes only old daily log files and leaves other entries', async () => {
    await withPhp(async php => {
        const r = await php.run({code: `<?php
require '/app/harness.php';
$GLOBALS['plugin_audit']='/test-audit';@mkdir('/test-audit',0700,true);@mkdir('/test-outside',0700,true);
file_put_contents('/test-audit/2026-01-01.jsonl','old-1');file_put_contents('/test-audit/2026-09-25.jsonl','old-2');
file_put_contents('/test-audit/2026-09-26.jsonl','boundary');file_put_contents('/test-audit/2026-12-25.jsonl','today');
file_put_contents('/test-audit/2026-02-30.jsonl','invalid-date');file_put_contents('/test-audit/notes.txt','unrelated');
file_put_contents('/test-outside/target','untouched');symlink('/test-outside/target','/test-audit/2020-01-01.jsonl');
$now=strtotime('2026-12-25T12:00:00Z');
$report=zfsmAuditRetentionSweep($now,90);
$left=[];foreach(scandir('/test-audit') as $name)if($name!=='.'&&$name!=='..')$left[]=$name;sort($left);
$threw=false;try{zfsmAuditRetentionSweep(0,90);}catch(InvalidArgumentException $error){$threw=true;}
echo json_encode(['report'=>$report,'left'=>$left,'target'=>file_get_contents('/test-outside/target'),'threw'=>$threw]);
`});
        assert.equal(r.errors, '', r.text);
        assert.equal(r.exitCode, 0, r.text);
        const out = JSON.parse(r.text);
        assert.equal(out.report.status, 'partial');
        assert.equal(out.report.cutoff, '2026-09-26');
        assert.equal(out.report.removed, 2);
        assert.equal(out.report.bytes, 10);
        assert.equal(out.report.kept, 2);
        assert.equal(out.report.skipped, 1);
        assert.equal(out.report.failed, 0);
        assert.deepEqual(out.left, ['.lock', '2020-01-01.jsonl', '2026-02-30.jsonl', '2026-09-26.jsonl', '2026-12-25.jsonl', 'notes.txt']);
        assert.equal(out.target, 'untouched');
        assert.equal(out.threw, true);
    });
});

test('audit retention skips a missing folder and runs at most once per day per marker', async () => {
    await withPhp(async php => {
        const r = await php.run({code: `<?php
require '/app/harness.php';
$GLOBALS['plugin_audit']='/test-missing-audit';$GLOBALS['plugin_runtime']='/test-runtime';
$now=strtotime('2026-12-25T12:00:00Z');
$missing=zfsmAuditRetentionSweep($now,90);
$missingCreated=is_dir('/test-missing-audit');
$GLOBALS['plugin_audit']='/test-audit';@mkdir('/test-audit',0700,true);
file_put_contents('/test-audit/2020-01-01.jsonl','old');
file_put_contents('/test-audit/2020-01-02.jsonl','old');
$first=zfsmAuditRetentionRun($now,90);
$marker=is_file('/test-runtime/audit-retention.json');
file_put_contents('/test-audit/2020-02-02.jsonl','old');
$second=zfsmAuditRetentionRun($now+3600,90);
$keptThroughThrottle=is_file('/test-audit/2020-02-02.jsonl');
$third=zfsmAuditRetentionRun($now+86400,90);
$removedLater=!is_file('/test-audit/2020-02-02.jsonl');
echo json_encode(['missing'=>$missing,'missingCreated'=>$missingCreated,'first'=>$first,'marker'=>$marker,'second'=>$second,'keptThroughThrottle'=>$keptThroughThrottle,'third'=>$third,'removedLater'=>$removedLater]);
`});
        assert.equal(r.errors, '', r.text);
        assert.equal(r.exitCode, 0, r.text);
        const out = JSON.parse(r.text);
        assert.equal(out.missing.status, 'missing');
        assert.equal(out.missing.removed, 0);
        assert.equal(out.missingCreated, false);
        assert.equal(out.first.status, 'ok');
        assert.equal(out.first.removed, 2);
        assert.equal(out.marker, true);
        assert.equal(out.second.skipped_due, true);
        assert.equal(out.second.status, 'skipped');
        assert.equal(out.second.removed, 0);
        assert.equal(out.keptThroughThrottle, true);
        assert.equal(out.third.removed, 1);
        assert.equal(out.removedLater, true);
    });
});

test('audit retention refuses a symlinked audit directory and keeps its target', async () => {
    await withPhp(async php => {
        const r = await php.run({code: `<?php
require '/app/harness.php';
$GLOBALS['plugin_audit']='/test-audit';@mkdir('/test-real-audit',0700,true);
file_put_contents('/test-real-audit/2020-01-01.jsonl','old');symlink('/test-real-audit','/test-audit');
$threw='';try{zfsmAuditRetentionSweep(strtotime('2026-12-25T12:00:00Z'),90);}catch(RuntimeException $error){$threw=$error->getMessage();}
echo json_encode(['threw'=>$threw,'kept'=>is_file('/test-real-audit/2020-01-01.jsonl'),'content'=>file_get_contents('/test-real-audit/2020-01-01.jsonl')]);
`});
        assert.equal(r.errors, '', r.text);
        assert.equal(r.exitCode, 0, r.text);
        assert.deepEqual(JSON.parse(r.text), {threw: 'Audit storage unavailable', kept: true, content: 'old'});
    });
});
