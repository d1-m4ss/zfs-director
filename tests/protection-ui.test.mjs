import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {protectionUXFixture} from './fixtures/protection-ux.mjs';
const wait=async()=>{for(let n=0;n<25;n++)await Promise.resolve();};
async function mount(visible=true,override,options={}){
 const dom=new JSDOM('<main></main>',{url:'http://local/',runScripts:'outside-only'}),w=dom.window,root=w.document.querySelector('main');w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
 w.eval(readFileSync('src/frontend/ZFSMProtection.js','utf8'));
 const errors=[];w.addEventListener('error',e=>{errors.push(e.error?.message||e.message);e.preventDefault();});const calls=[],detection={installed:visible,enabled:visible,compatible:visible,visible,state:visible?'healthy':'missing',issues:[],sanoid:{version:'2.3.0',path:'/usr/sbin/sanoid'},syncoid:{version:'2.3.0',path:'/usr/sbin/syncoid'}};
 const data={detection,datasets:[{name:'cache/a',guid:'123'},{name:'cache/external',guid:'456'}],policies:[{id:'abc',name:'Data',dataset:'cache/a',owner:'managed',enabled:true,recursive:false,hourly:24,daily:7,autosnap:true,autoprune:false,schedule:'* * * * *'},{id:'external-def',dataset:'cache/external',owner:'external',enabled:true,effective:{hourly:'3'}}],templates:{production:{hourly:'24'}},replications:[],jobs:[],scheduler:{owner:'Director cron',external:[],issues:[]},credentials:[],issues:[]};
 const request=async fields=>{calls.push(fields);if(override){const response=await override(fields,{data,detection});if(response!==undefined)return response;}if(fields.cmd==='protectiondetect')return detection;if(fields.cmd==='protectiondata')return data;if(fields.cmd.endsWith('preview'))return {preview_id:'a'.repeat(32),token:'signed',review:{type:'policy',value:fields.data,scope:['cache/a'],config:'[cache/a]\nhourly=24',protected_snapshots:['cache/a@manual'],warnings:['Foreign snapshots protected.']}};return {succeeded:{abc:'Saved'},failed:{}};};
 const availability=[],app=w.zfsmCreateProtection({root,request,getDatasets:()=>['cache/a','cache/external'],onAvailability:value=>availability.push(value),...options});const stop=app.stop;app.stop=()=>{stop();assert.deepEqual(errors,[],'Unhandled browser errors');};return {dom,w,root,app,calls,data,detection,availability};
}
function selectedPanel(row){row.click();return row.closest('.zfsm-protection-main').querySelector('[data-protection-inspector]')||row.ownerDocument.querySelector('dialog');}
function click(root,text){if(root.matches?.('tr[data-definition-id]'))root=selectedPanel(root);const b=[...root.querySelectorAll('button')].find(b=>b.textContent===text);assert.ok(b,text);b.click();return b;}
test('missing integration shows settings while all four working sections stay hidden',async()=>{
 const t=await mount(false);try{await t.app.render('overview');assert.match(t.root.textContent,/Sanoid \/ Syncoid Integration/);assert.equal(t.root.querySelector('[data-protection-screen=policies]'),null);assert.equal([...t.root.querySelectorAll('button')].some(b=>b.textContent==='New policy'),false);}finally{t.app.stop();t.w.close();}
});
test('refused Sanoid files show the reason and a command instead of only Not detected',async()=>{
 const t=await mount(false);Object.assign(t.detection,{installed:true,state:'unhealthy',sanoid:null,syncoid:null,issues:['Untrusted Sanoid paths: /usr is writable by group or others (mode 0777).'],trust:{files:{sanoid:{status:'untrusted',path:'/usr/local/sbin/sanoid'},syncoid:{status:'missing',path:null}},problems:[{path:'/usr',reason:'is writable by group or others (mode 0777)'}],command:'chmod go-w /usr',manual:false}});
 try{await t.app.render('settings');const text=t.root.textContent;assert.match(text,/sanoid: Found at \/usr\/local\/sbin\/sanoid · not trusted/);assert.match(text,/syncoid: Not found/);assert.match(text,/cannot be turned on until/);assert.doesNotMatch(text,/Turn on “Allow/);
  assert.equal(t.root.querySelector('.zfsm-protection-trust pre').textContent,'chmod go-w /usr');assert.match(text,/\/boot\/config\/go/);assert.doesNotMatch(text,/does not fix every item/);
  assert.match(text,/First update the Sanoid plugin on the Plugins page \(for unRAID6-Sanoid, version 2\.3\.0a or newer/);assert.doesNotMatch(text,/restores its permissions/);
  Object.assign(t.detection.trust,{command:null,manual:true});await t.app.render('settings');assert.equal(t.root.querySelector('.zfsm-protection-trust pre'),null);assert.match(t.root.textContent,/correct their owner, type or permissions yourself/);
  t.detection.trust=null;await t.app.render('settings');assert.equal(t.root.querySelector('.zfsm-protection-trust'),null);assert.match(t.root.textContent,/sanoid: Unknown · Not detected/);}finally{t.app.stop();t.w.close();}
});
test('rejected manifest permissions are shown with the exact path and repair command',async()=>{
 const t=await mount(false);Object.assign(t.detection,{sanoid:null,syncoid:null,trust:null,compatible:false,visible:false,enabled:false,issues:['Supported external Unraid Sanoid plugin is not installed or its manifest is not trusted.','Sanoid plugin manifest requires repair: /boot/config/plugins is writable by group or others (mode 0777). Run chmod 755 /boot/config/plugins.']});
 try{await t.app.render('settings');const text=t.root.textContent;assert.match(text,/Not installed/);assert.match(text,/State: missing/);assert.match(text,/sanoid: Unknown · Not detected/);assert.match(text,/\/boot\/config\/plugins is writable by group or others \(mode 0777\)/);assert.match(text,/Run chmod 755 \/boot\/config\/plugins\./);}finally{t.app.stop();t.w.close();}
});
test('all five sections use real endpoint data and external policies have no mutation controls',async()=>{
 const t=await mount();try{await t.app.render('policies');for(const s of ['overview','policies','replication','jobs','settings'])assert.ok(t.root.querySelector('[data-protection-screen='+s+']'));const row=t.root.querySelector('[data-policy-id=external-def]');assert.match(row.textContent,/External/);assert.equal(row.querySelector('[data-edit-policy]'),null);click(t.root,'New policy');await wait();assert.ok(t.root.querySelector('dialog[open]'));assert.equal(t.root.querySelector('[name=autoprune]').checked,false);for(const tier of ['frequently','hourly','daily','weekly','monthly','yearly'])assert.ok(t.root.querySelector('[name='+tier+']'));}finally{t.app.stop();t.w.close();}
});
test('policy save requires backend review and editing invalidates the signed review',async()=>{
 const t=await mount();try{await t.app.render('policies');click(t.root,'New policy');const dlg=t.root.querySelector('dialog');dlg.querySelector('[name=dataset]').value='cache/a';click(dlg,'Review & create policy');await wait();assert.equal(t.calls.at(-1).cmd,'protectionpolicypreview');assert.match(dlg.textContent,/cache\/a@manual/);const save=click(dlg,'Create policy');await wait();assert.ok(t.calls.some(c=>c.cmd==='protectionpolicysave'&&c.token==='signed'));}finally{t.app.stop();t.w.close();}
});
test('replication wizard requires source target and remote identity before review',async()=>{
 const t=await mount();try{await t.app.render('replication');click(t.root,'New replication');const dlg=t.root.querySelector('dialog');click(dlg,'Next');await wait();assert.match(dlg.textContent,/source.*destination/i);dlg.querySelector('[name=source]').value='cache/a';click(dlg,'Next');click(dlg,'Next');assert.match(dlg.textContent,/Choose a parent dataset and a valid replica name/);dlg.querySelector('[name=target]').value='backup/a';dlg.querySelector('[name=mode]').value='remote';click(dlg,'Next');assert.match(dlg.textContent,/Enter the remote host and choose an SSH key/);dlg.querySelector('[name=mode]').value='local';click(dlg,'Next');await wait();assert.ok(dlg.querySelector('[name=schedule]'));click(dlg,'Review & create replication');await wait();assert.equal(t.calls.at(-1).cmd,'protectionreplicationpreview');assert.match(dlg.textContent,/Review/);assert.ok([...dlg.querySelectorAll('button')].find(b=>b.textContent==='Create replication'));}finally{t.app.stop();t.w.close();}
});
test('exit code zero is never rendered as verified when backend says blocked',async()=>{
 const t=await mount();t.data.jobs.push({id:'job-1',type:'replication',source:'cache/a',target:'backup/a',state:'failed',verified_outcome:'blocked',verification:{exit_code:0,reason:'Expected checkpoint not delivered.'},stage:'finished'});
 try{await t.app.render('jobs');assert.match(t.root.textContent,/Blocked/);assert.match(t.root.textContent,/Expected checkpoint not delivered/);assert.match(t.root.textContent,/Exit.*0/);assert.equal(t.root.querySelector('[data-outcome=completed]'),null);}finally{t.app.stop();t.w.close();}
});
test('editing reviewed policy invalidates save and Escape closes dialog',async()=>{
 const t=await mount();try{await t.app.render('policies');click(t.root,'New policy');const dlg=t.root.querySelector('dialog');dlg.querySelector('[name=dataset]').value='cache/a';click(dlg,'Review & create policy');await wait();assert.ok([...dlg.querySelectorAll('button')].find(b=>b.textContent==='Create policy'));const name=dlg.querySelector('[name=name]');name.value='Changed';name.dispatchEvent(new t.w.Event('input',{bubbles:true}));assert.equal([...dlg.querySelectorAll('button')].some(b=>b.textContent==='Create policy'),false);dlg.dispatchEvent(new t.w.Event('cancel',{cancelable:true}));assert.equal(t.root.querySelector('dialog'),null);assert.equal(t.calls.some(c=>c.cmd==='protectionpolicysave'),false);}finally{t.app.stop();t.w.close();}
});

test('replication lag renders null or missing as Unknown while retaining measured zero',async()=>{
 const t=await mount();t.data.replications=[null,undefined,0].map((lag,n)=>({id:'lag'+n,name:'Lag'+n,source:'cache/a',target:'backup/a',mode:'local',schedule:'* * * * *',owner:'managed',last_job:{verified_outcome:'up_to_date',verification:{lag_seconds:lag}}}));
 try{await t.app.render('replication');const rows=[...t.root.querySelectorAll('tbody tr')];assert.match(rows[0].cells[2].textContent,/Lag: Unknown/);assert.match(rows[1].cells[2].textContent,/Lag: Unknown/);assert.match(rows[2].cells[2].textContent,/Lag: 0 s/);assert.doesNotMatch(t.root.textContent,/null s|undefined s/);}finally{t.app.stop();t.w.close();}
});

const external=(changes={})=>({id:'external-row',source_id:'source-123',file:'/boot/config/plugins/user.scripts/scripts/Nightly/script',source_kind:'user_script',source_sha256:'b'.repeat(64),schedule_state:'disabled',schedule:'0 3 * * *',datasets:['cache/a'],review:true,description:'Custom backup',transfer_supported:true,transfer_reason:'Saved and runtime schedules disabled; no matching process.',ownership_state:'external',...changes});
const transferPreview=fields=>({preview_id:'c'.repeat(32),token:'transfer-signed',review:{type:'external_transfer',value:{...fields.data,enabled:false,autoprune:false},source:external(),scope:['cache/a'],guids:{'cache/a':'123456'},external_diff:'Create disabled Managed definition; original script retained.',warnings:['Unmigrated script actions remain disabled.']}});
function change(t,control,value,event='input'){control.value=value;control.dispatchEvent(new t.w.Event(event,{bubbles:true}));}
function toggle(t,control,checked){control.checked=checked;control.dispatchEvent(new t.w.Event('input',{bubbles:true}));control.dispatchEvent(new t.w.Event('change',{bubbles:true}));}
test('core policy scenario exposes creation deletion and active state without Advanced',async()=>{
 const t=await mount();try{await t.app.render('policies');click(t.root,'New policy');const dlg=t.root.querySelector('dialog');for(const key of ['autosnap','autoprune','enabled'])assert.equal(dlg.querySelector('[name='+key+']').closest('details'),null,key+' is a core choice');assert.ok(dlg.querySelector('[data-policy-cleanup]'));change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');toggle(t,dlg.querySelector('[name=autoprune]'),true);click(dlg,'Review & create policy');await wait();const p=t.calls.findLast(c=>c.cmd==='protectionpolicypreview').data;assert.equal(p.autoprune,'1');assert.equal(p.autosnap,'1');assert.match(dlg.querySelector('[data-review-policy-summary]').textContent,/delete.*24 hours.*7 days/i);assert.equal(t.calls.some(c=>c.cmd==='protectionpolicysave'),false);click(dlg,'Create policy');await wait();assert.equal(t.calls.filter(c=>c.cmd==='protectionpolicysave').length,1);
 }finally{t.app.stop();t.w.close();}
});
test('period checkboxes turn schedules off and restore a chosen retention without magic zero',async()=>{
 const t=await mount();try{await t.app.render('policies');click(t.root,'New policy');const dlg=t.root.querySelector('dialog'),hourly=dlg.querySelector('[name=hourly_enabled]');assert.ok(hourly);assert.equal(hourly.checked,true);change(t,dlg.querySelector('[name=hourly]'),'12');toggle(t,hourly,false);assert.equal(dlg.querySelector('[name=hourly]').disabled,true);assert.equal(dlg.querySelector('[name=hourly_minute]').disabled,true);toggle(t,hourly,true);assert.equal(dlg.querySelector('[name=hourly]').value,'12');change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');click(dlg,'Review & create policy');await wait();const p=t.calls.findLast(c=>c.cmd==='protectionpolicypreview').data;assert.equal(p.hourly,'12');assert.equal(Object.hasOwn(p,'hourly_enabled'),false);
 }finally{t.app.stop();t.w.close();}
});
test('off then on preserves inherited retention with automatic deletion enabled',async()=>{
 const t=await mount();t.data.templates.prod={daily:14,daily_hour:4,daily_min:15};Object.assign(t.data.policies[0],{daily:null,use_template:'prod',autoprune:true,schedule:'7,37 1-23/2 * * 1-5'});try{await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),'Edit');const d=t.root.querySelector('dialog');assert.equal(d.querySelector('[name=daily_enabled]').checked,true);toggle(t,d.querySelector('[name=daily_enabled]'),false);toggle(t,d.querySelector('[name=daily_enabled]'),true);assert.equal(d.querySelector('[name=daily]').value,'');click(d,'Review changes');await wait();const p=t.calls.findLast(c=>c.cmd==='protectionpolicypreview').data;assert.equal(p.daily,'');assert.equal(p.autoprune,'1');assert.equal(p.schedule,'7,37 1-23/2 * * 1-5');assert.equal(p.daily_hour,'');assert.equal(p.daily_min,'');assert.match(d.querySelector('[data-review-policy-summary]').textContent,/14 days/);
 }finally{t.app.stop();t.w.close();}
});
test('disabling a period clearly reports zero retention before automatic deletion review',async()=>{
 const t=await mount();Object.assign(t.data.policies[0],{hourly:24,daily:14,weekly:0,monthly:0,yearly:0,frequently:0,autoprune:true});try{await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),'Edit');const d=t.root.querySelector('dialog');toggle(t,d.querySelector('[name=daily_enabled]'),false);assert.match(d.querySelector('[data-policy-summary]').textContent,/no retention.*Daily.*eligible for deletion/i);assert.match(d.querySelector('[data-snapshot-period=daily] [data-time-hint]').textContent,/eligible for deletion/);click(d,'Review changes');await wait();assert.match(d.querySelector('[data-review-policy-summary]').textContent,/no retention.*Daily.*eligible for deletion/i);assert.doesNotMatch(d.querySelector('[data-review-policy-summary]').textContent,/after the inherited retention/);
 }finally{t.app.stop();t.w.close();}
});
test('policy review shows core summary once and collapses routine technical details while retaining new warnings',async()=>{
 const routine='Native naming does not establish ownership. Automatic pruning requires verified GUID provenance.',unexpected='External schedule ownership needs further inspection.';
 const t=await mount(true,f=>f.cmd==='protectionpolicypreview'?{preview_id:'a'.repeat(32),token:'signed',review:{type:'policy',value:f.data,scope:['cache/a'],warnings:[routine,unexpected]}}:undefined);try{await t.app.render('policies');click(t.root,'New policy');const d=t.root.querySelector('dialog');change(t,d.querySelector('[name=dataset]'),'cache/a','change');click(d,'Review & create policy');await wait();assert.equal([...d.querySelectorAll('dt')].filter(n=>n.textContent==='Old snapshot deletion').length,0);const warning=[...d.querySelectorAll('p')].find(n=>n.textContent===routine);assert.ok(warning.closest('details'));assert.equal(warning.closest('details').open,false);assert.equal([...d.querySelectorAll('p')].find(n=>n.textContent===unexpected).closest('details'),null);assert.ok(d.querySelector('[data-review-policy-summary]'));
 }finally{t.app.stop();t.w.close();}
});
test('deletion off and creation off have unambiguous independent summaries',async()=>{
 const t=await mount();try{await t.app.render('policies');click(t.root,'New policy');const dlg=t.root.querySelector('dialog');assert.match(dlg.querySelector('[data-policy-summary]').textContent,/snapshots remain until you delete them/i);toggle(t,dlg.querySelector('[name=autosnap]'),false);toggle(t,dlg.querySelector('[name=autoprune]'),true);assert.match(dlg.querySelector('[data-policy-summary]').textContent,/Snapshot creation: Off/);toggle(t,dlg.querySelector('[name=enabled]'),false);assert.match(dlg.querySelector('[data-policy-summary]').textContent,/paused.*no scheduled creation or deletion/i);
 }finally{t.app.stop();t.w.close();}
});
test('snapshot and replication transfers open in their own context without a mixed type chooser',async()=>{
 const t=await mount();t.data.scheduler.external=[external()];try{await t.app.render('policies');click(t.root,'Review transfer');let dlg=t.root.querySelector('dialog');assert.ok(dlg.querySelector('[name=dataset]'));assert.equal(dlg.querySelector('[name=type]'),null);assert.equal(dlg.querySelector('[name=target]'),null);click(dlg,'Close');await t.app.render('replication');click(t.root,'Review transfer');dlg=t.root.querySelector('dialog');assert.ok(dlg.querySelector('[name=source]'));assert.ok(dlg.querySelector('[name=target]'));assert.equal(dlg.querySelector('[name=dataset]'),null);assert.equal(dlg.querySelector('[name=type]'),null);
 }finally{t.app.stop();t.w.close();}
});
test('actual daily creation time is visible with retention and sent as native timing, independently of cron',async()=>{
 const t=await mount();try{await t.app.render('policies');click(t.root,'New policy');const dlg=t.root.querySelector('dialog'),clock=dlg.querySelector('[name=daily_time]');assert.ok(clock,'daily creation clock');assert.equal(clock.closest('details'),null);assert.equal(clock.value,'03:00');assert.equal(dlg.querySelector('[name=daily]').closest('details'),null);
 change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');change(t,clock,'04:25');assert.match(dlg.querySelector('[data-policy-summary]').textContent,/Daily at 04:25/);click(dlg,'Review & create policy');await wait();const payload=t.calls.findLast(c=>c.cmd==='protectionpolicypreview').data;assert.equal(payload.daily_hour,'4');assert.equal(payload.daily_min,'25');assert.equal(payload.schedule,'* * * * *');assert.equal(Object.hasOwn(payload,'daily_time'),false);assert.match(dlg.querySelector('[data-review-policy-summary]').textContent,/Daily at 04:25/);
 }finally{t.app.stop();t.w.close();}
});
test('rename preserves inherited clocks and custom cron while changing a clock can be reset to inheritance',async()=>{
 const t=await mount();t.data.snapshot_defaults={daily_hour:22,daily_min:17,hourly_min:5};Object.assign(t.data.policies[0],{schedule:'7,37 1-23/2 * * 1-5',use_template:'production,late'});t.data.templates.late={daily_hour:2,daily_min:30};
 try{await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),'Edit');const dlg=t.root.querySelector('dialog');assert.equal(dlg.querySelector('[name=daily_time]').value,'02:30');change(t,dlg.querySelector('[name=name]'),'Renamed');click(dlg,'Review changes');await wait();let p=t.calls.findLast(c=>c.cmd==='protectionpolicypreview').data;assert.equal(p.daily_hour,'');assert.equal(p.daily_min,'');assert.equal(p.schedule,'7,37 1-23/2 * * 1-5');click(dlg,'Back to settings');change(t,dlg.querySelector('[name=daily_time]'),'00:00');assert.equal(dlg.querySelector('[name=daily_hour]').value,'0');click(dlg.querySelector('[data-snapshot-period=daily]'),'Use inherited time');assert.equal(dlg.querySelector('[name=daily_time]').value,'02:30');assert.equal(dlg.querySelector('[name=daily_hour]').value,'');
 }finally{t.app.stop();t.w.close();}
});
test('active weekly monthly yearly and frequent periods expose real calendar controls outside Advanced',async()=>{
 const t=await mount();Object.assign(t.data.policies[0],{weekly:4,weekly_wday:2,weekly_hour:4,weekly_min:15,monthly:3,monthly_mday:12,monthly_hour:5,monthly_min:0,yearly:2,yearly_mon:6,yearly_mday:20,yearly_hour:6,yearly_min:30,frequently:8,frequent_period:15});
 try{await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),'Edit');const dlg=t.root.querySelector('dialog');for(const name of ['weekly_day','weekly_time','monthly_day','monthly_time','yearly_month','yearly_day','yearly_time','frequent_interval'])assert.equal(dlg.querySelector('[name='+name+']')?.closest('details'),null,name);assert.equal(dlg.querySelector('[name=weekly_day]').value,'2');change(t,dlg.querySelector('[name=weekly_time]'),'07:20');change(t,dlg.querySelector('[name=yearly_month]'),'9','change');click(dlg,'Review changes');await wait();const p=t.calls.findLast(c=>c.cmd==='protectionpolicypreview').data;assert.equal(p.weekly_hour,'7');assert.equal(p.weekly_min,'20');assert.equal(p.yearly_mon,'9');assert.equal(p.frequent_period,'15');
 }finally{t.app.stop();t.w.close();}
});
test('review displays backend-resolved snapshot times and explains overdue first execution',async()=>{
 const t=await mount(true,fields=>fields.cmd==='protectionpolicypreview'?{preview_id:'e'.repeat(32),token:'signed',review:{type:'policy',value:{...fields.data,daily_hour:'',daily_min:'',hourly:0,daily:7},snapshot_effective:{daily_hour:6,daily_min:45,hourly:0,daily:7},scope:['cache/a']}}:undefined);
 try{await t.app.render('policies');click(t.root,'New policy');const dlg=t.root.querySelector('dialog');change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');click(dlg,'Review & create policy');await wait();assert.match(dlg.querySelector('[data-review-policy-summary]').textContent,/Daily at 06:45/);assert.match(dlg.textContent,/overdue.*next (scheduled )?check/i);assert.equal(t.calls.some(c=>c.cmd==='protectionpolicysave'),false);
 }finally{t.app.stop();t.w.close();}
});
test('enabling another period preserves typing focus and keeps controls in place during editing',async()=>{
 const t=await mount();try{await t.app.render('policies');click(t.root,'New policy');const dlg=t.root.querySelector('dialog'),count=dlg.querySelector('[name=weekly]');count.closest('details').open=true;toggle(t,dlg.querySelector('[name=weekly_enabled]'),true);count.focus();change(t,count,'1');assert.equal(t.w.document.activeElement,count);change(t,count,'12');assert.equal(t.w.document.activeElement,count);dlg.querySelector('[name=name]').focus();await wait();assert.equal(count.closest('details').open,true);assert.equal(count.value,'12');
 }finally{t.app.stop();t.w.close();}
});
test('native calendar select changes survive the browser input-before-change sequence',async()=>{
 const t=await mount();t.data.snapshot_defaults={weekly_wday:1,weekly_hour:23,weekly_min:30,monthly_mday:1,monthly_hour:0,monthly_min:0,yearly_mon:1,yearly_mday:1,yearly_hour:0,yearly_min:0};Object.assign(t.data.policies[0],{weekly:4,monthly:3,yearly:2});
 try{await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),'Edit');const dlg=t.root.querySelector('dialog');for(const [name,value]of [['weekly_day','2'],['monthly_day','12'],['yearly_month','6'],['yearly_day','20']]){const c=dlg.querySelector('[name='+name+']');change(t,c,value,'input');c.dispatchEvent(new t.w.Event('change',{bubbles:true}));assert.equal(c.value,value,name);}click(dlg,'Review changes');await wait();const p=t.calls.findLast(c=>c.cmd==='protectionpolicypreview').data;assert.equal(p.weekly_wday,'2');assert.equal(p.monthly_mday,'12');assert.equal(p.yearly_mon,'6');assert.equal(p.yearly_mday,'20');
 }finally{t.app.stop();t.w.close();}
});
test('partial clock editing does not replace untouched minutes with inherited defaults or permit a save',async()=>{
 const t=await mount();t.data.snapshot_defaults={daily_hour:23,daily_min:59};try{await t.app.render('policies');click(t.root,'New policy');const dlg=t.root.querySelector('dialog'),c=dlg.querySelector('[name=daily_time]');change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');c.focus();change(t,c,'');assert.equal(c.value,'');click(dlg,'Review & create policy');await wait();assert.equal(t.calls.some(c=>c.cmd==='protectionpolicypreview'),false);change(t,c,'01:00');click(dlg,'Review & create policy');await wait();const payload=t.calls.findLast(c=>c.cmd==='protectionpolicypreview').data;assert.equal(payload.daily_hour,'1');assert.equal(payload.daily_min,'0');
 }finally{t.app.stop();t.w.close();}
});
test('external clock summary reports native creation and pruning flags without claiming Director protection',async()=>{
 const t=await mount();t.data.policies[1].effective={autosnap:'no',autoprune:'yes',hourly:'0',daily:'7',daily_hour:'3',daily_min:'0'};try{await t.app.render('policies');click(t.root.querySelector('[data-policy-id=external-def]'),'Inspect');const dlg=t.root.querySelector('dialog');assert.match(dlg.textContent,/External configuration: creation Off; native pruning On/);assert.doesNotMatch(dlg.textContent,/Automatic removal is OFF|subject to backend protection checks/);
 }finally{t.app.stop();t.w.close();}
});
test('installed integration stays discoverable with actionable settings when switched off',async()=>{
 const t=await mount();Object.assign(t.detection,{enabled:false,visible:false,state:'disabled'});try{await t.app.render('overview');assert.equal(t.availability.at(-1),false);assert.ok(t.root.querySelector('[data-protection-screen=settings]'));assert.match(t.root.textContent,/integration is disabled/i);const enable=t.root.querySelector('[name=integration_enabled]');assert.ok(enable);assert.equal(enable.disabled,false);assert.equal(t.calls.some(c=>c.cmd==='protectiondata'),false);}finally{t.app.stop();t.w.close();}
});
test('external inventory groups duplicate rows by canonical source and reveals details on demand',async()=>{
 const t=await mount();t.data.scheduler.external=[external(),external({id:'external-other',datasets:['cache/external']})];try{await t.app.render('overview');const sources=t.root.querySelectorAll('[data-external-source]');assert.equal(sources.length,1);assert.match(sources[0].textContent,/cache\/a.*cache\/external/);assert.match(sources[0].textContent,/Disabled/);const details=sources[0].querySelector('details');assert.ok(details);assert.equal(details.open,false);assert.match(details.textContent,/0 3 \* \* \*/);assert.equal(sources[0].querySelectorAll('button').length,1);}finally{t.app.stop();t.w.close();}
});
test('external policy creation uses explicit definition and a signed review before creating disabled Managed ownership',async()=>{
 const t=await mount(true,fields=>fields.cmd==='protectionexternalpreview'?transferPreview(fields):undefined);t.data.scheduler.external=[external()];try{await t.app.render('overview');click(t.root,'Review transfer');const dlg=t.root.querySelector('dialog');assert.match(dlg.textContent,/Old source status: Disabled/);assert.equal(dlg.querySelector('[name=autoprune]').checked,false);change(t,dlg.querySelector('[name=name]'),'Reviewed snapshots');change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');change(t,dlg.querySelector('[name=schedule]'),'15 * * * *');click(dlg,'Preview ownership transfer');await wait();const call=t.calls.find(c=>c.cmd==='protectionexternalpreview');assert.equal(call.id,'external-row');assert.equal(call.type,'policy');assert.equal(call.data.dataset,'cache/a');assert.equal(call.data.autoprune,'0');assert.equal(call.data.enabled,'0');for(const value of ['123456','cache/a','0 3 * * *','Unmigrated script actions remain disabled','Create disabled Managed definition'])assert.ok(dlg.textContent.includes(value),value);click(dlg,'Create disabled Managed policy');await wait();const save=t.calls.find(c=>c.cmd==='protectionexternaltransfer');assert.deepEqual(JSON.parse(JSON.stringify(save)),{cmd:'protectionexternaltransfer',preview_id:'c'.repeat(32),token:'transfer-signed'});assert.equal(t.root.querySelector('dialog'),null);}finally{t.app.stop();t.w.close();}
});
test('external replication review requires an explicit destination and preserves source-owner blockers',async()=>{
 const t=await mount(true,fields=>fields.cmd==='protectionexternalpreview'?{failed:{external:'Disable this schedule in User Scripts before transfer.'}}:undefined);t.data.scheduler.external=[external({schedule_state:'active',transfer_supported:false,transfer_reason:'Disable this schedule in User Scripts before transfer.'})];try{await t.app.render('replication');click(t.root,'Review transfer');const dlg=t.root.querySelector('dialog');assert.match(dlg.textContent,/Old source status: Active/);assert.match(dlg.textContent,/Disable this schedule in User Scripts/);assert.equal(dlg.querySelector('[name=type]'),null);change(t,dlg.querySelector('[name=source]'),'cache/a','change');click(dlg,'Preview ownership transfer');await wait();assert.equal(t.calls.some(c=>c.cmd==='protectionexternalpreview'),false);assert.match(dlg.textContent,/destination dataset/i);change(t,dlg.querySelector('[name=target]'),'backup/a');click(dlg,'Preview ownership transfer');await wait();const call=t.calls.find(c=>c.cmd==='protectionexternalpreview');assert.equal(call.type,'replication');assert.equal(call.data.target,'backup/a');assert.ok(dlg.querySelector('[role=alert]'));assert.equal(dlg.querySelector('[data-review-save]'),null);assert.equal(t.calls.some(c=>c.cmd==='protectionexternaltransfer'),false);}finally{t.app.stop();t.w.close();}
});
test('editing external review inputs removes save and ignores a late preview',async()=>{
 let release;const t=await mount(true,fields=>fields.cmd==='protectionexternalpreview'?new Promise(resolve=>{release=()=>resolve(transferPreview(fields));}):undefined);t.data.scheduler.external=[external()];try{await t.app.render('overview');click(t.root,'Review transfer');const dlg=t.root.querySelector('dialog');change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');click(dlg,'Preview ownership transfer');await wait();change(t,dlg.querySelector('[name=name]'),'Changed while inspecting');release();await wait();assert.equal(dlg.querySelector('[data-review-save]'),null);click(dlg,'Preview ownership transfer');await wait();release();await wait();assert.ok(dlg.querySelector('[data-review-save]'));change(t,dlg.querySelector('[name=schedule]'),'20 * * * *','change');assert.equal(dlg.querySelector('[data-review-save]'),null);assert.equal(t.calls.some(c=>c.cmd==='protectionexternaltransfer'),false);}finally{t.app.stop();t.w.close();}
});
test('external save errors keep review open and never show a successful ownership change',async()=>{
 const t=await mount(true,fields=>fields.cmd==='protectionexternalpreview'?transferPreview(fields):fields.cmd==='protectionexternaltransfer'?{failed:{external:'Old scheduler is active again; preview expired.'}}:undefined);t.data.scheduler.external=[external()];try{await t.app.render('overview');click(t.root,'Review transfer');const dlg=t.root.querySelector('dialog');change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');click(dlg,'Preview ownership transfer');await wait();click(dlg,'Create disabled Managed policy');await wait();assert.equal(t.root.querySelector('dialog'),dlg);assert.match(dlg.querySelector('[role=alert]').textContent,/active again/);assert.doesNotMatch(dlg.textContent,/successfully|ownership transferred/i);}finally{t.app.stop();t.w.close();}
});
test('policy retention and integration rules keep long detail text collapsed',async()=>{
 const t=await mount();try{await t.app.render('policies');const summary=t.root.querySelector('[data-policy-id=abc] [data-policy-schedule]');assert.ok(summary);assert.match(summary.textContent,/24 hours/);assert.match(summary.textContent,/Auto-delete: Off/);await t.app.render('settings');const rules=[...t.root.querySelectorAll('details')].find(d=>d.querySelector('summary')?.textContent==='Integration rules');assert.ok(rules);assert.equal(rules.open,false);}finally{t.app.stop();t.w.close();}
});
for(const [name,alter]of [['missing signature',p=>delete p.token],['wrong review type',p=>p.review.type='policy'],['enabled result',p=>p.review.value.enabled=true]])test('external transfer refuses '+name,async()=>{
 const t=await mount(true,fields=>{if(fields.cmd==='protectionexternalpreview'){const p=transferPreview(fields);alter(p);return p;}});t.data.scheduler.external=[external()];try{await t.app.render('overview');click(t.root,'Review transfer');const dlg=t.root.querySelector('dialog');change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');click(dlg,'Preview ownership transfer');await wait();assert.ok(dlg.querySelector('[role=alert]'));assert.equal(dlg.querySelector('[data-review-save]'),null);assert.equal(t.calls.some(c=>c.cmd==='protectionexternaltransfer'),false);}finally{t.app.stop();t.w.close();}
});
test('paused Managed definitions show Schedule: paused after an earlier successful job',async()=>{
 const t=await mount();t.data.policies[0].enabled=false;t.data.policies[0].last_job={verified_outcome:'completed'};try{await t.app.render('policies');assert.match(t.root.querySelector('[data-policy-id=abc]').cells[3].textContent,/Schedule: paused/);assert.ok(t.root.querySelector('[data-policy-id=abc] [data-outcome=completed]'));}finally{t.app.stop();t.w.close();}
});
test('stored ownership inspection offers a fresh review of the existing Managed type',async()=>{
 const t=await mount();t.data.scheduler.external=[external({ownership_state:'managed',managed_definition:{type:'replication',id:'managed-replica'}})];try{await t.app.render('overview');click(t.root,'Inspect ownership');let dlg=t.root.querySelector('dialog');assert.match(dlg.textContent,/managed-replica/);click(dlg,'Review transfer');dlg=t.root.querySelector('dialog');assert.equal(dlg.querySelector('[name=type]').value,'replication');assert.ok(dlg.querySelector('[name=target]'));assert.equal(dlg.querySelector('[data-review-save]'),null);}finally{t.app.stop();t.w.close();}
});
test('installed integration stays discoverable when protection data is denied',async()=>{
 const t=await mount(true,fields=>fields.cmd==='protectiondata'?{failed:{configuration:'Protection configuration permission denied.'}}:undefined);try{await t.app.render('overview');assert.equal(t.availability.at(-1),true);assert.match(t.root.querySelector('[role=alert]').textContent,/permission denied/);assert.ok([...t.root.querySelectorAll('button')].find(b=>b.textContent==='Retry detection'));}finally{t.app.stop();t.w.close();}
});
test('successful Disable preserves OFF state and shows deferred cron synchronization warning',async()=>{
 const warning='Managed definition is disabled. Cron synchronization deferred because another owner needs review.';
 const t=await mount(true,(fields,{data})=>{if(fields.cmd==='protectioncontrolpreview')return {preview_id:'d'.repeat(32),token:'control-signed',review:{type:'definition_control',value:{type:'policy',id:'abc',action:'disable'}}};if(fields.cmd==='protectioncontrol'){data.policies[0].enabled=false;return {succeeded:{abc:'Disabled'},failed:{},scheduler_warning:warning};}});
 try{await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),'Disable');await wait();click(t.root.querySelector('dialog'),'Disable');await wait();assert.equal(t.root.querySelector('dialog'),null);const row=t.root.querySelector('[data-policy-id=abc]');assert.match(row.cells[3].textContent,/Schedule: paused/);assert.ok([...selectedPanel(row).querySelectorAll('button')].find(b=>b.textContent==='Enable'));assert.equal(t.root.querySelector('[role=alert]')?.textContent,warning);assert.equal(t.calls.filter(c=>c.cmd==='protectioncontrol').length,1);}finally{t.app.stop();t.w.close();}
});
test('collapsed User Script sources use distinct folder names without revealing script contents',async()=>{
 const description='External schedule/script; inspect original file before transfer.',body='#!/bin/bash\nPRIVATE_SCRIPT_BODY_NOT_FOR_GUI';const t=await mount();t.data.scheduler.external=[external({description,script_body:body}),external({id:'weekly-row',source_id:'source-weekly',file:'/boot/config/plugins/user.scripts/scripts/Weekly backup/script',description,script_body:body})];
 try{await t.app.render('overview');const sources=[...t.root.querySelectorAll('[data-external-source]')];assert.deepEqual(sources.map(s=>s.querySelector('.zfsm-protection-heading>strong').textContent),['Nightly','Weekly backup']);assert.ok(sources.every(s=>!s.querySelector('details').open));assert.doesNotMatch(t.root.textContent,/PRIVATE_SCRIPT_BODY_NOT_FOR_GUI/);click(sources[1],'Review transfer');const dlg=t.root.querySelector('dialog');assert.equal(dlg.querySelector('.zfsm-protection-source h3').textContent,'Weekly backup');assert.doesNotMatch(dlg.textContent,/PRIVATE_SCRIPT_BODY_NOT_FOR_GUI/);}finally{t.app.stop();t.w.close();}
});
const detailValue=(root,label)=>[...root.querySelectorAll('dt')].find(n=>n.textContent===label)?.nextElementSibling?.textContent;
test('recursive transfer review explains descendants and shows their reviewed GUIDs',async()=>{
 const t=await mount(true,fields=>{if(fields.cmd==='protectionexternalpreview'){const p=transferPreview(fields);p.review.value.recursive=true;p.review.scope=['cache/a','cache/a/child'];p.review.guids={'cache/a':'123456','cache/a/child':'234567'};return p;}});t.data.scheduler.external=[external()];try{await t.app.render('overview');click(t.root,'Review transfer');const dlg=t.root.querySelector('dialog');change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');click(dlg,'Preview ownership transfer');await wait();assert.equal(detailValue(dlg,'Scope'),'Dataset and descendants');assert.match(detailValue(dlg,'Effective scope'),/cache\/a\/child/);assert.equal(detailValue(dlg,'Dataset GUID · cache/a/child'),'234567');}finally{t.app.stop();t.w.close();}
});
test('48 External line records render exactly four named sources using canonical IDs or file fallback',async()=>{
 const t=await mount();Object.assign(t.data,protectionUXFixture());try{await t.app.render('overview');const sources=[...t.root.querySelectorAll('[data-external-source]')];assert.equal(sources.length,4);assert.deepEqual(sources.map(s=>s.querySelector('strong').textContent),['snapshot_daily','snapshot_archive','snapshot_status','photos_snapshots']);for(const source of sources){const info=source.querySelector('details');assert.equal(info.open,false);assert.match(detailValue(info,'File'),/\/script$/);assert.equal(detailValue(info,'SHA-256').length,64);assert.equal(info.querySelector('pre'),null);}assert.doesNotMatch(t.root.textContent,/PRIVATE_SCRIPT_BODY_NOT_FOR_GUI/);}finally{t.app.stop();t.w.close();}
});
test('external policy Inspect presents human configuration and separates optional technical JSON',async()=>{
 const t=await mount();Object.assign(t.data,protectionUXFixture());try{await t.app.render('policies');click(t.root.querySelector('[data-policy-id=external-photos]'),'Inspect');const dlg=t.root.querySelector('dialog');assert.equal(detailValue(dlg,'Dataset'),'cache/photos');assert.equal(detailValue(dlg,'Scope'),'Dataset and descendants');assert.equal(detailValue(dlg,'Template'),'production');assert.equal(detailValue(dlg,'Snapshot creation'),'On');assert.equal(detailValue(dlg,'Snapshot pruning'),'Off');assert.equal(detailValue(dlg,'Owner'),'External Sanoid configuration');assert.equal(detailValue(dlg,'Configuration file'),'/etc/sanoid/sanoid.conf');assert.match(detailValue(dlg,'Scheduler checks'),/External scheduler/);assert.equal(detailValue(dlg,'Last run'),'Not tracked by Director');assert.match(dlg.textContent,/7 daily snapshots/);for(const pre of dlg.querySelectorAll('pre'))assert.ok(pre.closest('details')&&!pre.closest('details').open);assert.doesNotMatch(dlg.textContent,/Enabled · not yet verified|Inherited/);}finally{t.app.stop();t.w.close();}
});
test('unmatched configuration is collapsed and excluded from overview without guessing from names',async()=>{
 const t=await mount();Object.assign(t.data,protectionUXFixture());t.data.policies.push({...t.data.policies[1],id:'real-placeholder-name',dataset:'zpoolname/real',dataset_present:true});try{await t.app.render('policies');const missing=[...t.root.querySelectorAll('details')].find(n=>n.querySelector('summary')?.textContent==='Configuration entries without matching datasets (1)');assert.ok(missing);assert.equal(missing.open,false);assert.ok(missing.querySelector('[data-policy-id=external-old]'));assert.match(missing.textContent,/examples or outdated/);assert.match(missing.textContent,/file is unchanged/);assert.equal(t.root.querySelector('[data-policy-id=real-placeholder-name]').closest('details'),null);await t.app.render('overview');const card=[...t.root.querySelectorAll('.zfsm-protection-card')].find(n=>n.querySelector('h3')?.textContent==='Snapshot policies');assert.equal(card.querySelector('strong').textContent,'3');assert.doesNotMatch(t.root.textContent,/zpoolname\/parent2/);}finally{t.app.stop();t.w.close();}
});
test('legacy policy dataset matching uses available inventory and External state reports configuration only',async()=>{
 const t=await mount();Object.assign(t.data,protectionUXFixture());for(const p of t.data.policies)delete p.dataset_present;try{await t.app.render('policies');const missing=t.root.querySelector('[data-policy-id=external-old]').closest('details');assert.ok(missing);const external=t.root.querySelector('[data-policy-id=external-photos]');assert.equal(external.cells[2].textContent,'Not tracked by Director');assert.match(external.cells[3].textContent,/Configured in Sanoid.*External: not tracked by Director/);assert.doesNotMatch(external.textContent,/Unknown|not yet verified|Inherited/);assert.match(t.root.querySelector('[data-policy-id=managed-a]').cells[2].textContent,/No runs yet/);const retention=external.cells[1];assert.match(retention.firstElementChild.textContent,/7 days/);assert.doesNotMatch(retention.firstElementChild.firstElementChild.textContent,/hourly: 0/);}finally{t.app.stop();t.w.close();}
});
test('integration permission explains its effect and uses separate named diagnostic actions',async()=>{
 const t=await mount();try{await t.app.render('settings');const checkbox=t.root.querySelector('[name=integration_enabled]');assert.equal(checkbox.getAttribute('aria-label'),'Allow ZFS Director to manage Sanoid / Syncoid');assert.match(t.root.textContent,/does not start jobs or change existing schedules/);const recheck=[...t.root.querySelectorAll('button')].find(b=>b.textContent==='Recheck Sanoid / Syncoid'),validate=[...t.root.querySelectorAll('button')].find(b=>b.textContent==='Validate Sanoid configuration');assert.ok(recheck);assert.ok(validate);assert.notEqual(recheck.parentElement,checkbox.parentElement);assert.equal(recheck.parentElement,validate.parentElement);}finally{t.app.stop();t.w.close();}
});
test('ordinary overview explains schedule ownership while scheduler mechanism stays in technical details',async()=>{
 const t=await mount();t.data.scheduler.mechanism='Unraid update_cron; worker executes queued jobs';try{await t.app.render('overview');const engines=[...t.root.querySelectorAll('.zfsm-protection-card')].find(n=>n.querySelector('h3')?.textContent==='Engines & schedule ownership');assert.ok([...engines.querySelectorAll('p')].some(n=>n.textContent==='Director manages its saved schedules. External schedules keep their own owner.'));const mechanism=[...engines.querySelectorAll('details')].find(n=>n.textContent.includes('Unraid update_cron'));assert.ok(mechanism);assert.equal(mechanism.open,false);const metrics=t.root.querySelector('.zfsm-protection-cards');assert.equal(metrics.children.length,3);assert.equal(metrics.firstElementChild.querySelector('strong').textContent,'2');assert.ok([...t.root.querySelectorAll('h3')].some(n=>n.textContent==='Configured snapshot policies'));Object.assign(t.detection,{enabled:false,visible:false,state:'disabled'});await t.app.render('settings');assert.doesNotMatch(t.root.textContent,/Enable integration/);assert.match(t.root.textContent,/Allow ZFS Director to manage Sanoid \/ Syncoid/);}finally{t.app.stop();t.w.close();}
});
test('missing Managed policy stays visible and blocks run or enable while unmatched External config stays collapsed',async()=>{
 const t=await mount();Object.assign(t.data,protectionUXFixture());t.data.policies[0].dataset_present=false;try{await t.app.render('policies');let managed=t.root.querySelector('[data-policy-id=managed-a]');assert.equal(managed.closest('details'),null);assert.match(managed.textContent,/Dataset missing — execution blocked/);assert.equal([...selectedPanel(managed).querySelectorAll('button')].find(b=>b.textContent==='Enable').disabled,true);assert.ok(t.root.querySelector('[data-policy-id=external-old]').closest('details'));const importMissing=[...selectedPanel(t.root.querySelector('[data-policy-id=external-old]')).querySelectorAll('button')].find(b=>b.textContent==='Review ownership transfer');assert.equal(importMissing.disabled,true);t.data.policies[0].enabled=true;await t.app.render('policies');managed=t.root.querySelector('[data-policy-id=managed-a]');assert.equal([...selectedPanel(managed).querySelectorAll('button')].find(b=>b.textContent==='Run now').disabled,true);assert.equal([...selectedPanel(managed).querySelectorAll('button')].find(b=>b.textContent==='Disable').disabled,false);click(managed,'Inspect');assert.match(t.root.querySelector('dialog').textContent,/No matching dataset/);await t.app.render('overview');assert.match(t.root.textContent,/cache\/a.*Dataset missing — execution blocked/);}finally{t.app.stop();t.w.close();}
});

test('embedded Clean UI has one heading, four columns and actions only in the selected inspector',async()=>{
 const t=await mount(true,undefined,{embeddedNavigation:true,getLayout:()=> 'tree'});try{await t.app.render('policies');assert.equal(t.root.querySelector('[aria-label="Data Protection sections"]'),null);assert.equal(t.root.querySelector('h2').textContent,'Snapshot Policies');assert.equal(t.root.querySelectorAll('.zfsm-protection-metrics>section').length,3);const row=t.root.querySelector('[data-policy-id=abc]');assert.equal(row.cells.length,4);assert.equal(row.querySelector('button'),null);assert.equal(row.tabIndex,0);row.click();const inspector=t.root.querySelector('[data-protection-inspector]');assert.ok(inspector);assert.match(inspector.textContent,/cache\/a/);assert.ok([...inspector.querySelectorAll('button')].find(b=>b.textContent==='Disable'));const search=t.root.querySelector('[name=policy_search]');change(t,search,'cache/external');assert.equal(t.root.querySelector('[data-protection-inspector] [data-edit-policy=abc]'),null);}finally{t.app.stop();t.w.close();}
});
test('Compact selection opens accessible details and hides metrics and permanent inspector',async()=>{
 const t=await mount(true,undefined,{embeddedNavigation:true,getLayout:()=> 'table'});try{await t.app.render('policies');assert.equal(t.root.querySelector('.zfsm-protection-metrics'),null);assert.equal(t.root.querySelector('[data-protection-inspector]'),null);const row=t.root.querySelector('[data-policy-id=external-def]');row.dispatchEvent(new t.w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));const dlg=t.root.querySelector('dialog[open]');assert.ok(dlg);assert.match(dlg.textContent,/External Sanoid configuration/);assert.equal(dlg.querySelector('[data-edit-policy]'),null);}finally{t.app.stop();t.w.close();}
});
test('external sources are behind one collapsed disclosure and policy advanced preserves native fields',async()=>{
 const t=await mount();t.data.scheduler.external=[external()];try{await t.app.render('policies');const source=t.root.querySelector('[data-external-source]');assert.ok(source.closest('details'));assert.equal(source.closest('details').open,false);click(t.root,'New policy');const dlg=t.root.querySelector('dialog'),advanced=[...dlg.querySelectorAll('details')].find(d=>d.querySelector('summary')?.textContent==='Advanced');assert.ok(advanced);assert.equal(advanced.open,false);for(const name of ['use_template','process_children_only','exclusions','schedule','schedule_mode'])assert.ok(advanced.querySelector('[name='+name+']'));for(const name of ['name','dataset','hourly','daily'])assert.equal(dlg.querySelector('[name='+name+']').closest('details'),null);}finally{t.app.stop();t.w.close();}
});
test('four-stage wizard discards late and failed reviews after going back or editing',async()=>{
 let release;const t=await mount(true,fields=>fields.cmd==='protectionreplicationpreview'?new Promise(resolve=>{release=()=>resolve({preview_id:'a'.repeat(32),token:'signed',review:{type:'replication',value:fields.data}});}):undefined);try{await t.app.render('replication');click(t.root,'New replication');const dlg=t.root.querySelector('dialog');assert.deepEqual([...dlg.querySelectorAll('[data-wizard-stage]')].map(n=>n.textContent),['Source','Destination','Schedule','Review']);assert.equal(dlg.querySelector('[name=target]'),null);change(t,dlg.querySelector('[name=source]'),'cache/a','change');click(dlg,'Next');change(t,dlg.querySelector('[name=target]'),'backup/a');click(dlg,'Next');assert.ok(dlg.querySelector('[name=schedule]'));click(dlg,'Review & create replication');await wait();click(dlg,'Back');release();await wait();assert.equal(dlg.querySelector('[data-review-save]'),null);assert.equal(dlg.querySelector('[name=target]').value,'backup/a');click(dlg,'Next');click(dlg,'Review & create replication');await wait();release();await wait();assert.ok(dlg.querySelector('[data-review-save]'));click(dlg,'Back');assert.equal(dlg.querySelector('[data-review-save]'),null);assert.equal(t.calls.some(c=>c.cmd==='protectionreplicationsave'),false);}finally{t.app.stop();t.w.close();}
});
test('untrusted or incompatible detection never exposes working integration',async()=>{
 const t=await mount();Object.assign(t.detection,{visible:true,compatible:false});try{await t.app.render('policies');assert.equal(t.availability.at(-1),false);assert.equal(t.calls.some(c=>c.cmd==='protectiondata'),false);assert.equal(t.root.querySelector('[data-protection-screen=policies]'),null);assert.ok(t.root.querySelector('[name=integration_enabled]').disabled);}finally{t.app.stop();t.w.close();}
});
test('Workspace inspector keeps configuration details collapsed while preserving full human inspection',async()=>{
 const t=await mount();try{await t.app.render('policies');const body=t.root.querySelector('.zfsm-protection-inspector-body');assert.ok(body.querySelectorAll(':scope > dl > dt').length<=6);const configuration=[...body.querySelectorAll(':scope > details')].find(d=>d.querySelector('summary')?.textContent==='Configuration & ownership');assert.ok(configuration);assert.equal(configuration.open,false);assert.match(configuration.textContent,/Snapshot creation|Configuration file/);click(body,'Inspect');assert.equal(detailValue(t.root.querySelector('dialog'),'Dataset'),'cache/a');}finally{t.app.stop();t.w.close();}
});
test('resizing Workspace to mobile opens row actions in a modal',async()=>{
 const t=await mount();let narrow=false;t.w.matchMedia=()=>({matches:narrow});try{await t.app.render('policies');assert.ok(t.root.querySelector('[data-protection-inspector]'));narrow=true;t.root.querySelector('[data-policy-id=abc]').click();assert.ok(t.root.querySelector('dialog[open]'));assert.ok([...t.root.querySelector('dialog').querySelectorAll('button')].find(b=>b.textContent==='Disable'));}finally{t.app.stop();t.w.close();}
});
test('replication connection and signed save errors leave no reusable commit',async()=>{
 let failPreview=true;const t=await mount(true,fields=>{if(fields.cmd==='protectionreplicationpreview'){if(failPreview)throw Error('Connection lost during inspection');return {preview_id:'a'.repeat(32),token:'signed',review:{type:'replication',value:fields.data}};}if(fields.cmd==='protectionreplicationsave')return {failed:{review:'Receiver changed; preview again'}};});try{await t.app.render('replication');click(t.root,'New replication');const dlg=t.root.querySelector('dialog');change(t,dlg.querySelector('[name=source]'),'cache/a','change');click(dlg,'Next');change(t,dlg.querySelector('[name=target]'),'backup/a');click(dlg,'Next');click(dlg,'Review & create replication');await wait();assert.match(dlg.textContent,/Connection lost/);assert.equal(dlg.querySelector('[data-review-save]'),null);failPreview=false;click(dlg,'Review & create replication');await wait();click(dlg,'Create replication');await wait();assert.match(dlg.textContent,/Receiver changed/);assert.equal(dlg.querySelector('[data-review-save]'),null);assert.equal(t.calls.filter(c=>c.cmd==='protectionreplicationsave').length,1);}finally{t.app.stop();t.w.close();}
});
test('narrow embedded plugin width opens modal actions even on a wide desktop',async()=>{
 const t=await mount();t.w.matchMedia=()=>({matches:false});t.root.getBoundingClientRect=()=>({width:700});try{await t.app.render('policies');t.root.querySelector('[data-policy-id=abc]').click();assert.ok(t.root.querySelector('dialog[open]'));}finally{t.app.stop();t.w.close();}
});
test('editing replication submits only the existing native form contract while preserving Advanced values across steps',async()=>{
 const t=await mount();t.data.replications=[{id:'d'.repeat(16),name:'Archive',source:'cache/a',target:'backup/a',owner:'managed',mode:'local',schedule:'10 2 * * *',enabled:false,recursive:true,resume:false,no_sync_snap:true,use_hold:true,bookmark:true,exclusions:['cache/a/skip'],compression:'none',bandwidth:'5m',source_guid:'123',target_guid:'456',last_job:{verified_outcome:'completed'}}];try{await t.app.render('replication');click(t.root.querySelector('[data-replication-id]'),'Edit');const dlg=t.root.querySelector('dialog');click(dlg,'Next');click(dlg,'Next');assert.equal(dlg.querySelector('[name=resume]').checked,false);click(dlg,'Back');click(dlg,'Next');click(dlg,'Review changes');await wait();const payload=t.calls.find(c=>c.cmd==='protectionreplicationpreview').data;assert.equal(payload.id,'d'.repeat(16));assert.equal(payload.enabled,'0');assert.equal(payload.resume,'0');assert.equal(payload.bookmark,'1');assert.equal(payload.bandwidth,'5m');assert.equal(payload.exclusions[0],'cache/a/skip');for(const metadata of ['owner','last_job','source_guid','target_guid'])assert.equal(Object.hasOwn(payload,metadata),false,metadata);}finally{t.app.stop();t.w.close();}
});
test('successful wizard inspection keeps keyboard focus inside its Review stage',async()=>{
 const t=await mount();try{await t.app.render('replication');click(t.root,'New replication');const dlg=t.root.querySelector('dialog');change(t,dlg.querySelector('[name=source]'),'cache/a','change');click(dlg,'Next');change(t,dlg.querySelector('[name=target]'),'backup/a');click(dlg,'Next');click(dlg,'Review & create replication');await wait();assert.equal(dlg.contains(t.w.document.activeElement),true);assert.equal(t.w.document.activeElement.textContent,'Create replication');}finally{t.app.stop();t.w.close();}
});
for(const operation of ['run','cancel'])test('late protection '+operation+' completion cannot navigate after leaving its review',async()=>{
 let release;const navigations=[];const t=await mount(true,fields=>fields.cmd==='protection'+operation?new Promise(resolve=>{release=()=>resolve({succeeded:{job:'Accepted'},failed:{}});}):undefined,{onNavigate:screen=>navigations.push(screen)});try{if(operation==='run'){await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),'Run now');await wait();click(t.root.querySelector('dialog'),'Run reviewed job');}else{t.data.jobs=[{id:'job-running',type:'policy',state:'running',source:'cache/a',verified_outcome:'running'}];await t.app.render('jobs');click(t.root,'View run');click(t.root.querySelector('dialog'),'Cancel run');}await wait();assert.ok(release);t.app.leave();release();await wait();assert.deepEqual(navigations,[]);}finally{t.app.stop();t.w.close();}
});
for(const operation of ['run','cancel'])test('successful protection '+operation+' reaches Jobs from its active review',async()=>{
 const navigations=[];const t=await mount(true,undefined,{onNavigate:screen=>navigations.push(screen)});try{if(operation==='run'){await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),'Run now');await wait();click(t.root.querySelector('dialog'),'Run reviewed job');}else{t.data.jobs=[{id:'job-running',type:'policy',state:'running',source:'cache/a',verified_outcome:'running'}];await t.app.render('jobs');click(t.root,'View run');click(t.root.querySelector('dialog'),'Cancel run');}await wait();if(operation==='run'){assert.deepEqual(navigations,[]);const dlg=t.root.querySelector('dialog');assert.ok(dlg,'the run stays in its window');click(dlg,'Open in Jobs');await wait();assert.deepEqual(navigations,['jobs']);assert.equal(t.root.querySelector('dialog'),null);}else{assert.deepEqual(navigations,['jobs']);assert.equal(t.root.querySelector('dialog'),null);}}finally{t.app.stop();t.w.close();}
});
test('late definition control cannot close a newer editor or refresh its screen',async()=>{
 let release;const t=await mount(true,fields=>fields.cmd==='protectioncontrol'?new Promise(resolve=>{release=()=>resolve({succeeded:{abc:'Disabled'},failed:{}});}):undefined);try{await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),'Disable');await wait();click(t.root.querySelector('dialog'),'Disable');await wait();t.app.leave();await t.app.render('policies');click(t.root,'New policy');const newer=t.root.querySelector('dialog'),before=t.calls.length;release();await wait();assert.equal(t.root.querySelector('dialog'),newer);assert.equal(newer.open,true);assert.equal(t.calls.length,before);}finally{t.app.stop();t.w.close();}
});
test('replication Last verified requires receiver verification, independently of exit or finish time',async()=>{
 const t=await mount();t.data.replications=[{id:'blocked',name:'Undelivered',source:'cache/a',target:'backup/a',owner:'managed',enabled:true,schedule:'0 * * * *',last_job:{finished_at:'2026-10-19T08:00:00Z',verified_outcome:'blocked',verification:{verified:false,exit_code:0}}},{id:'verified',name:'Delivered',source:'cache/a',target:'backup/b',owner:'managed',enabled:true,schedule:'0 * * * *',last_job:{finished_at:'2026-10-19T09:00:00Z',verified_outcome:'up_to_date',verification:{verified:true,exit_code:0}}}];try{await t.app.render('replication');const failed=t.root.querySelector('[data-replication-id=blocked]'),verified=t.root.querySelector('[data-replication-id=verified]');assert.equal(failed.cells[2].querySelector('strong').textContent,'Unknown');assert.equal(verified.cells[2].querySelector('strong').textContent,'2026-10-19T09:00:00Z');click(failed,'Inspect');assert.equal(detailValue(t.root.querySelector('dialog'),'Last verified'),'Unknown');}finally{t.app.stop();t.w.close();}
});


