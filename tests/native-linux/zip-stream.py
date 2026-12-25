#!/usr/bin/env python3
"""Streamed ZIP of zfsm-files.pl (archive-estimate / archive-stream) on real Linux files."""
import hashlib, json, os, pathlib, select, shutil, signal, stat, struct, subprocess, sys, tempfile, time, zipfile
HELPER=pathlib.Path('/stand/src/scripts/zfsm-files.pl')
RESULTS=[]
LIMIT=536870912
TOO_LARGE=b'This selection is larger than 512 MiB; download it directly instead'
GIB=1<<30

def identity(p):
    s=os.stat(p);return {'dev':str(s.st_dev),'ino':str(s.st_ino)}
class Fixture:
    counter=0
    def __enter__(self):
        Fixture.counter+=1
        self.d=pathlib.Path(tempfile.mkdtemp(prefix='zfsm-zip-',dir='/test'));self.s=self.d/'snapshot';self.t=self.d/'dataset';self.s.mkdir();self.t.mkdir()
        # Large outputs go to the container layer, kept sparse.
        self.out=pathlib.Path(tempfile.mkdtemp(prefix='zfsm-zip-out-',dir='/tmp'))
        self.a={'source':str(self.s),'source_identity':identity(self.s),'destination':str(self.t),'destination_identity':identity(self.t),'id':f'20261225-120000-{Fixture.counter:012x}','archive_token':'a'*64}
        return self
    def __exit__(self,*unused):
        shutil.rmtree(self.d);shutil.rmtree(self.out)
    def request(self,op,selection,**more):return json.dumps(self.a|{'op':op,'selection':selection}|more).encode()

def helper(request,timeout=120):
    return subprocess.run(['perl',str(HELPER)],input=request,capture_output=True,timeout=timeout)
def estimate(f,selection):
    p=helper(f.request('archive-estimate',selection));assert p.returncode==0,p.stderr
    return json.loads(p.stdout)
