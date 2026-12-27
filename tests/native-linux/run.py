#!/usr/bin/env python3
"""Real Linux filesystem tests. No ZFS executables, no host mounts or data."""
import ctypes, errno, hashlib, json, os, pathlib, platform, select, shutil, signal, stat, subprocess, tempfile, time, zipfile
ROOT=pathlib.Path('/stand/src'); HELPER=ROOT/'scripts/zfsm-files.pl'
RESULTS=[]; SUBCHECKS={}
def test(name, fn):
    try:
        fn(); RESULTS.append({'name':name,'status':'PASS'}); print('PASS '+name,flush=True)
    except Exception as e:
        RESULTS.append({'name':name,'status':'FAIL','error':str(e)});print('FAIL '+name+': '+str(e),flush=True)
def identity(p):
    s=os.stat(p);return {'dev':str(s.st_dev),'ino':str(s.st_ino)}
def sha(p):return hashlib.sha256(pathlib.Path(p).read_bytes()).hexdigest()
def run(args,ok=True,env=None):
    p=subprocess.run(['perl',str(HELPER)],input=json.dumps(args).encode(),capture_output=True,env=env,timeout=30)
    if ok: assert p.returncode==0,p.stderr.decode()+p.stdout.decode(errors='replace')
    else: assert p.returncode!=0,'unsafe request succeeded'
    rows=[json.loads(x) for x in p.stdout.splitlines()] if p.returncode==0 else []
    return rows,p
counter=0
def fixture(base=None):
    global counter
    counter+=1
    d=pathlib.Path(tempfile.mkdtemp(prefix='zfsm-test-',dir=base or '/test'));s=d/'snapshot';t=d/'dataset';s.mkdir();t.mkdir()
    (s/'folder').mkdir();(s/'folder'/'Привет мир.txt').write_bytes(b'from-snapshot\x00\xff\n'*1000);(s/'notes.txt').write_text('snapshot notes\n');(s/'empty').mkdir()
    (s/'notes.txt').chmod(0o640);os.chown(s/'notes.txt',99,100)
    return d,s,t,{'source':str(s),'source_identity':identity(s),'destination':str(t),'destination_identity':identity(t),'id':f'20261016-120000-{counter:012x}','archive_token':'a'*64}
def finish():
    failures=[r for r in RESULTS if r['status']=='FAIL'];versions={name:subprocess.check_output(command,text=True).splitlines()[0] for name,command in {'php':['php','-r','echo PHP_VERSION;'],'perl':['perl','-e','print $^V;'],'rsync':['rsync','--version']}.items()};print(json.dumps({'platform':platform.platform(),'machine':platform.machine(),'versions':versions,'helper_sha256':sha(HELPER),'subchecks':SUBCHECKS,'results':RESULTS,'failed':len(failures)}));raise SystemExit(bool(failures))
def native_open():
    d,s,t,a=fixture();r,_=run(a|{'op':'list','path':'','sort':'name','direction':'asc','offset':0,'hidden':False});assert {x['name'] for x in r[0]['entries']}=={'folder','notes.txt','empty'}
    for path in ['../outside','folder/../../outside','/etc/passwd','folder//file','folder/.zfs/secret']:
        run(a|{'op':'list','path':path},False)
    (s/'link').symlink_to('/etc');r,_=run(a|{'op':'list','path':''});assert next(x for x in r[0]['entries'] if x['name']=='link')['available'] is False
    run(a|{'op':'list','path':'link'},False)
def archive():
    d,s,t,a=fixture();rows,_=run(a|{'op':'archive','selection':['folder','notes.txt','empty']});last=rows[-1];assert last['phase']=='completed'
    path=t/('.zfsm-archive-'+a['id'])/'archive.zip'
    with zipfile.ZipFile(path) as z:
        assert z.testzip() is None;assert z.read('notes.txt')==(s/'notes.txt').read_bytes();assert hashlib.sha256(z.read('folder/Привет мир.txt')).hexdigest()==sha(s/'folder'/'Привет мир.txt');assert 'empty/' in z.namelist()
    p=subprocess.run(['perl',str(HELPER)],input=json.dumps(a|{'op':'archive-download','archive_identity':last['archive_identity']}).encode(),capture_output=True,timeout=20);head,data=p.stdout.split(b'\n',1);assert json.loads(head)['size']==len(data);assert hashlib.sha256(data).hexdigest()==sha(path)
    run(a|{'op':'archive-cleanup','archive_token':'b'*64},False);assert path.exists()
    run(a|{'op':'archive-cleanup'});assert not path.parent.exists();run(a|{'op':'archive-cleanup'})