test('new policy suggests explicit counts and experts can choose inheritance without enabling removal',async()=>{
 const t=await mount();try{await t.app.render('policies');click(t.root,'New policy');const dlg=t.root.querySelector('dialog');
 assert.equal(dlg.querySelector('[name=schedule_mode]')?.value,'automatic');assert.equal(dlg.querySelector('[name=schedule_mode]').closest('details')?.open,false);
 assert.equal(dlg.querySelector('[name=schedule]').closest('details').open,false);
 assert.equal(dlg.querySelector('[name=hourly]').value,'24');assert.equal(dlg.querySelector('[name=daily]').value,'7');for(const tier of ['frequently','weekly','monthly','yearly'])assert.equal(dlg.querySelector('[name='+tier+']').value,'0');
 assert.equal(dlg.querySelector('[name=autoprune]').checked,false);const hourly=dlg.querySelector('[name=hourly]');change(t,hourly,'0');assert.match(hourly.parentNode.querySelector('small').textContent,/off/i);change(t,hourly,'');assert.match(hourly.parentNode.querySelector('small').textContent,/unknown/i);click(dlg,'Use defaults for all periods');
 change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');click(dlg,'Review & create policy');await wait();
 let payload=t.calls.findLast(c=>c.cmd==='protectionpolicypreview').data;
 for(const tier of ['frequently','hourly','daily','weekly','monthly','yearly'])assert.equal(payload[tier],'');
 assert.equal(payload.autoprune,'0');assert.equal(payload.schedule,'* * * * *');assert.equal(Object.hasOwn(payload,'schedule_mode'),false);
 click(dlg,'Use 24 hourly + 7 daily');assert.equal(dlg.querySelector('[data-review-save]'),null);
 click(dlg,'Review & create policy');await wait();payload=t.calls.findLast(c=>c.cmd==='protectionpolicypreview').data;
 assert.equal(payload.hourly,'24');assert.equal(payload.daily,'7');assert.equal(payload.weekly,'0');assert.equal(payload.monthly,'0');assert.equal(payload.yearly,'0');assert.equal(payload.frequently,'0');assert.equal(payload.autoprune,'0');
 assert.match(dlg.querySelector('[data-policy-summary]').textContent,/Hourly at :00.*Daily at 03:00.*24 hours.*7 days/);
 assert.match(dlg.querySelector('[data-policy-summary]').textContent,/deletion: Off/i);
 }finally{t.app.stop();t.w.close();}
});