def spawn(request,**options):
    p=subprocess.Popen(['perl',str(HELPER)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,bufsize=0,**options)
    p.stdin.write(request);p.stdin.close();p.stdin=None;return p
def ready_line(p):
    line=b'';deadline=time.monotonic()+120
    while not line.endswith(b'\n'):
        assert select.select([p.stdout],[],[],max(0,deadline-time.monotonic()))[0],'no ready line'
        byte=p.stdout.read(1);assert byte,'helper ended before ready: '+p.stderr.read().decode(errors='replace')
        line+=byte
    ready=json.loads(line);assert ready['ready'] is True and type(ready['size']) is int,ready
    return ready['size']
def stream(f,selection,name='out.zip'):
    """Stream to a sparse file; returns (path, declared size, peak RSS KiB)."""
    p=spawn(f.request('archive-stream',selection));declared=ready_line(p);path=f.out/name;total=0;zero=bytes(4096)
    with path.open('wb') as out:
        while True:
            chunk=p.stdout.read(1<<20)
            if not chunk:break
            view=memoryview(chunk)
            for at in range(0,len(view),4096):
                piece=view[at:at+4096]
                if len(piece)==4096 and piece==zero:out.seek(4096,1)
                else:out.write(piece)
            total+=len(chunk)
        out.truncate(total)
    _,status,usage=os.wait4(p.pid,0);p.returncode=os.waitstatus_to_exitcode(status);error=p.stderr.read()
    assert p.returncode==0,(p.returncode,error)
    assert total==declared,('predicted',declared,'real',total)
    return path,declared,usage.ru_maxrss
def digest(handle):
    h=hashlib.sha256()
    while True:
        chunk=handle.read(1<<20)
        if not chunk:return h.hexdigest()
        h.update(chunk)
def file_digest(path):
    with open(path,'rb') as handle:return digest(handle)
def unzip_test(path):
    assert shutil.which('unzip'),'unzip is missing; build the image from tests/native-linux/Dockerfile'
    p=subprocess.run(['unzip','-tqq',str(path)],capture_output=True,timeout=600);assert p.returncode==0,p.stdout+p.stderr
def extra_ids(extra):
    ids=[]
    while len(extra)>=4:
        kind,size=struct.unpack('<HH',extra[:4]);ids.append(kind);extra=extra[4+size:]
    return ids
def local_header(path,info):
    with open(path,'rb') as h:
        h.seek(info.header_offset);head=h.read(30)
        signature,need,flags,method,_,_,crc,csize,usize,name_length,extra_length=struct.unpack('<IHHHHHIIIHH',head)
        assert signature==0x04034b50;h.read(name_length);extra=h.read(extra_length)
    return {'need':need,'flags':flags,'method':method,'crc':crc,'csize':csize,'size':usize,'ids':extra_ids(extra),'extra':extra}
def tree_state(root):
    return sorted((str(p.relative_to(root)),s.st_size,s.st_mtime_ns,s.st_ctime_ns,s.st_mode) for p in [root,*root.rglob('*')] for s in [p.lstat()])

def test(name,fn):
    started=time.monotonic()
    try:
        fn();RESULTS.append({'name':name,'status':'PASS'});print(f'PASS {name} ({time.monotonic()-started:.1f}s)',flush=True)
    except Exception as e:
        RESULTS.append({'name':name,'status':'FAIL','error':repr(e)[:600]});print('FAIL '+name+': '+repr(e)[:600],flush=True)

def layout():
    with Fixture() as f:
        s=f.s;folder=s/'Фильмы 🎬 и сериалы';folder.mkdir()
        (folder/'Привет мир.txt').write_bytes(b'from-snapshot\x00\xff\n'*20000);(folder/'empty.bin').write_bytes(b'');(folder/'empty dir').mkdir()
        (folder/'sub dir').mkdir();(folder/'sub dir'/'block.bin').write_bytes(os.urandom(65535));(folder/'sub dir'/'block-plus.bin').write_bytes(os.urandom(65536))
        (folder/'link').symlink_to('Привет мир.txt');(folder/'dangling').symlink_to('missing item')
        (s/'parent').mkdir();(s/'parent'/'child').mkdir();(s/'parent'/'child'/'picked.txt').write_text('picked');(s/'parent'/'not picked.txt').write_text('no')
        (s/'empty top').mkdir();(s/'script.sh').write_text('#!/bin/sh\n');(s/'script.sh').chmod(0o754);os.utime(s/'script.sh',(1700000000,1700000000))
        selection=['Фильмы 🎬 и сериалы','parent/child/picked.txt','empty top','script.sh']
        before=tree_state(s);numbers=estimate(f,selection)
        regular=[p for p in folder.rglob('*') if p.is_file() and not p.is_symlink()]+[s/'parent'/'child'/'picked.txt',s/'script.sh']
        links=['Привет мир.txt','missing item']
        assert numbers=={'bytes':sum(p.stat().st_size for p in regular)+sum(len(x.encode()) for x in links),'files':len(regular),'directories':6,'symlinks':2,'entries':len(regular)+8},numbers
        path,size,_=stream(f,selection)
        assert tree_state(s)==before and not list(f.t.iterdir()),'the stream wrote to a filesystem'
        with zipfile.ZipFile(path) as z:
            assert z.testzip() is None
            names=z.namelist();assert len(names)==numbers['entries'] and 'parent/' in names and 'parent/child/' in names and 'parent/not picked.txt' not in names,names
            for name in ['Фильмы 🎬 и сериалы/empty dir/','empty top/','Фильмы 🎬 и сериалы/empty.bin']:assert name in names,name
            for p in regular:
                name=str(p.relative_to(s));assert hashlib.sha256(z.read(name)).hexdigest()==file_digest(p),name
            for info in z.infolist():
                mode=info.external_attr>>16;head=local_header(path,info)
                assert info.flag_bits&0x800 and head['flags']&0x800,info.filename
                assert 1 not in head['ids'] and 1 not in extra_ids(info.extra),('unneeded ZIP64',info.filename)
                assert 0x5455 in head['ids'] and 0x5455 in extra_ids(info.extra),info.filename
                deferred=stat.S_ISREG(mode) and info.file_size>0
                assert (info.compress_type,head['method'],bool(head['flags']&8))==((8,8,True) if deferred else (0,0,False)),(info.filename,head)
                if not deferred:assert (head['crc'],head['size'],head['csize'])==(info.CRC,info.file_size,info.file_size),(info.filename,head)
            assert stat.S_ISLNK(z.getinfo('Фильмы 🎬 и сериалы/link').external_attr>>16) and z.read('Фильмы 🎬 и сериалы/link').decode()=='Привет мир.txt'
            assert z.read('Фильмы 🎬 и сериалы/dangling')==b'missing item'
            info=z.getinfo('script.sh');assert info.external_attr>>16==os.stat(s/'script.sh').st_mode and info.date_time==time.localtime(1700000000)[:6]
            extra=local_header(path,info)['extra'];assert struct.unpack('<HHBI',extra[:9])==(0x5455,5,1,1700000000),extra
            assert z.getinfo('empty top/').external_attr&0x10
        unzip_test(path)

def many_small_files():
    with Fixture() as f:
        (f.s/'many').mkdir()
        for i in range(2000):(f.s/'many'/f'file {i:04}.txt').write_text('x'*(i%7))
        numbers=estimate(f,['many']);assert numbers['files']==2000 and numbers['entries']==2001,numbers
        path,_,_=stream(f,['many'])
        with zipfile.ZipFile(path) as z:
            assert z.testzip() is None and len(z.namelist())==2001
            for i in range(2000):assert z.read(f'many/file {i:04}.txt')==b'x'*(i%7)
        unzip_test(path)

def sparse(path,size,head,tail):
    with path.open('wb') as h:
        h.truncate(size);h.write(head);h.seek(size-len(tail));h.write(tail)

def one_file_over_4gib():
    with Fixture() as f:
        sparse(f.s/'big.bin',4*GIB+123,b'HEAD',b'TAIL');(f.s/'z after.txt').write_text('after')
        assert estimate(f,['big.bin','z after.txt'])['bytes']==4*GIB+128
        path,size,peak=stream(f,['big.bin','z after.txt']);assert size>4*GIB
        assert peak<120*1024,('helper memory grows with the file',peak)
        with zipfile.ZipFile(path) as z:
            big=z.getinfo('big.bin');assert big.file_size==4*GIB+123 and 1 in local_header(path,big)['ids']
            assert 1 not in local_header(path,z.getinfo('z after.txt'))['ids'],'a small entry needs no ZIP64 sizes'
            with z.open('big.bin') as h:assert digest(h)==file_digest(f.s/'big.bin')
            assert z.read('z after.txt')==b'after'
        unzip_test(path)

def total_over_4gib():
    with Fixture() as f:
        for name in ['a.bin','b.bin']:sparse(f.s/name,2*GIB+4096,name.encode(),b'end')
        (f.s/'c.txt').write_text('offset past 4 GiB')
        path,size,_=stream(f,['a.bin','b.bin','c.txt']);assert size>4*GIB
        with zipfile.ZipFile(path) as z:
            last=z.getinfo('c.txt');assert last.header_offset>0xFFFFFFFF and 1 in extra_ids(last.extra)
            assert 1 not in local_header(path,z.getinfo('a.bin'))['ids']
            assert z.testzip() is None
        unzip_test(path)

def zip64_entry_count():
    with Fixture() as f:
        (f.s/'n').mkdir()
        for i in range(65535):os.close(os.open(f.s/'n'/str(i),os.O_CREAT|os.O_WRONLY,0o644))
        path,_,_=stream(f,['n'])
        data=path.read_bytes();assert data.find(b'PK\x06\x06',len(data)-200)>=0,'no ZIP64 end record'
        with zipfile.ZipFile(path) as z:assert len(z.namelist())==65536 and z.testzip() is None
        unzip_test(path)

def temporary_zip_limit():
    with Fixture() as f:
        with (f.s/'exact.bin').open('wb') as h:h.truncate(LIMIT)
        (f.s/'one').write_bytes(b'1')
        assert estimate(f,['exact.bin'])['bytes']==LIMIT and estimate(f,['exact.bin','one'])['bytes']==LIMIT+1
        p=helper(f.request('archive',['exact.bin','one'],limit=LIMIT))
        assert p.returncode!=0 and TOO_LARGE in p.stderr,(p.returncode,p.stderr)
        assert not list(f.t.iterdir()) and not p.stdout,'refusal came after something was created'
        # Cleanup of the job that created nothing succeeds.
        p=helper(f.request('archive-cleanup',[]));assert p.returncode==0 and b'"removed":true' in p.stdout,p.stderr
        p=helper(f.request('archive',['exact.bin'],limit=LIMIT));assert p.returncode==0,p.stderr
        assert (f.t/('.zfsm-archive-'+f.a['id'])/'archive.zip').exists()
        helper(f.request('archive-cleanup',[]))
        # A manifest queued by an older version has no limit field.
        p=helper(f.request('archive',['exact.bin','one']));assert p.returncode==0,p.stderr
        # Direct streaming has no limit.
        stream(f,['exact.bin','one'])

def refusals():
    for kind in ['fifo','escape','windows']:
        with Fixture() as f:
            (f.s/'bad').mkdir();(f.s/'bad'/'ok.txt').write_text('ok')
            if kind=='fifo':os.mkfifo(f.s/'bad'/'x')
            elif kind=='escape':(f.s/'bad'/'x').symlink_to('/etc')
            else:(f.s/'bad'/'a:b').write_text('colon')
            expected=helper(f.request('archive',['bad']));assert expected.returncode!=0
            for op in ['archive-estimate','archive-stream']:
                p=helper(f.request(op,['bad']),20)
                assert p.returncode!=0 and p.stdout==b'' and p.stderr==expected.stderr,(kind,op,p.stdout[:80],p.stderr,expected.stderr)
    with Fixture() as f:
        for selection in [[],[''],['../x'],['a']*1001]:
            for op in ['archive-estimate','archive-stream']:
                p=helper(f.request(op,selection),20);assert p.returncode!=0 and p.stdout==b'',(op,selection[:2])
        f.t.rename(f.d/'moved');f.s.rename(f.d/'old-snapshot');f.s.mkdir();(f.s/'n').write_text('n')
        p=helper(f.request('archive-stream',['n']),20);assert p.returncode!=0 and b'identity' in p.stderr and p.stdout==b'',p.stderr

def changed_during_stream():
    def mutate_current(s):
        with (s/'a.bin').open('r+b') as h:h.truncate(1<<20)
    def grow_current(s):
        with (s/'a.bin').open('ab') as h:h.write(b'more')
    def replace_next(s):
        (s/'b.txt').unlink();(s/'b.txt').write_text('replaced!')
    def relink(s):
        (s/'c-link').unlink();(s/'c-link').symlink_to('b.txt')
    for name,mutate in [('shortened',mutate_current),('grown',grow_current),('replaced',replace_next),('relinked',relink)]:
        with Fixture() as f:
            (f.s/'a.bin').write_bytes(os.urandom(8<<20));(f.s/'b.txt').write_text('original');(f.s/'c-link').symlink_to('a.bin')
            p=spawn(f.request('archive-stream',['a.bin','b.txt','c-link']));size=ready_line(p);got=len(p.stdout.read(65536))
            # The helper is now blocked on the full pipe, in the middle of a.bin.
            time.sleep(.3);held=[os.readlink(x) for x in pathlib.Path(f'/proc/{p.pid}/fd').iterdir()]
            assert str(f.s) in held,('snapshot root is not held open',held)
            mutate(f.s)
            out,err=p.communicate(timeout=30);got+=len(out)
            assert p.returncode!=0 and got<size,(name,p.returncode,got,size,err)
            assert json.loads(err)['error'],err

def closed_pipe():
    for restore in [True,False]:
        with Fixture() as f:
            with (f.s/'a.bin').open('wb') as h:h.truncate(GIB)
            # False: SIGPIPE stays ignored, as PHP passes it to its children.
            p=spawn(f.request('archive-stream',['a.bin']),restore_signals=restore);ready_line(p);p.stdout.read(65536)
            p.stdout.close();started=time.monotonic();p.wait(timeout=10)
            assert time.monotonic()-started<5 and p.returncode!=0 and p.stderr.read()==b'',(restore,p.returncode)
            assert not pathlib.Path(f'/proc/{p.pid}').exists()

def times_outside_the_formats():
    # name: (mtime, DOS year); the UT field holds signed 32-bit seconds only.
    times={'before 1901':(-(1<<31)-10,1980),'1969':(-31536000,1980),'last UT second':((1<<31)-1,2038),'after 2038':(1<<31,2038),
        'after 2106':((1<<32)+100,2106),'after 2107':(4500000000,2107),'far future':(1<<40,2107)}
    with Fixture() as f:
        for name,(mtime,_) in times.items():
            (f.s/name).write_text(name);os.utime(f.s/name,(mtime,mtime));assert os.stat(f.s/name).st_mtime==mtime,name
        (f.s/'folder').mkdir();os.utime(f.s/'folder',(1<<40,1<<40))
        path,_,_=stream(f,[*times,'folder'])
        with zipfile.ZipFile(path) as z:
            assert z.testzip() is None
            for name,(mtime,year) in times.items():
                info=z.getinfo(name);head=local_header(path,info)
                assert info.date_time[0]==year,(name,info.date_time)
                if -(1<<31)<=mtime<(1<<31):
                    assert struct.unpack('<HHBi',head['extra'][:9])==(0x5455,5,1,mtime),(name,head['extra'])
                else:assert 0x5455 not in head['ids'] and 0x5455 not in extra_ids(info.extra),name
        unzip_test(path)

def bytes_flow_while_reading_is_slow():
    # Small entries must not wait in the 1 MiB buffer: PHP treats a long silence as a stuck helper.
    slow="require $ARGV[0]; no warnings 'redefine'; my $real=\\&archive_content; my $n=0; *archive_content=sub { sleep 2 if $n++; return $real->(@_) }; @ARGV=(); main();"
    with Fixture() as f:
        for name in 'abcd':(f.s/name).write_text(name)
        p=subprocess.Popen(['perl','-e',slow,str(HELPER)],stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,bufsize=0)
        p.stdin.write(f.request('archive-stream',list('abcd')));p.stdin.close();p.stdin=None
        size=ready_line(p);started=time.monotonic();first=p.stdout.read(1);waited=time.monotonic()-started
        out,err=p.communicate(timeout=60)
        assert p.returncode==0 and len(first+out)==size,(p.returncode,err)
        assert waited<4.5,('first bytes came only after',waited)

if __name__=='__main__':
    os.chmod('/test',0o755)
    cases={'ZIP layout, names, links, parents, exact length and no writes':layout,
     '2000 small files':many_small_files,
     'sparse file over 4 GiB, bounded memory':one_file_over_4gib,
     'total over 4 GiB needs ZIP64 offsets only':total_over_4gib,
     '65535 files need the ZIP64 end record':zip64_entry_count,
     'temporary ZIP limit: 512 MiB passes, one byte more is refused before any write':temporary_zip_limit,
     'special, escaping, unsafe and foreign-root requests are refused before the first byte':refusals,
     'a change during the stream gives fewer bytes than declared':changed_during_stream,
     'a closed pipe ends the helper quickly and quietly':closed_pipe,
     'times outside the ZIP fields keep the announced length':times_outside_the_formats,
     'bytes flow while the next entry is slow to read':bytes_flow_while_reading_is_slow}
    for name,fn in cases.items():
        if len(sys.argv)<2 or any(word in name for word in sys.argv[1:]):test(name,fn)
    failed=sum(r['status']=='FAIL' for r in RESULTS)
    print(json.dumps({'unzip':bool(shutil.which('unzip')),'results':RESULTS,'failed':failed}));raise SystemExit(bool(failed))