def symlink_policy():
    d,s,t,a=fixture();(s/'folder'/'subdir').mkdir();(s/'folder'/'subdir'/'deep.txt').write_text('deep')
    (s/'internal-link').symlink_to('folder');(s/'folder'/'inside-link').symlink_to('../notes.txt');(s/'dangling').symlink_to('missing-item')
    (s/'escape-link').symlink_to('/etc');(s/'outside-link').symlink_to('../outside');(s/'chain-escape').symlink_to('escape-link')
    (s/'cycle-a').symlink_to('cycle-b');(s/'cycle-b').symlink_to('cycle-a');(s/'folder'/'subdir'/'up-link').symlink_to('../../notes.txt')
    os.mkfifo(s/'fifo')
    rows,_=run(a|{'op':'list','path':'','sort':'name','direction':'asc','offset':0,'hidden':True,'kind':'all'})
    listed={x['name']:x for x in rows[0]['entries']}
    for name in ['internal-link','folder','dangling']:
        assert listed[name]['type'] in ('symlink','directory') and listed[name]['available'] is True,(name,listed[name])
    subrows,_=run(a|{'op':'list','path':'folder/subdir','sort':'name','direction':'asc','offset':0,'hidden':True,'kind':'all'})
    sublisted={x['name']:x for x in subrows[0]['entries']}
    assert sublisted['up-link']['type']=='symlink' and sublisted['up-link']['available'] is True,sublisted['up-link']
    for name in ['escape-link','outside-link','chain-escape','cycle-a','cycle-b','fifo']:
        assert listed[name]['available'] is False,(name,listed[name])
    assert listed['internal-link']['type']=='symlink' and listed['dangling']['type']=='symlink'
    for name in ['escape-link','outside-link','chain-escape','cycle-a']:
        run(a|{'op':'list','path':name},False)
    # Safe chains are restored as links without following them; unsafe chains, cycles and special files are refused.
    plan=run(a|{'op':'plan','selection':['internal-link','folder/inside-link','dangling'],'mode':'new','target':'link-restored'})[0][0]
    assert {x['path']:x['target'] for x in plan['links']}=={'dangling':'missing-item','folder/inside-link':'../notes.txt','internal-link':'folder'},plan
    assert plan['files']==0 and plan['bytes']==0 and len(plan['entries'])==4
    r,_=run(a|{'op':'restore','plan':plan});assert r[-1]['phase']=='completed'
    out=t/'link-restored';assert (out/'internal-link').is_symlink() and os.readlink(out/'internal-link')=='folder'
    assert (out/'folder'/'inside-link').is_symlink() and os.readlink(out/'folder'/'inside-link')=='../notes.txt'
    assert (out/'dangling').is_symlink() and os.readlink(out/'dangling')=='missing-item'
    assert (out/'internal-link').is_dir() and (out/'internal-link'/'inside-link').is_symlink()
    for bad in ['escape-link','outside-link','chain-escape','cycle-a','fifo']:
        run(a|{'op':'plan','selection':[bad],'mode':'new','target':'refused'},False)
        run(a|{'op':'archive','selection':[bad]},False)
    # Selecting a folder containing an unsafe link fails explicitly instead of silently skipping it.
    (s/'bad').mkdir();(s/'bad'/'jump').symlink_to('/etc')
    run(a|{'op':'plan','selection':['bad'],'mode':'new','target':'refused'},False)
    run(a|{'op':'archive','selection':['bad']},False)
    # ZIP entries carry Unix symlink mode and the exact link target as content.
    rows,_=run(a|{'op':'archive','selection':['internal-link','folder/inside-link','dangling']});last=rows[-1];assert last['phase']=='completed'
    with zipfile.ZipFile(t/('.zfsm-archive-'+a['id'])/'archive.zip') as z:
        expected={'internal-link':'folder','folder/inside-link':'../notes.txt','dangling':'missing-item'}
        for name,target in expected.items():
            info=z.getinfo(name);mode=info.external_attr>>16
            assert stat.S_ISLNK(mode),(name,oct(mode));assert z.read(name).decode()==target,(name,z.read(name))
    shutil.rmtree(d)
    # Overwrite replaces the symlink itself, retains the old link and never follows either target.
    d,s,t,a=fixture();dest=t/'live';dest.mkdir();outside=d/'outside-sentinel';outside.write_text('KEEP')
    (dest/'notes-link').symlink_to('old-target');(dest/'old-target').write_text('OLD TARGET')
    (s/'notes-link').symlink_to('notes.txt');(s/'notes.txt').write_text('SNAPSHOT NOTES')
    p=run(a|{'op':'plan','selection':['notes-link'],'mode':'overwrite','target':'live'})[0][0]
    assert p['conflicts']==['live/notes-link'],p
    r,_=run(a|{'op':'restore','plan':p});assert r[-1]['phase']=='completed'
    assert (dest/'notes-link').is_symlink() and os.readlink(dest/'notes-link')=='notes.txt'
    kept=t/('.zfsm-restore-'+a['id'])/'replaced'/'notes-link'
    assert kept.is_symlink() and os.readlink(kept)=='old-target'
    assert (dest/'old-target').read_text()=='OLD TARGET' and outside.read_text()=='KEEP'
    # A destination symlink changed after the signed plan is refused before publication.
    (dest/'notes-link').unlink();(dest/'notes-link').symlink_to('prev')
    p=run(a|{'op':'plan','selection':['notes-link'],'mode':'overwrite','target':'live'})[0][0]
    (dest/'notes-link').unlink();(dest/'notes-link').symlink_to('changed')
    run(a|{'op':'restore','plan':p},False);assert os.readlink(dest/'notes-link')=='changed'
    # A source symlink cannot overwrite a different destination type.
    (dest/'notes-link').unlink();(dest/'notes-link').write_text('REGULAR')
    run(a|{'op':'plan','selection':['notes-link'],'mode':'overwrite','target':'live'},False)
    shutil.rmtree(d)