test('editing inherited counts and a multi-template custom cron leaves saved values intact',async()=>{
 const t=await mount();Object.assign(t.data.policies[0],{use_template:'production,archive',hourly:null,daily:0,weekly:4,monthly:null,yearly:null,frequently:null,schedule:'7,37 1-23/2 * * 1-5'});
 try{await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),'Edit');const dlg=t.root.querySelector('dialog');
 assert.equal(dlg.querySelector('[name=schedule_mode]')?.value,'custom');assert.equal(dlg.querySelector('[name=use_template]').value,'production,archive');
 change(t,dlg.querySelector('[name=name]'),'Edited name');click(dlg,'Review changes');await wait();const payload=t.calls.findLast(c=>c.cmd==='protectionpolicypreview').data;
 assert.equal(payload.schedule,'7,37 1-23/2 * * 1-5');assert.equal(payload.use_template,'production,archive');assert.equal(payload.hourly,'');assert.equal(payload.daily,'0');assert.equal(payload.weekly,'4');assert.equal(payload.autoprune,'0');
 change(t,dlg.querySelector('[name=schedule_mode]'),'daily','change');assert.equal(dlg.querySelector('[data-review-save]'),null);change(t,dlg.querySelector('[name=schedule_time]'),'03:45');click(dlg,'Review changes');await wait();assert.equal(t.calls.findLast(c=>c.cmd==='protectionpolicypreview').data.schedule,'45 3 * * *');
 change(t,dlg.querySelector('[name=schedule_mode]'),'weekly','change');change(t,dlg.querySelector('[name=schedule_day]'),'2','change');change(t,dlg.querySelector('[name=schedule_time]'),'04:15');click(dlg,'Review changes');await wait();assert.equal(t.calls.findLast(c=>c.cmd==='protectionpolicypreview').data.schedule,'15 4 * * 2');
 }finally{t.app.stop();t.w.close();}
});

