import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir,writeFile} from 'node:fs/promises';
import {startIntegration} from './server.mjs';
const require=createRequire(import.meta.url),{chromium}=require('playwright');
const output=process.env.ZFSM_OUTPUT||'evidence/actions-vertical-2026-10-20/gui';await mkdir(output,{recursive:true});
const stand=await startIntegration(),model=stand.readModel(),directory=model.directory_fixtures.paths.convert,dataset=model.directory_fixtures.owner;
const original={datasets:structuredClone(model.datasets),snapshots:structuredClone(model.snapshots),settings:stand.php.readFileAsText('/boot/config/plugins/zfs.master.ui/zfs.master.ui.cfg'),cron:stand.php.readFileAsText('/etc/cron.d/root')},results=[],errors=[];
const browser=await chromium.launch({executablePath:process.env.ZFSM_CHROME,headless:true}),page=await browser.newPage({viewport:{width:1280,height:1000}});page.setDefaultTimeout(6000);page.on('pageerror',e=>errors.push(e.message));
try{
 await page.goto(stand.url);await page.getByRole('button',{name:'Refresh',exact:true}).click();await page.locator('[data-node="'+dataset+'"]').waitFor();
 for(const width of [1280,390])for(const theme of ['Black','Gray','White','Azure'])for(const layout of ['Workspace'])for(const [kind,target]of [['dataset',dataset],['directory',directory]]){
  await page.setViewportSize({width,height:1000});await page.getByRole('combobox',{name:'Theme',exact:true}).selectOption({label:theme});await page.getByRole('navigation',{name:'Plugin sections'}).getByRole('button',{name:'Datasets',exact:true}).click();await page.locator('[data-node="'+target+'"]').click();await page.getByRole('navigation',{name:'Workspace tabs'}).getByRole('button',{name:'Actions',exact:true}).click();
  const actions=page.locator('.zfsm-action-label-button'),geometry=await actions.evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return {label:n.getAttribute('aria-label'),left:r.left,right:r.right,top:r.top,bottom:r.bottom,height:r.height,width:r.width,help:n.getAttribute('aria-description'),icon:n.querySelector('svg')?.getAttribute('aria-hidden'),danger:n.classList.contains('zfsm-danger'),disabled:n.disabled};}));assert.ok(geometry.length>=3);
  // The action panel is a responsive grid: one column when narrow, several when there is room,
  // never overlapping and never sideways-scrolling; each row keeps equal button widths.
  const columns=[...new Set(geometry.map(b=>Math.round(b.left)))].sort((a,b)=>a-b);
  if(width<=640)assert.equal(columns.length,1,'A narrow panel stacks actions in one column: '+columns.length);
  else assert.ok(columns.length>=2,'A wide panel lays actions out in a grid: '+columns.length);
  for(let i=0;i<geometry.length;i++){const b=geometry[i];assert.ok(b.height>=40);assert.ok(b.left>=0&&b.right<=width+1);assert.ok(b.help);assert.equal(b.icon,'true');
   for(let j=i+1;j<geometry.length;j++){const other=geometry[j];assert.ok(!(b.left<other.right-1&&other.left<b.right-1&&b.top<other.bottom-1&&other.top<b.bottom-1),'Actions must not overlap: '+b.label+' / '+other.label);}}
  for(const column of columns){const row=geometry.filter(b=>Math.round(b.left)===column);assert.ok(row.every(b=>Math.abs(b.width-row[0].width)<=1),'Consistent button widths in one column');assert.ok(row.every(b=>Math.abs(b.right-row[0].right)<=1),'Consistent right edge in one column');}
  assert.equal(geometry.at(-1).danger,true);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);results.push({width,theme,layout,kind,status:'PASS',buttons:geometry});
  if(theme==='Black'||(theme==='White'&&layout==='Compact'))await page.screenshot({path:output+'/'+kind+'-'+theme.toLowerCase()+'-'+layout.toLowerCase()+'-'+width+'.png'});
 }
 await page.setViewportSize({width:1280,height:1000});await page.locator('[data-node="'+directory+'"]').click();await page.getByRole('button',{name:'Delete directory',exact:true}).click();const form=page.getByRole('form',{name:'Delete directory',exact:true});await form.waitFor();assert.equal(await form.locator('button[type=submit]').isDisabled(),true);assert.equal(await form.locator('[name=acknowledge]').isChecked(),false);assert.match(await form.textContent(),new RegExp(directory.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
 const after=stand.readModel();assert.deepEqual(after.datasets,original.datasets);assert.deepEqual(after.snapshots,original.snapshots);assert.equal(stand.php.readFileAsText('/boot/config/plugins/zfs.master.ui/zfs.master.ui.cfg'),original.settings);assert.equal(stand.php.readFileAsText('/etc/cron.d/root'),original.cron);assert.deepEqual(errors,[]);assert.equal(stand.calls.some(c=>['convertdirectory','deletedirectory','destroydataset','snapshotdataset'].includes(new URLSearchParams(c.body).get('cmd'))),false);results.push({name:'Confirmation and API payloads unchanged; no mutation submitted',status:'PASS'});
}catch(e){results.push({status:'FAIL',error:e.stack});process.exitCode=1;await page.screenshot({path:output+'/failure.png'});}finally{await writeFile(output+'/results.json',JSON.stringify({results,errors,boundary:'Actual frontend and PHP API; ZFS process boundary simulated. No destructive requests submitted.'},null,2)+'\n');console.log(JSON.stringify({cases:results.length,failures:results.filter(r=>r.status==='FAIL')},null,2));await browser.close();await stand.close();}