def symlink_adversarial():
    d,s,t,a=fixture()
    # Zip Slip names: Windows separators and drive prefixes are refused for archives.
    (s/'back\\slash.txt').write_text('not selected')
    (s/'C:').mkdir();(s/'C:'/'evil.txt').write_text('drive path')
    (s/'.. ').mkdir();(s/'.. '/'evil.txt').write_text('win32 dot-space traversal')
    (s/'trail.').write_text('win32 trailing dot')
    (s/'CON').write_text('win32 reserved device')
    (s/'colon:stream').write_text('win32 ADS colon')
    # A symlink to a special file is not a safe restore/archive target.
    os.mkfifo(s/'fifo-target');(s/'link-special').symlink_to('fifo-target')
    # 40 links are allowed; the 41st is refused (bounded chain).
    # 40 symlink resolutions including the initial link are allowed; 41 are refused.
    for i in range(39):(s/f'hop-{i}').symlink_to(f'hop-{i+1}')
    (s/'hop-39').symlink_to('notes.txt')
    for i in range(40):(s/f'bad-hop-{i}').symlink_to(f'bad-hop-{i+1}')
    (s/'bad-hop-40').symlink_to('notes.txt')
    (s/'backslash-target').symlink_to('folder\\..\\outside')
    (s/'bad-target').symlink_to('folder\\..\\outside');(s/'chain-bad').symlink_to('bad-target')
    (s/'trailing-target').symlink_to('.. ');(s/'colon-target').symlink_to('folder:stream')
    # Symlink through an existing regular file must not misreport a Destination error,
    # while escaping back out via '..' must still be caught.
    (s/'file-child-link').symlink_to('notes.txt/sub')
    (s/'file-escape-link').symlink_to('notes.txt/../../outside')
    (s/'escape-abs').symlink_to('/etc')
    (s/'file-escape-chain').symlink_to('notes.txt/../escape-abs')
    rows,_=run(a|{'op':'list','path':'','sort':'name','direction':'asc','offset':0,'hidden':True,'kind':'all'})
    listed={x['name']:x for x in rows[0]['entries']}
    assert listed['link-special']['type']=='symlink' and listed['link-special']['available'] is False
    assert listed['hop-0']['available'] is True,listed['hop-0']
    assert listed['bad-hop-0']['available'] is False
    assert listed['file-child-link']['available'] is True,listed['file-child-link']
    assert listed['file-escape-link']['available'] is False,listed['file-escape-link']
    assert listed['file-escape-chain']['available'] is False,listed['file-escape-chain']
    # Windows-odd names are valid Linux targets for local restore; only ZIP rejects them.
    for name in ['backslash-target','chain-bad','trailing-target','colon-target']:
        assert listed[name]['type']=='symlink' and listed[name]['available'] is True,(name,listed[name])
    assert run(a|{'op':'plan','selection':['hop-0'],'mode':'new','target':'hop-ok'})[0][0]['links']==[{'path':'hop-0','target':'hop-1'}]
    assert run(a|{'op':'plan','selection':['file-child-link'],'mode':'new','target':'file-child-ok'})[0][0]['links']==[{'path':'file-child-link','target':'notes.txt/sub'}]
    for bad in ['link-special','bad-hop-0','file-escape-link','file-escape-chain']:
        run(a|{'op':'plan','selection':[bad],'mode':'new','target':'unsafe'},False)
        run(a|{'op':'archive','selection':[bad]},False)
    # Local Linux restore accepts valid Linux filenames and symlink targets with
    # colon, trailing space/dot and literal backslashes (they are not separators).
    selection=['backslash-target','chain-bad','trailing-target','colon-target','colon:stream','trail.','back\\slash.txt']
    plan=run(a|{'op':'plan','selection':selection,'mode':'new','target':'linux-ok'})[0][0]
    links={x['path']:x['target'] for x in plan['links']}
    assert links=={'backslash-target':'folder\\..\\outside','chain-bad':'bad-target','colon-target':'folder:stream','trailing-target':'.. '},links
    r,_=run(a|{'op':'restore','plan':plan});assert r[-1]['phase']=='completed'
    out=t/'linux-ok'
    for name,target in links.items():assert (out/name).is_symlink() and os.readlink(out/name)==target,(name,os.readlink(out/name))
    assert (out/'colon:stream').read_text()=='win32 ADS colon'
    assert (out/'trail.').read_text()=='win32 trailing dot'
    assert (out/'back\\slash.txt').read_text()=='not selected'
    # Windows-unsafe ZIP entry names and symlink targets are refused for ZIP only.
    for bad in ['backslash-target','trailing-target','colon-target','bad-target']:
        _,err=run(a|{'op':'archive','selection':[bad]},False)
        assert err.returncode!=0 and (b'Archive symbolic link target' in err.stderr or b'Archive path' in err.stderr),err.stderr
    for bad in ['back\\slash.txt','C:/evil.txt','.. /evil.txt','trail.','CON','colon:stream']:
        _,err=run(a|{'op':'archive','selection':[bad]},False)
        assert err.returncode!=0 and (b'unsafe' in err.stderr or b'Windows' in err.stderr or b'ends with' in err.stderr),err.stderr
    assert not (t/('.zfsm-archive-'+a['id'])/'archive.zip').exists()
    # Symlink paths are never opened/followed as files or directories.
    run(a|{'op':'fileinfo','path':'hop-0'},False)
    run(a|{'op':'download','path':'hop-0'},False)
    run(a|{'op':'list','path':'hop-0'},False)
    shutil.rmtree(d)

    # Source mutation between validation and ZIP writing: no archive is published.
    d,s,t,a=fixture();(s/'changing-link').symlink_to('notes.txt')
    p,event=wrapper(a|{'op':'archive','selection':['changing-link']},phase='compressing')
    (s/'changing-link').unlink();(s/'changing-link').symlink_to('/etc')
    os.kill(p.pid,signal.SIGCONT);p.wait(timeout=10);out,err=p.stdout.read(),p.stderr.read()
    assert p.returncode!=0 and b'Snapshot symbolic link changed' in out+err,(p.returncode,out,err)
    assert not (t/('.zfsm-archive-'+a['id'])/'archive.zip').exists()
    shutil.rmtree(d)

    # Source mutation after a signed plan is revalidated before any restore copy.
    d,s,t,a=fixture();(s/'source-link').symlink_to('notes.txt')
    plan=run(a|{'op':'plan','selection':['source-link'],'mode':'new','target':'restored'})[0][0]
    (s/'source-link').unlink();(s/'source-link').symlink_to('/etc')
    run(a|{'op':'restore','plan':plan},False)
    assert not (t/'restored').exists() and not list(t.glob('.zfsm-restore-*'))
    shutil.rmtree(d)

    # Killing publication after the first symlink leaves a retained recovery copy; retry refuses.
    d,s,t,a=fixture();dest=t/'live';dest.mkdir();(dest/'a-link').symlink_to('old-a');(dest/'z-link').symlink_to('old-z');(dest/'old-a').write_text('KEEP-A');(dest/'old-z').write_text('KEEP-Z')
    (s/'a-link').symlink_to('folder');(s/'z-link').symlink_to('notes.txt')
    plan=run(a|{'op':'plan','selection':['a-link','z-link'],'mode':'overwrite','target':'live'})[0][0]
    p,event=wrapper(a|{'op':'restore','plan':plan},current=True)
    os.killpg(p.pid,signal.SIGKILL);p.wait(timeout=5)
    assert (dest/'a-link').is_symlink() and os.readlink(dest/'a-link')=='folder'
    assert (dest/'z-link').is_symlink() and os.readlink(dest/'z-link')=='old-z'
    kept=t/('.zfsm-restore-'+a['id']);assert (kept/'replaced'/'a-link').is_symlink() and os.readlink(kept/'replaced'/'a-link')=='old-a'
    assert (kept/'data'/'z-link').is_symlink() and (dest/'old-a').read_text()=='KEEP-A' and (dest/'old-z').read_text()=='KEEP-Z'
    run(a|{'op':'restore','plan':plan},False)
    shutil.rmtree(d)

    # ENOSPC after a symlink entry leaves only a partial cache, never archive.zip.
    d,s,t,a=fixture('/limited');(s/'link').symlink_to('notes.txt');(s/'random.bin').write_bytes(os.urandom(1000000))
    with (d/'filler').open('wb') as f:
        free=os.statvfs(d).f_bavail*os.statvfs(d).f_frsize
        f.write(b'x'*max(0,free-65536))
    _,p=run(a|{'op':'archive','selection':['link','random.bin']},False)
    staging=t/('.zfsm-archive-'+a['id']);assert not (staging/'archive.zip').exists() and p.returncode!=0
    run(a|{'op':'archive-cleanup'});assert not staging.exists()
    shutil.rmtree(d)