for(const [schedule,mode]of [['* * * * *','automatic'],['0 * * * *','hourly'],['05 03 * * *','daily'],['30 2 * * 7','weekly'],['0 0 1 * 1','custom']])test('schedule '+schedule+' is displayed without silently rewriting it',async()=>{
 const t=await mount();t.data.policies[0].schedule=schedule;try{await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),'Edit');const dlg=t.root.querySelector('dialog');assert.equal(dlg.querySelector('[name=schedule_mode]')?.value,mode);click(dlg,'Review changes');await wait();assert.equal(t.calls.findLast(c=>c.cmd==='protectionpolicypreview').data.schedule,schedule);}finally{t.app.stop();t.w.close();}
});

test('replication and ownership transfer use the same plain schedule choices',async()=>{
 const t=await mount();t.data.scheduler.external=[external()];try{await t.app.render('replication');click(t.root,'New replication');let dlg=t.root.querySelector('dialog');change(t,dlg.querySelector('[name=source]'),'cache/a','change');click(dlg,'Next');change(t,dlg.querySelector('[name=target]'),'backup/a');click(dlg,'Next');
 assert.equal(dlg.querySelector('[name=schedule_mode]')?.value,'hourly');assert.equal(dlg.querySelector('[name=schedule_mode]').closest('details'),null);assert.equal(dlg.querySelector('.zfsm-protection-schedule .zfsm-notice'),null);change(t,dlg.querySelector('[name=schedule_mode]'),'daily','change');change(t,dlg.querySelector('[name=schedule_time]'),'02:10');click(dlg,'Review & create replication');await wait();assert.equal(t.calls.findLast(c=>c.cmd==='protectionreplicationpreview').data.schedule,'10 2 * * *');
 click(dlg,'Close');click(t.root,'Review transfer');dlg=t.root.querySelector('dialog');assert.equal(dlg.querySelector('[name=schedule_mode]')?.value,'daily');change(t,dlg.querySelector('[name=source]'),'cache/a','change');change(t,dlg.querySelector('[name=target]'),'backup/a');change(t,dlg.querySelector('[name=schedule_mode]'),'hourly','change');click(dlg,'Preview ownership transfer');await wait();assert.equal(t.calls.findLast(c=>c.cmd==='protectionexternalpreview').data.schedule,'0 * * * *');assert.equal(t.calls.findLast(c=>c.cmd==='protectionexternalpreview').type,'replication');
 }finally{t.app.stop();t.w.close();}
});

