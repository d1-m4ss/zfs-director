#!/usr/bin/env python3
"""Boot activation of the real built package in a disposable container; never a host.

Only the Unraid boundaries are synthetic: crontab, update_cron, notify, syslog and the
webGUI settings reader. Installer paths are used as they are.
"""
import hashlib, json, os, shutil, socket, subprocess, sys, tarfile, threading, time, traceback
from pathlib import Path
assert Path('/.dockerenv').exists() and os.geteuid() == 0
if os.path.islink('/var/lock'): os.unlink('/var/lock'); os.mkdir('/var/lock')  # a real directory on Unraid
package = next(Path('/stand/package').glob('zfs-director-*.tgz'))
digest = hashlib.sha256(package.read_bytes()).hexdigest()
plugins = Path('/usr/local/emhttp/plugins'); live = plugins / 'zfs.master.ui'
state = Path('/boot/config/plugins/zfs.master.ui'); runtime = Path('/var/tmp/zfs.master.ui/jobs')
managed = Path('/boot/config/plugins/zfs-director/protection.cron')
pending = runtime / 'install-pending.json'; stop = runtime / 'stop'; status = runtime / 'activation-status.json'
cron = Path('/etc/cron.d/root'); notices = Path('/tmp/notices'); script = live / 'scripts/zfsm-install-complete.php'
OWN = "* * * * * /usr/bin/php '/usr/local/emhttp/plugins/zfs.master.ui/scripts/zfsm-protection.php' 'policy' 'abc' >/dev/null 2>&1"
SYSTEM = '0 4 * * 1 /usr/local/sbin/mover'
PLAIN_CRON = 'The system cron table has an entry that no plugin has saved. Director left it unchanged.'
THIRD = '*/15 * * * * /usr/local/bin/third-party'
FAKE_CRONTAB = '''#!/bin/bash
# crontab -c DIR (-l|FILE|-)
if [[ "$3" == -l ]]; then cat "$2/root"; elif [[ "$3" == - ]]; then cat > "$2/root"; else cp "$3" "$2/root"; fi
'''
COLLECTOR = '''#!/bin/bash
{ cat /boot/config/plugins/dynamix/*.cron
  for p in /var/log/plugins/*.plg; do n=$(basename "$p" .plg); cat /boot/config/plugins/"$n"/*.cron 2>/dev/null; done
} | /usr/bin/crontab -c /etc/cron.d -
'''

def write(path, text, mode=0o600):
    path = Path(path); path.parent.mkdir(parents=True, exist_ok=True); path.write_text(text); path.chmod(mode)

logs = []
def listen():
    if os.path.exists('/dev/log'): os.unlink('/dev/log')
    s = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM); s.bind('/dev/log')
    while True: logs.append(s.recv(8192).decode(errors='replace'))
threading.Thread(target=listen, daemon=True).start()

write('/usr/bin/crontab', FAKE_CRONTAB, 0o755)
write('/usr/local/emhttp/webGui/scripts/notify', '#!/bin/bash\nprintf "%s|" "$@" >> /tmp/notices; echo >> /tmp/notices\n', 0o755)
write('/usr/local/emhttp/webGui/include/Helpers.php', '<?php function parse_plugin_cfg($p,$s=false){return @parse_ini_file("/boot/config/plugins/$p/$p.cfg",true)?:[];}\n', 0o644)

def stop_services():
    if (live / 'scripts/zfsm-worker.php').is_file() and runtime.is_dir():
        subprocess.run(['php', str(live / 'scripts/zfsm-worker.php'), '--stop'], check=True, capture_output=True, timeout=30)

