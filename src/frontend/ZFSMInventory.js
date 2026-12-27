/* Inventory uses authenticated HTTP; Nchan is optional copy-progress only. */
/* Disk saving mode: the page opens with the server's stored result (no disk reads). A live read is sent
 * only when the user asks, or for pools whose disk type has a refresh interval and whose result is older. */
function createZFSMInventoryController(options) {
    let config = options.config;
    let busy = false;
    let stopped = false;
    let configGeneration = 0;
    let inventory = null;
    let queue = [];
    let timers = [];
    // The first request failed; the page opened hidden; callers waiting for the queue to drain.
    let unanswered = false, pendingOpen = false;
    const waiting = [];
    // Browser time of the last check of each pool, of the last attempt, and pools read live in this page.
    const checked = new Map(), attempted = new Map(), live = new Set();
    const isPaused = typeof options.isPaused === 'function' ? options.isPaused : () => false;
    // A read of these pools goes on in a paused page; without an argument: any read does.
    const wanted = typeof options.wanted === 'function' ? options.wanted : () => false;
    const groups = ['hdd', 'ssd'];
    // An unknown disk type counts as a hard disk.
    const group = name => inventory.pools[name]?.Media === 'ssd' ? 'ssd' : 'hdd';
    const interval = name => Math.max(0, Number(config['refresh_' + name]) || 0) * 1000;
    const members = name => Object.keys(inventory?.pools || {}).filter(pool => group(pool) === name);
    // A time from the future means the browser clock went back: it does not count, a later attempt still does.
    const past = time => time > Date.now() + 999 ? 0 : time ?? 0;
    const dueAt = pool => Math.max(past(checked.get(pool)), past(attempted.get(pool))) + interval(group(pool));
    // Timers are rounded to whole seconds, so a pool may fire a moment early.
    const due = name => interval(name) ? members(name).filter(pool => dueAt(pool) <= Date.now() + 999) : [];

    function clear() { timers.forEach(clearTimeout); timers = []; }

    function arm(wait, run) {
        timers.push(setTimeout(function() {
            if (stopped || isPaused()) return;
            // Nothing is read for a hidden page; it waits a full interval again.
            if (document.hidden) arm(run.every, run);
            else run();
        }, wait));
    }

    function schedule() {
        clear();
        if (stopped || isPaused()) return;
        if (!inventory) {
            // The first answer never came: ask again. A stored request reads no disk.
            if (!unanswered) return;
            const set = groups.map(interval).filter(Boolean);
            const run = () => add({stored: true});
            run.every = set.length ? Math.min(...set) : 60000;
            arm(run.every, run);
            return;
        }
        for (const name of groups) {
            if (!interval(name) || !members(name).length) continue;
            const run = () => { const pools = due(name); if (pools.length) add({pools: pools}); else schedule(); };
            run.every = interval(name);
            arm(Math.max(1000, Math.ceil((Math.min(...members(name).map(dueAt)) - Date.now()) / 1000) * 1000), run);
        }
        // Without a single pool only the list of imported pools is worth repeating.
        const every = Math.min(...groups.map(interval).filter(Boolean));
        if (!Object.keys(inventory.pools).length && Number.isFinite(every)) {
            const run = () => add({stored: true});
            run.every = every;
            arm(every, run);
        }
    }

    function add(job) {
        if (stopped || isPaused()) return;
        queue.push(job);
        if (!busy) next();
        // A pool that waits for its read is not current any more.
        else if (!job.stored && options.queued) options.queued(job.pools || Object.keys(inventory?.pools || {}));
    }

    // Page open and expand: solid state pools with an interval are read at once,
    // hard disk pools only when the stored result is older than theirs.
    function opening() {
        pendingOpen = Boolean(document.hidden);
        if (pendingOpen) return;
        const pools = Object.keys(inventory?.pools || {}).filter(pool => interval(group(pool)) &&
            (group(pool) === 'ssd' && !live.has(pool) || dueAt(pool) <= Date.now() + 999));
        if (pools.length) add({pools: pools});
    }

    function shown() { if (pendingOpen && !document.hidden && !stopped && !isPaused()) opening(); }
    document.addEventListener?.('visibilitychange', shown);

    function next() {
        let job = queue.shift();
        if (!job.stored) {
            // Requests that waited for a running one are combined; null means every pool.
            const rest = queue.filter(item => !item.stored);
            queue = queue.filter(item => item.stored);
            const all = [job, ...rest];
            job = {pools: all.some(item => !item.pools) ? null : [...new Set(all.flatMap(item => item.pools))]};
        }
        clear();
        busy = true;
        options.spinner(true);
        run(job);
    }

    function finish() {
        busy = false;
        if (queue.length && !stopped && (!isPaused() || wanted())) { next(); return; }
        queue = [];
        options.spinner(false);
        schedule();
        waiting.splice(0).forEach(done => done());
    }

    function validate(answer) {
        const mapping = value => value && typeof value === 'object' && !Array.isArray(value);
        if (!answer || !['getAll', 'getDatasets'].includes(answer.op) || !answer.data ||
            !mapping(answer.data.pools) || !mapping(answer.data.datasets) || !mapping(answer.data.devices) ||
            (answer.data.errors !== undefined && !mapping(answer.data.errors))) {
            const errors = answer && answer.failed ? Object.values(answer.failed).join('; ') : 'Invalid inventory response';
            throw new Error(errors);
        }
        for (const pool of Object.keys(answer.data.pools)) {
            if (!answer.data.datasets[pool] || !Object.prototype.hasOwnProperty.call(answer.data.devices, pool)) {
                throw new Error('Incomplete inventory for ' + pool);
            }
        }
    }

    function request(data, done, failed) {
        if (typeof options.request === 'function') {
            Promise.resolve().then(function() { return options.request(data); }).then(function(answer) {
                if (stopped) return;
                try { validate(answer); done(answer); }
                catch (error) { failed('Unable to load ZFS inventory: ' + error.message); }
            }).catch(function(error) { failed('ZFS inventory request failed: ' + error.message); });
            return;
        }
        $.ajax({url: options.url, method: 'POST', dataType: 'json', timeout: 60000,
            data: Object.assign({csrf_token: options.csrf}, data)
        }).done(function(answer) {
            if (stopped) return;
            try { validate(answer); done(answer); }
            catch (error) { failed('Unable to load ZFS inventory: ' + error.message); }
        }).fail(function(xhr, status) {
            failed('ZFS inventory request failed (HTTP ' + xhr.status + ', ' + status + ').');
        });
    }

    // A failed read answers an empty tree or no snapshots: what was shown before stays, with the error. Not of a recreated pool.
    function keep(next, before, pool) {
        const tree = next.datasets[pool], kept = before?.datasets[pool], old = before?.pools[pool];
        if (!next.errors?.[pool]) return;
        // Without the snapshot list the fresh tree stays only if no earlier one had it.
        if (tree?.name && !tree._error && !(tree._snapshot_error && old?.Snapshots != null && !kept?._snapshot_error)) return;
        restore(next, before, pool);
    }

    // The whole earlier entry, with the current health and capacity.
    function restore(next, before, pool) {
        const kept = before?.datasets[pool], old = before?.pools[pool];
        if (!kept?.name || kept._error || old.Guid !== next.pools[pool].Guid) return;
        next.datasets[pool] = kept; next.devices[pool] = before.devices[pool];
        next.pools[pool] = Object.assign({}, next.pools[pool], {MountPoint: old.MountPoint, Snapshots: old.Snapshots, CheckedAt: old.CheckedAt});
    }

    // Every answer builds a new inventory object; pools that were not asked for keep what they had.
    function merge(answer, job) {
        const keys = ['pools', 'datasets', 'devices', 'errors'];
        const merged = {};
        // A pool destroyed and created again under its name is another pool.
        const recreated = (old, current) => Boolean(old) && old.Guid !== current.Guid;
        for (const key of keys) merged[key] = Object.assign({}, !answer.stored && job.pools ? inventory?.[key] : answer.data[key]);
        if (answer.stored) {
            // A stored result never replaces what this page has read itself.
            for (const pool of Object.keys(merged.pools)) {
                if (recreated(inventory?.pools[pool], merged.pools[pool])) live.delete(pool);
                if (!live.has(pool) || !inventory?.pools[pool]) continue;
                // Health and capacity come from this answer, the tree from the read of this page.
                const {Health, Size, Used, Free} = merged.pools[pool];
                merged.pools[pool] = Object.assign({}, merged.pools[pool], inventory.pools[pool], {Health, Size, Used, Free});
                for (const key of ['datasets', 'devices']) merged[key][pool] = inventory[key][pool];
                if (inventory.errors?.[pool]) merged.errors[pool] = inventory.errors[pool];
            }
        } else if (job.pools) {
            // Entries are replaced in place, so the pools keep their order.
            for (const pool of job.pools) for (const key of keys) {
                if (answer.data.pools[pool] && answer.data[key]?.[pool] !== undefined) merged[key][pool] = answer.data[key][pool];
                else delete merged[key][pool];
            }
        }
        if (answer.imported) {
            for (const pool of Object.keys(merged.pools)) {
                const current = answer.imported[pool];
                if (!current) for (const key of keys) delete merged[key][pool];
                else if (!job.pools.includes(pool) && recreated(merged.pools[pool], current)) {
                    live.delete(pool); checked.delete(pool); attempted.delete(pool);
                    merged.pools[pool] = Object.assign({}, current, {Media: merged.pools[pool].Media, MountPoint: '', Snapshots: null, CheckedAt: null});
                    merged.datasets[pool] = {}; merged.devices[pool] = ''; delete merged.errors[pool];
                    queue.push({stored: true});
                }
                else if (!job.pools.includes(pool)) merged.pools[pool] = Object.assign({}, merged.pools[pool], {Health: current.Health, Size: current.Size, Used: current.Used, Free: current.Free});
            }
            if (Object.keys(answer.imported).some(pool => !merged.pools[pool])) queue.push({stored: true});
        }
        return merged;
    }

    function run(job) {
        const data = job.stored ? {cmd: 'inventory', stored: '1'} : job.pools ? {cmd: 'inventory', pools: job.pools} : {cmd: 'inventory'};
        const asked = job.stored ? [] : job.pools || Object.keys(inventory?.pools || {});
        const requestedGeneration = configGeneration;
        // The pools of this answer, those whose snapshots did not arrive yet, and what was shown before it.
        let read = [], before = null;
        const unfinished = new Set();
        // Without complete() none of them is checked, so none is current; it was still an attempt for the timer.
        const drop = () => read.forEach(pool => { live.delete(pool); attempted.set(pool, Date.now()); });
        for (const pool of asked) attempted.set(pool, Date.now());
        if (!job.stored) options.started(asked);
        const failed = function(message) {
            if (stopped) return;
            for (const pool of asked) live.delete(pool);
            drop();
            for (const pool of unfinished) if (before?.pools[pool]?.Snapshots != null) restore(inventory, before, pool);
            if (!inventory) unanswered = true;
            options.failed(asked, message + ' Existing rows may be stale.');
            finish();
        };
        request(data, function(answer) {
            // A pre-save read may finish after a confirmed settings write.
            // Only a request started in the current generation can replace it.
            if (requestedGeneration === configGeneration) {
                config = Object.assign({}, config, answer.config || {});
                options.configChanged(config);
            }
            const stored = answer.stored === true;
            before = inventory;
            inventory = merge(answer, job);
            if (!stored) for (const pool of Object.keys(answer.data.pools)) if (inventory.pools[pool]) keep(inventory, before, pool);
            for (const pool of live) if (!inventory.pools[pool]) live.delete(pool);
            read = stored ? [] : Object.keys(answer.data.pools).filter(pool => inventory.pools[pool]);
            const pending = answer.op === 'getDatasets' && !stored ? read.slice() : [];
            for (const pool of pending) unfinished.add(pool);
            for (const pool of read) {
                if (!unfinished.has(pool) && inventory.errors[pool]) live.delete(pool);
                else live.add(pool);
            }
            if (stored) {
                for (const pool of Object.keys(inventory.pools)) {
                    const at = inventory.pools[pool].CheckedAt;
                    if (live.has(pool)) continue;
                    if (at) checked.set(pool, Date.now() - Math.max(0, Number(answer.now) - at) * 1000);
                    else checked.delete(pool);
                }
            }
            // Pools that this answer asked for are done, also those that are gone.
            const settled = [...new Set([...asked, ...read])];
            options.render(inventory, false, {stored: stored, pools: settled});

            function complete() {
                // A read with an error is no check; it still counts as an attempt for the timer.
                for (const pool of read) (inventory.errors[pool] ? attempted : checked).set(pool, Date.now());
                options.render(inventory, true, {stored: stored, pools: settled, checked: checked});
                finish();
                if (stored) opening();
            }

            function nextPool() {
                if (isPaused() && !wanted(asked)) { drop(); finish(); return; }
                if (!pending.length) { complete(); return; }
                const pool = pending.shift();
                options.progress('Reading snapshots for ' + pool + '…');
                request({cmd: 'inventorysnapshots', pool: pool}, function(part) {
                    if (!part.data.pools[pool] || !part.data.datasets[pool]) throw new Error('Missing snapshot inventory for ' + pool);
                    ['pools', 'datasets', 'devices'].forEach(key => { inventory[key][pool] = part.data[key][pool]; });
                    delete inventory.errors[pool];
                    Object.assign(inventory.errors, part.data.errors || {});
                    keep(inventory, before, pool);
                    unfinished.delete(pool);
                    if (inventory.errors[pool]) live.delete(pool);
                    options.render(inventory, false, {stored: false, pools: settled});
                    nextPool();
                }, failed);
            }
            nextPool();
        }, failed);
    }

    return {
        // Page open and expand: the stored result first, live reads only where an interval asks for them.
        load: function() { add({stored: true}); },
        // Explicit reads: the named pools, or every pool without an argument. Resolves when the queue is empty.
        refresh: function(pools) {
            if (!pools || pools.length) add({pools: pools ? [...pools] : null});
            return busy ? new Promise(done => waiting.push(done)) : Promise.resolve();
        },
        // The page no longer treats what it read of this pool as current.
        forget: function(pool) { live.delete(pool); },
        // Everything that waits is dropped, except the named pools the user is waiting for.
        pause: function(keep) { queue = keep?.length ? [{pools: keep}] : []; pendingOpen = false; clear(); },
        updateConfig: function(update) { configGeneration++; config = Object.assign({}, config, update); if (!busy && !isPaused()) schedule(); },
        stop: function() { stopped = true; queue = []; clear(); document.removeEventListener?.('visibilitychange', shown); }
    };
}