test('backend snapshot review keeps native evidence collapsed and exposes its due count before save',async()=>{
 const t=await mount(true,fields=>fields.cmd==='protectionpolicypreview'?{preview_id:'e'.repeat(32),token:'signed',review:{type:'policy',value:{...fields.data,hourly:8,daily:null,autoprune:false},scope:['cache/a'],native_plan:{would_create:['cache/a@autosnap_due_hourly'],retention:{candidates:[{name:'cache/a@old',guid:'123'}],protected:[]}}}}:undefined);
 try{await t.app.render('policies');click(t.root,'New policy');const dlg=t.root.querySelector('dialog');change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');click(dlg,'Review & create policy');await wait();
 const exact=[...dlg.querySelectorAll('pre')].find(p=>p.textContent.includes('cache/a@autosnap_due_hourly'));assert.ok(exact?.closest('details'));assert.equal(exact.closest('details').open,false);assert.ok(dlg.querySelector('[data-review-save]'));assert.match(dlg.querySelector('[data-review-policy-summary]').textContent,/Hourly at :00.*8 hours/);assert.equal(detailValue(dlg,'Scheduler checks'),'Every minute (server/system timezone)');assert.match(dlg.textContent,/1 snapshot due now/);
 }finally{t.app.stop();t.w.close();}
});

test('policy creation has an explicit review step and a focused Create policy action before any save',async()=>{
 const t=await mount();try{await t.app.render('policies');click(t.root,'New policy');const dlg=t.root.querySelector('dialog');
 change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');click(dlg,'Review & create policy');await wait();
 const create=[...dlg.querySelectorAll('button')].find(b=>b.textContent==='Create policy');assert.ok(create);assert.equal(t.w.document.activeElement,create);
 assert.equal(dlg.querySelector('[name=dataset]').closest('.zfsm-protection-fields').hidden,true);assert.match(dlg.textContent,/Review before creating/);
 assert.equal(t.calls.some(c=>c.cmd==='protectionpolicysave'),false);click(dlg,'Create policy');await wait();
 assert.deepEqual(JSON.parse(JSON.stringify(t.calls.find(c=>c.cmd==='protectionpolicysave'))),{cmd:'protectionpolicysave',preview_id:'a'.repeat(32),token:'signed'});assert.equal(t.root.querySelector('dialog'),null);
 }finally{t.app.stop();t.w.close();}
});

test('Back to settings discards the signed review and requires a fresh one before policy creation',async()=>{
 let issued=0;const t=await mount(true,f=>f.cmd==='protectionpolicypreview'?{preview_id:String(++issued).repeat(32),token:'review-'+issued,review:{type:'policy',value:f.data,scope:['cache/a']}}:undefined);
 try{await t.app.render('policies');click(t.root,'New policy');const dlg=t.root.querySelector('dialog');change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');click(dlg,'Review & create policy');await wait();
 click(dlg,'Back to settings');assert.equal(dlg.querySelector('[name=dataset]').closest('.zfsm-protection-fields').hidden,false);assert.equal(dlg.querySelector('[data-review-save]'),null);
 change(t,dlg.querySelector('[name=hourly]'),'12');click(dlg,'Review & create policy');await wait();click(dlg,'Create policy');await wait();
 const saves=t.calls.filter(c=>c.cmd==='protectionpolicysave');assert.equal(saves.length,1);assert.equal(saves[0].token,'review-2');assert.equal(t.calls.filter(c=>c.cmd==='protectionpolicypreview').at(-1).data.hourly,'12');
 }finally{t.app.stop();t.w.close();}
});

test('policy save refusal restores editable values and a new review instead of stranding the user',async()=>{
 const t=await mount(true,f=>f.cmd==='protectionpolicysave'?{failed:{request:'Dataset identity changed'},succeeded:{}}:undefined);
 try{await t.app.render('policies');click(t.root,'New policy');const dlg=t.root.querySelector('dialog');change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');click(dlg,'Review & create policy');await wait();click(dlg,'Create policy');await wait();
 assert.equal(dlg.querySelector('[name=dataset]').value,'cache/a');assert.equal(dlg.querySelector('[name=dataset]').closest('.zfsm-protection-fields').hidden,false);assert.equal(dlg.querySelector('[data-review-save]'),null);assert.match(dlg.querySelector('[role=alert]').textContent,/identity changed/);assert.ok([...dlg.querySelectorAll('button')].some(b=>b.textContent==='Review & create policy'&&!b.hidden));
 }finally{t.app.stop();t.w.close();}
});

test('policy review requires a dataset and editing uses an explicit Save changes confirmation',async()=>{
 const t=await mount();try{await t.app.render('policies');click(t.root,'New policy');let dlg=t.root.querySelector('dialog');click(dlg,'Review & create policy');await wait();assert.equal(t.calls.some(c=>c.cmd==='protectionpolicypreview'),false);assert.match(dlg.querySelector('[role=alert]').textContent,/Choose.*dataset/i);click(dlg,'Close');
 click(t.root.querySelector('[data-policy-id=abc]'),'Edit');dlg=t.root.querySelector('dialog');click(dlg,'Review changes');await wait();assert.ok([...dlg.querySelectorAll('button')].some(b=>b.textContent==='Save changes'));assert.equal(t.calls.some(c=>c.cmd==='protectionpolicysave'),false);
 }finally{t.app.stop();t.w.close();}
});

test('replication review presents a focused Create replication action and saves only the signed definition',async()=>{
 const t=await mount(true,f=>f.cmd==='protectionreplicationpreview'?{preview_id:'c'.repeat(32),token:'replication-signed',review:{type:'replication',value:f.data,capabilities:{resume:true}}}:undefined);
 try{await t.app.render('replication');click(t.root,'New replication');const dlg=t.root.querySelector('dialog');dlg.querySelector('[name=source]').value='cache/a';click(dlg,'Next');dlg.querySelector('[name=target]').value='backup/a';click(dlg,'Next');click(dlg,'Review & create replication');await wait();
 const create=[...dlg.querySelectorAll('button')].find(b=>b.textContent==='Create replication');assert.ok(create);assert.equal(t.w.document.activeElement,create);assert.equal(t.calls.some(c=>c.cmd==='protectionreplicationsave'||c.cmd==='protectionrun'),false);
 click(dlg,'Create replication');await wait();assert.deepEqual(JSON.parse(JSON.stringify(t.calls.find(c=>c.cmd==='protectionreplicationsave'))),{cmd:'protectionreplicationsave',preview_id:'c'.repeat(32),token:'replication-signed'});assert.equal(t.calls.some(c=>c.cmd==='protectionrun'),false);assert.equal(t.root.querySelector('dialog'),null);
 }finally{t.app.stop();t.w.close();}
});

test('editing replication exposes Save changes and Back discards the previous commit action',async()=>{
 const t=await mount();t.data.replications=[{id:'edit-replication',name:'Stored backup',source:'cache/a',target:'backup/a',mode:'local',owner:'managed',enabled:false,schedule:'7,37 1-23/2 * * 1-5'}];
 try{await t.app.render('replication');click(t.root.querySelector('[data-replication-id=edit-replication]'),'Edit');const dlg=t.root.querySelector('dialog');click(dlg,'Next');click(dlg,'Next');click(dlg,'Review changes');await wait();assert.ok([...dlg.querySelectorAll('button')].some(b=>b.textContent==='Save changes'));click(dlg,'Back');assert.equal(dlg.querySelector('[data-review-save]'),null);assert.equal(dlg.querySelector('[name=schedule]').value,'7,37 1-23/2 * * 1-5');assert.equal(t.calls.some(c=>c.cmd==='protectionreplicationsave'),false);
 }finally{t.app.stop();t.w.close();}
});

for(const kind of ['policy','replication'])test(kind+' commit disables navigation until the backend confirms or refuses the save',async()=>{
 let finish;const command=kind==='policy'?'protectionpolicysave':'protectionreplicationsave';const t=await mount(true,f=>f.cmd===command?new Promise(resolve=>{finish=()=>resolve({succeeded:{},failed:{request:'Identity changed'}});}):undefined);
 try{await t.app.render(kind==='policy'?'policies':'replication');click(t.root,kind==='policy'?'New policy':'New replication');const dlg=t.root.querySelector('dialog');if(kind==='policy')change(t,dlg.querySelector('[name=dataset]'),'cache/a','change');else{dlg.querySelector('[name=source]').value='cache/a';click(dlg,'Next');dlg.querySelector('[name=target]').value='backup/a';click(dlg,'Next');}click(dlg,kind==='policy'?'Review & create policy':'Review & create replication');await wait();const save=click(dlg,kind==='policy'?'Create policy':'Create replication');await wait();const back=[...dlg.querySelectorAll('button')].find(b=>b.textContent===(kind==='policy'?'Back to settings':'Back'));assert.equal(back.disabled,true);assert.equal(save.disabled,true);back.click();save.click();assert.equal(t.calls.filter(c=>c.cmd===command).length,1);finish();await wait();assert.equal(back.disabled,false);assert.match(dlg.querySelector('[role=alert]').textContent,/Identity changed/);assert.equal(dlg.querySelector('[data-review-save]'),null);
 }finally{t.app.stop();t.w.close();}
});

test('policy and protection run show completed-with-warnings counts without an error alert',async()=>{
 const t=await mount();const job={id:'warning-job',type:'policy',definition_id:'abc',state:'completed',stage:'finished',verified_outcome:'completed_with_warnings',verification:{exit_code:0,reason:'Deleted 1 snapshot; kept 2 protected snapshots.',snapshots_pruned:['cache/a@old'],retention:{protected:[{name:'cache/a@manual'},{name:'cache/a@held'}]}}};t.data.jobs=[job];t.data.policies[0].last_job=job;
 try{await t.app.render('policies');assert.match(t.root.querySelector('[data-policy-id=abc]').cells[3].textContent,/Completed with warnings/);await t.app.render('jobs');click(t.root,'View run');const dlg=t.root.querySelector('dialog');assert.match(dlg.textContent,/Completed with warnings/);assert.match(dlg.textContent,/Snapshots deleted: 1/);assert.match(dlg.textContent,/Protected snapshots kept: 2/);assert.equal(t.root.querySelector('[role=alert]'),null);assert.ok(dlg.querySelector('[data-severity=warning]'));}finally{t.app.stop();t.w.close();}
});