def reset(table='', hold=False, policies=1, jobs=()):
    stop_services()
    for p in [state.parent, Path('/var/tmp/zfs.master.ui'), Path('/var/log/plugins'), Path('/etc/cron.d'), live]:
        shutil.rmtree(p, ignore_errors=True)
    for p in Path('/var/lock').glob('zfs.master.ui*'): p.unlink()
    notices.unlink(missing_ok=True); time.sleep(0.2); logs.clear()
    plugins.mkdir(parents=True, exist_ok=True)
    with tarfile.open(package) as tar: tar.extractall(plugins)
    write('/usr/local/sbin/update_cron', COLLECTOR, 0o755)
    state.mkdir(parents=True); shutil.copy(package, state / package.name)
    write(state / 'installed.sha256', digest + '\n')
    write(state / 'protection/config.json', json.dumps({'version': 1, 'policies': {str(i): {'enabled': True} for i in range(policies)}, 'replications': {'off': {'enabled': False}}, 'owned_snapshots': []}))
    for name in ['protection/config.lock', 'protection/execution.lock']: write(state / name, '')
    write(state / 'zfs.master.ui.cfg', '[general]\nsanoid_integration="1"\n')
    write('/var/lock/zfs.master.ui.lock', '')
    for name, job in jobs: write(state / 'jobs' / (name + '.json'), json.dumps(job))
    manifest = state.parent / 'zfs-director.plg'
    write(manifest, f'<PLUGIN name="zfs.master.ui"><FILE Name="{state / package.name}"><MD5>{hashlib.md5(package.read_bytes()).hexdigest()}</MD5></FILE></PLUGIN>')
    Path('/var/log/plugins').mkdir(parents=True); os.symlink(manifest, '/var/log/plugins/zfs-director.plg')
    write('/boot/config/plugins/dynamix/system.cron', '# system\n' + SYSTEM + '\n')
    write(managed, '# director\n' + OWN + '\n')
    cron.parent.mkdir(parents=True); cron.write_text(table)
    runtime.mkdir(parents=True, mode=0o700); runtime.parent.chmod(0o700)
    write(stop, 'package installation in progress\n')
    write(pending, json.dumps({'registration': 'zfs-director.plg', 'sha256': digest, 'hold_recovery': hold, 'boot': True}))

def hook():
    return subprocess.run(['php', str(script), 'plugin', 'install', 'zfs-director.plg'], capture_output=True, text=True, timeout=60)

def event():
    started = time.monotonic()
    r = subprocess.run([str(live / 'event/started')], capture_output=True, text=True, timeout=10)
    assert r.returncode == 0 and time.monotonic() - started < 2, 'the event must return at once: ' + r.stdout + r.stderr

def wait(check, what, seconds=40):
    deadline = time.monotonic() + seconds
    while not check():
        assert time.monotonic() < deadline, 'timed out: ' + what + ' | ' + (status.read_text() if status.exists() else 'no status')
        time.sleep(0.1)

def lines(): return sorted(l for l in cron.read_text().splitlines() if l and not l.startswith('#'))
def activated(r=None):
    assert r is None or r.returncode == 0, r.stdout + r.stderr
    assert not stop.exists() and not pending.exists() and not status.exists(), 'activation incomplete: ' + (r.stdout if r else '')
def syslog(text): time.sleep(0.2); return [l for l in logs if 'zfs-director' in l and text in l]
def noticed(): return notices.read_text().splitlines() if notices.exists() else []
def job(state_name): return ('20261226-010101-aaaaaaaaaaaa', {'schema': 4, 'type': 'replication', 'state': state_name, 'source': 'tank/data'})

FAKE_ZFS = '#!/bin/bash\necho "$*" >> /tmp/zfs.log\nexit 0\n'
def rebooted(journals, hold=True, boot=True, table=''):
    reset(table, hold=hold); Path('/tmp/zfs.log').unlink(missing_ok=True)
    for tool in ['zfs', 'zpool']: write('/usr/local/sbin/' + tool, FAKE_ZFS, 0o755)
    write(state / 'zfs.master.ui.cfg', '[general]\nsanoid_integration="1"\ndestructive_mode="1"\n')
    if not boot: write(pending, json.dumps({'registration': 'zfs-director.plg', 'sha256': digest, 'hold_recovery': hold, 'boot': False}))
    (state / 'jobs').mkdir(exist_ok=True)
    for n, spec in enumerate(journals, 1):
        kind, job_state, age = spec[:3]
        r = subprocess.run(['php', '/stand/tests/activation-journals.php', kind, job_state, age, str(n), json.dumps(spec[3] if len(spec) > 3 else {})], capture_output=True, text=True)
        assert r.returncode == 0, r.stdout + r.stderr
