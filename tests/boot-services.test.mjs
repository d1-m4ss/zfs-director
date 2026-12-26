import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {runtime} from './php-runtime.mjs';
import {startIntegration} from './integration/server.mjs';
test('paused services are reported and notified once; early schedules wait for the array',async()=>{
 const php=await runtime();try{php.writeFile('/app/boot-services.php',await readFile('tests/boot-services.php'));const r=await php.run({scriptPath:'/app/boot-services.php'});assert.match(r.errors,/^((refused|x)\n)*$/,r.text);assert.equal(r.exitCode,0,r.text);assert.doesNotMatch(r.text,/FAIL/);}finally{php.exit();}
});
test('the Jobs answer carries the services object',async()=>{
 const stand=await startIntegration({protection:true});try{
  const post=async cmd=>(await fetch(stand.url+'/plugins/zfs.master.ui/backend/ZFSMAdmin.php',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({csrf_token:'integration-token',cmd,...(cmd==='conversionjobs'?{listed:'0'}:{})})})).json();
  const answer=await post('conversionjobs');assert.deepEqual(answer.services,{paused:false,state:'running',code:null,reason:null,since:null,schedules:0});assert.deepEqual(stand.errors,[]);
  const running=await post('resumeservices');assert.deepEqual(running.failed,[]);assert.equal(running.services.state,'running');
  // A pause without a receipt is maintenance: refused, and the marker stays.
  const stop='/var/tmp/zfs.master.ui/jobs/stop';stand.php.writeFile(stop,'maintenance');
  const refused=await post('resumeservices');assert.match(refused.failed.services,/no unfinished start/);assert.equal(refused.services.state,'maintenance');assert.ok(stand.php.fileExists(stop));
 }finally{await stand.close();}
});