const realReplicationReview=()=>{
 const snap=(name,txg)=>({name,creation:1766949364,txg});
 return {type:'run',value:{type:'replication',id:'r1'},warnings:['No rollback of changed files, foreign snapshot cleanup or destination deletion.'],inspection:{
  source:{'':{guid:'1',snapshots:{111:snap('2025-12-28-211604','1'),222:snap('autosnap_daily','2')},resume:false},'/library':{guid:'2',snapshots:{333:snap('2025-12-28-211604','1'),444:snap('autosnap_daily','2')},resume:false}},
  target:{'':{guid:'9',snapshots:[],resume:false}},expected:{'':'222','/library':'444'},blockers:[]}};
};
const replicationDef={id:'r1',name:'Nightly',source:'cache/a',target:'backup/a',owner:'managed',mode:'local',schedule:'0 2 * * *',enabled:true};
test('replication run inspection is one verdict with a per-dataset table and folded raw details',async()=>{
 const t=await mount(true,f=>f.cmd==='protectionrunpreview'?{preview_id:'e'.repeat(32),token:'signed',review:realReplicationReview()}:undefined);t.data.replications=[replicationDef];
 try{await t.app.render('replication');click(t.root.querySelector('[data-replication-id=r1]'),'Run now');await wait();const dlg=t.root.querySelector('dialog');
  assert.match(dlg.querySelector('.zfsm-run-verdict').textContent,/✓ Ready to run/);assert.match(dlg.querySelector('.zfsm-run-verdict').textContent,/2 datasets, 4 snapshots to send\./);assert.match(dlg.querySelector('.zfsm-run-verdict').textContent,/destination is empty/);
  const rows=[...dlg.querySelectorAll('.zfsm-run-table tbody tr')].map(tr=>[...tr.cells].map(c=>c.textContent));
  assert.deepEqual(rows,[['cache/a','2','autosnap_daily'],['cache/a/library','new dataset · 2','autosnap_daily']]);
  assert.equal(dlg.querySelector('details.zfsm-protection-details').open,false,'raw JSON is folded');assert.ok([...dlg.querySelectorAll('button')].find(b=>b.textContent==='Run reviewed job'));
 }finally{t.app.stop();t.w.close();}
});
test('replication run inspection with blockers explains why and offers no Run button',async()=>{
 const review=realReplicationReview();review.inspection.blockers=['Destination has snapshots that do not exist on the source.'];
 const t=await mount(true,f=>f.cmd==='protectionrunpreview'?{preview_id:'e'.repeat(32),token:'signed',review}:undefined);t.data.replications=[replicationDef];
 try{await t.app.render('replication');click(t.root.querySelector('[data-replication-id=r1]'),'Run now');await wait();const dlg=t.root.querySelector('dialog');
  assert.match(dlg.querySelector('.zfsm-run-verdict').textContent,/⛔ Can't run/);assert.match(dlg.querySelector('.zfsm-run-verdict').textContent,/do not exist on the source/);assert.equal(dlg.querySelector('.zfsm-run-verdict').dataset.state,'blocked');
  assert.equal([...dlg.querySelectorAll('button')].some(b=>b.textContent==='Run reviewed job'),false);
 }finally{t.app.stop();t.w.close();}
});

test('outside-lineage blockers are grouped by snapshot and offer the local destination Snapshots view',async()=>{
 const review=realReplicationReview();const entries=[{dataset:'backup/a',snapshot:'2026-12-19-161012'},{dataset:'backup/a/library',snapshot:'2026-12-19-161012'},{dataset:'backup/a/library/photos',snapshot:'2026-12-19-161012'}];
 review.inspection.outside_lineage=entries;review.inspection.blockers=['Destination has a snapshot outside source lineage: @2026-12-19-161012','Destination has a snapshot outside source lineage: /library@2026-12-19-161012'];
 const opened=[];const t=await mount(true,f=>f.cmd==='protectionrunpreview'?{preview_id:'e'.repeat(32),token:'signed',review}:undefined,{onOpenSnapshots:(...args)=>opened.push(args),getDatasets:()=>['cache/a','backup/a']});
 t.data.replications=[replicationDef];t.data.datasets=[{name:'cache/a',guid:'123'},{name:'backup/a',guid:'900'}];
 try{await t.app.render('replication');click(t.root.querySelector('[data-replication-id=r1]'),'Run now');await wait();const dlg=t.root.querySelector('dialog'),verdict=dlg.querySelector('.zfsm-run-verdict');
  assert.equal(verdict.dataset.state,'blocked');assert.match(verdict.textContent,/Destination has snapshots outside the source lineage:/);
  assert.deepEqual([...verdict.querySelectorAll('.zfsm-run-lineage-item')].map(node=>node.textContent),['• 2026-12-19-161012 — backup/a and 2 child datasets (library, library/photos)']);
  assert.match(verdict.textContent,/Remove the listed snapshots on the destination, then inspect again\. ZFS Director will not roll them back or delete them\./);
  assert.equal(verdict.textContent.split('outside the source lineage').length-1,1,'raw per-dataset lines are replaced by the grouped blocker');
  assert.equal([...dlg.querySelectorAll('button')].some(b=>b.textContent==='Run reviewed job'),false);
  const open=[...dlg.querySelectorAll('button')].find(b=>b.textContent==='Open destination Snapshots');assert.ok(open);open.click();
  assert.deepEqual(opened,[['backup/a',entries]]);
 }finally{t.app.stop();t.w.close();}
});
test('a single outside-lineage snapshot is singular and remote destinations get no local Snapshots button',async()=>{
 for(const [mode,modeLabel,expectButton] of [['local','local',true],['remote','remote',false]]){
  const base=realReplicationReview(),review={...base,inspection:{...base.inspection,blockers:[],outside_lineage:[{dataset:'backup/a',snapshot:'old-local'}]}};
  const t=await mount(true,f=>f.cmd==='protectionrunpreview'?{preview_id:'e'.repeat(32),token:'signed',review}:undefined,{onOpenSnapshots:()=>{},getDatasets:()=>['cache/a','backup/a']});
  t.data.replications=[{...replicationDef,mode}];t.data.datasets=[{name:'cache/a',guid:'123'},{name:'backup/a',guid:'900'}];
  try{await t.app.render('replication');click(t.root.querySelector('[data-replication-id=r1]'),'Run now');await wait();const dlg=t.root.querySelector('dialog'),verdict=dlg.querySelector('.zfsm-run-verdict');
   assert.match(verdict.textContent,/Destination has a snapshot outside the source lineage:/,'single '+modeLabel);
   assert.deepEqual([...verdict.querySelectorAll('.zfsm-run-lineage-item')].map(node=>node.textContent),['• old-local — backup/a']);
   assert.match(verdict.textContent,new RegExp('Remove the listed snapshot on the destination'+(mode==='remote'?' server':'')+', then inspect again\\. ZFS Director will not roll it back or delete it\\.'));
   assert.equal([...dlg.querySelectorAll('button')].some(b=>b.textContent==='Open destination Snapshots'),expectButton,modeLabel);
  }finally{t.app.stop();t.w.close();}
 }
});
test('child-only outside-lineage blockers keep the full destination dataset path',async()=>{
 const base=realReplicationReview(),review={...base,inspection:{...base.inspection,blockers:[],outside_lineage:[{dataset:'backup/a/library',snapshot:'old-local'}]}};
 const t=await mount(true,f=>f.cmd==='protectionrunpreview'?{preview_id:'e'.repeat(32),token:'signed',review}:undefined);
 t.data.replications=[replicationDef];
 try{await t.app.render('replication');click(t.root.querySelector('[data-replication-id=r1]'),'Run now');await wait();const verdict=t.root.querySelector('dialog .zfsm-run-verdict');
  assert.deepEqual([...verdict.querySelectorAll('.zfsm-run-lineage-item')].map(node=>node.textContent),['• old-local — backup/a/library']);
  const open=[...t.root.querySelectorAll('dialog button')].find(b=>b.textContent==='Open destination Snapshots');
  assert.ok(open,'a local destination still offers the button without a navigation callback');
  open.click();await wait();assert.match(t.root.querySelector('dialog [role=alert]').textContent,/not available in the local Datasets view/,'clicking reports the missing navigation instead of silently hiding the button');
 }finally{t.app.stop();t.w.close();}
});
test('the generic default replication name reads as source and destination in labels',async()=>{
 const t=await mount();try{
  assert.equal(t.w.zfsmReplicationLabel({name:'Nightly',source:'cache/a',target:'backup/a'}),'Nightly');
  assert.equal(t.w.zfsmReplicationLabel({name:'Replication',source:'cache/a',target:'backup/a'}),'cache/a → backup/a');
  assert.equal(t.w.zfsmReplicationLabel({name:'',source:'cache/a',target:'backup/a'}),'cache/a → backup/a');
  assert.equal(t.w.zfsmReplicationLabel({source:'cache/a',target:'backup/a',id:'r1'}),'cache/a → backup/a');
  assert.equal(t.w.zfsmReplicationLabel({name:'Replication',target:'backup/a',id:'r1'}),'backup/a');
  assert.equal(t.w.zfsmReplicationLabel({name:'Replication',id:'r1'}),'r1');
  assert.equal(t.w.zfsmReplicationLabel({name:'\u00A0Replication\u00A0',source:'\u00A0cache/a ',target:' backup/a\u00A0'}),'cache/a → backup/a');
  assert.equal(t.w.zfsmReplicationLabel({name:'Immich\u00A0\u00A0backup'}),'Immich backup');
  assert.equal(t.w.zfsmReplicationLabel({name:'Replication',source:123,target:'backup/a'}),'backup/a');
  assert.equal(t.w.zfsmReplicationLabel({name:'Replication',source:'cache/a',target:false}),'cache/a');
 }finally{t.app.stop();t.w.close();}
});
test('Open destination Snapshots reports when the destination is no longer navigable',async()=>{
 const base=realReplicationReview(),review={...base,inspection:{...base.inspection,blockers:[],outside_lineage:[{dataset:'backup/a',snapshot:'old-local'}]}};
 const t=await mount(true,f=>f.cmd==='protectionrunpreview'?{preview_id:'e'.repeat(32),token:'signed',review}:undefined,{onOpenSnapshots:()=>false,getDatasets:()=>['cache/a','backup/a']});
 t.data.replications=[replicationDef];
 try{await t.app.render('replication');click(t.root.querySelector('[data-replication-id=r1]'),'Run now');await wait();let dlg=t.root.querySelector('dialog');
  const open=[...dlg.querySelectorAll('button')].find(b=>b.textContent==='Open destination Snapshots');assert.ok(open);open.click();await wait();
  dlg=t.root.querySelector('dialog');assert.ok(dlg,'dialog stays open when navigation fails');const alert=dlg.querySelector('[role=alert]');assert.match(alert.textContent,/not available in the local Datasets view/);
  assert.equal(alert.nextElementSibling,dlg.querySelector('.zfsm-run-summary'),'failure message appears above the scrollable summary, not after the sticky footer');
 }finally{t.app.stop();t.w.close();}
});
test('a default-named replication progress card uses source and destination',async()=>{
 const t=await mount(true,f=>{
  if(f.cmd==='protectionrunpreview')return {preview_id:'e'.repeat(32),token:'signed',review:realReplicationReview()};
  if(f.cmd==='protectionrun')return {succeeded:{'job-1':'Queued'},failed:{},job:{id:'job-1'}};
 });t.data.replications=[{...replicationDef,name:'Replication',target:'backup/a'}];
 try{await t.app.render('replication');click(t.root.querySelector('[data-replication-id=r1]'),'Run now');await wait();click(t.root.querySelector('dialog'),'Run reviewed job');await wait();
  assert.match(t.root.querySelector('.zfsm-run-progress').textContent,/Running replication «cache\/a → backup\/a»/);
 }finally{t.app.stop();t.w.close();}
});
test('legacy blocked reasons are regrouped in the inspector and run details',async()=>{
 const legacy='Destination has a snapshot outside source lineage: @2026-12-19-161012 Destination has a snapshot outside source lineage: /backups@2026-12-19-161012 Destination has a snapshot outside source lineage: /encoded-video@2026-12-19-161012';
 const expected='Destination has snapshots outside the source lineage: 2026-12-19-161012 — backup/a and 2 child datasets (backups, encoded-video).';
 const t=await mount();try{
  assert.equal(t.w.zfsmProtectionReasonText(legacy,'backup/a'),expected);
  assert.equal(t.w.zfsmProtectionReasonText('Native transfer failed (exit 2).','backup/a'),'Native transfer failed (exit 2).');
  assert.equal(t.w.zfsmProtectionReasonText('Destination has a snapshot outside source lineage: @old Destination has a snapshot outside source lineage: @old','backup/a'),'Destination has a snapshot outside the source lineage: old — backup/a.','duplicate raw entries keep the singular wording');
  t.data.replications=[{...replicationDef,last_job:{id:'job-b',type:'replication',definition_id:'r1',source:'cache/a',target:'backup/a',state:'failed',verified_outcome:'blocked',verification:{verified:false,exit_code:null,reason:legacy},created:'2026-12-20T01:00:03+00:00'}}];
  await t.app.render('replication');const panel=t.root.querySelector('[data-protection-inspector]');assert.ok(panel);
  const notices=[...panel.querySelectorAll('.zfsm-notice')].map(node=>node.textContent);
  assert.deepEqual(notices,[expected]);
  assert.doesNotMatch(notices.join(' '),/outside source lineage:/);
 }finally{t.app.stop();t.w.close();}
});
test('a blocked replication whose blockers are gone shows Ready to run and hides the old reason',async()=>{
 const reason='Destination has a snapshot outside source lineage: @2026-12-19-161012 Destination has a snapshot outside source lineage: /backups@2026-12-19-161012';
 const blockedJob={id:'job-b',type:'replication',definition_id:'r1',source:'cache/a',target:'backup/a',state:'failed',verified_outcome:'blocked',created:'2026-12-20T01:00:03+00:00',verification:{verified:false,exit_code:null,reason}};
 const t=await mount();try{
  t.data.replications=[
   {...replicationDef,id:'r1',last_job:blockedJob,current_blockers:[],current_blocker_reason:''},
   {...replicationDef,id:'r2',name:'AppData',last_job:blockedJob,current_blockers:['Destination has a snapshot outside source lineage: /thumbs@2026-12-19-161012'],current_blocker_reason:'Destination has a snapshot outside the source lineage: 2026-12-19-161012 — backup/a/thumbs.'}
  ];
  await t.app.render('replication');
  const rows=[...t.root.querySelectorAll('[data-replication-id]')];
  assert.equal(rows.length,2);
  assert.equal(rows[0].querySelector('[data-outcome=ready]')?.textContent,'Ready to run');
  assert.equal(rows[1].querySelector('[data-outcome=blocked]')?.textContent,'Blocked');
  const inspector=()=>t.root.querySelector('[data-protection-inspector]');
  assert.match(inspector().textContent,/StatusReady to run/);
  assert.equal(inspector().querySelector('.zfsm-notice'),null,'the removed blocker reason is not shown in the inspector notice');
  rows[1].click();assert.match(inspector().querySelector('.zfsm-notice').textContent,/Destination has a snapshot outside the source lineage: 2026-12-19-161012 — backup\/a\/thumbs\./);
  assert.doesNotMatch(inspector().querySelector('.zfsm-notice').textContent,/backups@/);
 }finally{t.app.stop();t.w.close();}
});
test('legacy blocked reasons format against the job destination even after the definition target changed',async()=>{
 const legacy='Destination has a snapshot outside source lineage: @old-snap';
 const t=await mount();try{
  t.data.replications=[{...replicationDef,target:'backup/new',last_job:{id:'job-b',type:'replication',definition_id:'r1',source:'cache/a',target:'backup/old',state:'failed',verified_outcome:'blocked',verification:{verified:false,exit_code:null,reason:legacy},created:'2026-12-20T01:00:03+00:00'}}];
  await t.app.render('replication');
  const notice=t.root.querySelector('[data-protection-inspector] .zfsm-notice');
  assert.equal(notice.textContent,'Destination has a snapshot outside the source lineage: old-snap — backup/old.');
  assert.doesNotMatch(notice.textContent,/backup\/new/);
 }finally{t.app.stop();t.w.close();}
});
test('the narrow replication details dialog shows the current blocker reason and hides a resolved one',async()=>{
 const legacy='Destination has a snapshot outside source lineage: @2026-12-19-161012 Destination has a snapshot outside source lineage: /backups@2026-12-19-161012';
 const blockedJob={id:'job-b',type:'replication',definition_id:'r1',source:'cache/a',target:'backup/a',state:'failed',verified_outcome:'blocked',created:'2026-12-20T01:00:03+00:00',verification:{verified:false,exit_code:null,reason:legacy}};
 const t=await mount();t.w.matchMedia=()=>({matches:true});try{
  t.data.replications=[
   {...replicationDef,id:'r1',last_job:blockedJob,current_blockers:[],current_blocker_reason:''},
   {...replicationDef,id:'r2',name:'AppData',last_job:{...blockedJob,definition_id:'r2'},current_blockers:['Destination has a snapshot outside source lineage: /thumbs@2026-12-19-161012'],current_blocker_reason:'Destination has a snapshot outside the source lineage: 2026-12-19-161012 — backup/a/thumbs.'}
  ];
  await t.app.render('replication');
  t.root.querySelector('[data-replication-id=r1]').click();
  let dlg=t.root.querySelector('dialog[open]');assert.ok(dlg,'narrow rows open the details dialog');
  assert.match(dlg.textContent,/Verified resultReady to run/);
  assert.equal(dlg.querySelector('.zfsm-notice'),null,'a resolved blocker leaves no stale notice in the dialog');
  t.root.querySelector('[data-replication-id=r2]').click();
  dlg=t.root.querySelector('dialog[open]');
  assert.match(dlg.textContent,/Verified resultBlocked/);
  const notice=dlg.querySelector('.zfsm-notice');assert.ok(notice,'the dialog shows the current blocker reason');
  assert.equal(notice.textContent,'Destination has a snapshot outside the source lineage: 2026-12-19-161012 — backup/a/thumbs.');
  assert.doesNotMatch(notice.textContent,/backups@/);
 }finally{t.app.stop();t.w.close();}
});
test('a started run stays in its window with stage, elapsed time and the final result',async()=>{
 let polls=0,started=false;const t=await mount(true,f=>{
  if(f.cmd==='protectionrunpreview')return {preview_id:'e'.repeat(32),token:'signed',review:realReplicationReview()};
  if(f.cmd==='protectionrun'){started=true;return {succeeded:{'job-1':'Queued'},failed:{},job:{id:'job-1'}};}
  if(f.cmd==='protectiondata'&&started){polls++;return {...t.data,jobs:[{id:'job-1',type:'replication',state:polls<2?'running':'completed',stage:polls<2?'transferring':'finished',verified_outcome:'up_to_date',datasets_started:polls<2?3:7,datasets_total:7}]};}
 });t.data.replications=[replicationDef];
 try{await t.app.render('replication');click(t.root.querySelector('[data-replication-id=r1]'),'Run now');await wait();click(t.root.querySelector('dialog'),'Run reviewed job');await wait();
  const dlg=t.root.querySelector('dialog');assert.ok(dlg,'dialog stays open');assert.match(dlg.querySelector('.zfsm-run-progress').textContent,/Running replication «Nightly»/);assert.match(dlg.querySelector('.zfsm-run-progress').textContent,/Waiting to start/);assert.ok(dlg.querySelector('progress'));
  await new Promise(r=>setTimeout(r,1150));await wait();assert.match(dlg.querySelector('.zfsm-run-progress').textContent,/Sending data · datasets sent so far: 3 \(of 7 in the job; up-to-date ones are skipped\)/);
  await new Promise(r=>setTimeout(r,2150));await wait();assert.equal(dlg.querySelector('progress'),null,'progress ends with the job');assert.match(dlg.querySelector('.zfsm-run-progress').textContent,/Finished/);assert.match(dlg.querySelector('.zfsm-run-progress').textContent,/Up to date/);
 }finally{t.app.stop();t.w.close();}
});
test('policy run inspection states the scope and whether deletion is off',async()=>{
 const t=await mount(true,f=>f.cmd==='protectionrunpreview'?{preview_id:'e'.repeat(32),token:'signed',review:{type:'run',value:{type:'policy',id:'abc'},warnings:[],inspection:{datasets:{'cache/a':'123'},snapshots:{'cache/a@x':{}}}}}:undefined);
 try{await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),'Run now');await wait();const dlg=t.root.querySelector('dialog');
  assert.match(dlg.querySelector('.zfsm-run-verdict').textContent,/1 dataset \(the source; children are not included\), 1 existing snapshot\. Creates due snapshots; automatic deletion is off\./);
 }finally{t.app.stop();t.w.close();}
});