def new_restore():
    d,s,t,a=fixture();p=run(a|{'op':'plan','selection':['folder','notes.txt','empty'],'mode':'new','target':'restored'})[0][0]
    r,_=run(a|{'op':'restore','plan':p});assert r[-1]['phase']=='completed'
    assert sha(t/'restored'/'notes.txt')==sha(s/'notes.txt');assert sha(t/'restored'/'folder'/'Привет мир.txt')==sha(s/'folder'/'Привет мир.txt');st=(t/'restored'/'notes.txt').stat();assert (st.st_uid,st.st_gid,st.st_mode&0o777)==(99,100,0o640)
    assert not (t/('.zfsm-restore-'+a['id'])).exists()
def tree(p):return sorted(str(x.relative_to(p)) for x in pathlib.Path(p).rglob('*'))
def only_selection():
    # A selection of one entry must not bring its neighbours from the snapshot root along.
    def fill(s):
        (s/'other.txt').write_text('NOT SELECTED');(s/'.hidden').write_text('NOT SELECTED');(s/'другая папка').mkdir();(s/'folder'/'sub dir').mkdir();(s/'folder'/'sub dir'/'deep.txt').write_text('deep')
        os.chown(s,99,100);s.chmod(0o750);os.utime(s,(1700000000,1700000000))
    for selection,expected in [(['notes.txt'],['notes.txt']),(['folder/Привет мир.txt'],['folder','folder/Привет мир.txt']),(['folder/sub dir'],['folder','folder/sub dir','folder/sub dir/deep.txt']),(['empty'],['empty'])]:
        d,s,t,a=fixture();fill(s);p=run(a|{'op':'plan','selection':selection,'mode':'new','target':'restored'})[0][0]
        r,_=run(a|{'op':'restore','plan':p});assert r[-1]['phase']=='completed';assert tree(t/'restored')==expected,(selection,tree(t/'restored'))
        st=(t/'restored').stat();assert (st.st_uid,st.st_gid,st.st_mode&0o777,int(st.st_mtime))==(99,100,0o750,1700000000),st
        copied=[x['percent'] for x in r];assert copied==sorted(copied),copied
        shutil.rmtree(d)
    d,s,t,a=fixture();fill(s);dest=t/'live';dest.mkdir();(dest/'notes.txt').write_text('ORIGINAL');(dest/'other.txt').write_text('KEEP')
    p=run(a|{'op':'plan','selection':['notes.txt'],'mode':'overwrite','target':'live'})[0][0];r,_=run(a|{'op':'restore','plan':p});assert r[-1]['phase']=='completed'
    assert tree(dest)==['notes.txt','other.txt'] and (dest/'other.txt').read_text()=='KEEP';kept=t/('.zfsm-restore-'+a['id']);assert tree(kept/'data')==[],tree(kept/'data');assert tree(kept/'replaced')==['notes.txt']
def root_drift_detected():
    # The check before publication compares the staged root with the snapshot root, not only the selected entries.
    missed=[]
    for name,drift in [('mtime',lambda x:os.utime(x,(1600000000,1600000000))),('mode',lambda x:x.chmod(0o711)),('owner',lambda x:os.chown(x,98,98))]:
        d,s,t,a=fixture();s.chmod(0o755);os.utime(s,(1700000000,1700000000));p=run(a|{'op':'plan','selection':['notes.txt'],'mode':'new','target':'restored'})[0][0]
        h,event=wrapper(a|{'op':'restore','plan':p},phase='verifying');data=t/('.zfsm-restore-'+a['id'])/'data';drift(data);os.kill(h.pid,signal.SIGCONT);h.wait(timeout=10);out,err=h.stdout.read(),h.stderr.read()
        if not (h.returncode!=0 and b'Copied files differ from the snapshot' in out+err and not (t/'restored').exists() and data.exists()):missed.append(name)
        shutil.rmtree(d)
    assert not missed,missed
