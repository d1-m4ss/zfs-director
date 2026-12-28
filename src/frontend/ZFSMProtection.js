/* Data Protection uses the existing endpoint, session, palette and Jobs journal. */
function zfsmProtectionJobWarning(job) {
    if(job.state!=='completed'||job.verified_outcome!=='completed_with_warnings')return null;
    const deleted=Array.isArray(job.verification?.snapshots_pruned)?job.verification.snapshots_pruned.length:'Unknown',protectedCount=Array.isArray(job.verification?.retention?.protected)?job.verification.retention.protected.length:'Unknown';
    return {title:'Completed with warnings',summary:'Snapshots deleted: '+deleted+'. Protected snapshots kept: '+protectedCount+'. Protected snapshots were not changed.'};
}
// Plain-words rendering of a replication cron schedule, matching the voice used by Snapshot Policies
// (e.g. "Daily at 03:00"). Falls back to the raw cron expression for anything unrecognized.
function zfsmScheduleWords(value) {
    const cron=String(value??'').trim(),parts=cron.split(/\s+/),days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
    if(parts.length!==5)return cron||'Unknown';
    const [minute,hour,dom,month,dow]=parts;
    if(cron==='* * * * *')return 'Every minute';
    if(/^\*\/([1-9]|[1-5]\d)$/.test(minute)&&hour==='*'&&dom==='*'&&month==='*'&&dow==='*')return 'Every '+minute.slice(2)+' minutes';
    const validMinute=/^\d{1,2}$/.test(minute)&&Number(minute)<60,validHour=/^\d{1,2}$/.test(hour)&&Number(hour)<24;
    if(validMinute&&hour==='*'&&dom==='*'&&month==='*'&&dow==='*')return 'Hourly at :'+minute.padStart(2,'0');
    if(validMinute&&validHour&&dom==='*'&&month==='*'){
        const time=hour.padStart(2,'0')+':'+minute.padStart(2,'0');
        if(dow==='*')return 'Daily at '+time;
        if(/^[0-7]$/.test(dow))return 'Weekly on '+days[Number(dow)%7]+' at '+time;
    }
    return cron;
}
// The wizard pre-fills the generic job name "Replication"; as "Running replication «Replication»"
// it repeats itself, so describe that generic value by its source → destination instead.
function zfsmReplicationLabel(def) {
    const raw=def?.name;
    const name=typeof raw==='string'?raw.replace(/\s+/g,' ').trim():'';
    if(name&&name.toLowerCase()!=='replication')return name;
    const source=typeof def?.source==='string'?def.source.trim():'',target=typeof def?.target==='string'?def.target.trim():'';
    if(source&&target)return source+' → '+target;
    if(source)return source;
    if(target)return target;
    return String(def?.id??'');
}
function zfsmProtectionReasonText(reason,target){
    if(typeof reason!=='string')return '';
    const marker='Destination has a snapshot outside source lineage: ';
    if(!reason.includes(marker))return reason;
    const parts=reason.split(marker),prefix=parts.shift(),outside=[],other=[];
    for(let part of parts){
        part=part.trim();if(!part)continue;
        const cut=part.indexOf('Foreign destination dataset ');
        if(cut>=0){other.push(part.slice(cut).trim());part=part.slice(0,cut).trim();}
        const at=part.lastIndexOf('@');if(at<0){other.push(part);continue;}
        const rel=part.slice(0,at),snapshot=part.slice(at+1).trim();if(!snapshot)continue;
        const root=typeof target==='string'?target:'';
        const dataset=rel===''?(root||'(root dataset)'):(root?(root+(rel.startsWith('/')?rel:'/'+rel.replace(/^\/+/,''))):rel);
        outside.push({dataset,snapshot});
    }
    const groups=new Map();
    for(const entry of outside){if(!groups.has(entry.snapshot))groups.set(entry.snapshot,[]);const list=groups.get(entry.snapshot);if(!list.includes(entry.dataset))list.push(entry.dataset);}
    if(!groups.size)return reason;
    const root=typeof target==='string'?target:'',items=[];let count=0;
    for(const [snapshot,datasets] of groups){
        count+=datasets.length;
        const children=datasets.filter(name=>name!==root),childNames=children.map(name=>root&&name.startsWith(root+'/')?name.slice(root.length+1):name);let place=datasets.join(', ');
        if(children.length&&datasets.includes(root))place=root+' and '+children.length+' child dataset'+(children.length===1?'':'s')+(childNames.length?' ('+childNames.join(', ')+')':'');
        items.push(snapshot+' — '+place);
    }
    const text='Destination has '+(count===1?'a snapshot':'snapshots')+' outside the source lineage: '+items.join('; ')+'.';
    const extras=[String(prefix||'').trim(),other.join(' ').trim()].filter(Boolean).join(' ').trim();
    return extras?text+' '+extras:text;
}
function zfsmCreateProtection(options) {
    'use strict';
    const root=options.root,doc=root.ownerDocument,selected={policy:null,replication:null};
    const compact=()=>options.getLayout?.()==='table',mobile=()=>doc.defaultView.matchMedia?.('(max-width: 1000px)').matches===true||(root.getBoundingClientRect().width>0&&root.getBoundingClientRect().width<900);
    const navigate=next=>options.onNavigate?options.onNavigate(next):render(next);
    let screen='overview',generation=0,stopped=false,data=null,detection=null,dialog=null,opener=null;
    const labels={overview:'Overview',policies:'Snapshot Policies',replication:'Replication',jobs:'Jobs & History',settings:'Integration Settings'};
    const outcomes={queued:'Queued',running:'Running',completed:'Completed',completed_with_warnings:'Completed with warnings',up_to_date:'Up to date',skipped:'Skipped',blocked:'Blocked',ready:'Ready to run',failed:'Failed',interrupted:'Interrupted',recovery_required:'Recovery required',unknown:'Unknown'};
    function replicationOutcome(def){const outcome=def?.last_job?.verified_outcome;if(outcome==='blocked'&&Array.isArray(def?.current_blockers))return def.current_blockers.length?'blocked':'ready';return outcome;}
    // A replication whose recorded blockers were rechecked live reports the remaining ones; the stored job keeps
    // its own target so legacy reasons format against the destination of that run even after an edit.
    function protectionReasonSummary(def,type){
        const raw=def?.last_job?.verification?.reason;if(typeof raw!=='string'||!raw)return '';
        const target=def.last_job.target||def.target||'';
        let reason=zfsmProtectionReasonText(raw,target);
        if(type==='replication'&&def.last_job.verified_outcome==='blocked'&&Array.isArray(def.current_blockers))
            reason=def.current_blockers.length===0?'':(zfsmProtectionReasonText(typeof def.current_blocker_reason==='string'?def.current_blocker_reason:'',target)||reason);
        return reason;
    }
    function el(tag,text,cls){const n=doc.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;}
    function btn(text,fn){const n=el('button',text);n.type='button';n.addEventListener('click',fn);return n;}
    function notice(host,text,error=false){const n=el('p',text,error?'zfsm-error':'zfsm-notice');n.setAttribute('role',error?'alert':'status');host.append(n);return n;}
    function status(value){const key=Object.hasOwn(outcomes,value)?value:'unknown',n=el('span',outcomes[key],'zfsm-protection-badge');n.dataset.outcome=key;return n;}
    function datasets(){return [...new Set((Array.isArray(data?.datasets)?data.datasets:[]).map(d=>typeof d==='string'?d:d?.name).filter(name=>typeof name==='string'&&name))];}
    // A pool that was not read now: whether a name exists there is unknown, the server preview checks it live.
    function unknown(name){const pool=String(name).split('/')[0];return Boolean(data?.unchecked?.includes(pool)||data?.stored?.includes(pool));}
    const notChecked=pools=>pools+': This pool has not been checked since the server started';
    // A pool nobody has read offers no datasets: say so and let the user read it here.
    function uncheckedNotices(host,refill){
        const box=el('div');host.append(box);
        for(const name of options.refreshPools?data?.unchecked||[]:[]){
            let failed=null;
            const say=text=>{failed=notice(box,text,true);line.after(failed);};
            const line=notice(box,notChecked(name)),check=btn('Check now',async()=>{
                check.disabled=true;failed?.remove();
                try{await options.refreshPools([name]);const fresh=await request({cmd:'protectiondata',...options.readScope?.()});if(!box.isConnected)return;data=fresh;
                    if(data.unchecked?.includes(name)){check.disabled=false;const why=options.poolError?.(name);say(why?name+': '+why:notChecked(name));return;}line.remove();refill();
                }catch(error){if(box.isConnected){check.disabled=false;say(error.message);}}
            });
            line.append(' ',check);
        }
        return box;
    }
    function datasetField(host,name,label,value='',placeholder='Choose dataset'){
        const control=field(host,name,label,'','text',[]);
        const fill=current=>{
            const available=datasets(),option=(v,t)=>{const o=el('option',t);o.value=v;return o;};
            control.replaceChildren(option('',placeholder),...available.map(n=>option(n,n)));
            if(current&&!available.includes(current)&&unknown(current))control.append(option(current,current));
            else if(current&&!available.includes(current)){const missing=option(current,current+' — unavailable');missing.disabled=true;control.append(missing);notice(host,'This saved dataset is unavailable. Select a current dataset before reviewing changes.',true);}
            control.value=current;
        };
        fill(String(value??''));
        uncheckedNotices(host,()=>{fill(control.value);control.dispatchEvent(new (doc.defaultView.Event)('change',{bubbles:true}));});
        return control;
    }
    // Local destination = an existing parent dataset + the name of the replica created inside it
    // (syncoid takes the full replica name, so "parent only" would replace the parent itself).
    // The text input named "target" stays the form value (the full name); in Remote mode it is typed by hand.
    // Call zfsmRefresh() after the mode or the source changes.
    function destinationField(host,value,getSource,getMode){
        const parentChoice=field(host,'target_parent','Destination parent dataset','','text',[['','Choose where to put the replica']]);
        const nameInput=field(host,'target_name','Replica name','');
        const preview=el('p',undefined,'zfsm-dest-preview');preview.setAttribute('role','status');host.append(preview);
        const input=field(host,'target','Destination dataset (full name on the remote server)',value||'');
        const parentWrap=parentChoice.closest('label'),nameWrap=nameInput.closest('label'),inputWrap=input.closest('label');
        const base=full=>String(full||'').split('/').pop(),validName=name=>/^[A-Za-z0-9_.:-]+(?:\/[A-Za-z0-9_.:-]+)*$/.test(name);
        const inside=(name,root)=>name===root||name.startsWith(root+'/');
        let touched=false,started=false;
        function options(){const source=getSource();return datasets().filter(name=>!source||!inside(name,source));}
        function rebuild(){
            const available=options(),keep=parentChoice.value;
            parentChoice.replaceChildren(...[['','Choose where to put the replica'],...available.map(n=>[n,n])].map(([v,t])=>{const o=el('option',t);o.value=v;return o;}));
            if(keep&&!available.includes(keep)){const o=el('option',keep+' (current)');o.value=keep;parentChoice.append(o);}
            parentChoice.value=keep;
        }
        function applyFull(full){
            const cut=full.lastIndexOf('/');if(cut<=0)return false;const parent=full.slice(0,cut),name=full.slice(cut+1);
            if(!options().includes(parent)){const o=el('option',parent+' (current)');o.value=parent;parentChoice.append(o);}
            parentChoice.value=parent;nameInput.value=name;touched=true;return true;
        }
        function compute(){const parent=parentChoice.value,name=nameInput.value.trim();return parent&&name&&validName(name)?parent+'/'+name:'';}
        function describe(){
            const remote=getMode()==='remote',target=input.value.trim();preview.hidden=remote;if(remote)return;
            nameInput.setCustomValidity(!nameInput.value.trim()||validName(nameInput.value.trim())?'':'Use letters, digits and _ . : - only.');
            if(!target){preview.textContent=nameInput.value.trim()&&!validName(nameInput.value.trim())?'The replica name may use letters, digits and _ . : - only.':'Choose a parent dataset and a replica name.';return;}
            const source=getSource();let text='Will be created as: '+target;
            if(source&&(inside(target,source)||inside(source,target)))text+=' — overlaps the source; choose another place.';
            else if(target!==String(value||'')&&datasets().includes(target))text+=' — already exists on this server.';
            preview.textContent=text;
        }
        function show(){
            const remote=getMode()==='remote';
            parentWrap.hidden=remote;nameWrap.hidden=remote;inputWrap.hidden=!remote;
            describe();
        }
        function sync(){if(getMode()!=='remote')input.value=compute();describe();}
        parentChoice.addEventListener('change',sync);
        nameInput.addEventListener('input',()=>{touched=true;sync();});
        input.addEventListener('input',describe);
        input.zfsmChoice=parentChoice;
        input.zfsmRefresh=()=>{
            rebuild();
            if(getMode()==='remote'){started=true;}
            else if(!started){started=true;if(!(input.value.trim()&&applyFull(input.value.trim()))){nameInput.value=base(getSource());}input.value=compute()||input.value;}
            else{if(!touched)nameInput.value=base(getSource());if(!input.value.trim()||!parentChoice.value)applyFull(input.value.trim());input.value=compute();}
            show();
        };
        input.zfsmRefresh();
        return input;
    }
    // Exclusions are children of the chosen source, picked from a checklist.
    function exclusionsField(control,getSource){
        if(typeof zfsmDatasetChecklist!=='function')return control;
        const names=()=>{const source=getSource();return source?datasets().filter(name=>name.startsWith(source+'/')):[];};
        zfsmDatasetChecklist(control,names,{label:control.getAttribute('aria-label'),empty:'Choose a source dataset to list its child datasets.'});
        return control;
    }
    function when(value){return value?(typeof zfsmFormatDateTime==='function'?zfsmFormatDateTime(value):String(value)):'Unknown';}
    function verifiedCell(r){const box=el('div');const verified=lastVerifiedLines(r);if(typeof verified==='string')box.append(el('strong',verified));else box.append(verified);box.append(el('small','Lag: '+(r.last_job?.verification?.lag_seconds==null?'Unknown':r.last_job.verification.lag_seconds+' s'),'zfsm-muted'));return box;}
    function lastVerifiedLines(def){return def.last_job?.verification?.verified===true&&['completed','up_to_date'].includes(def.last_job.verified_outcome)?whenLines(def.last_job.finished_at):'Unknown';}
    function lastVerified(def){return def.last_job?.verification?.verified===true&&['completed','up_to_date'].includes(def.last_job.verified_outcome)?when(def.last_job.finished_at):'Unknown';}
    async function request(fields){const r=await options.request(fields);if(!r||typeof r!=='object'||Array.isArray(r))throw new Error('Invalid backend response.');if(r.failed&&Object.keys(r.failed).length)throw new Error(Object.values(r.failed).join('; '));return r;}
    function close(){if(dialog){const d=dialog;dialog=null;if(d.open)d.close();d.remove();}if(opener?.isConnected)opener.focus({preventScroll:true});}
    function modal(title){close();opener=doc.activeElement;dialog=el('dialog',undefined,'zfsm-protection-dialog');dialog.setAttribute('aria-label',title);const head=el('header',undefined,'zfsm-protection-heading'),closeButton=btn('Close',close);closeButton.setAttribute('aria-label','Close');head.append(el('h2',title),closeButton);dialog.append(head);dialog.addEventListener('cancel',event=>{event.preventDefault();close();});root.append(dialog);dialog.showModal();return dialog;}
    function pre(host,title,value){host.append(el('h4',title),el('pre',typeof value==='string'?value:JSON.stringify(value,null,2)));}
    function details(host,title){const n=el('details',undefined,'zfsm-protection-details');n.append(el('summary',title));host.append(n);return n;}
    function sourceState(source){return ({disabled:'Disabled',active:'Active',running:'Running',unknown:'Unknown'})[source.schedule_state]||'Unknown';}
    function sourceTitle(source){const file=typeof source.file==='string'?source.file:'';if(source.source_kind==='user_script'){const name=file.match(/\/([^/]+)\/script$/)?.[1];if(name)return name;}return file||source.description||'External source';}
    function missedAlertText(def){if(def.missed_alert===false)return 'Off';const seconds=def.missed_alert_limit_seconds;if(!Number.isInteger(seconds)||seconds<=0)return 'On';const hours=Math.floor(seconds/3600),part=(n,unit)=>n+' '+unit+(n===1?'':'s'),limit=hours<48?part(hours,'hour'):part(Math.floor(hours/24),'day')+(hours%24?' '+part(hours%24,'hour'):'');return 'On — limit '+limit;}
    function humanRows(host,rows){const list=el('dl',undefined,'zfsm-protection-review');for(const [name,value]of rows){const dd=el('dd',value??'Not recorded');if(typeof zfsmTechnicalValue==='function'&&zfsmTechnicalValue(name,value))dd.classList.add('zfsm-value-technical');list.append(el('dt',name),dd);}host.append(list);return list;}
    function policyValue(def,key){return def[key]??def.effective?.[key];}
    function onOff(value){return [true,1,'1','yes','zfs'].includes(value)?'On':[false,0,'0','no'].includes(value)?'Off':'Sanoid default';}
    function policyScope(def){return def.recursive?(policyValue(def,'process_children_only')===true||policyValue(def,'process_children_only')==='yes'?'Descendants only':'Dataset and descendants'):'This dataset only';}
    function datasetPresent(def){if(def.dataset_present===null)return true;if(typeof def.dataset_present==='boolean')return def.dataset_present;return !Array.isArray(data?.datasets)||data.datasets.some(item=>(typeof item==='string'?item:item.name)===def.dataset);}
    function lastPolicyRun(def){return def.owner==='external'?'Not tracked by Director':def.last_job?when(def.last_job.finished_at||def.last_job.started_at||def.last_job.created):'No runs yet';}
    function lastPolicyRunCell(def){return def.owner==='external'||!def.last_job?lastPolicyRun(def):whenLines(def.last_job.finished_at||def.last_job.started_at||def.last_job.created);}
    // Date and time on two lines so a long weekday format cannot run into the next column.
    function whenLines(value){
        const text=when(value),cut=text.lastIndexOf(', ');
        if(cut<0)return text;
        const box=el('div',undefined,'zfsm-protection-when');box.append(el('span',text.slice(0,cut)),el('span',text.slice(cut+2)));return box;
    }
    // Status column: result of the last run first, then whether the schedule is on, then who owns the definition.
    function statusStack(def,type){
        const box=el('div',undefined,'zfsm-status-stack');
        if(def.owner==='external'){
            box.append(el('span',def.enabled?'Configured in Sanoid':'Disabled in Sanoid'),el('small','External: not tracked by Director'));
            return box;
        }
        if(type==='policy'&&!datasetPresent(def)){box.append(el('span','Dataset missing — execution blocked','zfsm-error'));return box;}
        if(def.last_job)box.append(status(type==='replication'?replicationOutcome(def):def.last_job.verified_outcome));else box.append(el('span','Not run yet','zfsm-protection-badge'));
        box.append(el('span','Schedule: '+(def.enabled===false?'paused':'on')));
        if(def.owner==='managed')box.append(el('small','Managed by ZFS Director'));
        return box;
    }
    function stateText(node){return [...node.childNodes].map(child=>child.textContent).filter(Boolean).join(' · ');}
    function definitionState(def){if(def.owner==='external')return el('span',def.enabled?'Configured in Sanoid':'Disabled in Sanoid');if(!datasetPresent(def))return el('span','Dataset missing — execution blocked','zfsm-error');const n=el('div',def.enabled?'Enabled':'Disabled');if(def.last_job)n.append(el('br'),status(def.last_job.verified_outcome));return n;}
    const retentionTiers=['frequently','hourly','daily','weekly','monthly','yearly'];
    function retention(def){const host=el('div'),counts=retentionTiers.map(t=>[t,policyValue(def,t)]),nonzero=counts.filter(([,v])=>v!==undefined&&v!==null&&v!==''&&Number(v)>0);host.append(el('span',nonzero.length?nonzero.map(([t,v])=>v+' '+t+' snapshots').join(' · '):counts.every(([,v])=>v!==undefined&&v!==null&&v!==''&&Number(v)===0)?'All retention counts are zero':'Sanoid defaults'));humanRows(details(host,'All retention counts'),counts.map(([t,v])=>[t[0].toUpperCase()+t.slice(1),v===undefined||v===null||v===''?'Sanoid default':Number(v)===0?'Off (0 snapshots)':v+' snapshots']));return host;}
    function sourceDetails(host,source){const info=details(host,'Source, schedule & ownership');humanRows(info,[['File',source.file],['Source type',({user_script:'User Script',cron:'Cron file',other:'Other source'})[source.source_kind]||'External source'],['Old source status',sourceState(source)],['Saved schedule',source.schedule||'Not recorded'],['Ownership',({managed:'Managed ownership recorded',needs_review:'Ownership needs review',external:'External'})[source.ownership_state]||'External'],['Managed definition',source.managed_definition?source.managed_definition.type+' · '+source.managed_definition.id:'None'],['Source ID',source.source_id||source.id],['SHA-256',source.source_sha256||'Not recorded']]);return info;}
    function externalSources(host,type){
        const groups=new Map();for(const source of data.scheduler.external||[]){if(type&&source.managed_definition?.type&&source.managed_definition.type!==type)continue;const id=source.source_id||source.file||source.id;if(!groups.has(id))groups.set(id,{...source,datasets:[]});const group=groups.get(id);group.datasets=[...new Set([...group.datasets,...(source.datasets||[])])];}
        if(!groups.size)return;const section=details(host,'External sources & ownership ('+groups.size+')');section.classList.add('zfsm-protection-external');const list=el('div',undefined,'zfsm-protection-source-list');
        for(const [id,source]of groups){const item=el('section',undefined,'zfsm-protection-source');item.dataset.externalSource=id;const heading=el('div',undefined,'zfsm-protection-heading');heading.append(el('strong',sourceTitle(source)),el('span',sourceState(source)+' · '+(source.ownership_state==='managed'?'Managed ownership recorded':'External'),'zfsm-protection-badge'));item.append(heading,el('p',(source.datasets.length?source.datasets.join(', '):'Dataset scope requires review'),'zfsm-muted'));const info=sourceDetails(item,source);if(source.transfer_reason)info.append(el('p',source.transfer_reason));item.append(btn(source.ownership_state==='managed'?'Inspect ownership':'Review transfer',()=>{if(source.ownership_state==='managed'){const h=modal('Recorded Managed ownership');h.append(el('p','Old source status: '+sourceState(source)));sourceDetails(h,source).open=true;notice(h,'The Managed definition is enabled separately after a fresh safety review.');h.append(btn('Review transfer',()=>externalTransfer(source,type)));}else externalTransfer(source,type);}));list.append(item);}section.append(list);
    }
    function field(host,name,label,value='',kind='text',choices){
        const wrap=el('label',undefined,'zfsm-field');wrap.append(el('span',label));let control;
        if(choices){control=el('select');for(const [v,t]of choices){const o=el('option',t);o.value=v;control.append(o);}control.value=String(value??'');}
        else{control=el(kind==='textarea'?'textarea':'input');if(kind!=='textarea')control.type=kind;if(kind==='checkbox')control.checked=Boolean(value);else control.value=String(value??'');}
        control.name=name;control.setAttribute('aria-label',label);if(kind==='number'){control.min='0';control.max='100000';control.step='1';control.placeholder='Inherited / default';}wrap.append(control);host.append(wrap);return control;
    }
    function scheduleInfo(value){
        const parts=String(value).trim().split(/\s+/),days=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
        if(parts.join(' ')==='* * * * *')return {mode:'automatic',text:'Every minute'};
        if(parts.join(' ')==='0 * * * *')return {mode:'hourly',text:'Every hour at :00'};
        if(parts.length===5&&/^\d{1,2}$/.test(parts[0])&&Number(parts[0])<60&&/^\d{1,2}$/.test(parts[1])&&Number(parts[1])<24&&parts[2]==='*'&&parts[3]==='*'){
            const time=parts[1].padStart(2,'0')+':'+parts[0].padStart(2,'0');
            if(parts[4]==='*')return {mode:'daily',time,text:'Every day at '+time};
            if(/^[0-7]$/.test(parts[4]))return {mode:'weekly',time,day:String(Number(parts[4])%7),text:'Every '+days[Number(parts[4])%7]+' at '+time};
        }
        return {mode:'custom',text:'Custom schedule (see Advanced)'};
    }
    function scheduleEditor(host,advanced,value,policy=false){
        const initial=scheduleInfo(value),section=el('section',undefined,'zfsm-protection-schedule');section.append(el('h3',policy?'When to check for snapshots':'When to run'));host.append(section);
        const grid=el('div',undefined,'zfsm-protection-fields');section.append(grid);
        // UX-007: a replication every minute is never a sensible preset; an existing one stays shown.
        const minute=policy?[['automatic','Automatic — check every minute']]:initial.mode==='automatic'?[['automatic','Every minute (current)']]:[];
        const mode=field(grid,'schedule_mode',policy?'Check schedule':'Run schedule',initial.mode,'text',[...minute,['hourly','Every hour'],['daily','Every day'],['weekly','Every week'],['custom','Custom schedule (Advanced)']]);
        const time=field(grid,'schedule_time','Time on server (24-hour)',initial.time||'03:00','time'),day=field(grid,'schedule_day','Day of week',initial.day||'0','text',['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'].map((name,n)=>[String(n),name]));
        const raw=field(advanced,'schedule','Custom schedule (five-field cron)',value),hint=el('p',undefined,'zfsm-muted');section.append(hint);
        advanced.append(el('p','Custom schedule uses minute, hour, day of month, month and day of week. Existing expressions are preserved until you change the schedule.','zfsm-muted'));
        function display(){time.parentNode.hidden=!['daily','weekly'].includes(mode.value);day.parentNode.hidden=mode.value!=='weekly';hint.textContent=scheduleInfo(raw.value).text+'. Server/system timezone, including daylight-saving rules. '+(policy?'Sanoid creates only snapshots due at each check; slower checks can miss shorter periods.':'Review and save do not run this job.');}
        function update(){if(mode.value==='automatic')raw.value='* * * * *';else if(mode.value==='hourly')raw.value='0 * * * *';else if(['daily','weekly'].includes(mode.value)){const [hour,minute]=time.value.split(':');raw.value=hour&&minute?Number(minute)+' '+Number(hour)+' * * '+(mode.value==='weekly'?day.value:'*'):'';}else advanced.open=true;display();}
        mode.addEventListener('change',update);time.addEventListener('input',update);time.addEventListener('change',update);day.addEventListener('change',update);
        raw.addEventListener('input',()=>{mode.value='custom';display();});raw.addEventListener('change',()=>{mode.value='custom';display();});display();
        return raw;
    }
    const snapshotTiming={hourly:['hourly_min'],daily:['daily_hour','daily_min'],weekly:['weekly_wday','weekly_hour','weekly_min'],monthly:['monthly_mday','monthly_hour','monthly_min'],yearly:['yearly_mon','yearly_mday','yearly_hour','yearly_min'],frequently:['frequent_period']};
    const periodNames={hourly:'Hourly',daily:'Daily',weekly:'Weekly',monthly:'Monthly',yearly:'Yearly',frequently:'Frequent'},weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'],months=['January','February','March','April','May','June','July','August','September','October','November','December'];
    function snapshotValues(value){const v={...(data?.snapshot_defaults||{}),...(data?.templates?.default||{})};for(const name of (value.use_template||'').split(','))Object.assign(v,data?.templates?.[name]||{});for(const [key,val]of Object.entries(value.effective||value))if(val!==null&&val!==undefined&&val!=='')v[key]=val;return v;}
    function snapshotClock(tier,v){
        const has=key=>v[key]!==null&&v[key]!==undefined&&v[key]!==''&&Number.isInteger(Number(v[key])),pad=key=>String(v[key]).padStart(2,'0');
        if(!snapshotTiming[tier].every(has))return periodNames[tier]+' · inherited time unavailable';
        if(tier==='frequently'){const n=Number(v.frequent_period);return n>=1&&n<=60?'Each hour at '+Array.from({length:Math.ceil(60/n)},(_,i)=>':'+String(i*n).padStart(2,'0')).join(', '):'Frequent · inherited interval unavailable';}
        if(tier==='hourly')return 'Hourly at :'+pad('hourly_min');
        const clock=pad(tier+'_hour')+':'+pad(tier+'_min');
        return tier==='daily'?'Daily at '+clock:tier==='weekly'?'Weekly on '+weekdays[Number(v.weekly_wday)]+' at '+clock:tier==='monthly'?'Monthly on day '+v.monthly_mday+' at '+clock:'Yearly on '+months[Number(v.yearly_mon)-1]+' '+v.yearly_mday+' at '+clock;
    }
    function policyWindows(value,effective){const v=effective||value.snapshot_effective||snapshotValues(value),units={hourly:'hours',daily:'days',weekly:'weeks',monthly:'× 31 days',yearly:'years',frequently:'frequent intervals'};return retentionTiers.filter(t=>v[t]!==''&&v[t]!==null&&v[t]!==undefined&&Number(v[t])>0).map(t=>v[t]+' '+units[t]+' ('+periodNames[t].toLowerCase()+')');}
    function policyCreation(value,effective){
        if(onOff(value.enabled)==='Off')return 'Paused';if(onOff(policyValue(value,'autosnap'))==='Off')return 'Off';
        const v=effective||value.snapshot_effective||snapshotValues(value),active=retentionTiers.filter(t=>Number(v[t])>0).map(t=>snapshotClock(t,v));return active.join('; ')||(retentionTiers.some(t=>v[t]===null||v[t]===undefined||v[t]==='')?'Uses inherited periods — check defaults':'Off — no periods enabled');
    }
    function policyDeletion(value,effective){
        if(value.owner==='external')return 'External native pruning '+onOff(policyValue(value,'autoprune'))+'; controlled outside Director.';
        if(onOff(value.enabled)==='Off')return 'Paused — no scheduled creation or deletion.';
        if(onOff(policyValue(value,'autoprune'))!=='On')return 'Off — snapshots remain until you delete them.';
        const v=effective||value.snapshot_effective||snapshotValues(value),windows=policyWindows(value,effective),zero=retentionTiers.filter(t=>v[t]!==undefined&&v[t]!==null&&v[t]!==''&&Number(v[t])===0).map(t=>periodNames[t]);
        // A scheduled check prunes only after a new snapshot, so without a period it never gets there.
        if(onOff(policyValue(value,'autosnap'))==='On'&&zero.length===retentionTiers.length)return 'On, but scheduled checks delete nothing while no period is enabled. Run now can still delete.';
        return 'On — '+(windows.length?'delete expired snapshots after '+windows.join(', ')+'. ':zero.length?'':'use inherited retention periods. ')+(zero.length?'No retention for disabled periods: '+zero.join(', ')+'. Existing snapshots verified as created by this policy in these periods are eligible for deletion at the next check. ':'')+'Only verified snapshots created by this policy are eligible; protected snapshots are kept.';
    }
    function policySummary(value,effective){
        const creation=policyCreation(value,effective),windows=policyWindows(value,effective);let text=(value.dataset||'Choose a dataset')+'. Snapshot creation: '+creation+'. Retention targets: '+(windows.join(', ')||'no positive retention periods')+'. ';
        if(value.owner==='external')return text+'External configuration: creation '+onOff(policyValue(value,'autosnap'))+'; native pruning '+onOff(policyValue(value,'autoprune'))+'. Director does not control these operations.';
        return text+'Old snapshot deletion: '+policyDeletion(value,effective);
    }
    // JOBS-009: a scheduled check is not listed in Jobs, so a failing one is shown on its policy.
    function checkFailure(def){const f=def.last_check_failure;return f&&typeof f.reason==='string'&&def.enabled!==false?f:null;}
    function checkFailureLine(def){const f=checkFailure(def);if(!f)return null;const p=el('p','⚠ Last check failed '+(f.times>1?f.times+' times since '+when(f.since):'at '+when(f.since))+': '+f.reason,'zfsm-error');p.dataset.checkFailure='';p.setAttribute('role','alert');return p;}
    function policySchedule(def){const n=el('div'),creation=policyCreation(def).split('; '),windows=policyWindows(def);n.dataset.policySchedule='';n.append(el('span',creation.slice(0,2).join('; ')),el('small','Retention: '+(windows.slice(0,2).join(', ')||'Inherited / off'),'zfsm-muted'),el('small',(def.owner==='external'?'External deletion: ':'Auto-delete: ')+(def.enabled===false?'Paused':onOff(policyValue(def,'autoprune'))),'zfsm-muted'));if(Math.max(creation.length,windows.length)>2){const more=details(n,'All periods');more.append(el('p',creation.join('; ')),el('p',windows.join(', ')));}const failure=checkFailureLine(def);if(failure)n.append(failure);return n;}
    function table(host,columns,rows){const wrap=el('div',undefined,'zfsm-protection-table-wrap'),table=el('table',undefined,'zfsm-protection-table'),thead=el('thead'),head=el('tr');for(const c of columns)head.append(el('th',c));thead.append(head);table.append(thead);const body=el('tbody');for(const row of rows)body.append(row);table.append(body);wrap.append(table);host.append(wrap);return body;}
    function row(values){const tr=el('tr');for(const v of values){const td=el('td');td.append(v?.nodeType?v:el('span',v??'Unknown'));tr.append(td);}return tr;}
    function actions(def,type){const controls=el('div',undefined,'zfsm-buttons'),missing=type==='policy'&&!datasetPresent(def),block=control=>{control.disabled=true;control.title='Dataset missing. Review this definition and choose an existing dataset first.';return control;};
        const inspectButton=btn('Inspect',()=>inspect(def,type));inspectButton.classList.add('zfsm-ghost');controls.append(inspectButton);
        if(def.owner!=='managed'){controls.append(el('span','External · read-only','zfsm-muted'));if(type==='policy'){const transfer=btn('Review ownership transfer',()=>importPolicy(def));controls.append(missing?block(transfer):transfer);if(missing)controls.append(el('span','Dataset missing; ownership transfer is unavailable.','zfsm-muted'));}return controls;}
        const edit=btn('Edit',()=>type==='policy'?policyEditor(def):replicationWizard(def));edit.classList.add('zfsm-ghost');if(type==='policy')edit.dataset.editPolicy=def.id;controls.append(edit);
        if(def.enabled){const run=btn('Run now',()=>runReview(def,type));run.classList.add('zfsm-secondary');controls.append(missing?block(run):run);}
        const toggle=btn(def.enabled?'Disable':'Enable',()=>controlReview(def,type,def.enabled?'disable':'enable'));toggle.classList.add('zfsm-ghost');const remove=btn(type==='policy'?'Remove policy':'Remove job',()=>controlReview(def,type,'remove'));remove.classList.add('zfsm-danger');controls.append(missing&&!def.enabled?block(toggle):toggle,remove);if(missing)controls.append(el('span','Dataset missing. Review and choose an existing dataset before running or enabling.','zfsm-muted'));return controls;
    }
    function inspect(def,type,host=modal(type==='policy'?'Snapshot policy details':'Replication details'),includeReason=true){if(type==='policy'){
            humanRows(host,[['Dataset',def.dataset],['Dataset present',def.dataset_present===null?'Not checked':datasetPresent(def)?'Yes':'No matching dataset in the current inventory'],['Scope',policyScope(def)],['Template',policyValue(def,'use_template')||'Sanoid defaults'],['Snapshot creation',onOff(policyValue(def,'autosnap'))],['Snapshot pruning',onOff(policyValue(def,'autoprune'))],['Owner',def.owner==='external'?'External Sanoid configuration':'ZFS Director'],['Configuration file',def.file||(def.owner==='managed'?'Managed by ZFS Director':'Not recorded')],['Scheduler checks',def.owner==='external'?'External scheduler — Director does not track when this configuration runs.':def.schedule+' (system timezone; Sanoid checks which snapshot tiers are due)'],['Last run',lastPolicyRun(def)],['Last snapshot',when(def.last_snapshot)],['Snapshot count',def.snapshot_count??'Unknown']]);notice(host,policySummary(def,def.snapshot_effective));host.append(el('h3','Snapshot retention'),retention(def));if(def.exclusions?.length)humanRows(host,[['Excluded datasets',def.exclusions.join(', ')]]);
        }else humanRows(host,[['Source',def.source],['Destination',(def.mode==='remote'?def.user+'@'+def.host+':':'')+def.target],['Schedule',zfsmScheduleWords(def.schedule)],['Owner',def.owner==='external'?'External':'ZFS Director'],['State',def.enabled?'Enabled':'Disabled'],['Missed-run alert',missedAlertText(def)],['Verified result',outcomes[replicationOutcome(def)]||'Unknown'],['Last verified',lastVerified(def)],['Checkpoint lag',def.last_job?.verification?.lag_seconds==null?'Unknown':def.last_job.verification.lag_seconds+' s']]);const currentReason=includeReason&&type==='replication'?protectionReasonSummary(def,type):'';if(currentReason)notice(host,currentReason);pre(details(host,'Technical details'),'Recorded definition',def);if(def.owner==='external')notice(host,'This configuration is owned outside Director. Its file is unchanged. Last execution is not tracked by Director.');if(def.last_job)showJob(details(host,'Last recorded Director run'),def.last_job);}
    function showJob(host,job){const warning=zfsmProtectionJobWarning(job);host.append(status(job.verified_outcome||'unknown'));if(warning)notice(host,warning.summary).dataset.severity='warning';host.append(el('p','Job ID: '+job.id),el('p','Stage: '+(job.stage||'Unknown')),el('p','Exit code: '+(job.verification?.exit_code??'Unknown')),...(warning?[]:[el('p',zfsmProtectionReasonText(job.verification?.reason||job.error||'Outcome has not yet been verified.',job.target||job.definition?.target||''))]));pre(host,'Verification evidence',job.verification||{});pre(host,'Recorded stage history',job.stage_history||[]);if(['queued','running'].includes(job.state))host.append(btn('Cancel run',async()=>{const revision=generation,activeDialog=dialog;try{await request({cmd:'protectioncancel',job_id:job.id});if(stopped||revision!==generation||dialog!==activeDialog||!host.isConnected)return;close();await navigate('jobs');}catch(e){if(!stopped&&revision===generation&&dialog===activeDialog&&host.isConnected)notice(host,e.message,true);}}));else{const def=(job.type==='policy'?data.policies:data.replications).find(d=>d.id===job.definition_id&&d.owner==='managed'&&d.enabled);if(def)host.append(btn('Retry after inspection',()=>runReview(def,job.type)));}}
    function jobs(host){host.append(el('h2','Jobs & History'),el('p','Runs are recorded in Jobs. Process exit and verified outcome are separate.','zfsm-muted'));
        const links=el('div',undefined,'zfsm-buttons');if(options.onJobs)links.append(btn('Open all Jobs',options.onJobs));host.append(links);
        table(host,['Started / Job','Source → target','Stage','Verified outcome','Exit code','Details'],data.jobs.map(j=>{const details=btn('View run',()=>{const h=modal('Protection run');showJob(h,j);});return row([when(j.started_at||j.created)+' · '+j.id,j.source+(j.target?' → '+j.target:''),j.stage||'Unknown',status(j.verified_outcome),el('span','Exit code: '+(j.verification?.exit_code??'Unknown')),details]);}));
        for(const j of data.jobs)if(j.verification?.reason){const warning=zfsmProtectionJobWarning(j),message=notice(host,warning?warning.title+': '+warning.summary:outcomes[j.verified_outcome]+': '+zfsmProtectionReasonText(j.verification.reason,j.target||j.definition?.target||''),!['completed','completed_with_warnings','up_to_date','skipped'].includes(j.verified_outcome));if(warning)message.dataset.severity='warning';}if(!data.jobs.length)notice(host,'No protection runs recorded.');
    }
    function overview(host){host.append(el('h2','Protection overview'),el('p','Snapshot freshness and verified replication are different. A local snapshot is not a backup.','zfsm-muted'));
        const present=data.policies.filter(datasetPresent),missingManaged=data.policies.filter(p=>p.owner==='managed'&&!datasetPresent(p)),cards=el('div',undefined,'zfsm-protection-cards');for(const [label,value]of [['Snapshot policies',present.length],['Managed replication jobs',data.replications.length],['Needs attention',missingManaged.length+data.jobs.filter(j=>['blocked','failed','interrupted','recovery_required','unknown'].includes(j.verified_outcome)).length]]){const card=el('section',undefined,'zfsm-protection-card');card.append(el('h3',label),el('strong',value));cards.append(card);}if(!compact())host.append(cards);
        const split=el('div',undefined,'zfsm-protection-cards'),inventory=el('section',undefined,'zfsm-protection-card'),engines=el('section',undefined,'zfsm-protection-card');inventory.append(el('h3','Configured snapshot policies'));
        for(const p of [...present,...missingManaged]){const line=el('div',undefined,'zfsm-protection-summary');line.append(el('strong',p.dataset),definitionState(p),el('small',lastPolicyRun(p)));inventory.append(line);}
        engines.append(el('h3','Engines & schedule ownership'),el('p','Sanoid '+(detection.sanoid?.version||'Unknown')),el('p','Syncoid '+(detection.syncoid?.version||'Unknown')),el('p','Director manages its saved schedules. External schedules keep their own owner.'),btn('Open integration settings',()=>navigate('settings')));humanRows(details(engines,'Scheduler technical details'),[['Mechanism',data.scheduler.mechanism||data.scheduler.owner]]);split.append(inventory,engines);host.append(split);
        const recent=el('section',undefined,'zfsm-protection-card');recent.append(el('h3','Latest activity'));for(const j of data.jobs.slice(0,5)){const line=el('div',undefined,'zfsm-protection-summary');line.append(el('span',j.source),status(j.verified_outcome),btn('Inspect run',()=>{const h=modal('Protection run');showJob(h,j);}));recent.append(line);}if(!data.jobs.length)notice(recent,'No verified runs yet.');host.append(recent);externalSources(host);
    }
    function heading(host,title,subtitle,action,callback){const head=el('header',undefined,'zfsm-protection-heading'),text=el('div');text.append(el('h2',title),el('p',subtitle,'zfsm-muted'));head.append(text);if(action){const primary=btn(action,callback);primary.classList.add('zfsm-primary');head.append(primary);}host.append(head);}
    function metrics(host,values){if(compact())return;const cards=el('div',undefined,'zfsm-protection-metrics');for(const [label,value]of values){const card=el('section',undefined,'zfsm-protection-card');card.append(el('h3',label),el('strong',value));cards.append(card);}host.append(cards);}
    function rowTitle(title,subtitle,technical=false){const n=el('div',undefined,'zfsm-protection-row-title'),strong=el('strong',title);if(technical)strong.classList.add('zfsm-value-technical');n.append(strong);if(subtitle){const small=el('small',undefined,'zfsm-muted');if(subtitle.nodeType)small.append(subtitle);else small.textContent=String(subtitle);n.append(small);}return n;}
    function inspectorSummary(host,def,type){if(type==='policy'){humanRows(host,[['Name',def.name||def.dataset],['Status',stateText(definitionState(def))],['Snapshot creation',policyCreation(def)],['Old snapshot deletion',policyDeletion(def)],['Last run',lastPolicyRun(def)],['Last snapshot',when(def.last_snapshot)]]);}else{humanRows(host,[['Destination',(def.mode==='remote'?def.user+'@'+def.host+':':'')+def.target],['Schedule',zfsmScheduleWords(def.schedule)],['Status',def.enabled===false?'Disabled':outcomes[type==='replication'?replicationOutcome(def):def.last_job?.verified_outcome]||'Unknown'],['Last verified',lastVerified(def)],['Checkpoint lag',def.last_job?.verification?.lag_seconds==null?'Unknown':def.last_job.verification.lag_seconds+' s']]);const reason=protectionReasonSummary(def,type);if(reason)notice(host,reason);}
        host.append(el('p',type==='policy'?'A policy never deletes snapshots made by hand, held snapshots or snapshots that replication still needs.':'Director keeps the copy and its snapshots read-only, unless you set readonly=off on the copy or the last run says that it stays writable. A run counts as done only after the destination is checked.','zfsm-protection-footer'));inspect(def,type,details(host,'Configuration & ownership'),false);
    }
    function definitionList(host,type,items,columns,values){const layout=el('div',undefined,'zfsm-protection-main'),panel=el('section',undefined,'zfsm-protection-list');layout.dataset.compact=String(compact());const title=el('div',undefined,'zfsm-protection-panel-title');title.append(el('strong',type==='policy'?'Snapshot policies':'Replication jobs'),el('span',items.length+' displayed','zfsm-muted'));panel.append(title);layout.append(panel);host.append(layout);let inspector;
        if(!compact()){inspector=el('aside',undefined,'zfsm-protection-inspector');inspector.dataset.protectionInspector='';inspector.setAttribute('aria-label',type==='policy'?'Selected policy':'Selected replication');layout.append(inspector);}
        const trs=[];function show(def,open=false){selected[type]=def?.id??null;for(const tr of trs){const active=tr.dataset.definitionId===selected[type];tr.classList.toggle('is-selected',active);tr.setAttribute('aria-selected',String(active));}if(!def){if(inspector)inspector.replaceChildren(el('p','Select a '+(type==='policy'?'policy':'job')+'.','zfsm-muted'));return;}
            if(inspector&&!compact()&&!mobile()){inspector.replaceChildren();const head=el('header',undefined,'zfsm-protection-inspector-head');head.append(el('strong',type==='policy'?def.dataset:def.name),el('span',def.owner==='external'?'External':'Managed','zfsm-protection-badge'));inspector.append(head);const body=el('div',undefined,'zfsm-protection-inspector-body');inspectorSummary(body,def,type);body.append(actions(def,type));inspector.append(body);}else if(open){inspect(def,type);dialog.append(actions(def,type));}}
        const rows=items.map(def=>{const tr=row(values(def));tr.dataset.definitionId=def.id;tr.dataset[type==='policy'?'policyId':'replicationId']=def.id;tr.tabIndex=0;tr.setAttribute('aria-label',(type==='policy'?'Policy ':'Replication ')+(def.name||def.dataset));for(let i=0;i<tr.cells.length;i++)tr.cells[i].dataset.label=columns[i];tr.addEventListener('click',event=>{if(event.target.closest('button,a,input,select,summary,details'))return;show(def,true);});tr.addEventListener('keydown',event=>{if(event.target!==tr||!['Enter',' '].includes(event.key))return;event.preventDefault();show(def,true);});trs.push(tr);return tr;});table(panel,columns,rows);if(!items.length)notice(panel,'No matching '+(type==='policy'?'policies.':'replication jobs.'));panel.append(el('p','Select a row for details and reviewed actions.','zfsm-protection-footer'));show(items.find(d=>d.id===selected[type])||items[0]);return {show};
    }
    function policies(host){heading(host,'Snapshot Policies','Create snapshots on schedule and choose when old snapshots are deleted.','New policy',()=>policyEditor());
        const present=data.policies.filter(datasetPresent);metrics(host,[['Snapshot policies',present.length],['Managed policies',present.filter(p=>p.owner==='managed').length],['Needs attention',data.policies.filter(p=>p.owner==='managed'&&(!datasetPresent(p)||checkFailure(p))).length]]);
        const tools=el('div',undefined,'zfsm-protection-toolbar'),search=field(tools,'policy_search','Search dataset / template','','search'),owner=field(tools,'policy_owner','Owner','','text',[['','All owners'],['managed','Managed'],['external','External']]);host.append(tools);const results=el('div');host.append(results);
        const draw=()=>{results.replaceChildren();const filtered=data.policies.filter(p=>(!owner.value||p.owner===owner.value)&&JSON.stringify([p.name,p.dataset,p.use_template,p.effective]).toLowerCase().includes(search.value.toLowerCase()));const drawTable=(target,items)=>definitionList(target,'policy',items,['Dataset / policy','Creation, retention & deletion','Last execution','Status'],p=>{const counts=policySchedule(p);return [rowTitle(p.dataset,(p.name||'Sanoid policy')+(p.recursive?' · includes descendants':''),true),counts,lastPolicyRunCell(p),statusStack(p,'policy')];});drawTable(results,filtered.filter(p=>datasetPresent(p)||p.owner==='managed'));const missing=filtered.filter(p=>p.owner!=='managed'&&!datasetPresent(p));if(missing.length){const archived=details(results,'Configuration entries without matching datasets ('+missing.length+')');notice(archived,'These may be examples or outdated configuration entries. No matching dataset was found in the current inventory; the configuration file is unchanged.');drawTable(archived,missing);}};search.addEventListener('input',draw);owner.addEventListener('change',draw);draw();externalSources(host,'policy');host.append(el('p','Only snapshots that a policy created itself are deleted when they expire.','zfsm-protection-footer'));
    }
    function replications(host){heading(host,'Replication','Local and remote ZFS replication with verified receiver evidence. Copies and their snapshots are kept read-only.','New replication',()=>replicationWizard());metrics(host,[['Replication jobs',data.replications.length],['Verified complete',data.replications.filter(r=>['completed','up_to_date'].includes(r.last_job?.verified_outcome)).length],['Needs attention',data.replications.filter(r=>['blocked','failed','interrupted','recovery_required','unknown'].includes(replicationOutcome(r))).length]]);
        const tools=el('div',undefined,'zfsm-protection-toolbar'),search=field(tools,'replication_search','Search replication jobs','','search'),filter=field(tools,'replication_status','Job status','','text',[['','All statuses'],['enabled','Enabled'],['disabled','Disabled'],['attention','Needs attention']]);host.append(tools);const results=el('div');host.append(results);const draw=()=>{results.replaceChildren();const items=data.replications.filter(r=>(!search.value||[r.name,r.source,r.target].join(' ').toLowerCase().includes(search.value.toLowerCase()))&&(!filter.value||(filter.value==='enabled'?r.enabled!==false:filter.value==='disabled'?r.enabled===false:['blocked','failed','interrupted','recovery_required','unknown'].includes(replicationOutcome(r)))));definitionList(results,'replication',items,['Job / source','Destination','Last verified','Status'],r=>{const sourceSubtitle=el('span');sourceSubtitle.append(el('span',r.source,'zfsm-value-technical'),el('span',' · '+zfsmScheduleWords(r.schedule)));return [rowTitle(r.name,sourceSubtitle),rowTitle((r.mode==='remote'?r.user+'@'+r.host+':':'')+r.target,r.mode==='remote'?'Remote SSH':'Local',true),verifiedCell(r),statusStack(r,'replication')];});};search.addEventListener('input',draw);filter.addEventListener('change',draw);draw();externalSources(host,'replication');host.append(el('p','A run is marked completed only after Director checks that the destination really received the new snapshots.','zfsm-protection-footer'));
    }
    function settings(host){host.append(el(options.embeddedNavigation?'h3':'h2','Sanoid / Syncoid Integration'));const cards=el('div',undefined,'zfsm-protection-cards'),plugin=el('section',undefined,'zfsm-protection-card'),state=el('section',undefined,'zfsm-protection-card');
        plugin.append(el('h3','External plugin'),el('p',detection.installed?'Installed':'Not installed'),el('p','State: '+detection.state));for(const name of ['sanoid','syncoid']){const line=el('p'),labelText=name+': ',valueText=binaryState(name);line.append(doc.createTextNode(labelText));for(const part of valueText.split(/(\/[^\s·]+)/)){if(!part)continue;line.append(part.startsWith('/')?el('code',part):doc.createTextNode(part));}plugin.append(line);}
        const enabled=field(plugin,'integration_enabled','Allow ZFS Director to manage Sanoid / Syncoid',detection.enabled,'checkbox');enabled.parentNode.classList.add('zfsm-protection-permission');enabled.parentNode.prepend(enabled);plugin.append(el('p','This allows Director to inspect configuration and create reviewed Managed definitions. It does not start jobs or change existing schedules. Each Managed job is enabled separately after review.','zfsm-muted'));enabled.disabled=!detection.compatible;enabled.addEventListener('change',async()=>{enabled.disabled=true;try{await request({cmd:'protectionsettings',enabled:enabled.checked?'1':'0'});await render('settings');}catch(e){notice(plugin,e.message,true);enabled.checked=detection.enabled;enabled.disabled=!detection.compatible;}});
        if(detection.installed&&!detection.enabled)notice(plugin,detection.compatible?'Sanoid / Syncoid integration is disabled. Turn on “Allow ZFS Director to manage Sanoid / Syncoid” above to inspect and manage protection.':'Sanoid / Syncoid integration cannot be turned on until the problems shown below are resolved.');
        const diagnosticActions=el('div',undefined,'zfsm-buttons zfsm-protection-diagnostics');diagnosticActions.append(btn('Recheck Sanoid / Syncoid',()=>render('settings')));const test=btn('Validate Sanoid configuration',async()=>{test.disabled=true;try{const r=await request({cmd:'protectiontest'});notice(plugin,r.message||'Sanoid configuration validation returned no summary.',r.valid===false);}catch(e){notice(plugin,e.message,true);}finally{test.disabled=false;}});test.disabled=!(detection.visible&&detection.compatible);diagnosticActions.append(test);plugin.append(diagnosticActions);state.append(el('h3','Safety & diagnostics'));const rules=details(state,'Integration rules');rules.append(el('p','Detection checks the installed Unraid plugin, trusted binaries, versions and safety capabilities.'),el('p','Disabling integration blocks managed execution. Existing cron entries and External jobs are not changed.'),el('p','Director does not install or update the external plugin.'),el('p','External configurations and scripts are read-only until a reviewed ownership transfer.'));
        state.append(el('p','Configuration: '+(detection.configuration_status?.message||'Unknown')),el('p','Scheduler: '+(detection.scheduler_status?.available?'Unraid update_cron available':'Unavailable / not verified')));cards.append(plugin,state);host.append(cards);
        const compatibility=el('section',undefined,'zfsm-protection-card zfsm-compatibility');compatibility.append(el('h3','Compatibility & diagnostics'),el('p','Read-only versions and a sanitized support bundle for troubleshooting. No secrets or file contents are included.','zfsm-muted'));
        const compatibilityReport=el('dl',undefined,'zfsm-properties');compatibilityReport.hidden=true;
        const compatibilityResult=el('p','','zfsm-muted');compatibilityResult.setAttribute('role','status');compatibilityResult.setAttribute('aria-live','polite');
        const checkCompatibility=btn('Check compatibility',async()=>{checkCompatibility.disabled=true;try{const answer=await request({cmd:'compatreport'});if(!answer||typeof answer!=='object'||Array.isArray(answer))throw Error('Invalid compatibility report');compatibilityReport.replaceChildren();for(const [label,key]of [['Plugin','plugin'],['PHP','php'],['Kernel','kernel'],['Unraid','unraid'],['OpenZFS','openzfs'],['Sanoid','sanoid'],['Syncoid','syncoid'],['Architecture','architecture']])compatibilityReport.append(el('dt',label),el('dd',String(answer[key]??'Unknown')));compatibilityReport.hidden=false;compatibilityResult.textContent='Collected '+String(answer.collected_at||'now');compatibilityResult.className='zfsm-muted';}catch(e){compatibilityResult.textContent='Compatibility report unavailable: '+e.message;compatibilityResult.className='zfsm-error';}finally{checkCompatibility.disabled=false;}});
        const downloadBundle=btn('Download diagnostic bundle',async()=>{downloadBundle.disabled=true;try{const answer=await request({cmd:'diagnosticsbundle'});if(!answer||typeof answer!=='object'||Array.isArray(answer))throw Error('Invalid diagnostic bundle');const blob=new Blob([JSON.stringify(answer,null,2)],{type:'application/json'});const url=URL.createObjectURL(blob);const link=doc.createElement('a');link.href=url;link.download='zfs-director-diagnostics-'+String(answer.generated_at||'now').replace(/[^0-9A-Za-z]+/g,'-').replace(/^-|-$/g,'')+'.json';doc.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);compatibilityResult.textContent='Support bundle downloaded.';compatibilityResult.className='zfsm-notice';}catch(e){compatibilityResult.textContent='Diagnostic bundle unavailable: '+e.message;compatibilityResult.className='zfsm-error';}finally{downloadBundle.disabled=false;}});
        const compatibilityActions=el('div',undefined,'zfsm-buttons');compatibilityActions.append(checkCompatibility,downloadBundle);compatibility.append(compatibilityActions,compatibilityReport,compatibilityResult);host.append(compatibility);
        for(const issue of detection.issues||[])notice(host,issue,true);
        trustHelp(host);
        if(detection.visible&&detection.compatible)sshKeys(host);
    }
    function binaryState(name){const info=detection[name];if(info)return (info.version||'Unknown')+' · '+(info.path||'Not detected');
        const file=detection.trust?.files?.[name];if(file?.status==='missing')return 'Not found';if(file?.path)return 'Found at '+file.path+' · '+(file.status==='untrusted'?'not trusted':'version not checked');return 'Unknown · Not detected';}
    function trustHelp(host){const trust=detection.trust;if(!trust?.problems?.length)return;
        const card=el('section',undefined,'zfsm-protection-card zfsm-protection-trust');card.append(el('h3','How to fix untrusted Sanoid files'),el('p','ZFS Director runs Sanoid and Syncoid as root, so only root may be able to change them, their default settings and the folders above them.'));
        card.append(el('p','First update the Sanoid plugin on the Plugins page (for unRAID6-Sanoid, version 2.3.0a or newer sets safe permissions), then press “Recheck Sanoid / Syncoid”.'));
        if(trust.command)card.append(el('p','If paths are still listed, run this command in the Unraid terminal and press the button again:'),el('pre',trust.command),el('p','Unraid installs plugins again at every boot. If the problem comes back after a reboot, add this command on its own line, exactly as shown, to the end of /boot/config/go.','zfsm-muted'),el('p','Anyone who could write to these paths could have changed the files. If you do not trust everyone who had that access, update the Sanoid plugin and restart the server so the plugins are installed again.','zfsm-muted'));
        if(trust.manual)card.append(el('p',(trust.command?'The command does not fix every item listed above. ':'')+'Check the listed paths and correct their owner, type or permissions yourself.'));
        host.append(card);}
    // UX-006: register the SSH key a remote replication logs in with. Only file paths are
    // stored; the key itself never leaves its file.
    async function sshKeys(host){
        const card=el('section',undefined,'zfsm-protection-card zfsm-ssh-keys');card.append(el('h3','SSH keys for remote replication'),el('p','A remote replication logs in to the other server with an SSH key. Director keeps only the paths to the key and to known_hosts, never the key itself.','zfsm-muted'));host.append(card);
        const body=el('div');card.append(body);body.append(el('p','Loading SSH keys…','zfsm-muted'));
        let list;try{list=(await request({cmd:'protectioncredentiallist'})).credentials||[];}catch(e){body.replaceChildren();notice(body,e.message,true);return;}
        body.replaceChildren();
        if(list.length){
            const items=el('ul',undefined,'zfsm-ssh-list');
            for(const c of list){const item=el('li',undefined,'zfsm-ssh-key'),head=el('div',undefined,'zfsm-ssh-key-head');head.append(el('strong',c.name),el('span',c.usable?'Ready':'Not usable',c.usable?'zfsm-status-ok':'zfsm-status-bad'));item.append(head);
                const files=el('dl',undefined,'zfsm-ssh-files');files.append(el('dt','Private key'),el('dd',c.keyfile),el('dt','known_hosts'),el('dd',c.known_hosts));item.append(files);
                if(c.problem)item.append(el('p',c.problem,'zfsm-error'));if(c.usable&&!c.persistent)item.append(el('p','In RAM: lost at reboot. Keep the files on the flash drive under /boot.','zfsm-error'));
                const foot=el('div',undefined,'zfsm-ssh-key-foot');foot.append(el('span',c.used_by.length?'Used by: '+c.used_by.join(', '):'Not used by any replication','zfsm-muted'));
                const remove=btn('Remove',async()=>{remove.disabled=true;try{await request({cmd:'protectioncredentialremove',name:c.name});await render('settings');}catch(e){notice(item,e.message,true);remove.disabled=false;}});remove.setAttribute('aria-label','Remove SSH key '+c.name);if(c.used_by.length){remove.disabled=true;remove.title='Choose another key in '+c.used_by.join(', ')+' first.';}foot.append(remove);item.append(foot);items.append(item);}
            body.append(items);
        }else body.append(el('p','No SSH keys are registered yet. Remote replication needs one.'));
        const add=details(body,list.length?'Add another SSH key':'Add SSH key');add.open=!list.length;
        const steps=el('ol',undefined,'zfsm-ssh-steps');for(const text of ['Create a key on this server (no passphrase): ssh-keygen -t ed25519 -N "" -f /boot/config/ssh/zfs-director/id_ed25519','Add the line from id_ed25519.pub to ~/.ssh/authorized_keys of the user on the other server.','Save the other server\'s host key, then compare its fingerprint with the one on that server: ssh-keyscan -p 22 HOST > /boot/config/ssh/zfs-director/known_hosts','Enter the two paths below. Keep both files on the flash drive under /boot: /root is in RAM and is cleared at reboot.'])steps.append(el('li',text));add.append(steps);
        const form=el('div',undefined,'zfsm-protection-fields');add.append(form);
        const name=field(form,'credential_name','Name');name.placeholder='backup-server';const key=field(form,'credential_keyfile','Private key file');key.placeholder='/boot/config/ssh/zfs-director/id_ed25519';const known=field(form,'credential_known_hosts','known_hosts file');known.placeholder='/boot/config/ssh/zfs-director/known_hosts';
        const result=el('div');add.append(result);const actions=el('div',undefined,'zfsm-buttons');add.append(actions);
        const save=btn('Add SSH key',async()=>{result.replaceChildren();if(!name.value.trim()||!key.value.trim()||!known.value.trim()){notice(result,'Enter a name and both file paths.',true);return;}save.disabled=true;try{const r=await request({cmd:'protectioncredentialsave',name:name.value.trim(),keyfile:key.value.trim(),known_hosts:known.value.trim()});if(r.warning){notice(result,r.warning,true);save.disabled=false;const revision=generation;setTimeout(()=>{if(!stopped&&revision===generation)render('settings');},2500);return;}await render('settings');}catch(e){notice(result,e.message,true);save.disabled=false;}});actions.append(save);
    }
    function editorBase(title){const host=modal(title),form=el('form'),grid=el('div',undefined,'zfsm-protection-fields'),review=el('section'),errors=el('div'),buttons=el('div',undefined,'zfsm-buttons');form.addEventListener('submit',e=>e.preventDefault());form.append(grid,errors,review,buttons);host.append(form);return {host,form,grid,review,errors,buttons,revision:0};}
    function reviewedSave(editor,preview,command,label){
        if(!preview.preview_id||!preview.token||!preview.review||typeof preview.review.type!=='string')throw Error('A fresh signed backend review is required.');
        const version=editor.revision,r=preview.review,v=r.value||{},summary=el('dl',undefined,'zfsm-protection-review'),transfer=r.type==='external_transfer';
        if(command==='protectionexternaltransfer'&&(!transfer||v.enabled!==false||v.autoprune===true))throw Error('A disabled Managed definition requires a fresh ownership review.');
        const rows=r.type.startsWith('policy')||(transfer&&v.dataset)?[['Dataset',v.dataset],['Scope',v.recursive===true?'Dataset and descendants':'This dataset only'],['Effective scope',(r.scope||[]).join(', ')],['Scheduler checks',scheduleInfo(v.schedule).text+' (server/system timezone)'],['Owner','Director Managed'],['Protected snapshots',(r.protected_snapshots||[]).length]]:[['Source',v.source],['Destination',(v.mode==='remote'?v.user+'@'+v.host+':':'')+(v.target||'Unknown')],['Schedule',scheduleInfo(v.schedule).text+' (server/system timezone)'],['Missed-run alert',v.missed_alert===false?'Off':'On'],['Owner','Director Managed'],['Recursive',v.recursive?'Yes':'No'],['Copy and its snapshots','Read-only, unless you set readonly=off on the copy'],['Protect foreign data','On — changed files are never rolled back'],['Receive unmounted','Yes'],['Resume',r.capabilities?.resume?'Verified available':v.resume?'Requires capability verification':'Disabled']];
        if(transfer){rows.push(['Created state','Disabled — enable separately after safety review'],['Old source status',sourceState(r.source||{})],['Old schedule',r.source?.schedule||'Unknown']);for(const [name,guid]of Object.entries(r.guids||{}))rows.push(['Dataset GUID · '+name,guid]);sourceDetails(editor.review,r.source||{});}
        if(r.type.startsWith('policy')||(transfer&&v.dataset)){const plain=notice(editor.review,policySummary(v,r.snapshot_effective));plain.dataset.reviewPolicySummary='';editor.review.append(el('p','Server timezone. Overdue snapshots may be created at the next scheduled check.','zfsm-muted'));}
        const technicalRows=[],routineWarnings=new Set(['Native naming does not establish ownership. Automatic pruning requires verified GUID provenance.','Pruning rechecks GUID, holds, clones and replication references at execution.','Configuration save does not run a job.']);
        for(const [name,value]of rows){if(r.type.startsWith('policy')&&['Effective scope','Scheduler checks','Owner'].includes(name))technicalRows.push([name,value]);else{const dd=el('dd',value??'Unknown');if(typeof zfsmTechnicalValue==='function'&&zfsmTechnicalValue(name,value))dd.classList.add('zfsm-value-technical');summary.append(el('dt',name),dd);}}editor.review.append(summary);
        const routine=(r.warnings||[]).filter(w=>r.type.startsWith('policy')&&routineWarnings.has(w));if(technicalRows.length||routine.length){const advanced=details(editor.review,'Advanced review details');if(technicalRows.length)humanRows(advanced,technicalRows);for(const w of routine)notice(advanced,w);}
        for(const warning of r.warnings||[])if(!routine.includes(warning))notice(editor.review,warning);
        if(r.external_diff)pre(editor.review,'Ownership transfer diff',r.external_diff);
        if(r.native_plan){const count=r.native_plan.would_create.length;notice(editor.review,'Sanoid preview: '+count+' snapshot'+(count===1?'':'s')+' due now. Saving does not run the policy.');const native=details(editor.review,'Snapshot & retention evidence');pre(native,'Native snapshot creation preview',count?r.native_plan.would_create.join('\n'):'No snapshot is due at this preview time.');pre(native,'Native retention preview',r.native_plan.retention);}
        if(r.config){pre(details(editor.review,'Configuration preview'),'Reviewed configuration',r.config);if(r.previous)pre(details(editor.review,'Compare previous configuration'),'Previous configuration',r.previous);}
        if(r.protected_snapshots?.length){const protectedList=el('details');protectedList.append(el('summary','Protected snapshots ('+r.protected_snapshots.length+')'));pre(protectedList,'Foreign / unowned — retained',r.protected_snapshots.join('\n'));editor.review.append(protectedList);}
        if(r.inspection){const s=r.inspection.source||{},t=r.inspection.target||{};for(const [path,src]of Object.entries(s)){const common=Object.keys(src.snapshots||{}).filter(guid=>Object.hasOwn(t[path]?.snapshots||{},guid)).at(-1);const line=el('p',(path||'Root dataset')+' · source dataset GUID '+src.guid+' · destination '+(t[path]?.guid||'New')+' · last common snapshot GUID '+(common||'None'));editor.review.append(line);}}
        if(r.argv){const advanced=el('details');advanced.append(el('summary','Exact native arguments'));pre(advanced,'Verified arguments',r.argv.join('\n'));editor.review.append(advanced);}
        for(const old of editor.buttons.querySelectorAll('[data-review-save]'))old.remove();
        const save=btn(label,async()=>{if(dialog!==editor.host||save.disabled)return;if(editor.revision!==version){notice(editor.errors,'Inputs changed. Preview again before saving.',true);return;}const controls=[...editor.buttons.querySelectorAll('button')].map(b=>[b,b.disabled]);for(const [b]of controls)b.disabled=true;try{const answer=await request({cmd:command,preview_id:preview.preview_id,token:preview.token});if(!answer.succeeded||!Object.keys(answer.succeeded).length)throw Error('Save result was not confirmed. Inspect current state and preview again.');if(dialog!==editor.host)return;close();await render(screen);if(answer.scheduler_warning)notice(root,answer.scheduler_warning,true);}catch(e){if(dialog!==editor.host)return;notice(editor.errors,e.message,true);editor.revision++;save.remove();for(const [b,disabled]of controls)if(b!==save)b.disabled=disabled;editor.onSaveFailure?.();}});save.dataset.reviewSave='';editor.buttons.append(save);return save;
    }
    function policyEditor(existing){const e=editorBase(existing?'Edit snapshot policy':'Create snapshot policy'),p=existing||{hourly:24,daily:7,frequently:0,weekly:0,monthly:0,yearly:0,hourly_min:0,daily_hour:3,daily_min:0},fields={};
        e.host.dataset.policyEditor='';const step=notice(e.form,'Step 1 of 2 · Choose settings. Next, review and '+(existing?'save your changes.':'create the policy.'));e.form.prepend(step);
        fields.enabled=field(e.grid,'enabled','Policy active',p.enabled??true,'checkbox');fields.enabled.parentNode.classList.add('zfsm-policy-active');
        fields.name=field(e.grid,'name','Policy name',p.name||'Snapshot policy');fields.dataset=datasetField(e.grid,'dataset','Dataset',p.dataset||'');
        const periods=el('section',undefined,'zfsm-protection-periods');periods.append(el('h3','When to create snapshots'));e.grid.append(periods);fields.autosnap=field(periods,'autosnap','Create snapshots on schedule',p.autosnap??true,'checkbox');notice(periods,'Choose periods, creation times and retention targets. Times use the server clock.');
        const more=details(periods,'More periods'),rows={},periodControls={},lastRetention={},timingControls={},read=()=>Object.fromEntries(Object.entries(fields).map(([name,c])=>[name,c.type==='checkbox'?c.checked:c.value]));
        const units={hourly:'hours',daily:'days',weekly:'weeks',monthly:'31-day periods',yearly:'years',frequently:'intervals'};
        for(const tier of ['hourly','daily','weekly','monthly','yearly','frequently']){
            const row=el('section',undefined,'zfsm-policy-period');row.dataset.snapshotPeriod=tier;rows[tier]=row;const check=field(row,tier+'_enabled',periodNames[tier],false,'checkbox');check.parentNode.classList.add('zfsm-policy-period-toggle');check.parentNode.prepend(check);periodControls[tier]=check;periods.insertBefore(row,more);
            const clock=el('div',undefined,'zfsm-policy-clock');row.append(clock);const controls=[];timingControls[tier]=controls;
            for(const key of snapshotTiming[tier]){fields[key]=field(row,key,key,p[key]??'','hidden');fields[key].parentNode.hidden=true;}
            function choice(name,label,key,choices){const c=field(clock,name,label,'','text',[['','Use inherited value'],...choices]);controls.push([c,[key]]);const update=()=>{fields[key].value=c.value;};c.addEventListener('input',update);c.addEventListener('change',update);return c;}
            if(tier==='frequently'){
                const choices=[1,2,3,4,5,6,10,12,15,20,30,60];const current=Number(snapshotValues(p).frequent_period);if(current>0&&!choices.includes(current))choices.push(current);
                choice('frequent_interval','Create every (minutes within each hour)','frequent_period',choices.sort((a,b)=>a-b).map(n=>[String(n),String(n)]));
            }else{
                if(tier==='weekly')choice('weekly_day','Day of week','weekly_wday',weekdays.map((n,i)=>[String(i),n]));
                if(tier==='yearly')choice('yearly_month','Month','yearly_mon',months.map((n,i)=>[String(i+1),n]));
                if(['monthly','yearly'].includes(tier))choice(tier+'_day','Day of month',tier+'_mday',Array.from({length:tier==='monthly'?28:31},(_,i)=>[String(i+1),String(i+1)]));
                if(tier==='hourly')choice('hourly_minute','Create at minute','hourly_min',Array.from({length:60},(_,i)=>[String(i),':'+String(i).padStart(2,'0')]));
                else{const c=field(clock,tier+'_time','Creation time (server)', '', 'time');controls.push([c,[tier+'_hour',tier+'_min']]);const update=()=>{const parts=c.value.split(':');c.setCustomValidity(parts.length===2?'':'Enter a complete creation time.');if(parts.length===2){fields[tier+'_hour'].value=String(Number(parts[0]));fields[tier+'_min'].value=String(Number(parts[1]));}};c.addEventListener('input',update);c.addEventListener('change',update);}
            }
            const inherited=btn('Use inherited time',()=>{for(const key of snapshotTiming[tier])fields[key].value='';for(const [c]of timingControls[tier])c.setCustomValidity('');doc.activeElement?.blur();invalidate();timingControls[tier].find(([c])=>!c.disabled)?.[0].focus();});inherited.dataset.inheritTime=tier;clock.append(inherited);
            fields[tier]=field(row,tier,'Retain for ('+units[tier]+')',p[tier]??'','number');fields[tier].placeholder='Use defaults';const help=el('small');help.id='zfsm-policy-'+tier+'-help';fields[tier].setAttribute('aria-describedby',help.id);fields[tier].parentNode.append(help);
            const togglePeriod=()=>{if(check.checked){const inherited=snapshotValues({...read(),[tier]:''})[tier];fields[tier].value=Object.hasOwn(lastRetention,tier)&&(lastRetention[tier]!==''||Number(inherited)>0)?lastRetention[tier]:String(({hourly:24,daily:7,weekly:4,monthly:3,yearly:1,frequently:4})[tier]);}else{if(Number(snapshotValues(read())[tier])>0)lastRetention[tier]=fields[tier].value;fields[tier].value='0';}};check.addEventListener('input',togglePeriod);check.addEventListener('change',togglePeriod);
            const hint=el('small',undefined,'zfsm-policy-time-hint');hint.dataset.timeHint=tier;row.append(hint);
        }
        fields.recursive=field(e.grid,'recursive','Include child datasets',p.recursive??false,'checkbox');
        const cleanup=el('section',undefined,'zfsm-policy-cleanup');cleanup.dataset.policyCleanup='';cleanup.append(el('h3','Old snapshot deletion'));fields.autoprune=field(cleanup,'autoprune','Automatically delete expired snapshots',p.autoprune??false,'checkbox');notice(cleanup,'Deletes only expired snapshots verified as created by this policy. Protected snapshots are kept.');e.grid.append(cleanup);
        const advanced=details(e.grid,'Advanced');notice(advanced,'0 turns a period off; blank retention uses template / Sanoid defaults. Retention is an age window, not a strict snapshot count. Protected snapshots can remain longer. Monthly periods are 31 days; years are 365.25 days.');
        const presets=el('div',undefined,'zfsm-buttons');presets.append(btn('Use 24 hourly + 7 daily',()=>{for(const tier of retentionTiers)fields[tier].value=({hourly:'24',daily:'7'})[tier]||'0';invalidate();}),btn('Use defaults for all periods',()=>{for(const tier of retentionTiers)fields[tier].value='';invalidate();}));advanced.append(presets);notice(advanced,'The 24 hourly + 7 daily preset turns other periods off. These choices leave creation times and automatic removal unchanged.');
        notice(advanced,'Automatic removal affects only verified Director-created snapshots after GUID, replication reference, hold and clone checks. Older snapshots remain while removal is off.');
        const templates=[['','No template — Sanoid defaults'],...Object.keys(data.templates||{}).map(n=>[n,n])];if(p.use_template&&!templates.some(([name])=>name===p.use_template))templates.push([p.use_template,p.use_template+' (saved template selection)']);
        fields.use_template=field(advanced,'use_template','Template',p.use_template||'','text',templates);
        fields.process_children_only=field(advanced,'process_children_only','Only child datasets (requires Include child datasets)',p.process_children_only??false,'checkbox');
        fields.exclusions=exclusionsField(field(advanced,'exclusions','Excluded child datasets',(p.exclusions||[]).join('\n'),'textarea'),()=>fields.dataset.value);fields.dataset.addEventListener('change',()=>fields.exclusions.zfsmSync&&fields.exclusions.zfsmSync());fields.schedule=scheduleEditor(advanced,advanced,p.schedule||'* * * * *',true);notice(advanced,data.snapshot_naming||'Native Sanoid autosnap_<timestamp>_<tier>.');
        const previewText=notice(e.grid,'');previewText.dataset.policySummary='';e.grid.append(advanced);
        let refreshing=false,rowsPlaced=false;const summary=()=>{if(refreshing)return;refreshing=true;try{const value=read(),effective=snapshotValues(value);for(const tier of retentionTiers){
            const row=rows[tier],known=effective[tier]!==undefined&&effective[tier]!==null&&effective[tier]!=='';const off=known&&Number(effective[tier])===0;row.dataset.periodOff=String(off);periodControls[tier].checked=known&&!off;periodControls[tier].indeterminate=!known;fields[tier].disabled=off;if(Number(fields[tier].value)>0)lastRetention[tier]=fields[tier].value;
            const parent=['hourly','daily'].includes(tier)||known&&!off?periods:more;if(!rowsPlaced&&row.parentNode!==parent){if(parent===periods)periods.insertBefore(row,more);else more.append(row);}
            fields[tier].parentNode.querySelector('small').textContent=off?'This snapshot period is off.':!known?'Uses template / Sanoid defaults; retention is unknown.':fields[tier].value===''?'Inherited: '+effective[tier]+' '+units[tier]:'';
            for(const [c,keys]of timingControls[tier]){c.disabled=off;const values=keys.map(key=>effective[key]);if(c.tagName==='SELECT'&&values.length===1&&values[0]!==undefined&&![...c.options].some(o=>o.value===String(values[0]))){const saved=el('option',String(values[0])+' (saved value — review required)');saved.value=String(values[0]);c.append(saved);}if(c!==doc.activeElement&&!c.validity.badInput&&!c.validity.customError)c.value=values.every(v=>v!==undefined&&v!==null&&v!=='')?(keys.length===2?values.map(v=>String(v).padStart(2,'0')).join(':'):String(values[0])):'';}
            const inherited=snapshotTiming[tier].every(key=>fields[key].value==='');row.querySelector('[data-inherit-time]').hidden=inherited;
            row.querySelector('[data-time-hint]').textContent=off?(value.autoprune&&value.enabled?periodNames[tier]+' creation is off; existing snapshots from this policy are eligible for deletion.':'Creation is off.'):snapshotClock(tier,effective)+(inherited?' · inherited':'')+(tier==='yearly'?' · choose a date valid every year.':'.');
        }rowsPlaced=true;previewText.textContent=policySummary(value)+(value.schedule!=='* * * * *'?' Checks: '+scheduleInfo(value.schedule).text+'. Creation can be delayed until the next check.':'');}finally{refreshing=false;}};e.form.addEventListener('focusout',()=>doc.defaultView.queueMicrotask(summary));summary();function invalidate(){e.revision++;e.review.replaceChildren();for(const b of e.buttons.querySelectorAll('[data-review-save]'))b.remove();e.grid.hidden=false;preview.hidden=false;back.hidden=true;step.textContent='Step 1 of 2 · Choose settings. Next, review and '+(existing?'save your changes.':'create the policy.');summary();}e.form.addEventListener('input',invalidate);e.form.addEventListener('change',invalidate);
        const back=btn('Back to settings',()=>{invalidate();e.errors.replaceChildren();fields.dataset.focus();});back.hidden=true;e.onSaveFailure=()=>{invalidate();fields.dataset.focus();};
        const preview=btn(existing?'Review changes':'Review & create policy',async()=>{e.errors.replaceChildren();const chosen=fields.dataset.value;if(!datasets().includes(chosen)&&!(chosen&&chosen===p.dataset&&unknown(chosen))){notice(e.errors,!chosen&&!datasets().length&&data.unchecked?.length?notChecked(data.unchecked.join(', ')):'Choose a dataset before creating the policy.',true);fields.dataset.focus();return;}if(!e.form.reportValidity())return;const input={};for(const [name,c]of Object.entries(fields))input[name]=c.type==='checkbox'?(c.checked?'1':'0'):name==='exclusions'?c.value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean):c.value;if(p.id)input.id=p.id;
            const version=e.revision;preview.disabled=true;step.textContent='Checking dataset, schedule and snapshot safety…';try{const r=await request({cmd:'protectionpolicypreview',data:input});if(dialog!==e.host||version!==e.revision)return;e.review.replaceChildren(el('h3',existing?'Review before saving':'Review before creating'));const save=reviewedSave(e,r,'protectionpolicysave',existing?'Save changes':'Create policy');save.classList.add('zfsm-primary');e.grid.hidden=true;preview.hidden=true;back.hidden=false;step.textContent='Step 2 of 2 · Review the settings, then '+(existing?'save changes.':'create the policy.');save.focus();}catch(error){if(dialog===e.host&&version===e.revision){invalidate();notice(e.errors,error.message,true);}}finally{preview.disabled=false;}});preview.classList.add('zfsm-primary');e.buttons.append(back,preview);fields.dataset.focus();
    }
    function replicationWizard(existing){const e=editorBase(existing?'Edit replication job':'Create replication job'),j=Object.fromEntries(Object.entries(existing||{}).filter(([key])=>['id','name','source','target','mode','host','user','port','credential','recursive','exclusions','enabled','missed_alert','schedule','compression','bandwidth','resume','no_sync_snap','use_hold','bookmark'].includes(key))),steps=el('ol',undefined,'zfsm-protection-steps');for(const label of ['Source','Destination','Schedule','Review']){const item=el('li',label);item.dataset.wizardStage=label.toLowerCase();steps.append(item);}e.form.prepend(steps);let step=0,fields={};
        function read(){const r={...j};for(const [name,c]of Object.entries(fields))r[name]=c.type==='checkbox'?(c.checked?'1':'0'):name==='exclusions'?c.value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean):c.value;return r;}
        function invalidate(){e.revision++;e.review.replaceChildren();for(const b of e.buttons.querySelectorAll('[data-review-save]'))b.remove();}
        function move(next){Object.assign(j,read());invalidate();e.errors.replaceChildren();step=next;draw();}
        function checkbox(host,key,label,initial){fields[key]=field(host,key,label,j[key]===undefined?initial:[true,1,'1'].includes(j[key]),'checkbox');}
        function draw(){fields={};e.grid.replaceChildren();e.review.replaceChildren();for(const [i,item]of [...steps.children].entries()){item.setAttribute('aria-current',i===step?'step':'false');item.classList.toggle('is-current',i===step);}e.grid.append(el('h3',['Source','Destination','Schedule','Review'][step]));e.buttons.replaceChildren();
            if(step===0){fields.name=field(e.grid,'name','Job name',j.name||'Replication');fields.source=datasetField(e.grid,'source','Source dataset',j.source||'','Choose source');notice(e.grid,'The source is checked again right before every run.');const sourceNext=btn('Next',()=>{e.errors.replaceChildren();const chosen=fields.source.value;if(!datasets().includes(chosen)&&!(chosen&&chosen===existing?.source&&unknown(chosen))){notice(e.errors,!chosen&&!datasets().length&&data.unchecked?.length?notChecked(data.unchecked.join(', ')):'Choose an available source dataset before selecting the destination.',true);return;}move(1);});sourceNext.classList.add('zfsm-primary');e.buttons.append(sourceNext);fields.source.focus();}
            if(step===1){fields.mode=field(e.grid,'mode','Destination mode',j.mode||'local','text',[['local','On this server'],['remote','On another server (SSH)']]);fields.target=destinationField(e.grid,j.target||'',()=>j.source,()=>fields.mode.value);const unread=uncheckedNotices(e.grid,()=>fields.target.zfsmRefresh());const remote=details(e.grid,'Remote SSH connection');fields.host=field(remote,'host','Remote host',j.host||'');fields.user=field(remote,'user','SSH user',j.user||'root');fields.port=field(remote,'port','SSH port',j.port||'22','number');fields.port.max='65535';fields.port.min='1';fields.credential=field(remote,'credential','SSH key',j.credential||'','text',[['',(data.credentials||[]).length?'Choose an SSH key':'No SSH keys registered'],...(data.credentials||[]).map(n=>[n,n])]);if(!(data.credentials||[]).length)notice(remote,'Register an SSH key first in Settings → Sanoid / Syncoid Integration → SSH keys for remote replication.');const update=()=>{fields.target.zfsmRefresh();const isRemote=fields.mode.value==='remote';unread.hidden=isRemote;remote.hidden=!isRemote;remote.open=isRemote;for(const n of ['host','user','port','credential'])fields[n].disabled=!isRemote;};fields.mode.addEventListener('change',update);update();notice(e.grid,'The copy and its snapshots are kept read-only: files in them cannot be changed or deleted by accident. Director never discards changed files on the destination.');const destinationNext=btn('Next',()=>{e.errors.replaceChildren();const isRemote=fields.mode.value==='remote';if(!fields.target.value.trim()){notice(e.errors,isRemote?'Enter the full dataset name on the other server.':'Choose a parent dataset and a valid replica name.',true);return;}if(isRemote&&(!fields.host.value||!fields.credential.value)){notice(e.errors,'Enter the remote host and choose an SSH key.',true);return;}move(2);});destinationNext.classList.add('zfsm-primary');e.buttons.append(btn('Back',()=>move(0)),destinationNext);(fields.mode.value==='remote'?fields.target:fields.target.zfsmChoice).focus();}
            if(step===2){const advanced=details(e.grid,'Advanced safety & transfer');fields.schedule=scheduleEditor(e.grid,advanced,j.schedule||'0 * * * *');checkbox(e.grid,'enabled','Enabled',true);checkbox(e.grid,'missed_alert','Notify if a scheduled run is missed',j.missed_alert??true);e.grid.append(el('p','Alerts when no verified copy appears for the schedule interval plus 25% (at least 1 hour). Turn off for one-off or manual replications.','zfsm-muted'));e.grid.append(advanced);fields.compression=field(advanced,'compression','Compression',j.compression||'none','text',(detection.syncoid?.compressions||['none']).map(name=>[name,name==='none'?'None':name]));fields.bandwidth=field(advanced,'bandwidth','Bandwidth limit (native units, e.g. 5m)',j.bandwidth||'');for(const [key,label,initial]of [['recursive','Recursive',false],['resume','Resume when supported',true],['no_sync_snap','Use existing snapshots only',false],['use_hold','Hold common snapshot',false],['bookmark','Create bookmark (requires existing snapshots)',false]])checkbox(advanced,key,label,initial);fields.exclusions=exclusionsField(field(advanced,'exclusions','Excluded source datasets',(j.exclusions||[]).join('\n'),'textarea'),()=>j.source);notice(e.grid,'The replica stays unmounted. Every run first checks the connection and the destination, and an interrupted transfer resumes where it stopped.');const review=btn(existing?'Review changes':'Review & create replication',async()=>{e.errors.replaceChildren();invalidate();const input=read(),revision=e.revision;review.disabled=true;try{const p=await request({cmd:'protectionreplicationpreview',data:input});if(dialog!==e.host||revision!==e.revision)return;Object.assign(j,input);step=3;draw();notice(e.review,'Review the source, destination and schedule, then '+(existing?'save your changes.':'create the replication job.'));const save=reviewedSave(e,p,'protectionreplicationsave',existing?'Save changes':'Create replication');save.classList.add('zfsm-primary');save.focus();}catch(error){if(dialog===e.host&&revision===e.revision){invalidate();notice(e.errors,error.message,true);}}finally{review.disabled=false;}});review.classList.add('zfsm-primary');e.buttons.append(btn('Back',()=>move(1)),review);e.grid.querySelector('[name=schedule_mode]').focus();}
            if(step===3){const back=btn('Back',()=>move(2));e.buttons.append(back);back.focus();}
        }
        e.form.addEventListener('input',invalidate);e.form.addEventListener('change',invalidate);draw();
    }
    // Fresh inspection as one verdict plus a per-dataset table; the raw JSON stays in a folded section.
    function snapshotsOf(value){return Array.isArray(value)?value:Object.entries(value||{}).map(([guid,item])=>({guid,...(item||{})}));}
    function lineageGroups(entries,target){
        const groups=new Map();
        for(const entry of entries){if(!entry||typeof entry.dataset!=='string'||typeof entry.snapshot!=='string'||entry.dataset===''||entry.snapshot==='')continue;if(!groups.has(entry.snapshot))groups.set(entry.snapshot,[]);const list=groups.get(entry.snapshot);if(!list.includes(entry.dataset))list.push(entry.dataset);}
        const root=String(target||''),lines=[];
        for(const [snapshot,datasets] of groups){
            const children=datasets.filter(name=>name!==root),childNames=children.map(name=>root&&name.startsWith(root+'/')?name.slice(root.length+1):name);let place=datasets.join(', ');
            if(children.length&&datasets.includes(root))place=root+' and '+children.length+' child dataset'+(children.length===1?'':'s')+' ('+childNames.join(', ')+')';
            else if(children.length)place=datasets.join(', ');
            lines.push('• '+snapshot+' — '+place);
        }
        return lines;
    }
    function runSummary(host,review,def,type){
        const inspection=review?.inspection||{},box=el('div',undefined,'zfsm-run-summary');
        const rawBlockers=(Array.isArray(inspection.blockers)?inspection.blockers:[]).map(item=>typeof item==='string'?item:(item?.message||item?.reason||JSON.stringify(item))).map(String);
        const lineage=type==='replication'&&Array.isArray(inspection.outside_lineage)?inspection.outside_lineage.filter(entry=>entry&&typeof entry.dataset==='string'&&typeof entry.snapshot==='string'&&entry.dataset!==''&&entry.snapshot!==''):[];
        const lineageLines=lineage.length?lineageGroups(lineage,def?.target):[];
        const blockers=lineage.length?rawBlockers.filter(message=>!message.startsWith('Destination has a snapshot outside source lineage:')):rawBlockers;
        const blocked=blockers.length>0||lineage.length>0;
        let sentence='',rows=[];
        if(type==='replication'&&inspection.source&&typeof inspection.source==='object'){
            let fresh=0;
            for(const [suffix,source] of Object.entries(inspection.source)){
                const have=new Set(snapshotsOf(inspection.target?.[suffix]?.snapshots).map(item=>item.guid)),all=snapshotsOf(source?.snapshots),missing=all.filter(item=>!have.has(item.guid)),latest=all.find(item=>item.guid===inspection.expected?.[suffix]);
                fresh+=missing.length;rows.push([(def.source||'')+suffix,inspection.target&&!inspection.target[suffix]?'new dataset · '+missing.length:String(missing.length),latest?.name||'—']);
            }
            const empty=!Object.values(inspection.target||{}).some(node=>snapshotsOf(node?.snapshots).length);
            sentence=rows.length+' dataset'+(rows.length===1?'':'s')+', '+(fresh?fresh+' snapshot'+(fresh===1?'':'s')+' to send.':'nothing new to send; the run only verifies the receiver.')+(empty&&fresh?' The destination is empty, so the first run sends everything.':'');
        }else if(type==='policy'&&inspection.datasets&&typeof inspection.datasets==='object'){
            const count=Object.keys(inspection.datasets).length,existing=Object.keys(inspection.snapshots||{}).length;
            sentence=(def.recursive?count+' dataset'+(count===1?'':'s')+' found under the source':'1 dataset (the source; children are not included)')+', '+existing+' existing snapshot'+(existing===1?'':'s')+'. Creates due snapshots'+(def.autoprune?' and prunes old ones by the saved retention.':'; automatic deletion is off.');
        }
        const verdict=el('div',undefined,'zfsm-run-verdict');verdict.dataset.state=blocked?'blocked':'ready';
        verdict.append(el('strong',blocked?'⛔ Can\'t run':'✓ Ready to run'));
        if(blocked){
            if(lineageLines.length){
                const plural=lineage.length>1,remote=def?.mode==='remote';
                verdict.append(el('p','Destination has '+(plural?'snapshots':'a snapshot')+' outside the source lineage:'));
                for(const line of lineageLines)verdict.append(el('p',line,'zfsm-run-lineage-item'));
                verdict.append(el('p','Remove the listed '+(plural?'snapshots':'snapshot')+' on the destination'+(remote?' server':'')+', then inspect again. ZFS Director will not roll '+(plural?'them':'it')+' back or delete '+(plural?'them':'it')+'.','zfsm-run-guidance'));
            }
            for(const message of blockers)verdict.append(el('p',message));
        }else if(sentence)verdict.append(el('p',sentence));
        box.append(verdict);
        if(rows.length){const table=el('table',undefined,'zfsm-run-table'),head=el('tr');for(const label of ['Dataset','New snapshots','Latest to send'])head.append(el('th',label));const thead=el('thead');thead.append(head);table.append(thead);const body=el('tbody');for(const row of rows){const tr=el('tr');for(const cell of row)tr.append(el('td',cell));body.append(tr);}table.append(body);const wrap=el('div',undefined,'zfsm-run-table-wrap');wrap.append(table);box.append(wrap);}
        for(const hazard of Array.isArray(inspection.hazards)?inspection.hazards:[])verdict.append(el('p','⚠ '+hazard,'zfsm-run-hazard'));
        for(const warning of review?.warnings||[])box.append(el('p',String(warning),'zfsm-muted'));
        const raw=details(box,'Details (raw inspection)');pre(raw,'Inspection',review);
        host.append(box);
        if(blocked&&lineage.length&&def?.mode!=='remote'){
            const actions=el('div',undefined,'zfsm-run-actions');actions.append(btn('Open destination Snapshots',()=>{const opened=typeof options.onOpenSnapshots==='function'?options.onOpenSnapshots(def.target,lineage):false;if(opened===false&&dialog===host){const message=notice(host,'The destination dataset is not available in the local Datasets view. Refresh the dataset list, then try again.',true);host.insertBefore(message,box);host.scrollTop=0;}}));host.append(actions);
        }
        return !blocked;
    }
    const runStages={queued:'Waiting to start',inspecting:'Checking source and destination',transferring:'Sending data',finished:'Finished',cancelled:'Cancelled'};
    // The run stays in this window: stage and elapsed time until the job reaches a final state.
    function watchRun(host,jobId,revision,def,type){
        const card=el('div',undefined,'zfsm-run-progress'),title=el('strong','Running '+(type==='policy'?'snapshot policy':'replication')+' «'+(type==='policy'?(def.name||def.dataset||def.source||''):zfsmReplicationLabel(def))+'»'),stage=el('p'),bar=el('progress'),elapsed=el('p',undefined,'zfsm-muted'),result=el('div');
        bar.setAttribute('aria-label','Run in progress');card.append(title,stage,bar,elapsed,result);host.append(card);
        const started=Date.now();let finished=false,misses=0;
        const alive=()=>!stopped&&dialog===host&&revision===generation;
        const tick=()=>{const seconds=Math.floor((Date.now()-started)/1000);elapsed.textContent='Elapsed '+String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');};
        stage.textContent='Waiting to start';tick();
        const poll=async()=>{
            if(!alive()||finished)return;
            tick();
            try{
                // Only the job state is used: no pool is named, so watching reads none.
                const fresh=await request({cmd:'protectiondata',stored:'1'});if(!alive())return;
                const job=(fresh?.jobs||[]).find(item=>item.id===jobId);
                if(!job&&++misses>=5)stage.textContent='The job is not listed yet; open Jobs to follow it.';
                if(job){misses=0;
                    stage.textContent=(runStages[job.stage]||String(job.stage||job.state||''))+(Number.isInteger(job.datasets_started)&&job.datasets_started>0?' · datasets sent so far: '+job.datasets_started+(Number.isInteger(job.datasets_total)&&job.datasets_total>0?' (of '+job.datasets_total+' in the job; up-to-date ones are skipped)':''):'');
                    if(!['queued','running'].includes(job.state)){
                        finished=true;bar.remove();stage.textContent=job.state==='failed'?'Finished with an error':(runStages[job.stage]||'Finished');
                        result.replaceChildren(status(job.verified_outcome||job.state));
                        const reason=job.verification?.reason||job.error;if(reason)result.append(el('p',zfsmProtectionReasonText(String(reason),(type==='replication'&&(job.target||def?.target))||'')));
                        return;
                    }
                }
            }catch(error){if(alive())stage.textContent='Status temporarily unavailable; the job keeps running.';}
            setTimeout(poll,2000);
        };
        setTimeout(poll,1000);
        return card;
    }
    async function runReview(def,type){const host=modal('Inspect before running'),revision=generation;try{const p=await request({cmd:'protectionrunpreview',type,id:def.id});if(stopped||dialog!==host||revision!==generation)return;const ready=runSummary(host,p.review,def,type);if(!ready)return;const run=btn('Run reviewed job',async()=>{if(stopped||dialog!==host||revision!==generation)return;run.disabled=true;try{const answer=await request({cmd:'protectionrun',preview_id:p.preview_id,token:p.token});if(stopped||dialog!==host||revision!==generation)return;const jobId=answer?.job?.id||Object.keys(answer?.succeeded||{})[0];host.replaceChildren(host.firstChild);const open=btn('Open in Jobs',async()=>{close();await navigate('jobs');});if(jobId&&typeof jobId==='string')watchRun(host,jobId,revision,def,type);const footer=el('div',undefined,'zfsm-run-actions');footer.append(open);host.append(footer);}catch(e){run.disabled=false;if(!stopped&&dialog===host&&revision===generation)notice(host,e.message,true);}});const actions=el('div',undefined,'zfsm-run-actions');actions.append(run);host.append(actions);}catch(e){if(!stopped&&dialog===host&&revision===generation)notice(host,e.message,true);}}
    const removalWarning='Removing the definition does not remove snapshots, datasets or history.';
    function controlRows(type,action,listed,definition,effective){
        // The listing may be outdated: inherited periods come from the fresh preview only.
        const saved=definition&&typeof definition==='object'?definition:null,{snapshot_effective:_,...d}={...listed,...saved},text=value=>typeof value==='string'&&value?value:null,name=text(d.name),rows=name?[['Name',name]]:[];
        if(type==='replication'){
            const target=text(d.target),destination=target&&d.mode==='remote'&&text(d.user)&&text(d.host)?d.user+'@'+d.host+':'+target:target;
            rows.push(['Source',text(d.source)],['Destination',destination],['Schedule',text(d.schedule)&&zfsmScheduleWords(d.schedule)],['Change',{remove:'The job is removed and will not run again',disable:'Scheduled runs stop until the job is enabled again',enable:'Scheduled runs start again'}[action]]);
        }else{
            // Without fresh periods only the saved ones count: templates and defaults of the listing may be old.
            const own=saved||d,periods=effective||Object.fromEntries(Object.entries(own.effective||own).filter(([,v])=>v!==null&&v!==undefined&&v!==''));
            const creation=policyCreation({...d,enabled:true},periods),creating=!creation.startsWith('Off');
            // A scheduled check with autosnap on deletes only after it created a snapshot (zfsmSanoidExecute), so with no periods it deletes nothing.
            const deleting=onOff(policyValue(d,'autoprune'))==='On'&&(creating||onOff(policyValue(d,'autosnap'))==='Off');
            const what=creating&&deleting?'Scheduled snapshots and deletion of old snapshots':creating?'Scheduled snapshots':deleting?'Deletion of old snapshots':'Scheduled policy checks',one=deleting&&!creating;
            rows.push(['Dataset',text(d.dataset)],['Scope',policyScope(d)]);
            if(d.exclusions?.length)rows.push(['Excluded datasets',d.exclusions.join(', ')]);
            rows.push(['Snapshot creation',creation],['Retention',policyWindows(d,periods).join(', ')||'Inherited / off'],['Old snapshot deletion',policyDeletion(action==='enable'?{...d,enabled:true}:d,periods)],['Change',{remove:'The policy is removed and will not run again',disable:what+(one?' stops':' stop')+' until the policy is enabled again',enable:what+(one?' starts':' start')+' again'}[action]]);
        }
        return rows;
    }
    async function controlReview(def,type,action){const remove=action==='remove',verb={remove:'Remove',enable:'Enable',disable:'Disable'}[action],noun=type==='policy'?'policy':'job',host=modal(verb+(type==='policy'?' snapshot policy':' replication job')),revision=generation;try{const p=await request({cmd:'protectioncontrolpreview',type,id:def.id,action});if(stopped||dialog!==host||revision!==generation)return;humanRows(host,controlRows(type,action,def,p.review?.definition,p.review?.snapshot_effective));if(remove)notice(host,'Snapshots, datasets and run history are kept.');for(const warning of Array.isArray(p.review?.warnings)?p.review.warnings:[])if(typeof warning==='string'&&warning!==removalWarning)notice(host,warning);pre(details(host,'Technical details'),'Backend review',p.review);const confirm=btn(remove?'Remove '+noun:verb,async()=>{if(stopped||dialog!==host||revision!==generation)return;try{const answer=await request({cmd:'protectioncontrol',preview_id:p.preview_id,token:p.token});if(stopped||dialog!==host||revision!==generation)return;close();await render(screen);if(answer.scheduler_warning)notice(root,answer.scheduler_warning,true);}catch(e){if(!stopped&&dialog===host&&revision===generation)notice(host,e.message,true);}});if(remove)confirm.classList.add('zfsm-danger');host.append(confirm);}catch(e){if(!stopped&&dialog===host&&revision===generation)notice(host,e.message,true);}}
    async function importPolicy(def){const e=editorBase('Review ownership transfer');try{const p=await request({cmd:'protectionimportpreview',id:def.id});if(dialog!==e.host)return;reviewedSave(e,p,'protectionimport','Confirm ownership transfer');}catch(error){notice(e.errors,error.message,true);}}
    function externalTransfer(source,preferredType){
        const e=editorBase(preferredType==='policy'?'Review snapshot policy transfer':preferredType==='replication'?'Review replication transfer':'Review External → Managed transfer'),intro=el('section',undefined,'zfsm-protection-source');intro.append(el('h3',sourceTitle(source)),el('p','Old source status: '+sourceState(source)));sourceDetails(intro,source);notice(intro,source.transfer_reason||'Source deactivation must be verified by the backend.',source.transfer_supported===false);if(source.schedule_state!=='disabled')notice(intro,'Disable the old schedule through its source owner, then preview again. Director does not edit the source schedule or script.');notice(intro,'Creates or updates a disabled Managed definition. Review only the actions you want Director to manage; unmigrated script actions remain with the source owner.');e.form.prepend(intro);
        const type=preferredType?{value:preferredType}:field(e.form,'type','Managed definition type',source.managed_definition?.type||'policy','text',[['policy','Snapshot policy'],['replication','Replication job']]);if(type.parentNode)intro.after(type.parentNode);let fields={};
        function invalidate(){e.revision++;e.review.replaceChildren();for(const b of e.buttons.querySelectorAll('[data-review-save]'))b.remove();}
        function draw(){e.grid.replaceChildren();fields={};const policy=type.value==='policy';fields.name=field(e.grid,'name',policy?'Policy name':'Job name',policy?'Reviewed snapshots':'Reviewed replication');fields[policy?'dataset':'source']=datasetField(e.grid,policy?'dataset':'source',policy?'Dataset':'Source dataset');if(!policy){fields.target=destinationField(e.grid,'',()=>fields.source.value,()=>fields.mode?fields.mode.value:'local');fields.mode=field(e.grid,'mode','Destination mode','local','text',[['local','Local'],['remote','Remote SSH']]);fields.source.addEventListener('change',()=>fields.target.zfsmRefresh());const remote=details(e.grid,'Remote SSH settings');fields.host=field(remote,'host','Remote host');fields.user=field(remote,'user','SSH user','root');fields.port=field(remote,'port','SSH port','22','number');fields.port.min='1';fields.port.max='65535';fields.credential=field(remote,'credential','SSH key','','text',[['',(data.credentials||[]).length?'Choose an SSH key':'No SSH keys registered'],...(data.credentials||[]).map(n=>[n,n])]);fields.mode.addEventListener('change',()=>{fields.target.zfsmRefresh();remote.open=fields.mode.value==='remote';});}
            const scheduleAdvanced=details(e.grid,'Advanced schedule');fields.schedule=scheduleEditor(e.grid,scheduleAdvanced,/^\S+\s+\S+\s+\S+\s+\S+\s+\S+$/.test(source.schedule||'')?source.schedule:'0 * * * *',policy);fields.recursive=field(e.grid,'recursive','Recursive datasets',false,'checkbox');if(policy){fields.autosnap=field(e.grid,'autosnap','Autosnap enabled',true,'checkbox');fields.autoprune=field(e.grid,'autoprune','Autoprune enabled',false,'checkbox');fields.autoprune.disabled=true;const retention=details(e.grid,'Template & retention counts');fields.use_template=field(retention,'use_template','Template','','text',[['','Native defaults'],...Object.keys(data.templates||{}).map(n=>[n,n])]);for(const tier of ['frequently','hourly','daily','weekly','monthly','yearly'])fields[tier]=field(retention,tier,tier[0].toUpperCase()+tier.slice(1),'','number');fields.exclusions=exclusionsField(field(retention,'exclusions','Excluded datasets','','textarea'),()=>fields.dataset.value);fields.dataset.addEventListener('change',()=>fields.exclusions.zfsmSync&&fields.exclusions.zfsmSync());}else{fields.resume=field(e.grid,'resume','Resume when supported',true,'checkbox');fields.compression=field(e.grid,'compression','Compression','none','text',(detection.syncoid?.compressions||['none']).map(n=>[n,n]));}notice(e.grid,'Managed state: Disabled. Enable later using the reviewed Enable control.');}
        e.form.addEventListener('input',invalidate);e.form.addEventListener('change',invalidate);type.addEventListener?.('change',draw);
        const preview=btn('Preview ownership transfer',async()=>{e.errors.replaceChildren();const policy=type.value==='policy';if(!fields[policy?'dataset':'source'].value||(!policy&&!fields.target.value)){notice(e.errors,policy?'Choose the dataset to manage.':'Choose source and destination datasets.',true);return;}if(!fields.schedule.value.trim()){notice(e.errors,'Enter an explicit schedule for the Managed definition.',true);return;}if(!policy&&fields.mode.value==='remote'&&(!fields.host.value||!fields.credential.value)){notice(e.errors,'Remote host and trusted credential reference are required.',true);return;}const input={enabled:'0'};for(const [name,control]of Object.entries(fields))input[name]=control.type==='checkbox'?(control.checked?'1':'0'):name==='exclusions'?control.value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean):control.value;if(policy)input.autoprune='0';const version=e.revision;preview.disabled=true;try{const p=await request({cmd:'protectionexternalpreview',id:source.id,type:type.value,data:input});if(dialog!==e.host||version!==e.revision)return;e.review.replaceChildren();reviewedSave(e,p,'protectionexternaltransfer','Create disabled Managed '+(policy?'policy':'replication'));}catch(error){if(dialog===e.host&&version===e.revision)notice(e.errors,error.message,true);}finally{preview.disabled=false;}});e.buttons.append(preview);draw();(type.focus?type:fields.dataset||fields.source).focus();
    }
    async function availability(){detection=await request({cmd:'protectiondetect'});options.onAvailability?.(Boolean(detection.visible&&detection.compatible),detection);return detection;}
    async function render(next=screen,explicit=false){screen=Object.hasOwn(labels,next)?next:'overview';const revision=++generation;root.replaceChildren(el('p','Loading Data Protection…'));try{if(explicit&&screen!=='settings'){await options.refreshPools?.();if(stopped||revision!==generation)return;}await availability();if(stopped||revision!==generation)return;if(detection.visible&&detection.compatible)data=await request({cmd:'protectiondata',...(screen==='settings'?{stored:'1'}:explicit?{}:options.readScope?.())});else{data=null;screen='settings';}if(stopped||revision!==generation)return;root.replaceChildren();
            if(!options.embeddedNavigation){const nav=el('nav',undefined,'zfsm-tabs');nav.setAttribute('aria-label','Data Protection sections');for(const [key,label]of Object.entries(labels)){if(key!=='settings'&&!(detection.visible&&detection.compatible))continue;const b=btn(label,()=>render(key));b.dataset.protectionScreen=key;b.setAttribute('aria-current',key===screen?'page':'false');nav.append(b);}root.append(nav);}const host=el('section',undefined,'zfsm-protection-body');root.append(host);({overview,policies,replication:replications,jobs,settings})[screen](host);if(data)for(const message of [...data.issues,...data.scheduler.issues])notice(host,message,true);
        }catch(e){if(!stopped&&revision===generation){root.replaceChildren();notice(root,e.message,true);root.append(btn('Retry detection',()=>render('settings')));options.onAvailability?.(Boolean(detection?.visible&&detection?.compatible),detection);}}}
    return {render,refresh:()=>render(screen,true),availability,select:(type,id)=>{if(Object.hasOwn(selected,type))selected[type]=id;},leave:()=>{generation++;close();},stop:()=>{stopped=true;generation++;close();}};
}