def journal(n): return json.loads((state / 'jobs' / f'20261226-010101-{n:012d}.json').read_text())
def settled(expected):
    wait(lambda: [journal(n)['state'] for n in range(1, len(expected) + 1)] == expected, 'worker recovery ' + str([journal(n)['state'] for n in range(1, len(expected) + 1)]))
    calls = Path('/tmp/zfs.log').read_text() if Path('/tmp/zfs.log').exists() else ''
    assert not [l for l in calls.splitlines() if l.split()[0] in ['destroy', 'create', 'set', 'rename', 'send', 'receive', 'rollback', 'mount', 'unmount']], calls
def still_held(text=''):
    r = hook(); assert r.returncode == 0 and stop.exists() and pending.exists(), r.stdout
    s = json.loads(status.read_text()); assert s['state'] == 'recovery' and text in s['reason'], s

def reboot_replication():
    rebooted([('replication', 'running', 'old'), ('replication', 'queued', 'old')]); activated(hook())
    settled(['recovery_required', 'recovery_required']); assert journal(2)['verified_outcome'] == 'interrupted'
def reboot_conversion_and_deletion():
    rebooted([('conversion', 'running', 'old'), ('legacyconversion', 'queued', 'old'), ('deletion', 'queued', 'old'), ('deletion', 'running', 'old'), ('request', 'running', 'old')]); activated(hook())
    settled(['recovery_required'] * 5)
def reboot_restore():
    rebooted([('restore', 'queued', 'old'), ('restore', 'running', 'old'), ('restore', 'completed', 'old', {'hold_owned': True}), ('archive', 'queued', 'old')]); activated(hook())
    settled(['failed', 'recovery_required', 'completed', 'failed']); wait(lambda: journal(3)['hold_owned'] is False, 'our own hold released')
def reboot_zip_in_retention():
    rebooted([('archive', 'completed', 'old')]); before = journal(1); activated(hook()); time.sleep(2); settled(['completed']); assert journal(1) == before
def boot_without_hold_is_the_same():
    rebooted([('archive', 'completed', 'old')], hold=False); activated(hook())
def current_boot_job_holds():
    rebooted([('replication', 'running', 'now')]); still_held('The server restarted while a job was running.')
def unsound_old_journals_hold():
    rebooted([('replication', 'running', 'old')]); p = state / 'jobs/20261226-010101-000000000001.json'
    bad = journal(1); bad['definition_hash'] = 'wrong'; p.write_text(json.dumps(bad)); still_held()
    rebooted([('replication', 'running', 'old')]); unnamed = journal(1); unnamed.pop('ack_boot'); p.write_text(json.dumps(unnamed)); still_held()
    for broken in ['not json', 'x' * 140000, None]:
        rebooted([('replication', 'running', 'old')])
        if broken is None: os.replace(p, '/tmp/linked.json'); os.symlink('/tmp/linked.json', p)
        else: p.write_text(broken)
        r = hook(); assert stop.exists() and pending.exists() and status.exists(), r.stdout
def update_uses_the_same_rule():
    rebooted([('archive', 'completed', 'old'), ('replication', 'running', 'old')], hold=False, boot=False); activated(hook())
    settled(['completed', 'recovery_required'])
def update_gate():
    # The installer runs this check on its own, before it replaces any code.
    gate = lambda: subprocess.run(['php', str(live / 'scripts/zfsm-upgrade-preflight.php'), str(state), 'install'], capture_output=True, text=True)
    old = [('replication', 'running', 'old'), ('archive', 'completed', 'old'), ('deletion', 'queued', 'now')]
    rebooted(old); r = gate(); assert r.returncode == 0, 'a version that never started must accept its update: ' + r.stderr
    pending.unlink(); r = gate(); assert r.returncode == 1, 'a version that has started stays strict'
    rebooted([('replication', 'running', 'now')]); r = gate(); assert r.returncode == 1 and 'Update paused' in r.stderr, r.stderr