test('policy run inspection does not claim child datasets for a non-recursive policy but counts them for a recursive one',async()=>{
 const review={type:'run',value:{type:'policy',id:'abc'},warnings:[],inspection:{datasets:{'cache/a':'1','cache/a/b':'2','cache/a/c':'3'},snapshots:{}}};
 for(const [recursive,expected] of [[false,/1 dataset \(the source; children are not included\)/],[true,/3 datasets found under the source/]]){
  const t=await mount(true,f=>f.cmd==='protectionrunpreview'?{preview_id:'e'.repeat(32),token:'signed',review}:undefined);t.data.policies[0].recursive=recursive;
  try{await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),'Run now');await wait();assert.match(t.root.querySelector('dialog .zfsm-run-verdict').textContent,expected);}finally{t.app.stop();t.w.close();}
 }
});
test('replication run inspection only says the destination is empty when no destination dataset has snapshots',async()=>{
 const review=realReplicationReview();review.inspection.target={'':{guid:'9',snapshots:[]},'/library':{guid:'8',snapshots:{333:{name:'2025-12-28-211604'}}}};
 const t=await mount(true,f=>f.cmd==='protectionrunpreview'?{preview_id:'e'.repeat(32),token:'signed',review}:undefined);t.data.replications=[replicationDef];
 try{await t.app.render('replication');click(t.root.querySelector('[data-replication-id=r1]'),'Run now');await wait();const text=t.root.querySelector('dialog .zfsm-run-verdict').textContent;
  assert.doesNotMatch(text,/destination is empty/);assert.match(text,/2 datasets, 3 snapshots to send\./);
 }finally{t.app.stop();t.w.close();}
});
test('a finished cancelled or failed run shows its real final stage and outcome',async()=>{
 for(const [state,stageName,outcome,expected] of [['cancelled','cancelled','blocked',/Cancelled/],['failed','finished','failed',/Finished with an error/]]){
  let started=false;const t=await mount(true,f=>{
   if(f.cmd==='protectionrunpreview')return {preview_id:'e'.repeat(32),token:'signed',review:realReplicationReview()};
   if(f.cmd==='protectionrun'){started=true;return {succeeded:{'job-1':'Queued'},failed:{},job:{id:'job-1'}};}
   if(f.cmd==='protectiondata'&&started)return {...t.data,jobs:[{id:'job-1',type:'replication',state,stage:stageName,verified_outcome:outcome,error:'Receiver refused the stream'}]};
  });t.data.replications=[replicationDef];
  try{await t.app.render('replication');click(t.root.querySelector('[data-replication-id=r1]'),'Run now');await wait();click(t.root.querySelector('dialog'),'Run reviewed job');await wait();await new Promise(r=>setTimeout(r,1150));await wait();
   const card=t.root.querySelector('dialog .zfsm-run-progress').textContent;assert.match(card,expected);assert.match(card,/Receiver refused the stream/);
  }finally{t.app.stop();t.w.close();}
 }
});

test('run inspection shows a destination hazard as a warning but still allows the run',async()=>{
 const review=realReplicationReview();review.inspection.hazards=['Destination dataset backup/a already exists but has no snapshots, so syncoid cannot receive into it and this part will fail.'];
 const t=await mount(true,f=>f.cmd==='protectionrunpreview'?{preview_id:'e'.repeat(32),token:'signed',review}:undefined);t.data.replications=[replicationDef];
 try{await t.app.render('replication');click(t.root.querySelector('[data-replication-id=r1]'),'Run now');await wait();const dlg=t.root.querySelector('dialog');
  const verdict=dlg.querySelector('.zfsm-run-verdict');assert.equal(verdict.dataset.state,'ready');assert.match(verdict.textContent,/✓ Ready to run/);
  assert.equal(verdict.querySelector('.zfsm-run-hazard').textContent,'⚠ '+review.inspection.hazards[0]);assert.ok([...dlg.querySelectorAll('button')].find(b=>b.textContent==='Run reviewed job'));
 }finally{t.app.stop();t.w.close();}
});

test('zfsmScheduleWords renders common replication crons in plain words and falls back for the rest',async()=>{
 const t=await mount();try{
  assert.equal(t.w.zfsmScheduleWords('0 6 * * *'),'Daily at 06:00');
  assert.equal(t.w.zfsmScheduleWords('0 * * * *'),'Hourly at :00');
  assert.equal(t.w.zfsmScheduleWords('*/15 * * * *'),'Every 15 minutes');
  assert.equal(t.w.zfsmScheduleWords('30 4 * * 0'),'Weekly on Sunday at 04:30');
  assert.equal(t.w.zfsmScheduleWords('7,37 1-23/2 * * 1-5'),'7,37 1-23/2 * * 1-5');
 }finally{t.app.stop();t.w.close();}
});
test('replication table and inspector show the schedule in plain words instead of raw cron',async()=>{
 const t=await mount();t.data.replications=[{...replicationDef,schedule:'0 6 * * *'}];
 try{await t.app.render('replication');const row=t.root.querySelector('[data-replication-id=r1]');assert.match(row.textContent,/Daily at 06:00/);assert.doesNotMatch(row.textContent,/0 6 \* \* \*/);
  row.click();const inspector=t.root.querySelector('[data-protection-inspector]');assert.equal(detailValue(inspector,'Schedule'),'Daily at 06:00');
 }finally{t.app.stop();t.w.close();}
});
test('a policy row says when its scheduled check failed, once or N times, and nothing when it is fine',async()=>{
 const failure=f=>(fields,{data})=>fields.cmd==='protectiondata'?{...data,policies:data.policies.map(p=>p.id==='abc'?{...p,last_check_failure:f}:p)}:undefined;
 for(const [failure_,text] of [[{since:'2026-11-14T18:00:00Z',times:1,reason:'Sanoid is not installed'},'⚠ Last check failed at 2026-11-14T18:00:00Z: Sanoid is not installed'],[{since:'2026-11-14T18:00:00Z',times:12,reason:'Sanoid is not installed'},'⚠ Last check failed 12 times since 2026-11-14T18:00:00Z: Sanoid is not installed'],[null,null]]){
  const t=await mount(true,failure(failure_));try{await t.app.render('policies');
   const lines=[...t.root.querySelectorAll('[data-policy-id=abc] [data-check-failure]')].map(n=>n.textContent);
   assert.deepEqual(lines,text===null?[]:[text]);
   if(text!==null)assert.equal(t.root.querySelector('[data-policy-id=abc] [data-check-failure]').getAttribute('role'),'alert');
  }finally{t.app.stop();}
 }
});
test('a paused policy row shows no failed-check line',async()=>{
 const t=await mount(true,(fields,{data})=>fields.cmd==='protectiondata'?{...data,policies:data.policies.map(p=>p.id==='abc'?{...p,enabled:false,last_check_failure:{since:'2026-11-14T18:00:00Z',times:2,reason:'Sanoid is not installed'}}:p)}:undefined);
 try{await t.app.render('policies');assert.deepEqual([...t.root.querySelectorAll('[data-check-failure]')].map(n=>n.textContent),[]);}finally{t.app.stop();}
});
test('Needs attention counts enabled Director policies whose scheduled check fails or whose dataset is gone, each once',async()=>{
 const bad={since:'2026-11-14T18:00:00Z',times:2,reason:'Source GUID changed'},count=async changes=>{
  const t=await mount(true,(fields,{data})=>{if(fields.cmd!=='protectiondata')return undefined;const base=data.policies.find(p=>p.id==='abc');return {...data,policies:changes.map((c,i)=>({...base,id:'p'+i,...c}))};});
  try{await t.app.render('policies');const card=[...t.root.querySelectorAll('.zfsm-protection-card')].find(n=>n.querySelector('h3')?.textContent==='Needs attention');return card.querySelector('strong').textContent;}finally{t.app.stop();t.w.close();}
 };
 const ok={owner:'managed',enabled:true,dataset_present:true,last_check_failure:null};
 assert.equal(await count([ok]),'0');assert.equal(await count([ok,{...ok,last_check_failure:bad}]),'1');
 assert.equal(await count([{...ok,dataset_present:false},{...ok,dataset_present:false,last_check_failure:bad},{...ok,last_check_failure:bad}]),'3');
 assert.equal(await count([{...ok,enabled:false,last_check_failure:bad},{...ok,owner:'external',last_check_failure:bad}]),'0');
});
const toSchedule=(t,dlg)=>{change(t,dlg.querySelector('[name=source]'),'cache/a','change');click(dlg,'Next');change(t,dlg.querySelector('[name=target]'),'backup/a');click(dlg,'Next');};
test('replication editor offers the missed-run alert on by default, with its hint, and sends it as a flag',async()=>{
 const t=await mount(true,f=>f.cmd==='protectionreplicationpreview'?{preview_id:'c'.repeat(32),token:'signed',review:{type:'replication',value:{...f.data,missed_alert:f.data.missed_alert==='1'},capabilities:{resume:true}}}:undefined);
 try{await t.app.render('replication');click(t.root,'New replication');const dlg=t.root.querySelector('dialog');toSchedule(t,dlg);
  const box=dlg.querySelector('[name=missed_alert]');assert.equal(box.type,'checkbox');assert.equal(box.checked,true);assert.equal(box.getAttribute('aria-label'),'Notify if a scheduled run is missed');
  assert.equal(box.closest('label').nextElementSibling.textContent,'Alerts when no verified copy appears for the schedule interval plus 25% (at least 1 hour). Turn off for one-off or manual replications.');
  click(dlg,'Review & create replication');await wait();assert.equal(t.calls.find(c=>c.cmd==='protectionreplicationpreview').data.missed_alert,'1');
  assert.equal(detailValue(dlg,'Missed-run alert'),'On');
 }finally{t.app.stop();t.w.close();}
 const off=await mount(true,f=>f.cmd==='protectionreplicationpreview'?{preview_id:'c'.repeat(32),token:'signed',review:{type:'replication',value:{...f.data,missed_alert:f.data.missed_alert==='1'},capabilities:{resume:true}}}:undefined);
 try{await off.app.render('replication');click(off.root,'New replication');const dlg=off.root.querySelector('dialog');toSchedule(off,dlg);const box=dlg.querySelector('[name=missed_alert]');box.checked=false;
  click(dlg,'Review & create replication');await wait();assert.equal(off.calls.find(c=>c.cmd==='protectionreplicationpreview').data.missed_alert,'0');assert.equal(detailValue(dlg,'Missed-run alert'),'Off');
 }finally{off.app.stop();off.w.close();}
});
test('editing a replication keeps its missed-run alert choice and treats a missing flag as on',async()=>{
 const base={source:'cache/a',target:'backup/a',owner:'managed',mode:'local',schedule:'10 2 * * *',enabled:true,source_guid:'123',target_guid:'456'};
 for(const [stored,expected] of [[false,'0'],[true,'1'],[undefined,'1']]){
  const t=await mount();t.data.replications=[{...base,id:'d'.repeat(16),name:'Archive',...(stored===undefined?{}:{missed_alert:stored})}];
  try{await t.app.render('replication');click(t.root.querySelector('[data-replication-id]'),'Edit');const dlg=t.root.querySelector('dialog');click(dlg,'Next');click(dlg,'Next');assert.equal(dlg.querySelector('[name=missed_alert]').checked,expected==='1');click(dlg,'Review changes');await wait();assert.equal(t.calls.find(c=>c.cmd==='protectionreplicationpreview').data.missed_alert,expected);}finally{t.app.stop();t.w.close();}
 }
});
test('replication details show the missed-run alert state and its limit',async()=>{
 const t=await mount();const base={source:'cache/a',target:'backup/a',owner:'managed',enabled:true,mode:'local',schedule:'0 3 * * 0'};
 t.data.replications=[{...base,id:'weekly',name:'Weekly',missed_alert:true,missed_alert_limit_seconds:210*3600},{...base,id:'hourly',name:'Hourly',missed_alert:true,missed_alert_limit_seconds:2*3600},{...base,id:'day',name:'Day',missed_alert:true,missed_alert_limit_seconds:73*3600},{...base,id:'off',name:'Off',missed_alert:false,missed_alert_limit_seconds:null},{...base,id:'unknown',name:'Unknown',missed_alert:true,missed_alert_limit_seconds:null}];
 try{await t.app.render('replication');const shown=id=>{click(t.root.querySelector('[data-replication-id='+id+']'),'Inspect');const dlg=t.root.querySelector('dialog');const value=detailValue(dlg,'Missed-run alert');click(dlg,'Close');return value;};
  assert.deepEqual(['weekly','hourly','day','off','unknown'].map(shown),['On — limit 8 days 18 hours','On — limit 2 hours','On — limit 3 days 1 hour','Off','On']);
 }finally{t.app.stop();t.w.close();}
});