def overwrite():
    d,s,t,a=fixture();dest=t/'live';dest.mkdir();(dest/'notes.txt').write_text('ORIGINAL');(dest/'unrelated').write_text('KEEP');before=sha(dest/'notes.txt')
    p=run(a|{'op':'plan','selection':['folder','notes.txt'],'mode':'overwrite','target':'live'})[0][0];r,_=run(a|{'op':'restore','plan':p});assert r[-1]['phase']=='completed';assert sha(dest/'notes.txt')==sha(s/'notes.txt');assert (dest/'unrelated').read_text()=='KEEP';assert sha(t/('.zfsm-restore-'+a['id'])/'replaced'/'notes.txt')==before
    run(a|{'op':'restore','plan':p},False)
def conflict_change():
    d,s,t,a=fixture();dest=t/'live';dest.mkdir();(dest/'notes.txt').write_text('ORIGINAL')
    p=run(a|{'op':'plan','selection':['notes.txt'],'mode':'overwrite','target':'live'})[0][0];(dest/'notes.txt').write_text('CONCURRENT');run(a|{'op':'restore','plan':p},False);assert (dest/'notes.txt').read_text()=='CONCURRENT'
    (dest/'notes.txt').unlink();(dest/'notes.txt').symlink_to('/etc/passwd');run(a|{'op':'plan','selection':['notes.txt'],'mode':'overwrite','target':'live'},False)
def root_replaced():
    d,s,t,a=fixture();t.rename(d/'retained');t.mkdir();run(a|{'op':'archive','selection':['notes.txt']},False);assert not list(t.iterdir())
def unsupported_syscall():
    # Child-only seccomp denies openat2. The helper must fail, never fall back.
    code="""import ctypes,os,sys
class F(ctypes.Structure): _fields_=[('code',ctypes.c_ushort),('jt',ctypes.c_ubyte),('jf',ctypes.c_ubyte),('k',ctypes.c_uint)]
class P(ctypes.Structure): _fields_=[('len',ctypes.c_ushort),('filter',ctypes.POINTER(F))]
f=(F*4)(F(0x20,0,0,0),F(0x15,0,1,437),F(0x06,0,0,0x50000|38),F(0x06,0,0,0x7fff0000));p=P(4,f);c=ctypes.CDLL(None,use_errno=True)
assert c.prctl(38,1,0,0,0)==0;assert c.prctl(22,2,ctypes.byref(p))==0
os.execv('/usr/bin/perl',['perl',sys.argv[1]])"""
    d,s,t,a=fixture();p=subprocess.run(['python3','-c',code,str(HELPER)],input=json.dumps(a|{'op':'list','path':''}).encode(),capture_output=True,timeout=20);assert p.returncode!=0,p.stdout;assert b'Path is unavailable' in p.stderr,p.stderr

def mutable_parent_semantics():
    # fd-relative rename pins an ancestor; it cannot compare final-entry inode.
    d,s,t,a=fixture();parent=t/'public';parent.mkdir();parent.chmod(0o777);os.chown(parent,99,100);selected=parent/'selected';selected.mkdir();(selected/'marker').write_text('REVIEWED');review=identity(selected)
    fd=os.open(parent,os.O_RDONLY|os.O_DIRECTORY);selected.rename(parent/'retained-original');selected.mkdir();(selected/'marker').write_text('REPLACEMENT')
    os.rename('selected','moved',src_dir_fd=fd,dst_dir_fd=fd);os.close(fd)
    assert identity(parent/'moved')!=review;assert (parent/'moved'/'marker').read_text()=='REPLACEMENT';assert (parent/'retained-original'/'marker').read_text()=='REVIEWED'
    # Real guard must refuse both world-writable and non-root parents.
    script=ROOT/'include/ZFSMDirectory.php';code=f"require {json.dumps(str(script))}; echo json_encode(zfsmDirectoryParentsTrusted({json.dumps(str(parent/'moved'))}));"
    p=subprocess.run(['php','-r',code],capture_output=True);assert p.stdout==b'false',p.stderr
    parent.chmod(0o755);p=subprocess.run(['php','-r',code],capture_output=True);assert p.stdout==b'false',p.stderr
    os.chown(parent,0,0);os.chown(parent/'moved',99,100);(parent/'moved').chmod(0o777);p=subprocess.run(['php','-r',code],capture_output=True);assert p.stdout==b'true',p.stderr
    parent.chmod(0o777);p=subprocess.run(['php','-r',code],capture_output=True);assert p.stdout==b'false',p.stderr