def slow_start_answers_in_time():
    reset(THIRD + '\n'); assert hook().returncode == 1; cron.write_text('')
    stale = runtime / '.resume-0000000000000000'; write(stale, ''); os.utime(stale, (time.time() - 600, time.time() - 600))
    bad = subprocess.run(['php', str(script), 'resume', '../bad'], capture_output=True, text=True, timeout=10)
    assert bad.returncode == 0 and pending.exists(), bad.stdout + bad.stderr
    write('/usr/local/sbin/update_cron', COLLECTOR.replace('{ cat', 'sleep 14; { cat', 1), 0o755)
    # Long-lived parent (like PHP-FPM): must have zero children/zombies right after returning "still starting".
    probe = (f'require "{live}/include/ZFSMServices.php"; $a=zfsdResumeServices(10); '
             '$kids=trim((string)@file_get_contents("/proc/".getmypid()."/task/".getmypid()."/children")); '
             'echo json_encode($a+["services"=>zfsdServices(),"children"=>$kids]);')
    began = time.monotonic(); r = subprocess.run(['php', '-r', probe], capture_output=True, text=True, timeout=60); took = time.monotonic() - began
    assert r.returncode == 0, r.stdout + r.stderr
    a = json.loads(r.stdout)
    assert 9 <= took < 12 and a['children'] == '', (took, a)
    assert not a['failed'] and 'still starting' in a['succeeded']['services'] and a['services']['state'] == 'starting' and a['services']['code'] is None, a
    wait(lambda: not pending.exists(), 'detached completion'); activated(); assert not (runtime / 'activation-starting.json').exists()
    assert not list(runtime.glob('.resume-*')), list(runtime.glob('.resume-*'))
def array_start_retry_shows_starting():
    reset(THIRD + '\n'); assert hook().returncode == 1; cron.write_text('')
    write('/usr/local/sbin/update_cron', '#!/bin/bash\nsleep 3; exit 9\n', 0o755)
    event(); wait(lambda: (runtime / 'activation-starting.json').exists(), 'marker', 5)
    wait(lambda: not (runtime / 'activation-starting.json').exists(), 'marker removed after a failure'); assert json.loads(status.read_text())['state'] == 'failed'

def current_boot_queued_passes():
    for hold in [True, False]:
        rebooted([('replication', 'queued', 'now'), ('deletion', 'queued', 'now'), ('request', 'queued', 'now'), ('restore', 'queued', 'now'), ('archive', 'completed', 'now'), ('archive', 'cancelled', 'now')], hold=hold)
        activated(hook())
SCRUB = ('request', 'running', 'now', {'command': 'scrubpool', 'type': 'maintenance', 'label': 'Pool scrub', 'source': 'tank', 'stage': 'scrubbing'})
def scrub_and_dead_request_do_not_hold():
    rebooted([SCRUB, ('request', 'running', 'now')]); activated(hook())
    rebooted([SCRUB, ('request', 'running', 'now')]); r = subprocess.run(['php', str(live / 'scripts/zfsm-upgrade-preflight.php'), str(state), 'install'], capture_output=True, text=True); assert r.returncode == 0, r.stderr
def live_request_holds():
    import fcntl
    rebooted([('request', 'running', 'now')]); lease = runtime / 'requests/20261226-010101-000000000001.lock'
    lease.parent.mkdir(mode=0o700, exist_ok=True); held = open(lease, 'a'); os.chmod(lease, 0o600); fcntl.flock(held, fcntl.LOCK_EX)
    still_held('running')
    r = subprocess.run(['php', str(live / 'scripts/zfsm-upgrade-preflight.php'), str(state), 'install'], capture_output=True, text=True); held.close()
    assert r.returncode == 1 and 'Update paused' in r.stderr, r.stderr
# A collector that behaves like update_cron, then lets another plugin save its file.
def collector(after, table=None):
    body = COLLECTOR if table is None else '#!/bin/bash\n' + table + '\n'
    write('/usr/local/sbin/update_cron', body + after + '\n', 0o755)