const kept='Snapshots, datasets and run history are kept.',removal='Removing the definition does not remove snapshots, datasets or history.';
const job={id:'abc',name:'Projects to backup pool',source:'tank/projects',target:'backup/projects',mode:'remote',user:'root',host:'nas',schedule:'0 3 * * *',enabled:true,owner:'managed'};
const plan={id:'abc',name:'Data',dataset:'cache/a',enabled:true,autosnap:true,schedule:'* * * * *',hourly:24,daily:7};
const readable=dlg=>{const copy=dlg.cloneNode(true);copy.querySelector('details')?.remove();return copy.textContent;};
async function control(type,action,definition,warnings=[removal],listed={}){
 const t=await mount(true,(fields,{data})=>{if(fields.cmd==='protectioncontrolpreview')return {preview_id:'d'.repeat(32),token:'control-signed',review:{type:'definition_control',value:{type,id:'abc',action},definition,warnings}};if(fields.cmd==='protectioncontrol')return {succeeded:{abc:'done'},failed:{}};});
 if(type==='replication')t.data.replications=[{...job,enabled:action!=='enable'}];else Object.assign(t.data.policies[0],listed,{enabled:action!=='enable'});
 await t.app.render(type==='policy'?'policies':'replication');
 click(t.root.querySelector(type==='policy'?'[data-policy-id=abc]':'[data-replication-id=abc]'),action==='remove'?(type==='policy'?'Remove policy':'Remove job'):action==='enable'?'Enable':'Disable');await wait();
 return {t,dlg:t.root.querySelector('dialog')};
}
for(const [type,action,title,change,confirm]of [
 ['replication','remove','Remove replication job','The job is removed and will not run again','Remove job'],
 ['replication','disable','Disable replication job','Scheduled runs stop until the job is enabled again','Disable'],
 ['replication','enable','Enable replication job','Scheduled runs start again','Enable'],
 ['policy','remove','Remove snapshot policy','The policy is removed and will not run again','Remove policy'],
 ['policy','disable','Disable snapshot policy','Scheduled snapshots stop until the policy is enabled again','Disable'],
 ['policy','enable','Enable snapshot policy','Scheduled snapshots start again','Enable'],
])test('control review is readable: '+title,async()=>{
 const {t,dlg}=await control(type,action,type==='policy'?plan:job);try{
  const tech=dlg.querySelector('details');assert.equal(tech.querySelector('summary').textContent,'Technical details');assert.equal(tech.open,false);assert.match(tech.querySelector('pre').textContent,/definition_control/);
  assert.equal(dlg.querySelector('h2').textContent,title);assert.equal(dlg.querySelectorAll('pre').length,1);assert.doesNotMatch(readable(dlg),/[{}]|undefined|\[object/);
  assert.equal(detailValue(dlg,'Change'),change);
  if(type==='replication'){assert.equal(detailValue(dlg,'Name'),job.name);assert.equal(detailValue(dlg,'Source'),'tank/projects');assert.equal(detailValue(dlg,'Destination'),'root@nas:backup/projects');assert.equal(detailValue(dlg,'Schedule'),'Daily at 03:00');}
  else{assert.equal(detailValue(dlg,'Name'),'Data');assert.equal(detailValue(dlg,'Dataset'),'cache/a');assert.match(detailValue(dlg,'Retention'),/24 hours \(hourly\)/);assert.ok(detailValue(dlg,'Snapshot creation'));assert.notEqual(detailValue(dlg,'Snapshot creation'),'Paused');}
  assert.equal(readable(dlg).includes(kept),action==='remove');assert.equal(readable(dlg).includes(removal),false);
  const b=[...dlg.querySelectorAll('button')].at(-1);assert.equal(b.textContent,confirm);assert.equal(b.classList.contains('zfsm-danger'),action==='remove');
  b.click();await wait();assert.deepEqual({...t.calls.find(c=>c.cmd==='protectioncontrol')},{cmd:'protectioncontrol',preview_id:'d'.repeat(32),token:'control-signed'});
 }finally{t.app.stop();t.w.close();}
});
test('control review survives missing fields and keeps other backend warnings',async()=>{
 for(const [type,definition]of [['replication',undefined],['replication',{name:{},source:null,target:[],schedule:{kind:'daily'},mode:'remote'}],['policy',{}]]){
  const {t,dlg}=await control(type,'disable',definition,[removal,'Another owner needs review.',{},null]);try{assert.doesNotMatch(readable(dlg),/undefined|\[object|null/);assert.match(dlg.textContent,/Another owner needs review\./);}finally{t.app.stop();t.w.close();}
 }
});
test('a policy without snapshot creation does not promise snapshots',async()=>{
 const {t,dlg}=await control('policy','enable',{...plan,autosnap:false});try{assert.equal(detailValue(dlg,'Change'),'Scheduled policy checks start again');}finally{t.app.stop();t.w.close();}
});

const both=['Scheduled snapshots and deletion of old snapshots start again','Scheduled snapshots and deletion of old snapshots stop until the policy is enabled again'];
const snapshots=['Scheduled snapshots start again','Scheduled snapshots stop until the policy is enabled again'];
const deletion=['Deletion of old snapshots starts again','Deletion of old snapshots stops until the policy is enabled again'];
const checks=['Scheduled policy checks start again','Scheduled policy checks stop until the policy is enabled again'];
const zero={frequently:0,hourly:0,daily:0,weekly:0,monthly:0,yearly:0};
for(const [name,changes,[start,stop],deletes]of [
 ['creation and deletion',{autoprune:true},both,/^On — delete expired snapshots after 24 hours \(hourly\), 7 days \(daily\)\./],
 ['creation only',{autoprune:false},snapshots,/^Off — snapshots remain until you delete them\.$/],
 ['autosnap off, autoprune on',{autosnap:false,autoprune:true},deletion,/^On — delete expired/],
 ['autosnap off, zero periods, autoprune on',{...zero,autosnap:false,autoprune:true},deletion,/^On — No retention for disabled periods/],
 // zfsmSanoidExecute returns before pruning when a scheduled check with autosnap on creates nothing.
 ['autosnap on, zero periods, autoprune on',{...zero,autoprune:true},checks,/^On, but scheduled checks delete nothing while no period is enabled\. Run now can still delete\.$/],
 ['neither',{autosnap:false,autoprune:false},checks,/^Off — /],
])test('policy control review states what runs and what is deleted: '+name,async()=>{
 for(const action of ['enable','disable','remove']){
  const enabled=action!=='enable',{t,dlg}=await control('policy',action,{...plan,...changes,enabled},[removal],changes);try{
   assert.equal(detailValue(dlg,'Change'),action==='enable'?start:action==='disable'?stop:'The policy is removed and will not run again',action);
   assert.match(detailValue(dlg,'Old snapshot deletion'),deletes,action);
  }finally{t.app.stop();t.w.close();}
 }
});
test('policy control review of a disabled policy being removed says deletion is paused',async()=>{
 const t=await mount(true,fields=>fields.cmd==='protectioncontrolpreview'?{preview_id:'d'.repeat(32),token:'t',review:{type:'definition_control',definition:{...plan,enabled:false,autoprune:true}}}:undefined);
 try{Object.assign(t.data.policies[0],{enabled:false,autoprune:true});await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),'Remove policy');await wait();assert.equal(detailValue(t.root.querySelector('dialog'),'Old snapshot deletion'),'Paused — no scheduled creation or deletion.');}finally{t.app.stop();t.w.close();}
});
test('policy control review shows scope and exclusions',async()=>{
 for(const [changes,scope,excluded]of [
  [{recursive:false},'This dataset only',undefined],
  [{recursive:true,exclusions:[]},'Dataset and descendants',undefined],
  [{recursive:true,exclusions:['cache/a/tmp','cache/a/vm']},'Dataset and descendants','cache/a/tmp, cache/a/vm'],
  [{recursive:true,process_children_only:true},'Descendants only',undefined],
 ]){const {t,dlg}=await control('policy','remove',{...plan,...changes});try{assert.equal(detailValue(dlg,'Scope'),scope);assert.equal(detailValue(dlg,'Excluded datasets'),excluded);}finally{t.app.stop();t.w.close();}}
});
test('control review states the retention of the fresh preview, not the one of the listing',async()=>{
 const stale={hourly:24,daily:7},fresh={hourly:0,daily:30,daily_hour:2,daily_min:15};
 for(const [effective,retention]of [[fresh,'30 days (daily)'],[null,'Inherited / off'],[undefined,'Inherited / off']]){
  const warning='Effective snapshot periods could not be calculated.',definition={id:'abc',name:'Data',dataset:'cache/a',enabled:true,autosnap:true,autoprune:true,schedule:'* * * * *',use_template:'gone'};
  const t=await mount(true,fx=>fx.cmd==='protectioncontrolpreview'?{preview_id:'d'.repeat(32),token:'t',review:{type:'definition_control',definition,...(effective===undefined?{}:{snapshot_effective:effective}),warnings:effective?[removal]:[removal,warning]}}:undefined);
  try{Object.assign(t.data.policies[0],{snapshot_effective:stale,hourly:undefined,daily:undefined,use_template:'gone'});Object.assign(t.data,{snapshot_defaults:{hourly:48,daily:90,hourly_min:0,daily_hour:1,daily_min:0},templates:{default:{monthly:6},gone:{...stale,weekly:4}}});await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),'Disable');await wait();const dlg=t.root.querySelector('dialog');
   assert.equal(detailValue(dlg,'Retention'),retention);assert.doesNotMatch(detailValue(dlg,'Old snapshot deletion'),/24 hours|7 days|48 hours|90 days|weeks|31 days/);assert.doesNotMatch(detailValue(dlg,'Snapshot creation'),/Hourly|Daily at 01|Weekly|Monthly/i);
   if(!effective){assert.equal(detailValue(dlg,'Snapshot creation'),'Uses inherited periods — check defaults');assert.match(detailValue(dlg,'Old snapshot deletion'),/^On — use inherited retention periods/);}assert.equal(readable(dlg).includes(warning),!effective);
  }finally{t.app.stop();t.w.close();}
 }
});
test('control review without fresh periods says inherited for every action, also with some periods saved',async()=>{
 for(const action of ['enable','disable','remove'])for(const [saved,retention,deletion]of [[{},'Inherited / off',/^On — use inherited retention periods/],[{hourly:'0',daily:'14'},'14 days (daily)',/^On — delete expired snapshots after 14 days/]]){
  const definition={id:'abc',name:'Data',dataset:'cache/a',enabled:action!=='enable',autosnap:true,autoprune:true,schedule:'* * * * *',use_template:'gone',...saved};
  const t=await mount(true,fx=>fx.cmd==='protectioncontrolpreview'?{preview_id:'d'.repeat(32),token:'t',review:{type:'definition_control',definition,snapshot_effective:null,warnings:[removal]}}:undefined);
  try{Object.assign(t.data,{snapshot_defaults:{hourly:48,monthly:6},templates:{gone:{weekly:4}}});Object.assign(t.data.policies[0],{enabled:action!=='enable',hourly:undefined,daily:undefined,use_template:'gone'});await t.app.render('policies');click(t.root.querySelector('[data-policy-id=abc]'),{enable:'Enable',disable:'Disable',remove:'Remove policy'}[action]);await wait();const dlg=t.root.querySelector('dialog');
   assert.equal(detailValue(dlg,'Retention'),retention);assert.match(detailValue(dlg,'Old snapshot deletion'),deletion);assert.doesNotMatch(detailValue(dlg,'Snapshot creation'),/^Off|Hourly|Weekly|Monthly/);assert.doesNotMatch(readable(dlg),/48 hours|4 weeks|delete nothing/);
   assert.match(detailValue(dlg,'Change'),action==='remove'?/removed/:/Scheduled snapshots and deletion of old snapshots/);
  }finally{t.app.stop();t.w.close();}
 }
});
test('control review keeps every backend field in Technical details',async()=>{
 for(const type of ['policy','replication']){const {t,dlg}=await control(type,'disable',{...(type==='policy'?plan:job),future_safety_flag:'keep-me'});try{assert.match(dlg.querySelector('details pre').textContent,/"future_safety_flag": "keep-me"/);assert.doesNotMatch(readable(dlg),/keep-me/);if(type==='replication')assert.equal(detailValue(dlg,'Old snapshot deletion'),undefined);}finally{t.app.stop();t.w.close();}}
});
