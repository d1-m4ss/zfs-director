import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';

function makeInventory(snaps) {
    return {
        op: 'getAll',
        now: 1700003000,
        data: {
            pools: {
                tank: { Pool: 'tank', Name: 'tank', Health: 'ONLINE', Size: 4e12, Used: 1e12, Free: 3e12, MountPoint: '/mnt/tank', Refer: 1e9, Media: 'ssd', Origin: '-', Snapshots: snaps.length },
            },
            datasets: {
                tank: {
                    name: 'tank', type: 'filesystem', guid: '1000', mounted: 'yes', mountpoint: '/mnt/tank', readonly: 'off',
                    snapshots: [], directories: [],
                    child: {
                        'tank/projects': {
                            name: 'tank/projects', type: 'filesystem', guid: '1001', mounted: 'yes', mountpoint: '/mnt/tank/projects', readonly: 'off',
                            snapshots: snaps, directories: [], child: {},
                        },
                    },
                },
            },
            devices: { tank: 'mirror-0' },
            errors: {},
        },
        config: { refresh_hdd: 0, refresh_ssd: 30, lazy_load: 0, destructive_mode: 1, sanoid_integration: 0 },
    };
}

function bootWorkspace(handler) {
    const dom = new JSDOM('<main id="zfsm-workspace"></main>', { url: 'http://fixture.local/', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    w.ResizeObserver = class { observe() {} disconnect() {} };
    w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
    w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
    w.HTMLDialogElement.prototype.close = function () { this.open = false; };
    w.HTMLElement.prototype.showPopover = function () { this.dataset.testPopoverOpen = 'true'; };
    w.HTMLElement.prototype.hidePopover = function () { delete this.dataset.testPopoverOpen; };
    w.zfsmDateTimeSettings = { timeZone: 'UTC', dateFormat: '%Y-%m-%d', timeFormat: '%T' };
    for (const file of ['ZFSMDateTime.js', 'ZFSMInventory.js', 'ZFSMForms.js', 'ZFSMSnapshots.js', 'ZFSMExplorer.js', 'ZFSMPoolView.js', 'ZFSMOverview.js', 'ZFSMWorkspace.js']) {
        w.eval(readFileSync('src/frontend/' + file, 'utf8'));
    }
    const root = w.document.querySelector('main');
    const ws = w.zfsmCreateWorkspace({
        root,
        url: '/api',
        csrf: 'tok',
        hostTheme: 'black',
        config: { refresh_hdd: 0, refresh_ssd: 30, lazy_load: 0, destructive_mode: 1, sanoid_integration: 0 },
        request: handler,
    });
    return { dom, w, root, ws, close() { ws.stop(); w.close(); } };
}

const flush = () => new Promise(r => setTimeout(r, 30));

test('Regression: File Manager stays open across periodic 30s inventory refreshes and Running-now operation transitions', async () => {
    const snaps = [
        { name: 'tank/projects@s1', guid: '2001', creation: 1700001000, used: 1024, referenced: 4096, written: 512, defer_destroy: 'off', userrefs: 0 },
        { name: 'tank/projects@s2', guid: '2002', creation: 1700002000, used: 2048, referenced: 4096, written: 1024, defer_destroy: 'off', userrefs: 0 },
    ];
    let currentOp = null;
    let resolveDelayedInv = null;
    let holdNextInv = false;
    let currentSnaps = snaps;

    const env = bootWorkspace(async (fields) => {
        if (fields.cmd === 'inventory') {
            if (holdNextInv) {
                holdNextInv = false;
                await new Promise(r => { resolveDelayedInv = r; });
            }
            return makeInventory(currentSnaps);
        }
        if (fields.cmd === 'conversionjobs') {
            return { jobs: [], worker_running: true, counts: { active: 0, completed: 0, needs_attention: 0 }, operation: currentOp, services: { paused: false, state: 'running' } };
        }
        if (fields.cmd === 'snapshotfiles') {
            return {
                snapshot: fields.snapshot,
                snapshot_guid: '2001',
                path: fields.path || '',
                entries: [{ name: 'notes.txt', path: 'notes.txt', type: 'file', size: 120, mtime: 1700001000, available: true }],
                total: 1,
                restore_available: true,
            };
        }
        return { succeeded: {}, failed: {} };
    });

    try {
        await flush();
        // Navigate to tank/projects -> Snapshots -> open File Manager / Diff
        env.root.querySelector('[data-section="datasets"]').click();
        await flush();
        env.root.querySelector('[data-node="tank/projects"]').click();
        await flush();
        env.root.querySelector('[data-tab="snapshots"]').click();
        await flush();
        const openBtn = env.root.querySelector('[data-file-manager="tank/projects@s1"]');
        assert.ok(openBtn, 'Snapshot row button exists');
        assert.equal(openBtn.textContent, 'File Manager / Diff');
        openBtn.click();
        await flush();

        const dlg = env.root.querySelector('dialog.zfsm-file-dialog');
        assert.ok(dlg && dlg.open, 'File Manager dialog is open');

        // 1. Trigger a slow periodic refresh (simulates 30s SSD auto-refresh starting)
        holdNextInv = true;
        env.ws.refresh();
        await flush();
        assert.ok(env.root.querySelector('dialog.zfsm-file-dialog')?.open, 'Dialog MUST stay open while periodic refresh is in flight');
        assert.doesNotMatch(dlg.textContent, /Snapshot inventory is unavailable/, 'Must NOT flash false unavailable error during planned refresh');

        // Complete the refresh
        resolveDelayedInv();
        await flush();
        assert.ok(env.root.querySelector('dialog.zfsm-file-dialog')?.open, 'Dialog MUST stay open after periodic refresh completes');

        // 2. Simulate Running now operation appearing and disappearing
        currentOp = { label: 'Check snapshots', subject: 'tank', minutes: 0 };
        await flush();
        assert.ok(env.root.querySelector('dialog.zfsm-file-dialog')?.open, 'Dialog MUST stay open when Running now changes');

        // 3. If the snapshot GUID genuinely changes, dialog stays open and reports unavailable
        currentSnaps = [
            { ...snaps[0], guid: '9999' },
            snaps[1],
        ];
        env.ws.refresh();
        await flush();
        assert.ok(env.root.querySelector('dialog.zfsm-file-dialog')?.open, 'Dialog stays open to show warning instead of vanishing silently');
        assert.match(dlg.textContent, /Snapshot inventory is unavailable/, 'Genuine GUID change marks explorer unavailable');
    } finally {
        env.close();
    }
});

test('Unified File Manager / Diff flow: Off by default, On -> dropdown -> non-blocking loader -> Variant 2 result -> Jobs delete', async () => {
    const snaps = [
        { name: 'tank/projects@s1', guid: '2001', creation: 1700001000, used: 1024, referenced: 4096, written: 512, defer_destroy: 'off', userrefs: 0 },
        { name: 'tank/projects@s2', guid: '2002', creation: 1700002000, used: 2048, referenced: 4096, written: 1024, defer_destroy: 'off', userrefs: 0 },
    ];
    let diffJobState = null;
    const calls = [];
    let deletedIds = [];

    const env = bootWorkspace(async (fields) => {
        calls.push(fields.cmd);
        if (fields.cmd === 'inventory') return makeInventory(snaps);
        if (fields.cmd === 'conversionjobs') {
            const jobs = diffJobState && !deletedIds.includes(diffJobState.id) ? [diffJobState] : [];
            return { jobs, worker_running: true, counts: { active: diffJobState?.state === 'running' ? 1 : 0, completed: diffJobState?.state === 'completed' ? 1 : 0, needs_attention: 0 }, services: { paused: false, state: 'running' } };
        }
        if (fields.cmd === 'snapshotfiles') {
            return { snapshot: fields.snapshot, snapshot_guid: '2001', path: '', entries: [{ name: 'notes.txt', path: 'notes.txt', type: 'file', size: 120, mtime: 1700001000, available: true }], total: 1, restore_available: true };
        }
        if (fields.cmd === 'snapshotdiffinfo') {
            return {
                dataset: 'tank/projects', dataset_guid: '1001', readonly: false,
                from: 'tank/projects@s1', from_guid: '2001', from_creation: 1700001000,
                to: 'tank/projects@s2', to_guid: '2002', to_creation: 1700002000,
                is_live: false, swapped: false, written: 2480343941, zero_written: false, child_datasets: [], reusable_job: null,
            };
        }
        if (fields.cmd === 'startsnapshotdiff') {
            diffJobState = {
                schema: 8, type: 'diff', id: '20261230-120000-abcdef123456', state: 'running', stage: 'comparing',
                dataset: 'tank/projects', from_snapshot: 'tank/projects@s1', from_guid: '2001', from_creation: 1700001000,
                to_snapshot: 'tank/projects@s2', to_guid: '2002', to_creation: 1700002000, is_live: false, written: 2480343941,
                created: '2026-12-30T12:00:00Z', started_at: '2026-12-30T12:00:00Z', actions: { cancel: true, open_diff: false, delete: false },
            };
            return { succeeded: { [diffJobState.id]: 'Snapshot comparison queued' }, failed: {}, job: diffJobState };
        }
        if (fields.cmd === 'snapshotdiffpage') {
            return {
                job: diffJobState, ready: true, cache_missing: false, truncated: false,
                counts: { total: 5, added: 1, modified: 2, deleted: 1, renamed: 1 },
                path: fields.path || '', view: fields.view || 'folders', offset: 0, limit: 200, total: 5,
                entries: [
                    { name: 'app', path: 'app', entry_type: 'directory', is_nav_folder: true, change_count: 1 },
                    { name: 'new.txt', path: 'new.txt', kind: 'added', entry_type: 'file', size: 512, mtime: 1700002000, available: true },
                    { name: 'old.txt', path: 'old.txt', kind: 'deleted', entry_type: 'file', size: 100, mtime: 1700001000, available: true },
                    { name: 'deploy.sh', path: 'deploy.sh', kind: 'modified', entry_type: 'file', attributes_only: true, size: 3400, mtime: 1700002000, available: true },
                    { name: 'current-release', path: 'current-release', kind: 'modified', entry_type: 'symlink', size: null, mtime: 1700002000, available: true },
                ],
            };
        }
        if (fields.cmd === 'previewrestore') {
            calls.push({ cmd: 'previewrestore', snapshot: fields.snapshot, snapshot_guid: fields.snapshot_guid, selection: fields.selection });
            return { id: 'p1', token: 'tok', files: 1, bytes: 512, target: '/mnt/tank/projects/restored', selection: [fields.selection || 'new.txt'], conflicts: [], links: [] };
        }
        if (fields.cmd === 'deletesnapshotdiff') {
            deletedIds.push(fields.job_id);
            return { succeeded: { jobs: 'Deleted 1 finished job record(s).' }, failed: {}, deleted: 1 };
        }
        return { succeeded: {}, failed: {} };
    });

    try {
        await flush();
        env.root.querySelector('[data-section="datasets"]').click();
        await flush();
        env.root.querySelector('[data-node="tank/projects"]').click();
        await flush();
        env.root.querySelector('[data-tab="snapshots"]').click();
        await flush();
        env.root.querySelector('[data-file-manager="tank/projects@s1"]').click();
        await flush();

        const dlg = env.root.querySelector('dialog.zfsm-file-dialog');
        const toggle = dlg.querySelector('[data-diff-toggle]');
        assert.equal(toggle.getAttribute('aria-pressed'), 'false', 'Diff is Off by default');
        assert.equal(calls.includes('snapshotdiffinfo'), false, 'No diff calls made while Off');

        // Turn Diff On
        toggle.click();
        await flush();
        assert.equal(toggle.getAttribute('aria-pressed'), 'true');
        const select = dlg.querySelector('[aria-label="Compare with"]');
        assert.ok(select, 'Compare with dropdown shown');
        const opts = [...select.options].map(o => o.value);
        assert.ok(opts.includes('__live__') && opts.includes('tank/projects@s2') && !opts.includes('tank/projects@s1'));

        // Pick s2 -> pre-check shows written
        select.value = 'tank/projects@s2';
        select.dispatchEvent(new env.w.Event('change', { bubbles: true }));
        await flush();
        assert.match(dlg.textContent, /2\.3 GiB written/);

        // Click Compare -> non-blocking top loader appears while notes.txt stays visible below
        dlg.querySelector('[data-diff-compare]').click();
        await flush();
        assert.match(dlg.querySelector('.zfsm-diff-running').textContent, /Comparing…/);
        assert.match(dlg.textContent, /notes\.txt/, 'File Manager list stays visible below loader');

        // Simulate job completing and arriving via Jobs poll
        diffJobState = {
            ...diffJobState,
            state: 'completed', stage: 'completed', cache_status: 'ready',
            expires: Math.floor(Date.now() / 1000) + 86400,
            summary: { total: 3, added: 1, modified: 1, deleted: 0, renamed: 1, truncated: false, limit: 100000 },
            actions: { cancel: false, open_diff: true, delete: true },
        };
        // Trigger a jobs refresh via opening Jobs or waiting? We can close and open from Jobs OR call loadJobs by clicking close?
        // Wait: let's verify live transition inside open dialog first by clicking the Jobs section AFTER seeing result!
        // Since workspace jobs timer is 2500ms, wait isn't needed if we click Cancel/refresh or directly check Jobs tab.
        // Instead let's verify completed state by re-clicking Compare (which loads completed job) or closing and opening from Jobs:
        dlg.querySelector('[aria-label="Close File Manager"]').click();
        await flush();
        env.root.querySelector('[data-section="jobs"]').click();
        await flush();
        const openDiffBtn = env.root.querySelector('[data-open-diff="20261230-120000-abcdef123456"]');
        const deleteDiffBtn = env.root.querySelector('[data-delete-diff="20261230-120000-abcdef123456"]');
        assert.ok(openDiffBtn, 'Jobs shows Open Diff button');
        assert.ok(deleteDiffBtn, 'Jobs shows Delete button for diff result');

        // Open Diff from Jobs -> renders Variant 2 result
        openDiffBtn.click();
        await flush();
        const dlg2 = env.root.querySelector('dialog.zfsm-file-dialog');
        assert.match(dlg2.textContent, /Older \(From\):/);
        assert.match(dlg2.textContent, /Newer \(To\):/);
        assert.match(dlg2.textContent, /Attributes only/);
        assert.match(dlg2.textContent, /Symlink/);
        assert.doesNotMatch(dlg2.textContent, /Checking…/);

        // Mixed added + deleted selection is rejected cleanly without hitting backend
        dlg2.querySelector('[aria-label="Select new.txt"]').click();
        dlg2.querySelector('[aria-label="Select old.txt"]').click();
        await flush();
        dlg2.querySelector('[aria-label="Restore selected changes"]').click();
        await flush();
        assert.match(dlg2.textContent, /Restore them separately/);

        // Restoring an Added item sends to_snapshot AND to_guid ('2002', not clobbered with '2001')
        dlg2.querySelector('[aria-label="Clear diff selection"]').click();
        dlg2.querySelector('[aria-label="Restore new.txt"]').click();
        await flush();
        const reviewBtn = [...dlg2.querySelectorAll('button')].find(b => b.textContent === 'Review restore');
        assert.ok(reviewBtn && !reviewBtn.disabled, 'Review restore must be enabled in Diff restore mode');
        reviewBtn.click();
        await flush();
        const previewCall = calls.find(c => typeof c === 'object' && c.cmd === 'previewrestore');
        assert.equal(previewCall?.snapshot, 'tank/projects@s2');
        assert.equal(previewCall?.snapshot_guid, '2002', 'checked() must preserve explicit to_guid');

        dlg2.querySelector('[aria-label="Close File Manager"]').click();
        await flush();

        // Delete diff job manually from Jobs
        env.root.querySelector('[data-section="jobs"]').click();
        await flush();
        env.root.querySelector('[data-delete-diff="20261230-120000-abcdef123456"]').click();
        await flush();
        assert.deepEqual(deletedIds, ['20261230-120000-abcdef123456']);
    } finally {
        env.close();
    }
});

test('ZFS Diff preserves drilled prefix on initial open, async completion, and nested overflow', async () => {
    const pagePaths = [];
    const startedPrefixes = [];
    let currentJob = {
        id: '20261230-130000-112233445566', schema: 8, type: 'diff', state: 'completed', stage: 'completed',
        dataset: 'tank/projects', from_snapshot: 'tank/projects@s1', from_guid: '2001',
        to_snapshot: 'tank/projects@s2', to_guid: '2002', is_live: false, prefix: 'data',
        from_creation: 1700001000, to_creation: 1700002000, written: 2048,
        summary: { total: 120000, added: 120000, modified: 0, deleted: 0, renamed: 0, truncated: true, limit: 100000 },
        cache_status: 'ready', actions: { cancel: false, open_diff: true, delete: true },
    };
    const dom = new JSDOM('<main id="zfsm-workspace"></main>', { url: 'http://fixture.local/', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    w.zfsmDateTimeSettings = { timeZone: 'UTC', dateFormat: '%Y-%m-%d', timeFormat: '%T' };
    for (const file of ['ZFSMDateTime.js', 'ZFSMExplorer.js']) {
        w.eval(readFileSync('src/frontend/' + file, 'utf8'));
    }
    const request = async body => {
        if (body.cmd === 'listsnapshotfiles') return { path: '', entries: [], total: 0, offset: 0, limit: 200 };
        if (body.cmd === 'snapshotdiffpage') {
            pagePaths.push(body.path);
            if (currentJob.summary.truncated) {
                return {
                    job: currentJob, ready: true, cache_missing: false, truncated: true, limit: 100000,
                    counts: currentJob.summary,
                    top_folders: [{ name: 'sub', count: 60000 }, { name: '(root files)', count: 5 }],
                    entries: [], total: 0, path: body.path, view: body.view,
                };
            }
            return {
                job: currentJob, ready: true, cache_missing: false, truncated: false, limit: 100000,
                counts: { total: 1, added: 1, modified: 0, deleted: 0, renamed: 0 },
                top_folders: [{ name: 'leaf', count: 1 }],
                entries: [{ kind: 'added', entry_type: 'file', path: 'data/sub/item.txt', name: 'item.txt', size: 10, mtime: 1700002000, available: true }],
                total: 1, path: body.path, view: body.view,
            };
        }
        if (body.cmd === 'startsnapshotdiff') {
            startedPrefixes.push(body.prefix);
            currentJob = { ...currentJob, id: '20261230-130500-aabbccddeeff', state: 'running', prefix: body.prefix, summary: { total: 1, added: 1, modified: 0, deleted: 0, renamed: 0, truncated: false, limit: 100000 } };
            return { job: currentJob };
        }
        throw new Error('Unexpected cmd: ' + body.cmd);
    };
    try {
        const host = w.document.createElement('div');
        w.document.body.append(host);
        const ctrl = w.zfsmCreateSnapshotExplorer({
            host,
            snapshot: 'tank/projects@s1', snapshotGuid: '2001',
            snapshots: [{ name: 'tank/projects@s1', guid: '2001', creation: 1700001000 }, { name: 'tank/projects@s2', guid: '2002', creation: 1700002000 }],
            initialDiffJob: currentJob,
            request,
            download: async () => {},
            getConfig: () => ({ destructive_mode: 1 }),
            onClose: () => {},
            onJobs: () => {},
        });
        await flush();
        assert.equal(pagePaths[0], 'data', 'Initial open of drilled Diff must keep prefix as diffPath');

        // Clicking Compare folder on nested overflow prefixes with current diffJob.prefix
        const compareBtn = [...host.querySelectorAll('button')].find(b => b.textContent === 'Compare folder');
        assert.ok(compareBtn, 'Compare folder button shown for sub');
        compareBtn.click();
        await flush();
        assert.deepEqual(startedPrefixes, ['data/sub'], 'Nested overflow drill-down must combine prefix + folder name');

        // Async completion via updateJobs must preserve job.prefix ('data/sub'), not reset to ''
        ctrl.updateJobs([{ ...currentJob, state: 'completed', stage: 'completed' }]);
        await flush();
        assert.equal(pagePaths[pagePaths.length - 1], 'data/sub', 'Async completion must request snapshotdiffpage with job.prefix');
        ctrl.dispose();
    } finally {
        w.close();
    }
});

test('Modified file inside renamed folder sends old_path for Older restore/download, and switching Compare with / Show diff clears selection', async () => {
    const previewCalls = [];
    const archiveCalls = [];
    const downloadCalls = [];
    let currentJob = {
        id: '20261230-150000-112233445566', schema: 8, type: 'diff', state: 'completed', stage: 'completed',
        dataset: 'tank/projects', from_snapshot: 'tank/projects@s1', from_guid: '2001',
        to_snapshot: 'tank/projects@s2', to_guid: '2002', is_live: false, prefix: '',
        from_creation: 1700001000, to_creation: 1700002000, written: 4096,
        summary: { total: 1, added: 0, modified: 1, deleted: 0, renamed: 0, truncated: false, limit: 100000 },
        cache_status: 'ready', actions: { cancel: false, open_diff: true, delete: true },
    };
    const dom = new JSDOM('<main id="zfsm-workspace"></main>', { url: 'http://fixture.local/', runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    w.zfsmDateTimeSettings = { timeZone: 'UTC', dateFormat: '%Y-%m-%d', timeFormat: '%T' };
    for (const file of ['ZFSMDateTime.js', 'ZFSMExplorer.js']) {
        w.eval(readFileSync('src/frontend/' + file, 'utf8'));
    }
    const request = async body => {
        if (body.cmd === 'listsnapshotfiles') return { path: '', entries: [], total: 0, offset: 0, limit: 200 };
        if (body.cmd === 'snapshotdiffinfo') {
            return { dataset: 'tank/projects', dataset_guid: '1001', from: 'tank/projects@s1', to: 'tank/projects@s2', is_live: false, written: 1024, zero_written: false, child_datasets: [] };
        }
        if (body.cmd === 'snapshotdiffpage') {
            return {
                job: currentJob, ready: true, cache_missing: false, truncated: false, limit: 100000,
                counts: currentJob.summary, path: '', view: 'flat', total: 1,
                entries: [{ kind: 'modified', entry_type: 'file', path: 'dir2/child.txt', old_path: 'dir/child.txt', name: 'child.txt', size: 17, mtime: 1700001000, available: true }],
            };
        }
        if (body.cmd === 'previewrestore') {
            previewCalls.push(body);
            return { id: 'p1', token: 'tok', files: 1, bytes: 17, target: '/mnt/tank/projects/restored', selection: [body.selection], conflicts: [], links: [] };
        }
        if (body.cmd === 'snapshotarchiveestimate') {
            archiveCalls.push(body);
            return { delivery: 'job', files: 1, bytes: 17 };
        }
        if (body.cmd === 'archivesnapshotfiles') {
            return { job: { id: 'arch-1', state: 'queued', type: 'archive' } };
        }
        throw new Error('Unexpected cmd: ' + body.cmd);
    };
    try {
        const host = w.document.createElement('div');
        w.document.body.append(host);
        const ctrl = w.zfsmCreateSnapshotExplorer({
            host,
            snapshot: 'tank/projects@s1', snapshotGuid: '2001',
            snapshots: [{ name: 'tank/projects@s1', guid: '2001', creation: 1700001000 }, { name: 'tank/projects@s2', guid: '2002', creation: 1700002000 }],
            initialDiffJob: currentJob,
            request,
            download: (fields) => downloadCalls.push(fields),
            getConfig: () => ({ destructive_mode: 1 }),
            onClose: () => {},
            onJobs: () => {},
        });
        await flush();

        // 1. Open Restore on modified file inside renamed folder -> Version dropdown shows Old path & sends old_path
        host.querySelector('[aria-label="Restore child.txt"]').click();
        await flush();
        const verSel = host.querySelector('[aria-label="Version"]');
        assert.ok(verSel, 'Version dropdown shown for modified file');
        assert.match(verSel.options[0].textContent, /Old path \(dir\/child\.txt\)/, 'Older option must show old_path for modified file in renamed folder');
        assert.match(verSel.options[1].textContent, /New path \(dir2\/child\.txt\)/, 'Newer option must show new path');
        [...host.querySelectorAll('button')].find(b => b.textContent === 'Review restore').click();
        await flush();
        assert.equal(previewCalls[0]?.snapshot, 'tank/projects@s1');
        assert.deepEqual(Array.from(previewCalls[0]?.selection || []), ['dir/child.txt'], 'Older restore must send old_path');
        [...host.querySelectorAll('button')].find(b => b.textContent === 'Close restore form').click();
        await flush();

        // 2. Bulk ZIP for Older side sends old_path
        host.querySelector('[aria-label="Select dir2/child.txt"]').click();
        await flush();
        assert.match(host.textContent, /1 selected/);
        host.querySelector('[aria-label="Download selected diff files as ZIP"]').click();
        await flush();
        assert.equal(archiveCalls[0]?.snapshot, 'tank/projects@s1');
        assert.deepEqual(Array.from(archiveCalls[0]?.selection || []), ['dir/child.txt'], 'Older ZIP must send old_path');

        // 3. Changing Compare with clears diffSelected
        const cmpSel = host.querySelector('[aria-label="Compare with"]');
        cmpSel.value = '__live__';
        cmpSel.dispatchEvent(new w.Event('change', { bubbles: true }));
        await flush();
        assert.match(host.textContent, /0 selected/, 'Changing Compare with must clear diffSelected');

        // 4. Live diff Download sends old_path
        const liveJob = { ...currentJob, id: '20261230-150500-aabbccddeeff', is_live: true, to_snapshot: null, to_guid: null, state: 'completed', stage: 'completed' };
        currentJob = liveJob;
        ctrl.dispose();
        const host2 = w.document.createElement('div');
        w.document.body.append(host2);
        const ctrl2 = w.zfsmCreateSnapshotExplorer({
            host: host2,
            snapshot: 'tank/projects@s1', snapshotGuid: '2001',
            snapshots: [{ name: 'tank/projects@s1', guid: '2001', creation: 1700001000 }],
            initialDiffJob: liveJob,
            request,
            download: (fields) => downloadCalls.push(fields),
            getConfig: () => ({ destructive_mode: 1 }),
            onClose: () => {},
            onJobs: () => {},
        });
        await flush();
        host2.querySelector('[aria-label="Download child.txt"]').click();
        await flush();
        assert.equal(downloadCalls[0]?.path, 'dir/child.txt', 'Live diff download must send old_path');
        ctrl2.dispose();
    } finally {
        w.close();
    }
});