SAVE = '/boot/config/plugins/dynamix/late.cron'
def cron_saved_during_rebuild():
    reset(SYSTEM + '\n')
    collector(f'[[ -f {SAVE} ]] || echo "{THIRD}" > {SAVE}')
    activated(hook()); assert lines() == sorted([SYSTEM, THIRD, OWN]), lines()
def cron_never_settles():
    reset(SYSTEM + '\n')
    collector(f'n=$(wc -l < {SAVE} 2>/dev/null || echo 0); echo "1 $n * * * /usr/local/bin/churn" >> {SAVE}')
    r = hook(); assert r.returncode == 1 and stop.exists() and pending.exists(), r.stdout
    # Everything that was live or has been built is still live.
    got = lines(); assert SYSTEM in got and OWN in got and '1 0 * * * /usr/local/bin/churn' in got and '1 1 * * * /usr/local/bin/churn' in got, got
def cron_collector_fails_after_new_save():
    reset(SYSTEM + '\n')
    write(SAVE, THIRD + '\n'); collector('exit 9')
    r = hook(); assert r.returncode == 1 and lines() == sorted([SYSTEM, THIRD, OWN]), (r.stdout, lines())
def marker_of(token): write(runtime / 'activation-starting.json', json.dumps({'time': int(time.time()), 'pause': f'{stop.stat().st_ino}:{int(stop.stat().st_mtime)}', 'token': token}))
def busy_retry_leaves_no_marker_of_its_own():
    import fcntl
    for other in [False, True]:
        reset(''); held = open(state / 'protection/config.lock', 'a'); fcntl.flock(held, fcntl.LOCK_EX)
        if other: marker_of('somebody-else')
        r = subprocess.run(['php', str(script), 'resume'], capture_output=True, text=True, timeout=60); held.close()
        assert r.returncode == 1 and (runtime / 'activation-starting.json').exists() == other, (other, r.stdout)
def late_failure_is_the_same_pause():
    reset('')
    pause = f'{stop.stat().st_ino}:{int(stop.stat().st_mtime)}'; since = int(stop.stat().st_mtime)
    write(runtime / 'pause-notified.json', json.dumps({'pause': pause})); write(runtime / 'pause-logged.json', json.dumps({'pause': pause, 'time': since}))
    (runtime / 'monitor.lock').mkdir(); time.sleep(1.1)
    r = subprocess.run(['php', str(script), 'retry'], capture_output=True, text=True, timeout=60, umask=0o002)
    assert r.returncode == 1 and 'did not become ready' in r.stdout and not noticed(), (r.stdout, noticed())
    now = f'{stop.stat().st_ino}:{int(stop.stat().st_mtime)}'
    assert int(stop.stat().st_mtime) == since and (stop.stat().st_mode & 0o777) == 0o600, oct(stop.stat().st_mode)
    for name in ['pause-notified.json', 'pause-logged.json', 'activation-status.json']: assert json.loads((runtime / name).read_text())['pause'] == now, name
def damaged_file_is_named():
    reset(''); (live / 'scripts/zfsm-worker.php').write_text('damaged'); r = hook()
    assert r.returncode == 1 and 'scripts/zfsm-worker.php: FAILED' in json.loads(status.read_text())['reason'], status.read_text()
def failed_update_uses_activation_wording():
    rebooted([('replication', 'running', 'now')], hold=False, boot=False); r = hook()
    reason = json.loads(status.read_text())['reason']
    assert r.returncode == 1 and 'resume the services' in reason and 'Check for Updates' not in reason and 'Update paused' not in reason, reason

