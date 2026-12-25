#!/usr/bin/env python3
"""zfsmStreamDownload against fake helpers: silence, stderr, slow readers and a replaced snapshot."""
import json, os, pathlib, shutil, signal, subprocess, sys, tempfile, time
RUNNER='/stand/tests/native-linux/stream-download.php'
RESULTS=[]
TIMED_OUT='Reading the snapshot timed out'
REPLACED='Snapshot was replaced; reopen it before accessing files'
HELPER='use strict;use warnings;my $in=do{local $/;<STDIN>};my($file)=$in=~/"pid":"([^"]+)"/;$file=~s{\\\\/}{/}g;open(my $p,">",$file) or die;print $p $$;close $p;$|=1;\n'
def ready(size):return 'print "{\\"ready\\":true,\\"size\\":%d}\\n";'%size
STUCK='$SIG{TERM}="IGNORE";sleep 60;'
REFUSE='print STDERR "{\\"error\\":\\"Special files cannot be archived: bad/x\\"}\\n";exit 1;'
NOISE='print STDERR "E"x1048576,"\\n";'

def download(body,op='archive-stream',guid='111',delay=0):
    d=pathlib.Path(tempfile.mkdtemp(prefix='zfsm-stream-',dir='/tmp'))
    try:
        (d/'helper.pl').write_text(HELPER+body)
        (d/'zfs').write_text('#!/bin/sh\necho "$*" >>"'+str(d/'zfs.log')+'"\necho '+guid+'\n');(d/'zfs').chmod(0o755)
        request={'op':op,'snapshot':'tank/data@base','snapshot_guid':'111','pid':str(d/'pid')}
        p=subprocess.Popen(['php',RUNNER,str(d/'report.json'),str(d/'helper.pl'),json.dumps(request)],stdout=subprocess.PIPE,stderr=subprocess.PIPE,env=os.environ|{'PATH':str(d)+':'+os.environ['PATH']},start_new_session=True)
        try:
            time.sleep(delay) # A browser that does not read yet.
            out,err=p.communicate(timeout=20)
        except subprocess.TimeoutExpired:
            raise AssertionError('the download did not end')
        finally:
            if p.poll() is None:os.killpg(p.pid,signal.SIGKILL);p.communicate()
        assert p.returncode==0 and (d/'report.json').exists(),(p.returncode,out[-300:],err[-600:])
        report=json.loads((d/'report.json').read_text())
        assert report['helper']>0 and not report['alive'],('helper left behind',report)
        report['zfs']=(d/'zfs.log').read_text().splitlines() if (d/'zfs.log').exists() else []
        return out,report
    finally:shutil.rmtree(d)

def refused(body,message,**options):
    out,r=download(body,**options)
    # Nothing was sent, so the endpoint can still answer with a JSON error.
    assert out==b'' and r['message']==message,(out[:80],r)
    return r
def timed_out(body):
    r=refused(body,TIMED_OUT);assert 1.5<r['seconds']<8,r
def completed(body,expected,**options):
    out,r=download(body,**options)
    assert out==expected and r['message'] is None and r['state']=='completed',(len(out),out[:80],r)
    return r

def test(name,fn):
    try:
        fn();RESULTS.append({'name':name,'status':'PASS'});print('PASS '+name,flush=True)
    except Exception as e:
        RESULTS.append({'name':name,'status':'FAIL','error':repr(e)[:600]});print('FAIL '+name+': '+repr(e)[:600],flush=True)

def stuck_mid_data():
    out,r=download(ready(100)+'print "A"x10;'+STUCK)
    assert out==b'A'*10 and r['message'] is None and r['state']=='failed' and r['seconds']<8,(out,r)
def replaced():
    for op in ['archive-stream','download']:
        r=refused(ready(3)+'print "ZIP";',REPLACED,op=op,guid='222')
        assert r['zfs']==['get -H -p -o value guid tank/data@base'],r
def prepared_zip():
    # The temporary ZIP is read from the dataset; its snapshot may be gone by now.
    r=completed(ready(3)+'print "ZIP";',b'ZIP',op='archive-download',guid='222');assert r['zfs']==[],r

if __name__=='__main__':
    cases={
     'silent helper that ignores TERM':lambda:timed_out(STUCK),
     'partial ready line':lambda:timed_out('print "{\\"ready\\":tr";'+STUCK),
     'stuck after ready':lambda:timed_out(ready(10)+STUCK),
     'stdout closed, helper alive':lambda:timed_out('close STDOUT;'+STUCK),
     'stuck mid data':stuck_mid_data,
     'end without ready line':lambda:refused(REFUSE,'Special files cannot be archived: bad/x'),
     'large stderr before a refusal':lambda:refused(NOISE+REFUSE,'Special files cannot be archived: bad/x'),
     'large stderr before ready':lambda:completed(NOISE+ready(3)+'print "ZIP";',b'ZIP'),
     'large stderr between data':lambda:completed(ready(10)+'print "A"x5;'+NOISE+'print "A"x5;',b'A'*10),
     'transfer longer than the idle limit':lambda:completed(ready(5)+'for(1..5){print "x";sleep 1;}',b'x'*5),
     'slow browser is not helper silence':lambda:completed(ready(8<<20)+'print "B"x(8<<20);',b'B'*(8<<20),delay=4),
     'snapshot replaced before the headers':replaced,
     'prepared ZIP needs no snapshot':prepared_zip}
    for name,fn in cases.items():
        if len(sys.argv)<2 or any(word in name for word in sys.argv[1:]):test(name,fn)
    failed=sum(r['status']=='FAIL' for r in RESULTS)
    print(json.dumps({'results':RESULTS,'failed':failed}));raise SystemExit(bool(failed))