def wrapper(a,phase='publishing',current=False,replace=None):
    # Deterministic test-only pause at a real progress boundary, never product code.
    code="require $ARGV[0]; my $emit=\\&emit; no warnings 'redefine'; *emit=sub { $emit->(@_); if ($_[0]->{phase} eq '"+phase+"'"+(" && $_[0]->{current}" if current else "")+") { kill 'STOP',$$; } }; @ARGV=(); main();"
    p=subprocess.Popen(['perl','-e',code,str(HELPER)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,start_new_session=True,bufsize=0)
    p.stdin.write(json.dumps(a).encode());p.stdin.close()
    deadline=time.monotonic()+15
    while time.monotonic()<deadline:
        if not select.select([p.stdout],[],[],max(.01,deadline-time.monotonic()))[0]:break
        line=p.stdout.readline()
        if not line:break
        row=json.loads(line)
        if row.get('phase')==phase and (not current or row.get('current')):
            # Progress is flushed just before SIGSTOP. Wait for the kernel stop
            # event so the parent's SIGCONT cannot arrive before the pause.
            while time.monotonic()<deadline:
                pid,status=os.waitpid(p.pid,os.WUNTRACED|os.WNOHANG)
                if pid and os.WIFSTOPPED(status):return p,row
                if pid:raise AssertionError('helper exited before the requested pause')
                time.sleep(.001)
            break
    os.killpg(p.pid,signal.SIGKILL);p.wait();raise AssertionError('pause boundary unavailable: '+p.stderr.read().decode())

def interrupted_restore():
    d,s,t,a=fixture();dest=t/'live';dest.mkdir();(dest/'notes.txt').write_text('ORIGINAL notes');(dest/'z-last.txt').write_text('ORIGINAL last');(s/'z-last.txt').write_text('NEW last')
    plan=run(a|{'op':'plan','selection':['notes.txt','z-last.txt'],'mode':'overwrite','target':'live'})[0][0]
    p,event=wrapper(a|{'op':'restore','plan':plan},current=True)
    os.killpg(p.pid,signal.SIGKILL);p.wait(timeout=5)
    retained=t/('.zfsm-restore-'+a['id']);assert (retained/'replaced'/'notes.txt').read_text()=='ORIGINAL notes';assert sha(dest/'notes.txt')==sha(s/'notes.txt');assert (dest/'z-last.txt').read_text()=='ORIGINAL last';assert sha(retained/'data'/'z-last.txt')==sha(s/'z-last.txt')
    run(a|{'op':'restore','plan':plan},False);assert (dest/'z-last.txt').read_text()=='ORIGINAL last'

def path_swap_after_copy():
    d,s,t,a=fixture();dest=t/'live';dest.mkdir();(dest/'notes.txt').write_text('ORIGINAL')
    plan=run(a|{'op':'plan','selection':['notes.txt'],'mode':'overwrite','target':'live'})[0][0]
    p,event=wrapper(a|{'op':'restore','plan':plan})
    dest.rename(t/'original-live');dest.symlink_to('/etc');os.kill(p.pid,signal.SIGCONT);p.wait(timeout=10)
    assert p.returncode!=0;assert (t/'original-live'/'notes.txt').read_text()=='ORIGINAL';assert (t/('.zfsm-restore-'+a['id'])/'data'/'notes.txt').exists()

def no_space():
    d,s,t,a=fixture('/limited');(s/'large.bin').write_bytes(os.urandom(1500000))
    # Consume remaining tmpfs blocks after source setup; real ENOSPC on copy.
    with (d/'filler').open('wb') as f:
        try:
            while True:f.write(b'x'*65536);f.flush()
        except OSError as e:assert e.errno==errno.ENOSPC
    plan=run(a|{'op':'plan','selection':['large.bin'],'mode':'new','target':'restored'})[0][0]
    _,p=run(a|{'op':'restore','plan':plan},False);assert not (t/'restored').exists();assert sha(s/'large.bin')==hashlib.sha256((s/'large.bin').read_bytes()).hexdigest();shutil.rmtree(d)

def read_only_write():
    d,s,t,a=fixture();ro=pathlib.Path('/readonly');a|={'destination':str(ro),'destination_identity':identity(ro)}
    _,p=run(a|{'op':'archive','selection':['notes.txt']},False);assert b'Unable to create destination folder' in p.stderr,p.stderr

def nonroot_restore():
    d,s,t,a=fixture();t.chmod(0o777);os.chown(t,99,100)
    plan=run(a|{'op':'plan','selection':['notes.txt'],'mode':'new','target':'restored'})[0][0];run(a|{'op':'restore','plan':plan});assert sha(t/'restored'/'notes.txt')==sha(s/'notes.txt');assert (t.stat().st_uid,t.stat().st_mode&0o777)==(99,0o777)

def mount_boundary():
    d,s,t,a=fixture();nested=s/'nested';nested.mkdir()
    m=subprocess.run(['mount','-t','tmpfs','-o','size=1m','tmpfs',str(nested)],capture_output=True);assert m.returncode==0,m.stderr
    try:
        (nested/'secret').write_text('different mount')
        run(a|{'op':'list','path':'nested'},False);run(a|{'op':'archive','selection':['nested']},False)
    finally:subprocess.run(['umount',str(nested)],check=True)

def process_cases():
    SUBCHECKS['process']=[]
    for scenario in ['request-job-lease','operation-lock','duplex','broken-input','explorer-broken-input','explorer-duplex','explorer-encoding','explorer-output-limit','explorer-download','explorer-call-overflow']:
        p=subprocess.run(['php','/stand/tests/native-linux/process-cases.php',scenario],capture_output=True,timeout=10)
        assert p.returncode==0,scenario+': '+p.stdout.decode()+p.stderr.decode();SUBCHECKS['process'].append({'name':scenario,'status':'PASS'})

def journal_contention():
    # PHP journal implementation, kernel flock, simultaneous real processes.
    d=pathlib.Path(tempfile.mkdtemp(dir='/test'));runner=d/'counter.php'
    runner.write_text("<?php require '/stand/src/include/ZFSMAudit.php'; require '/stand/src/include/ZFSMJobs.php'; $GLOBALS['plugin_state']=$argv[1]; $id='20261016-120000-aaaaaaaaaaaa'; for($i=0;$i<20;$i++)zfsmJobUpdate($id,fn($j)=>['counter'=>$j['counter']+1]);")
    jobs=d/'jobs';jobs.mkdir(mode=0o700);job=jobs/'20261016-120000-aaaaaaaaaaaa.json';job.write_text(json.dumps({'id':job.stem,'schema':1,'state':'queued','counter':0}))
    children=[subprocess.Popen(['php',str(runner),str(jobs)],stdout=subprocess.PIPE,stderr=subprocess.PIPE)for _ in range(4)]
    for p in children:
        out,err=p.communicate(timeout=15);assert p.returncode==0,err
    assert json.loads(job.read_text())['counter']==80;assert not list(jobs.glob('*.tmp*'))

def separate_process_error():
    d=pathlib.Path(tempfile.mkdtemp(dir='/test'));runner=d/'probe.php'
    runner.write_text("<?php set_error_handler(function($s,$m,$f,$l){if(!(error_reporting()&$s))return false;throw new ErrorException($m,0,$s,$f,$l);}); require '/stand/src/include/ZFSMError.php'; require '/stand/src/include/ZFSMHelpers.php'; $ok=runProcess('/bin/sh',['-c','printf \"stdout-line\\n\"; printf \"warning-stderr\\n\" >&2; exit 0'],null,true); $bad=runProcess('/bin/sh',['-c','printf \"failed-out\\n\"; printf \"failure-stderr\\n\" >&2; exit 7'],null,true); $huge=runProcess('/usr/bin/perl',['-e','close STDOUT; print STDERR \"x\" x 200000; exit 1'],null,true); $stderrBig=runProcess('/usr/bin/perl',['-e','print STDOUT \"valid-stdout\\n\"; print STDERR \"e\" x 300000; exit 0'],null,true); $t0=microtime(true); $eofWait=runProcess('/bin/sh',['-c','cat >/dev/null; printf \"eof-ok\\n\"'],null,true); $eofMs=(int)round((microtime(true)-$t0)*1000); $epipe=runProcess('/bin/sh',['-c','printf \"bad-arg-err\\n\" >&2; exit 9'],str_repeat('z',262144),true); $overflow=runProcess('/usr/bin/perl',['-e','print \"y\" x (64*1024*1024 + 1024); exit 0'],null,true); $GLOBALS['zfsm_inventory_deadline']=microtime(true)+30; $deadline='none'; try{runProcess('/usr/bin/perl',['-e','print \"y\" x (64*1024*1024 + 1024); exit 0'],null,true);}catch(RuntimeException $e){$deadline=$e->getMessage();} unset($GLOBALS['zfsm_inventory_deadline']); echo json_encode(['ok'=>$ok,'bad'=>$bad,'huge'=>$huge,'stderrBig'=>$stderrBig,'eofWait'=>$eofWait,'eofMs'=>$eofMs,'epipe'=>$epipe,'overflow'=>$overflow,'deadline'=>$deadline]);")
    p=subprocess.run(['php',str(runner)],capture_output=True,timeout=60);assert p.returncode==0,p.stderr.decode()
    out=json.loads(p.stdout.decode());assert out['ok']=={'code':0,'output':'stdout-line'},out
    assert out['bad']['code']==7 and out['bad']['output']=='failed-out\nfailure-stderr',out
    assert out['huge']['code']==1 and len(out['huge']['output'])==65536 and set(out['huge']['output'])=={'x'},(out['huge']['code'],len(out['huge']['output']))
    assert out['stderrBig']=={'code':0,'output':'valid-stdout'},out['stderrBig']
    assert out['eofWait']=={'code':0,'output':'eof-ok'} and out['eofMs']<250,(out['eofWait'],out['eofMs'])
    assert out['epipe']=={'code':9,'output':'bad-arg-err'},out['epipe']
    assert out['overflow']['code']==1004 and 'exceeded the supported size' in out['overflow']['output'] and len(out['overflow']['output'])<1024,out['overflow']
    assert 'ZFS inventory output exceeds the supported size' in out['deadline'],out['deadline']
    shutil.rmtree(d)

def archive_enospc():
    d,s,t,a=fixture('/limited');(s/'random.bin').write_bytes(os.urandom(1000000))
    with (d/'filler').open('wb') as f:
        free=os.statvfs(d).f_bavail*os.statvfs(d).f_frsize
        f.write(b'x'*max(0,free-65536))
    _,p=run(a|{'op':'archive','selection':['random.bin']},False)
    staging=t/('.zfsm-archive-'+a['id']);assert not (staging/'archive.zip').exists();assert (s/'random.bin').stat().st_size==1000000
    run(a|{'op':'archive-cleanup'});assert not staging.exists();shutil.rmtree(d)

def concurrent_restore():
    d,s,t,a=fixture();plan=run(a|{'op':'plan','selection':['notes.txt'],'mode':'new','target':'same'})[0][0]
    procs=[]
    for i in range(2):
        request=a|{'op':'restore','plan':plan,'id':f'20261016-130000-{i:012x}'}
        p=subprocess.Popen(['perl',str(HELPER)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE);p.stdin.write(json.dumps(request).encode());p.stdin.close();procs.append(p)
    for p in procs:p.wait(timeout=15)
    assert sum(p.returncode==0 for p in procs)==1;assert sha(t/'same'/'notes.txt')==sha(s/'notes.txt')

def worker_cases():
    p=subprocess.run(['python3','/stand/tests/native-linux/worker-cases.py'],capture_output=True,timeout=90)
    assert p.returncode==0,p.stdout.decode()+p.stderr.decode()
    result=json.loads(p.stdout.decode().strip().splitlines()[-1]);assert result['failed']==0,result
    SUBCHECKS['worker']=result['results']

def zip_stream_cases():
    p=subprocess.run(['python3','/stand/tests/native-linux/zip-stream.py'],capture_output=True,timeout=900)
    assert p.returncode==0,p.stdout.decode()+p.stderr.decode()
    result=json.loads(p.stdout.decode().strip().splitlines()[-1]);assert result['failed']==0,result
    SUBCHECKS['zip-stream']=result

def stream_download_cases():
    p=subprocess.run(['python3','/stand/tests/native-linux/stream-download.py'],capture_output=True,timeout=300)
    assert p.returncode==0,p.stdout.decode()+p.stderr.decode()
    result=json.loads(p.stdout.decode().strip().splitlines()[-1]);assert result['failed']==0,result
    SUBCHECKS['stream-download']=result

def operation_status():
    p=subprocess.run(['php','/stand/tests/native-linux/operation-status.php'],capture_output=True,timeout=20)
    assert p.returncode==0,p.stdout.decode()+p.stderr.decode()
    result=json.loads(p.stdout);assert result['status']=='PASS',result
    SUBCHECKS['operation-status']=result

def notify_limit():
    p=subprocess.run(['php','/stand/tests/native-linux/notify-limit.php'],capture_output=True,timeout=40)
    assert p.returncode==0,p.stdout.decode()+p.stderr.decode()
    assert json.loads(p.stdout.decode().strip().splitlines()[-1])=={'pass':True},p.stdout

def protection_lock():
    p=subprocess.run(['php','/stand/tests/native-linux/protection-lock.php'],capture_output=True,timeout=15)
    assert p.returncode==0,p.stdout.decode()+p.stderr.decode()
    result=json.loads(p.stdout);assert result['status']=='PASS',result
    SUBCHECKS['protection-lock']=result

# The folder-helper cases of directory-mutations.py (including the retained-restore deletion cases,
# JOBS-007). Two cases cannot run in this container and are skipped by name, never silently:
# device nodes need CAP_MKNOD, and keeping the setgid bit on a chmod needs CAP_FSETID; the stand
# deliberately starts with every other capability dropped.
DIRECTORY_CASES_SKIPPED={'test_device_nodes_are_not_opened_for_io','test_inherited_sgid_and_default_acl_private_container_only_is_secured'}
def directory_cases():
    code=("import importlib.util,sys,unittest\n"
          "spec=importlib.util.spec_from_file_location('directory_mutations','/stand/tests/native-linux/directory-mutations.py')\n"
          "module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)\n"
          "skip="+repr(sorted(DIRECTORY_CASES_SKIPPED))+"\n"
          "tests=[t for t in unittest.defaultTestLoader.loadTestsFromTestCase(module.DirectoryMutations) if t._testMethodName not in skip]\n"
          "result=unittest.TextTestRunner(stream=sys.stderr,verbosity=0).run(unittest.TestSuite(tests))\n"
          "print(len(tests),len(result.failures)+len(result.errors))\n"
          "sys.exit(0 if result.wasSuccessful() and tests else 1)\n")
    p=subprocess.run(['python3','-c',code],capture_output=True,timeout=300)
    assert p.returncode==0,p.stdout.decode()+p.stderr.decode()
    count,failed=p.stdout.decode().split()
    SUBCHECKS['directory']={'status':'PASS','cases':int(count),'failed':int(failed),'skipped':sorted(DIRECTORY_CASES_SKIPPED)}

def audit_cases():
    p=subprocess.run(['php','/stand/tests/rc-audit-pagination.php'],capture_output=True,timeout=20)
    assert p.returncode==0,p.stdout.decode()+p.stderr.decode()
    SUBCHECKS['audit']=[{'name':line[5:],'status':'PASS'} for line in p.stdout.decode().splitlines() if line.startswith('PASS ')]
    assert len(SUBCHECKS['audit'])==6,p.stdout

def settings_lock():
    # Writes /usr/local/emhttp, /boot and /var/lock inside the container: run it last.
    p=subprocess.run(['python3','/stand/tests/native-linux/settings-lock.py'],capture_output=True,timeout=90)
    assert p.returncode==0,p.stdout.decode()+p.stderr.decode()
    result=json.loads(p.stdout.decode().strip().splitlines()[-1]);assert result['status']=='PASS',result
    SUBCHECKS['settings-lock']=result

def main():
    os.chmod('/test',0o755)  # Private synthetic ancestor; never a host path.
    assert not shutil.which('zfs') and not shutil.which('zpool'),'ZFS must not be installed'
    test('Perl openat2 real files, symlinks and traversal refusal',native_open)
    test('real ZIP contents SHA-256 streaming ownership token and cleanup',archive)
    test('real new restore SHA-256 Unicode permissions ownership and cleanup',new_restore)
    test('symlink policy restores, archives, refuses escapes and replaces links without following',symlink_policy)
    test('symlink adversarial: Zip Slip names, special targets, ready chains, TOCTOU and interrupted publication',symlink_adversarial)
    test('restore copies only the selected entries and the metadata of the snapshot root',only_selection)
    test('a changed root of the staged copy fails the check before publication',root_drift_detected)
    test('overwrite keeps originals and unrelated files; no implicit retry',overwrite)
    test('changed conflicts and destination symlinks fail before publication',conflict_change)
    test('replaced filesystem root is rejected by inode identity',root_replaced)
    test('openat2 ENOSYS refuses without fallback',unsupported_syscall)
    test('0777 non-root directory race proves basename limitation and safe refusal',mutable_parent_semantics)
    test('interrupted overwrite retains original and copied versions; retry refused',interrupted_restore)
    test('symlink replacement after copy cannot redirect publication',path_swap_after_copy)
    test('real ENOSPC cannot publish incomplete restoration',no_space)
    test('read-only destination write failure does not create ZIP',read_only_write)
    test('restore under 0777 non-root dataset root preserves owner and mode',nonroot_restore)
    test('nested tmpfs mount cannot be browsed or archived',mount_boundary)
    test('kernel flock serializes 80 concurrent PHP journal updates',journal_contention)
    test('real ZIP ENOSPC keeps partial cache inspectable and cleanup owned',archive_enospc)
    test('separate process diagnostics keep shell warnings out of successful output and include stderr on failure',separate_process_error)
    test('concurrent restore publication never overwrites another job',concurrent_restore)
    test('folder helper deletes a retained restore folder and refuses everything inside it',directory_cases)
    test('native audit cursor pagination bounds identity redaction and retained history',audit_cases)
    test('streamed ZIP exact length, ZIP64, temporary ZIP limit, refusals and closed pipe',zip_stream_cases)
    test('streamed download bounds a silent helper, drains stderr and rechecks the snapshot',stream_download_cases)
    test('native worker kill restart stop and recovery integration',worker_cases)
    test('protection worker defers config lock contention without losing its queued occurrence',protection_lock)
    test('a stuck notification agent ends at the time limit and does not block the caller',notify_limit)
    test('operation bar reads the real lock owner without taking the lock',operation_status)
    test('native process input failures and duplex pipe backpressure',process_cases)
    test('saveconfig uses its own lock while an operation runs, real endpoint and flock',settings_lock)
    finish()
if __name__=='__main__':main()