def click(command='resumeservices'):
    # The real endpoint; only Unraid's request globals are synthetic.
    code = ('$_SERVER["REQUEST_METHOD"]="POST";$_SERVER["DOCUMENT_ROOT"]="/usr/local/emhttp";$GLOBALS["var"]["csrf_token"]="t";'
            f'$_POST=["cmd"=>"{command}","csrf_token"=>"t"];require "{live}/backend/ZFSMAdmin.php";')
    return subprocess.Popen(['php', '-r', code], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
def answer(p):
    out, err = p.communicate(timeout=60); return json.loads(out)

def empty_table():
    reset(''); r = hook(); activated(r); assert lines() == sorted([SYSTEM, OWN]); assert syslog('ready')
def partial_table():
    reset(SYSTEM + '\n'); write('/boot/config/plugins/dynamix/third.cron', THIRD + '\n'); activated(hook()); assert lines() == sorted([SYSTEM, THIRD, OWN])
def complete_table_normal_update():
    reset(SYSTEM + '\n' + OWN + '\n')
    write(pending, json.dumps({'registration': 'zfs-director.plg', 'sha256': digest, 'hold_recovery': False, 'boot': False}))
    activated(hook()); assert lines() == sorted([SYSTEM, OWN]) and not noticed() and not syslog('')
def unknown_line_refused():
    table = SYSTEM + '\n' + THIRD + '\n'; reset(table); r = hook()
    assert r.returncode == 1 and 'external cron differs' in r.stdout, r.stdout
    assert cron.read_text() == table and stop.exists() and pending.exists()
    s = json.loads(status.read_text()); assert (s['state'], s['code']) == ('failed', 'external_cron') and s['reason'] == PLAIN_CRON and s['time'] > 0, s
    assert status.stat().st_mode & 0o777 == 0o600 and syslog('external cron differs') and not noticed()
def duplicated_lines():
    reset(SYSTEM + '\n' + SYSTEM + '\n'); r = hook()
    assert r.returncode == 1 and 'external cron differs' in r.stdout, 'a second copy no source has must be kept: ' + r.stdout
    reset(SYSTEM + '\n'); write('/boot/config/plugins/dynamix/again.cron', SYSTEM + '\n'); activated(hook())
    assert lines() == sorted([SYSTEM, SYSTEM, OWN])
def collector_failure_rolls_back():
    for code in [9, 0]:
        reset(SYSTEM + '\n')
        write('/usr/local/sbin/update_cron', f'#!/bin/bash\necho "0 0 1 1 * /bin/true" | /usr/bin/crontab -c /etc/cron.d -\nexit {code}\n', 0o755)
        r = hook(); assert r.returncode == 1 and cron.read_text() == SYSTEM + '\n' and stop.exists() and pending.exists(), r.stdout
        assert status.exists()
def retry_by_event():
    reset(THIRD + '\n'); assert hook().returncode == 1
    cron.write_text(''); event(); wait(lambda: not pending.exists() and not status.exists(), 'retry after array start'); activated()
    assert lines() == sorted([SYSTEM, OWN]) and syslog('ready') and not noticed()
def event_without_receipt():
    reset(''); pending.unlink(); event(); time.sleep(1); assert stop.exists() and cron.read_text() == '' and not status.exists()
def failed_retry_notifies_once():
    reset(THIRD + '\n'); since = stop.stat().st_mtime
    event(); wait(lambda: len(noticed()) == 1, 'one notification')
    event(); time.sleep(2)
    got = noticed(); assert len(got) == 1, got
    for part in ['-e|ZFS Director|', '-s|ZFS Director is paused|', '-d|Scheduled snapshots and replications are not running.|', '-i|warning|', '-l|/Main/ZFSDirector?section=jobs|', '-m|Reason: ' + PLAIN_CRON + '|']: assert part in got[0], got
    assert int(stop.stat().st_mtime) == int(since), 'a failed retry is still the same pause'
def failed_retry_without_schedules_is_silent():
    reset(THIRD + '\n', policies=0); event(); wait(status.exists, 'status'); time.sleep(1); assert not noticed()
def hold_unresolved():
    reset('', hold=True, jobs=[job('running')]); r = hook()
    assert r.returncode == 0 and stop.exists() and pending.exists() and cron.read_text() == '', r.stdout
    s = json.loads(status.read_text()); assert (s['state'], s['code'], s['reason']) == ('recovery', 'recovery', 'The server restarted while a job was running. Check that job first.'), s
    assert syslog('(running)') and not noticed()
    event(); wait(lambda: len(noticed()) == 1, 'notification'); assert stop.exists() and pending.exists()
def hold_resolved():
    reset('', hold=True, jobs=[job('running')]); assert hook().returncode == 0
    write(state / 'jobs' / (job('')[0] + '.json'), json.dumps(job('cancelled')[1]))
    event(); wait(lambda: not pending.exists() and not status.exists(), 'activation after the jobs were resolved'); activated()
    assert lines() == sorted([SYSTEM, OWN])
def hook_waits_for_a_running_completion():
    reset(''); first = subprocess.Popen(['php', str(script), 'retry'], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    r = hook(); out = first.communicate(timeout=60)[0].decode()
    assert first.returncode == 0 and r.returncode == 0, out + r.stdout
    activated(); time.sleep(0.3); assert not [l for l in logs if 'busy' in l]
def hold_queued_job_keeps_preflight_reason():
    reset('', hold=True, jobs=[job('queued')]); assert hook().returncode == 0
    s = json.loads(status.read_text()); assert s['code'] == 'recovery' and s['reason'].startswith('1 job(s) still queued or running (0 running)'), s
def page_resumes():
    reset(THIRD + '\n'); assert hook().returncode == 1
    a = answer(click()); assert a['failed'] == {'services': PLAIN_CRON} and a['services']['code'] == 'external_cron' and not noticed(), a
    cron.write_text(''); both = [click(), click()]; got = [answer(p) for p in both]
    assert all(not a['failed'] for a in got), got; activated()
    a = answer(click()); assert not a['failed'] and a['services']['state'] == 'running' and a['services']['code'] is None, a
    assert lines() == sorted([SYSTEM, OWN])
def page_refuses_maintenance():
    reset(''); pending.unlink(); a = answer(click())
    assert a['failed'] and a['services']['state'] == 'maintenance' and stop.exists() and cron.read_text() == '', a
def busy_lock_refused():
    reset('')
    import fcntl
    held = open(state / 'protection/config.lock', 'a'); fcntl.flock(held, fcntl.LOCK_EX)
    r = hook(); held.close()
    assert r.returncode == 1 and 'Director is busy' in r.stdout and stop.exists() and pending.exists(), r.stdout
    assert json.loads(status.read_text())['code'] == 'busy'
def status_symlink_is_not_followed():
    reset(THIRD + '\n'); write('/tmp/victim', 'untouched'); os.symlink('/tmp/victim', status); hook()
    assert Path('/tmp/victim').read_text() == 'untouched' and not status.is_symlink() and json.loads(status.read_text())['state'] == 'failed'

cases = [empty_table, partial_table, complete_table_normal_update, unknown_line_refused, duplicated_lines, collector_failure_rolls_back,
         retry_by_event, event_without_receipt, failed_retry_notifies_once, failed_retry_without_schedules_is_silent,
         hold_unresolved, hold_resolved, hold_queued_job_keeps_preflight_reason, page_resumes, page_refuses_maintenance, hook_waits_for_a_running_completion, busy_lock_refused, status_symlink_is_not_followed,
         reboot_replication, reboot_conversion_and_deletion, reboot_restore, reboot_zip_in_retention, boot_without_hold_is_the_same,
         current_boot_job_holds, unsound_old_journals_hold, update_uses_the_same_rule, update_gate, scrub_and_dead_request_do_not_hold, live_request_holds, slow_start_answers_in_time, array_start_retry_shows_starting,
         current_boot_queued_passes, cron_saved_during_rebuild, cron_never_settles, cron_collector_fails_after_new_save,
         busy_retry_leaves_no_marker_of_its_own, late_failure_is_the_same_pause, damaged_file_is_named, failed_update_uses_activation_wording]
failed = 0
for case in [c for c in cases if not sys.argv[1:] or c.__name__ in sys.argv[1:]]:
    try: case(); print('PASS', case.__name__, flush=True)
    except Exception as error:
        failed += 1; print('FAIL', case.__name__, '-', str(error).strip()[:300] or traceback.format_exc()[-300:], flush=True)
stop_services()
print(f'DONE failed={failed}')
sys.exit(1 if failed else 0)
