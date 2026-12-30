/* Branding renamed to ZFS Director on 2026-10-16; GPL-2.0-or-later. */
/* Embedded ZFS workspace. All administrative work stays in this document. */
function zfsmCreateWorkspace(options) {
    'use strict';
    const root=options.root;
    if(!root)throw new Error('ZFS workspace root is missing');
    const preferenceKey='zfsm-workspace-preferences-v1';
    const controllers=new Set();
    const collapsible=Boolean(options.collapsible);
    const query=new URLSearchParams(window.location.search);
    const hasDeepLink=['section','pool','dataset','tab'].some(key=>{const value=query.get(key);return typeof value==='string'&&value.length>0;});
    function storageRead(key){try{return JSON.parse(localStorage.getItem(key)||'null');}catch(_){return null;}}
    function storageWrite(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch(_){/* Browser storage is optional. */}}
    const saved=storageRead(preferenceKey);
    // The server keeps the last result; the former browser copy is dropped.
    try{localStorage.removeItem('zfsm-workspace-inventory-v1');}catch(_){/* Browser storage is optional. */}
    let savedMainCollapsed=false;
    if(saved&&typeof saved==='object'&&typeof saved.mainCollapsed==='boolean')savedMainCollapsed=saved.mainCollapsed;
    let mainCollapsed=collapsible&&!hasDeepLink?savedMainCollapsed:false;
    const isCollapsed=()=>Boolean(collapsible&&mainCollapsed);
    // Fixed-height frame: the workspace fills the viewport below its own top edge, so the page itself
    // does not scroll; each screen scrolls in exactly one place inside the frame.
    root.dataset.frame='fixed';
    if(isCollapsed())root.dataset.collapsed='true';
    const sizeFrame=()=>{const style=getComputedStyle(root);root.dataset.wide=String(root.clientWidth-parseFloat(style.paddingLeft||0)-parseFloat(style.paddingRight||0)>850);if(isCollapsed()){root.style.removeProperty('--zfsm-frame-height');return;}const top=root.getBoundingClientRect().top+(window.scrollY||0);root.style.setProperty('--zfsm-frame-height',root.dataset.overlay==='true'?Math.floor(window.innerHeight*0.96)+'px':Math.max(520,Math.floor(window.innerHeight-top-32))+'px');};
    sizeFrame();window.addEventListener('resize',sizeFrame);window.addEventListener('load',sizeFrame);
    // Large window: the whole workspace floats over the Unraid page (same screens, same actions).
    let overlayButton=null,collapseButton=null,collapsedSummary=null,protectionChecked=false;
    const setOverlay=on=>{
        if(on&&isCollapsed())return;
        root.dataset.overlay=String(on);document.documentElement.style.overflow=on?'hidden':'';
        if(overlayButton){overlayButton.setAttribute('aria-pressed',String(on));overlayButton.textContent='';overlayButton.append(zfsmCreateIcon(on?'close':'expand'),node('span',on?'Close window':'Large window'));overlayButton.title=on?'Return to the page (Esc)':'Open the plugin in a large window over the page';}
        sizeFrame();requestAnimationFrame(sizeFrame);
    };
    const overlayKey=event=>{if(event.key==='Escape'&&root.dataset.overlay==='true'&&!root.querySelector('dialog[open]')&&!document.querySelector('dialog[open]')){event.preventDefault();setOverlay(false);}};
    window.addEventListener('keydown',overlayKey);
    const frameObserver=typeof ResizeObserver==='function'?new ResizeObserver(sizeFrame):null;frameObserver?.observe(document.documentElement);
    // While a modal dialog is open, wheel and touch gestures outside it must not move the page behind it.
    const modalScrollGuard=event=>{
        const dialog=root.querySelector('dialog[open]');if(!dialog)return;
        const point=event.touches&&event.touches[0]?event.touches[0]:event,rect=dialog.getBoundingClientRect();
        if(point.clientX<rect.left||point.clientX>rect.right||point.clientY<rect.top||point.clientY>rect.bottom)event.preventDefault();
    };
    window.addEventListener('wheel',modalScrollGuard,{passive:false,capture:true});
    window.addEventListener('touchmove',modalScrollGuard,{passive:false,capture:true});
    const inventoryJobs=new Map();
    let stopped=false,config=Object.assign({},options.config),data=null,lastInventory=null,section='datasets',tab='overview',pool='',selection='';
    let layout='tree',theme='auto',viewGeneration=0,activeForm=null,snapshotHost=null,snapshotFocus=null,detailBody=null,browserHost=null,detailHeading=null;
    let jobsPage=1,jobsPageSize=10,jobsFilter='all',jobsType='all',jobsSort='newest',jobsView='all',jobsEverything=false,jobsNotice='',jobsDeleteError='',jobsVisibilityBusy=false;const jobsExpanded=new Set(),jobsDiagnosticsExpanded=new Set();let jobs={jobs:[],worker_running:false},jobsError='',jobsBusy=false,jobsPending=false,jobsWaiting=[],jobsScope='',jobsTimer=null,jobsHost=null;
    let diagnosticBusy=false,diagnosticPending=false,datasetTab='overview',showRecoveryFiles=false,explorer=null,explorerDialog=null,actionDialog=null;
    // Freshness is per pool: only a complete live result read in this page allows changes.
    const livePools=new Set(),refreshing=new Set(),poolErrors=new Map(),lastSuccess=new Map(),lastChecked=new Map(),generations=new Map(),metadata=new Map();
    let globalError='',progressMessage='',statusPool=null,refreshBusy=false,aged=false;
    const STORED='Showing the last check. Refresh this pool before making changes.';
    let selectionChanged=false,selectionIdentity='';let diagnosticTimer=null,scrubReview='',browserQuery='',browserFilter='all',browserPage=1;
    const scrubBusy=new Set();
    const poolTabs=new Set(['status','information','devices']);
    const diagnostics=new Map(),collapsed=new Set();
    function node(tag,text,cls){const item=document.createElement(tag);if(text!==undefined)item.textContent=String(text);if(cls)item.className=cls;return item;}
    function button(text,handler,attrs){const item=node('button',text);item.type='button';item.addEventListener('click',handler);for(const [key,value] of Object.entries(attrs||{}))item.setAttribute(key,String(value));return item;}
    function navigationIcon(kind){
        const drawings={settings:'M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6',actions:'M13 2 5 14h6l-1 8 9-13h-6Z',jobs:'M5 3h14v18H5Z M8 7h2 M12 7h4 M8 12h2 M12 12h4 M8 17h2 M12 17h4',replication:'M3 5h7v6H3Z M14 13h7v6h-7Z M14 5h6v5 M17 7l3-2-2-2 M4 14v5h6 M7 17l3 2-2 2'};
        const icon=zfsmCreateIcon(({overview:'space',datasets:'dataset',protection:'snapshot',details:'details',properties:'code',snapshots:'snapshot',files:'folder',status:'shield',information:'space',devices:'volume'})[kind]||'file');
        if(drawings[kind]){icon.querySelector('path').setAttribute('d',drawings[kind]);icon.dataset.icon=kind;}icon.classList.add('zfsm-nav-icon');return icon;
    }
    function bytes(value){if(value===null||value===undefined||value==='')return '—';const n=Number(value);if(!Number.isFinite(n)||n<0)return String(value);const units=['B','KiB','MiB','GiB','TiB','PiB','EiB'],power=n>0?Math.min(Math.floor(Math.log(n)/Math.log(1024)),units.length-1):0;return (n/1024**power).toLocaleString(undefined,{maximumFractionDigits:2})+' '+units[power];}
    function date(value){return zfsmFormatDateTime(value);}
    if(saved&&typeof saved==='object'){
        // One layout only: a saved 'table' choice from the former Compact view is ignored.
        if(['auto','light','dark','gray','azure'].includes(saved.theme))theme=saved.theme;
        if([10,25,50,100].includes(saved.jobsPageSize))jobsPageSize=saved.jobsPageSize;
        if(typeof saved.pool==='string')pool=saved.pool;
        if(typeof saved.selection==='string')selection=saved.selection;
        if(Array.isArray(saved.collapsed))saved.collapsed.filter(value=>typeof value==='string').slice(0,1000).forEach(value=>collapsed.add(value));
    }
    function savePreferences(){storageWrite(preferenceKey,{layout,theme,pool,selection,jobsPageSize,collapsed:[...collapsed],mainCollapsed:savedMainCollapsed});}
    function setStatus(message,error,title){aged=false;status.removeAttribute('aria-live');status.textContent=message;status.title=title||'';status.setAttribute('role',error?'alert':'status');status.dataset.error=String(Boolean(error));status.hidden=section!=='datasets'&&!error;}
    function inventoryJob(job){return typeof job?.id==='string'&&['conversion','deletion','restore','policy','replication'].includes(job.type);}
    function queuedAnswer(answer){if(!stopped&&inventoryJob(answer?.job))inventoryJobs.set(answer.job.id,answer.job);return answer;}
    async function request(fields){
        if(stopped)throw new Error('Workspace is closed');
        if(typeof options.request==='function')return queuedAnswer(await options.request(fields));
        const body=new URLSearchParams();
        function append(key,value){if(value&&typeof value==='object'){for(const [child,item] of Object.entries(value))append(key+'['+child+']',item);}else body.append(key,value===null||value===undefined?'':String(value));}
        append('csrf_token',options.csrf||'');for(const [key,value] of Object.entries(fields))append(key,value);
        const controller=new AbortController();controllers.add(controller);
        const timeout=setTimeout(()=>controller.abort(),fields.cmd.startsWith('protection')?130000:['snapshotfiles','snapshotarchiveestimate','previewrestore','restoresnapshotfiles','snapshotfileinfo','previewdestroy','previewrollback','snapshotdiffinfo','snapshotdiffpage','startsnapshotdiff','cancelsnapshotdiff','deletesnapshotdiff'].includes(fields.cmd)?130000:['inventory','inventorysnapshots','pooldiagnostics'].includes(fields.cmd)?60000:fields.cmd==='scrubpool'?30000:15000);
        try{
            const response=await fetch(options.url,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8','X-CSRF-Token':options.csrf||''},body,signal:controller.signal});
            if(!response.ok)throw new Error('HTTP '+response.status);
            const answer=await response.json();if(!answer||typeof answer!=='object'||Array.isArray(answer))throw new Error('Invalid server response');return queuedAnswer(answer);
        }catch(error){throw new Error(error.name==='AbortError'?'Request timed out. Inspect actual state before retrying.':error.message);}
        finally{clearTimeout(timeout);controllers.delete(controller);}
    }
    function poolFresh(name){return live(name)&&!refreshing.has(name)&&!globalError;}
    // Without automatic refresh a hard disk pool can change unseen: its live read counts for ten minutes.
    const liveAt=new Map(),restores=new Map(),outrun=new Set(),LIVE_LIMIT=600000;let expiryTimer=null,propertyEdited=false;
    const expirable=name=>livePools.has(name)&&!refreshing.has(name)&&Boolean(data?.pools?.[name])&&data.pools[name].Media!=='ssd'&&!autoRefreshed(name);
    // outrun: a job ended after this read began; it counts as expired as soon as nothing holds the pool.
    // A read dated in the future means the browser clock went back: its age is unknown, so it does not count.
    const lapsed=name=>{if(outrun.has(name)&&livePools.has(name)&&!refreshing.has(name))return true;if(!expirable(name))return false;const age=Date.now()-liveAt.get(name);return age>=LIVE_LIMIT||age<-999;};
    // Nothing changes under the user's hands: a dialog, a form, an unsaved property or ticked snapshots hold it.
    function held(){return Boolean(root.querySelector('dialog[open]')||activeForm&&!['saveconfig','editdatasetproperty'].includes(activeForm.action)||propertyEdited||snapshotHost?.querySelector('[data-selected]:not([data-selected="0"])'));}
    function live(name){
        if(lapsed(name)&&!held()){livePools.delete(name);inventory.forget(name);queueMicrotask(()=>showExpired(name));}
        return livePools.has(name);
    }
    // Redraw only; expiry asks the server for nothing.
    function showExpired(name){
        if(stopped)return;
        const restore=keepFocus();
        if(section==='datasets'&&pool===name&&tab==='properties'){renderPools();renderBrowser();renderTab();}else updateViews(pool===name);
        if(pool===name)updateStatus();
        restore();
    }
    function sweep(){
        clearTimeout(expiryTimer);if(stopped)return;
        for(const name of [...livePools])live(name);
        const waits=[...livePools].filter(expirable).map(name=>liveAt.get(name)+LIVE_LIMIT-Date.now()).filter(ms=>ms>0);
        if(waits.length)expiryTimer=setTimeout(sweep,Math.max(1000,Math.min(LIVE_LIMIT,...waits)));
    }
    // An action on an expired read only redraws the page.
    function justExpired(){if(!lapsed(pool)||held())return false;live(pool);return true;}
    function autoRefreshed(name){return Number(config['refresh_'+(data?.pools?.[name]?.Media==='ssd'?'ssd':'hdd')])>0;}
    function unchecked(name){return Boolean(data?.pools?.[name])&&!data.datasets?.[name]?.name&&!live(name);}
    function failure(name){return globalError||poolErrors.get(name)||data?.errors?.[name]||'';}
    function storedOnly(name){return Boolean(data?.pools?.[name]?.CheckedAt)&&!live(name)&&!failure(name);}
    function age(time){const s=Math.max(0,(Date.now()-time)/1000);return s<60?'just now':s<3600?Math.floor(s/60)+' min ago':s<86400?Math.floor(s/3600)+' h ago':Math.floor(s/86400)+' d ago';}
    // Status lines stay short: a clock time in the line, the full date in the tooltip.
    function clock(value){return typeof zfsmFormatTime==='function'?zfsmFormatTime(value):date(value);}
    function updateStatus(){
        statusPool=pool;
        const request=globalError||poolErrors.get(pool),query=data?.errors?.[pool],checked=lastChecked.get(pool);
        if(refreshing.has(pool)||refreshBusy&&!data&&!globalError){setStatus(progressMessage||'Reading ZFS datasets and snapshots…');return;}
        if(request||query){setStatus('Stale data — last successful refresh '+(lastSuccess.get(pool)||'unknown')+'. '+(request||'Query errors: '+query),true,checked?'Last refresh at '+date(new Date(checked)):'');return;}
        if(!data){setStatus('Loading workspace…');return;}
        if(!pool){setStatus('');return;}
        if(!checked){setStatus(live(pool)?'Updated':'Not checked yet');return;}
        const when=new Date(checked),title='Last refresh at '+date(when);
        if(live(pool))setStatus('Updated '+clock(when),false,title);
        else{setStatus(checkedText(checked),false,title);aged=true;}
    }
    function checkedText(checked){const when=new Date(checked);return 'Last checked '+age(checked)+' · '+(Date.now()-checked<86400000?clock(when):date(when));}
    // Only the words change; screen readers are not told every minute.
    function tickAge(){
        if(check?.phase==='idle'&&!document.hidden)renderCheck();
        if(!aged||document.hidden||isCollapsed())return;
        const text=checkedText(lastChecked.get(statusPool));if(text===status.textContent)return;
        status.setAttribute('aria-live','off');status.textContent=text;
    }
    // A check the user started (Refresh, Refresh pool, Refresh inventory) is reported in the header, which
    // no redraw, section or collapse replaces. Automatic reads only spin the icon.
    // phase: running → done (five seconds) → idle, or failed until a later read covers what failed.
    const CHECK_DONE=5000,SPIN_UP=5000;let check=null,checkTicker=null,checkDone=null,sectionRefresh=null;
    const HINT='A sleeping hard disk needs up to a minute to spin up. You can keep using the page.';
    const checking=()=>check?.phase==='running';
    // A pool that is gone did not fail. Without any inventory there are no names yet.
    const checkScope=()=>check.names.length?check.names.filter(name=>data?.pools?.[name]):Object.keys(data?.pools||{});
    const checkFailed=()=>checkScope().filter(name=>!check.good.has(name));
    function startCheck(pools){
        if(stopped)return;
        // A second press for a pool this check still reads asks for nothing new, unless it already failed.
        if(checking()&&pools){pools=pools.filter(name=>!check.pending.has(name)||check.bad.has(name));if(!pools.length)return;}
        const names=pools||Object.keys(data?.pools||{});
        if(checking()){for(const name of names){check.good.delete(name);check.bad.delete(name);check.waiting.add(name);check.pending.add(name);}check.names=[...new Set([...check.names,...names])];}
        // waiting: its read did not start; pending: it did not end; bad: it failed; lost: the list of pools was not read.
        else check={phase:'running',all:!pools,names,started:Date.now(),good:new Set(),bad:new Set(),waiting:new Set(names),pending:new Set(names),lost:false};
        clearTimeout(checkDone);clearInterval(checkTicker);checkTicker=setInterval(renderCheck,1000);
        renderCheck();checkAnnouncer.textContent=checkTarget();
        return inventory.refresh(pools);
    }
    // names: the pools a live answer was about, none for a stored one. After the check only good news counts.
    function checkRead(names,complete){
        if(!check)return;
        // A check of every pool includes the pools the page learns about from its answer.
        if(checking()&&check.all)check.names=[...new Set([...check.names,...names])];
        for(const name of names)if(data.errors?.[name]){if(checking()){check.good.delete(name);if(!check.waiting.has(name))check.bad.add(name);}}else if(complete&&data.pools[name]){check.good.add(name);check.bad.delete(name);}
        // A later automatic read of everything that failed, or its export, makes the error untrue.
        if(names.length)check.lost=false;
        if(check.phase==='failed'&&!check.lost&&!checkFailed().length){check.phase='idle';checkAnnouncer.textContent='';}
        renderCheck();
    }
    // The reads of these pools ended. The check does not wait for automatic reads queued after its own.
    function checkSettled(names){
        if(!checking())return;
        for(const name of names)if(!check.waiting.has(name))check.pending.delete(name);
        if(!check.pending.size)finishCheck();
    }
    function finishCheck(){
        clearInterval(checkTicker);
        check.phase=!data||check.lost||checkFailed().length||!check.all&&!checkScope().length?'failed':'done';
        if(check.phase==='done')checkDone=setTimeout(()=>{check.phase='idle';checkAnnouncer.textContent='';renderCheck();},CHECK_DONE);
        renderCheck();checkAnnouncer.textContent=check.phase==='done'?'Checked just now':checkError();
    }
    function checkTarget(){return check.names.length===1?'Checking pool '+check.names[0]:check.names.length?'Checking '+check.names.length+' pools':'Checking pools';}
    function oldestCheck(names){const times=names.map(name=>lastChecked.get(name)).filter(Boolean);return times.length?Math.min(...times):0;}
    function checkError(){
        const all=checkScope(),failed=checkFailed();
        if(failed.length&&failed.length<all.length)return failed.length+' of '+all.length+' pools could not be checked';
        return failedText(failed);
    }
    function failedText(names){const from=oldestCheck(names);return 'Check failed'+(from?' · showing results from '+(Date.now()-from<86400000?clock:date)(new Date(from)):'');}
    // Invisible copies of the longest texts keep their space, so no state changes the height of the header.
    // They never get shorter: the time of an older result is longer than that of the check that replaces it.
    function reserveCheck(){
        const names=Object.keys(data?.pools||{}),longest=names.reduce((a,b)=>b.length>a.length?b:a,'');
        for(const [item,text]of [[reserveLine,'Checking pool '+longest+' · 00:00'],[reserveError,'✕ '+failedText(names)]])if(text.length>(item.dataset.text||'').length)item.dataset.text=text;
    }
    function renderCheck(){
        const phase=check?.phase,running=phase==='running',elapsed=running?Math.max(0,Math.floor((Date.now()-check.started)/1000)):0;
        let text='',title='',hint='';
        if(running){
            text=checkTarget()+' · '+Math.floor(elapsed/60)+':'+String(elapsed%60).padStart(2,'0');
            // An unknown disk type counts as a hard disk.
            if(elapsed*1000>=SPIN_UP&&(!check.names.length||check.names.some(name=>data?.pools?.[name]?.Media!=='ssd')))hint=HINT;
        }else if(phase==='done')text='✓ Checked just now';
        else if(phase==='failed')text='✕ '+checkError();
        // Datasets has its own line with the time of the selected pool; the other sections show no pool data.
        // Overview is about every pool, so its time is that of the oldest check.
        else if(phase==='idle'&&(section==='overview'||isCollapsed())){const names=section==='overview'?Object.keys(data?.pools||{}):checkScope(),from=names.every(name=>lastChecked.get(name))?oldestCheck(names):0;if(from){text=checkedText(from);title='Last refresh at '+date(new Date(from));}}
        header.dataset.check=phase||'none';
        if(checkLine.textContent!==text)checkLine.textContent=text;checkLine.title=title;checkHint.textContent=hint;
        const refreshed=sectionRefresh?.section===section,label=running?'Checking…':refreshed?'Refreshing…':'';
        header.dataset.label=running?'checking':refreshed?'refreshing':'none';refreshLabel.textContent=label;refreshLabel.hidden=!label;refreshButton.setAttribute('aria-label',label||'Refresh');
        refreshButton.dataset.manual=String(Boolean(label));refreshButton.title=label||(refreshBusy?'Refreshing…':'Refresh');
        // Not disabled: the button would lose keyboard focus.
        const busy=refreshBusy||refreshed||running;refreshButton.setAttribute('aria-busy',String(busy));refreshButton.setAttribute('aria-disabled',String(busy));
        reserveCheck();
    }
    async function refreshSection(run){
        const mine=sectionRefresh={section};renderCheck();
        try{await run();}finally{if(sectionRefresh===mine){sectionRefresh=null;if(!stopped)renderCheck();}}
    }
    function refreshClicked(){
        if(stopped||refreshBusy||sectionRefresh?.section===section||checking())return;
        if(protectionSection()&&protection||section==='settings')refreshSection(()=>protection?.refresh());
        else if(section==='jobs')refreshSection(()=>{const done=new Promise(resolve=>jobsWaiting.push(resolve));loadJobs();return done;});
        else startCheck(section!=='overview'&&data?.pools?.[pool]?[pool]:undefined);
    }
    function renderStoredNotice(){
        const area=detailBody?.parentElement;if(!area)return;
        area.querySelector(':scope > .zfsm-stored-notice')?.remove();
        if(poolTabs.has(tab)||!storedOnly(pool)||unchecked(pool)||refreshing.has(pool))return;
        const box=node('div',undefined,'zfsm-notice zfsm-stored-notice'),target=pool;box.append(node('span',STORED),button('Refresh pool',()=>startCheck([target])));detailBody.before(box);
    }
    function systemTheme(){
        if(document.documentElement.classList.contains('dark')||document.body.classList.contains('dark'))return 'dark';
        if(document.documentElement.classList.contains('light')||document.body.classList.contains('light'))return 'light';
        const rgb=getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g);
        if(rgb&&rgb.length>=3&&(rgb.length<4||Number(rgb[3])>0)){const values=rgb.slice(0,3).map(Number);return (.2126*values[0]+.7152*values[1]+.0722*values[2])<128?'dark':'light';}
        return window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';
    }
    function applyTheme(){let palette=theme==='auto'?options.hostTheme:({light:'white',dark:'black'}[theme]||theme);if(!['black','white','gray','azure'].includes(palette))palette=systemTheme()==='dark'?'black':'white';root.dataset.palette=palette;root.dataset.theme=['black','gray'].includes(palette)||(palette==='azure'&&theme!=='auto')?'dark':'light';root.dataset.followHost=String(theme==='auto'&&Boolean(options.hostTheme));root.dataset.layout=layout;themeSelect.value=theme;for(const item of layoutButtons)item.setAttribute('aria-pressed',String(item.dataset.layoutChoice===layout));}
    root.replaceChildren();
    const shell=node('div',undefined,'zfsm-shell'),sidebar=node('aside',undefined,'zfsm-sidebar'),workspace=node('div',undefined,'zfsm-main');
    const heading=node('div',undefined,'zfsm-brand'),brand=node('strong','ZFS Director');heading.append(zfsmCreateIcon('director'));const brandText=node('div');brandText.append(brand,node('small','for Unraid'));heading.append(brandText);sidebar.append(heading);
    const header=node('header',undefined,'zfsm-header'),breadcrumb=node('div',undefined,'zfsm-breadcrumb');breadcrumb.append(node('span','Storage'),node('span','›'));const screenTitle=node('strong','Datasets');breadcrumb.append(screenTitle);
    const collapsedBrand=node('div',undefined,'zfsm-collapsed-brand');collapsedBrand.append(zfsmCreateIcon('director'),node('strong','ZFS Director'));collapsedSummary=node('span','','zfsm-collapsed-summary');collapsedBrand.append(collapsedSummary);
    const controls=node('div',undefined,'zfsm-controls'),layoutButtons=[];
    const protectionSection=()=>['protection','replication','protection-settings'].includes(section);

    const themeSelect=node('select');themeSelect.setAttribute('aria-label','Theme');for(const [value,label] of [['auto','Unraid (auto)'],['dark','Black'],['gray','Gray'],['light','White'],['azure','Azure']]){const item=node('option',label);item.value=value;themeSelect.append(item);}themeSelect.addEventListener('change',()=>{theme=themeSelect.value;applyTheme();savePreferences();});controls.append(themeSelect);
    const refreshButton=button('',refreshClicked,{'aria-label':'Refresh',title:'Refresh',class:'zfsm-refresh-button'}),refreshIcon=zfsmCreateIcon('refresh'),refreshLabel=node('span','','zfsm-refresh-label');refreshIcon.classList.add('zfsm-refresh-icon');refreshLabel.hidden=true;refreshButton.append(refreshIcon,refreshLabel);overlayButton=button('',()=>setOverlay(root.dataset.overlay!=='true'),{'data-overlay-toggle':'','aria-pressed':'false',class:'zfsm-overlay-button'});setOverlay(false);controls.prepend(refreshButton,overlayButton);
    function updateCollapseUI(){
        if(!collapseButton)return;
        const on=isCollapsed();
        collapseButton.setAttribute('aria-expanded',String(!on));
        collapseButton.setAttribute('aria-label',on?'Expand ZFS Director':'Collapse ZFS Director');
        collapseButton.title=on?'Expand ZFS Director':'Collapse ZFS Director';
        collapseButton.replaceChildren(zfsmCreateIcon(on?'chevron-right':'chevron-down'),node('span',on?'Expand':'Collapse'));
        sidebar.hidden=on;
        if(body)body.hidden=on;
        if(collapsedSummary){
            if(data){const count=Object.keys(data.pools||{}).length;collapsedSummary.textContent=count+' '+(count===1?'pool':'pools')+' · collapsed';}
            else collapsedSummary.textContent='Collapsed — expand to load ZFS inventory';
        }
    }
    if(collapsible){
        collapseButton=button('',()=>setMainCollapsed(!mainCollapsed,true),{'data-collapse-toggle':'','aria-expanded':String(!isCollapsed()),class:'zfsm-collapse-button'});
        controls.append(collapseButton);
    }
    const checkHost=node('div',undefined,'zfsm-check'),checkLine=node('span','','zfsm-check-line'),checkHint=node('span','','zfsm-check-hint'),checkAnnouncer=node('div',undefined,'zfsm-sr-only');
    const reserveLine=node('span',undefined,'zfsm-check-line'),reserveHint=node('span',undefined,'zfsm-check-hint'),reserveError=node('span',undefined,'zfsm-check-line');reserveHint.dataset.text=HINT;
    for(const [items,cls]of [[[checkLine,checkHint],'zfsm-check-text'],[[reserveLine,reserveHint],'zfsm-check-text zfsm-check-reserve'],[[reserveError],'zfsm-check-text zfsm-check-reserve']]){const box=node('div',undefined,cls);if(items[0]!==checkLine)box.setAttribute('aria-hidden','true');box.append(...items);checkHost.append(box);}
    checkAnnouncer.setAttribute('role','status');checkAnnouncer.dataset.checkAnnouncer='';
    header.append(collapsedBrand,breadcrumb,checkHost,controls,checkAnnouncer);
    const nav=node('nav',undefined,'zfsm-global-nav');nav.setAttribute('aria-label','Plugin sections');const sectionButtons=new Map();
    for(const [key,label] of [['overview','Overview'],['datasets','Datasets'],['protection','Snapshot Policies'],['replication','Replication'],['jobs','Jobs'],['settings','Settings']]){const item=button('',()=>navigate(key),{'data-section':key});item.append(navigationIcon(key),node('span',label,'zfsm-nav-label'));sectionButtons.set(key,item);nav.append(item);}
    sidebar.append(nav);const sidebarNote=node('p','ZFS Director · local management','zfsm-sidebar-note');sidebar.append(sidebarNote);
    const datasetTools=node('div',undefined,'zfsm-dataset-tools'),poolToolsButton=button('Pool & scrub',()=>{if(!pool)return;selection=pool;selectionChanged=false;selectionIdentity=selectionFingerprint();section='datasets';tab='status';savePreferences();renderSection();},{title:'View pool health, scrub progress and maintenance'});poolToolsButton.prepend(zfsmCreateIcon('pool'));poolToolsButton.disabled=true;
    const createButton=button('Create dataset',()=>{if(pool&&!justExpired())openActionForm('createdataset',selected()?context(selected()):{pool});},{'data-section':'create',class:'zfsm-primary'});sectionButtons.set('create',createButton);datasetTools.append(poolToolsButton,createButton);
    const status=node('div','Loading workspace…','zfsm-refresh-status');status.setAttribute('role','status');
    const cleanupNotice=node('section',undefined,'zfsm-notice');cleanupNotice.hidden=true;cleanupNotice.setAttribute('role','status');
    // UX-012: the operation holding the operation lock, from every Jobs poll; visible on all screens.
    const operationNotice=node('section',undefined,'zfsm-operation-bar');operationNotice.hidden=true;operationNotice.setAttribute('role','status');let operationNow=null;
    const poolHost=node('nav',undefined,'zfsm-pools');poolHost.setAttribute('aria-label','Pools');const content=node('div',undefined,'zfsm-content'),body=node('div',undefined,'zfsm-main-body');const topbar=node('div',undefined,'zfsm-topbar'),attentionHost=node('div',undefined,'zfsm-attention');attentionHost.hidden=true;attentionHost.setAttribute('role','status');topbar.append(poolHost,status,datasetTools,attentionHost);body.append(cleanupNotice,operationNotice,topbar,content);workspace.append(header,body);shell.append(sidebar,workspace);root.append(shell);const serviceAnnouncer=node('div',undefined,'zfsm-sr-only');serviceAnnouncer.setAttribute('role','status');serviceAnnouncer.dataset.serviceAnnouncer='';shell.append(serviceAnnouncer);applyTheme();if(collapsible)updateCollapseUI();
    const forms=zfsmCreateInlineForms({request,getConfig:()=>config,getDataset:name=>flatten(name.split('/')[0],false).find(row=>row.name===name)?.node,getDatasets:name=>flatten(name,false).filter(item=>item.kind==='dataset').map(item=>item.name),getOperationIssue:snapshotOperationIssue,getMutationFields:mutationFields,onComplete:operationComplete,onClose:()=>closeActionForm(),onViewJob:id=>{jobsExpanded.delete(id);jobsPage=1;jobsFilter='all';jobsSort='newest';navigate('jobs');}});
    const protectionHost=node('div',undefined,'zfsm-protection'),protectionButton=sectionButtons.get('protection'),replicationButton=sectionButtons.get('replication');protectionButton.hidden=true;replicationButton.hidden=true;
    const protection=typeof zfsmCreateProtection==='function'?zfsmCreateProtection({root:protectionHost,request,getLayout:()=>layout,embeddedNavigation:true,readScope:()=>{const names=Object.keys(data?.pools||{}),saving=Number(config.refresh_hdd)===0&&(!data||names.some(name=>data.pools[name].Media!=='ssd'));return saving?{stored:'1',pools:names.filter(poolFresh)}:{};},refreshPools:names=>{const wanted=(names||Object.keys(data?.pools||{})).filter(name=>data?.pools?.[name]&&data.pools[name].Media!=='ssd'&&!autoRefreshed(name)&&!poolFresh(name));return wanted.length?inventory.refresh(wanted):Promise.resolve();},getDatasets:()=>Object.keys(data?.datasets||{}).flatMap(name=>flatten(name,false).filter(item=>item.kind==='dataset').map(item=>item.name)),poolError:failure,onAvailability:(visible,detection)=>{const ready=Boolean(visible&&detection?.visible&&detection?.compatible);protectionButton.hidden=!ready;replicationButton.hidden=!ready;if(typeof detection?.enabled==='boolean'){config.sanoid_integration=detection.enabled?1:0;if(activeForm?.action==='saveconfig')forms.render(activeForm.host,activeForm.action,activeForm.context);}},onNavigate:next=>navigate(next==='settings'?'settings':next==='replication'?'replication':next==='jobs'?'jobs':'protection'),onJobs:()=>navigate('jobs'),onOpenSnapshots:(dataset,entries)=>openDestinationSnapshots(dataset,entries)}):null;
    const media=window.matchMedia('(prefers-color-scheme: dark)');const themeListener=()=>{if(theme==='auto')applyTheme();};media.addEventListener('change',themeListener);
    const themeObserver=new MutationObserver(themeListener);themeObserver.observe(document.documentElement,{attributes:true,attributeFilter:['class','data-theme','style']});themeObserver.observe(document.body,{attributes:true,attributeFilter:['class','data-theme','style']});
    function flatten(name,visible){
        const rows=[];
        function walk(item,depth){if(!item||typeof item.name!=='string'||depth>128)return;rows.push({kind:'dataset',name:item.name,node:item,depth});if(visible&&collapsed.has(item.name))return;for(const child of Object.values(item.child||{}))walk(child,depth+1);for(const directory of Array.isArray(item.directories)?item.directories:[])if(typeof directory==='string')rows.push({kind:'directory',name:directory,node:item,depth:depth+1});}
        if(data&&data.datasets)walk(data.datasets[name],0);return rows;
    }
    function selected(){return flatten(pool,false).find(item=>item.name===selection)||null;}
    function servicePath(name){return String(name).split('/').some(part=>part==='.zfsm-maintenance'||/^\.zfsm-(mutation|archive|restore)-/.test(part));}
    // UX-001: five dataset tabs. Dataset information is the "All properties" block on Overview
    // (old links to tab=details open it); Actions is a regular tab in the same strip.
    let openAllProperties=false;
    function compatibleTab(item,key){if(key==='details'){openAllProperties=true;key='overview';}if(!item||item.kind==='directory'&&['properties','snapshots','files'].includes(key)||key==='files'&&item.node.type==='volume')return item?.kind==='directory'?'actions':'overview';return key;}
    function chooseTab(key){if(key==='details'){openAllProperties=true;key='overview';}tab=key;if(!poolTabs.has(key)&&selected()?.kind==='dataset')datasetTab=key;renderTab();}
    function recoveryFiles(show){showRecoveryFiles=show;const item=selected();if(!show&&item?.kind==='directory'&&servicePath(item.name)){selection=item.node.name;selectionChanged=false;selectionIdentity=selectionFingerprint();}if(show){browserQuery='';browserFilter='all';browserPage=1;for(const row of flatten(pool,false).filter(row=>row.kind==='directory'&&servicePath(row.name))){let name=row.node.name;while(name){collapsed.delete(name);name=name.includes('/')?name.slice(0,name.lastIndexOf('/')):'';}}}section='datasets';tab=compatibleTab(selected(),datasetTab);savePreferences();renderSection();}
    function selectionFingerprint(item=selected()){return item?JSON.stringify([item.name,item.kind,String(item.node.guid||''),item.kind==='directory'?item.node._directory_identities?.[item.name]||null:null]):'';}
    const snapshotCommands=new Set(['renamesnapshot','holdsnapshot','releasesnapshot','clonesnapshot','rollbacksnapshot','destroysnapshot']);
    function subtreeSnapshots(tree){const rows=[...(tree.snapshots||[])];for(const child of Object.values(tree.child||{}))rows.push(...subtreeSnapshots(child));return rows;}
    const objectCommands=new Set(['createdataset','renamedataset','editdatasetproperty','setquota','editacl','snapshotdataset','destroydataset','lockdataset','unlockdataset','promotedataset','adddirectortlisting','removedirectorylisting','movedirectory','deletedirectory','cleanupmutation','convertdirectory',...snapshotCommands]);
    function snapshotOperationIssue(action,ctx,targets=[]){
        if(['cancelconversion','resumeconversion','publishconversion','cancelrestore'].includes(action)){const job=jobs.jobs.find(j=>j.id===ctx.job?.id);if(jobsError||!job)return 'Job inventory is unavailable or stale. Refresh successfully before controlling this job.';const key=action==='resumeconversion'?'resume':action==='publishconversion'?'publish':'cancel';if(job.actions&&job.actions[key]!==true)return 'This job requires manual inspection; the requested action is not supported.';if(ctx.job.state!==job.state||ctx.job.stage!==job.stage)return 'Job state changed; reopen its controls and review the current stage.';return '';}
        if(!objectCommands.has(action))return '';
        if(selectionChanged)return 'Selected object identity changed. Select the current object again or review it before making changes.';
        const owner=ctx.pool||pool;
        if(!poolFresh(owner))return storedOnly(owner)?STORED:'Stale data — last successful refresh '+(lastSuccess.get(owner)||'unknown')+'. Refresh successfully before changing objects.';
        const name=ctx.dataset||ctx.pool,item=flatten(ctx.pool||pool,false).find(row=>row.kind==='dataset'&&row.name===name);
        if(!item)return 'The selected object is missing. Refresh and select it again.';
        if((data.errors||{})[ctx.pool||pool]||item.node._error)return 'Object inventory contains errors. Refresh successfully before changing objects.';
        if(!/^[1-9][0-9]*$/.test(String(item.node.guid||'')))return 'Object identity is unknown. Refresh inventory before changing objects.';
        if(ctx.node?.guid&&String(ctx.node.guid)!==String(item.node.guid))return 'Object identity changed. Close this form and review the current object.';
        if(ctx.directory){const identity=item.node._directory_identities?.[ctx.directory];if(!identity||JSON.stringify(identity)!==JSON.stringify(ctx.directory_identity))return 'Directory identity changed or is unknown. Refresh before acting.';}
        if(snapshotCommands.has(action)){
            if(!snapshotsLoaded(item.node)||snapshotError(item.node))return 'Snapshot inventory is unavailable or stale. Refresh successfully before acting on these snapshots.';
            const snapshots=new Map(subtreeSnapshots(item.node).map(snapshot=>[snapshot.name,snapshot]));
            for(const target of targets){const current=snapshots.get(target),original=ctx.snapshot_identities?.[target]||ctx.node?.snapshots?.find(s=>s.name===target)?.guid;if(!current)return 'A selected snapshot no longer exists in current inventory. Review the target or deselect the missing snapshot before submitting.';if(!current.guid||String(current.guid)!==String(original))return 'Snapshot identity changed or is unknown. Reopen the operation.';}
        }
        return '';
    }
    function context(item){
        const rows=flatten(pool,false).filter(row=>row.kind==='dataset');
        return {pool,dataset:item.node.name,type:item.node.type||'filesystem',node:item.node,identity_map:Object.fromEntries(rows.map(row=>[row.name,String(row.node.guid||'')])),snapshot_identities:Object.fromEntries((item.node.snapshots||[]).map(s=>[s.name,String(s.guid||'')])),...(item.kind==='directory'?{directory:item.name,directory_identity:item.node._directory_identities?.[item.name]}:{})};
    }
    function mutationFields(action,ctx,fields){
        const result={};
        if(objectCommands.has(action)){result.expected_guid=String(ctx.node?.guid||'');if(ctx.directory)result.directory_identity=ctx.directory_identity;}
        if(snapshotCommands.has(action))result.snapshot_guid=ctx.snapshot_identities?.[fields.snapshot]||ctx.node?.snapshots?.find(s=>s.name===fields.snapshot)?.guid||'';
        let target=action==='createdataset'?ctx.pool+'/'+String(fields.data?.name||'').replace(/^\/+|\/+$/g,''):action==='clonesnapshot'?fields.clone:action==='renamedataset'?fields.newname:'';
        if(target){const parent=Object.keys(ctx.identity_map||{}).filter(name=>target.startsWith(name+'/')).sort((a,b)=>b.length-a.length)[0];result.parent_name=parent||'';result.parent_guid=ctx.identity_map?.[parent]||'';}
        return result;
    }
    function severityFor(name){const diagnostic=diagnostics.get(name),native=data&&data.pools[name]&&data.pools[name].Health||'UNKNOWN';if(native!=='ONLINE'&&native!=='UNKNOWN')return 'error';return diagnostic&&['ok','warning','error','unknown'].includes(diagnostic.severity)?diagnostic.severity:'unknown';}
    function knownDiagnosticError(diagnostic){
        if(!diagnostic)return false;
        const status=diagnostic.status||{},information=diagnostic.information||{};
        const badState=value=>value&&!['ONLINE','UNKNOWN','-'].includes(value);
        if(badState(diagnostic.health)||badState(status.state))return true;
        if((status.rows||[]).some(row=>['read','write','cksum'].some(key=>parseFloat(row[key])>0)||(row.section!=='spares'&&badState(row.state))))return true;
        if((information.rows||[]).some(row=>row.section!=='spares'&&badState(row.health)))return true;
        return /Permanent errors|\b[1-9][0-9]*\s+(?:data\s+)?errors?\b/i.test(status.errors||'')||/\b[1-9][0-9]*\s+errors?\b/i.test(status.scan||'');
    }
    // Why a pool is not healthy, with a way to get to the place that explains it.
    function openPoolStatus(name){if(!name)return;pool=name;selection=name;selectionChanged=false;selectionIdentity=selectionFingerprint();section='datasets';tab='status';savePreferences();renderSection();renderPools();}
    function openReplication(id){
        navigate('replication');let tries=0;
        const focus=()=>{if(stopped)return;const row=root.querySelector('[data-replication-id="'+(window.CSS&&CSS.escape?CSS.escape(id):id)+'"]');if(row){row.click();row.scrollIntoView({block:'nearest'});return;}if(++tries<50)setTimeout(focus,100);};
        setTimeout(focus,100);
    }
    function reasonActions(name,reason){
        const actions=[],link=(diagnostics.get(name)?.reason_links||[]).find(item=>item.reason===reason);
        if(link&&link.type==='replication')actions.push(button('Open replication',()=>openReplication(link.id),{'data-reason-action':'replication'}));
        if(!(section==='datasets'&&tab==='status'&&pool===name))actions.push(button('Pool status',()=>openPoolStatus(name),{'data-reason-action':'status'}));
        return actions;
    }
    function attentionReasons(name){const diagnostic=diagnostics.get(name);return diagnostic&&['warning','error'].includes(diagnostic.severity)?(diagnostic.reasons||[]):[];}
    function reasonBlock(name,className,limit){
        const reasons=attentionReasons(name);if(!reasons.length)return null;
        const box=node('div',undefined,className);
        for(const reason of reasons.slice(0,limit)){const line=node('div',undefined,'zfsm-reason-line');const text=node('span',reason.length>180?reason.slice(0,177)+'…':reason);text.title=reason;const mark=node('span','⚠','zfsm-health-icon');mark.setAttribute('aria-hidden','true');line.append(mark,text,...reasonActions(name,reason));box.append(line);}
        if(reasons.length>limit)box.append(node('p','+'+(reasons.length-limit)+' more reason(s) in Pool status.','zfsm-muted'));
        return box;
    }
    function renderPools(){
        const focused=document.activeElement&&document.activeElement.dataset.pool;poolHost.replaceChildren();attentionHost.replaceChildren();for(const name of Object.keys(data&&data.pools||{})){const block=reasonBlock(name,'zfsm-attention-pool',2);if(block){block.prepend(node('strong',name));attentionHost.append(block);}}attentionHost.hidden=!attentionHost.hasChildNodes();
        for(const [name,info] of Object.entries(data&&data.pools||{})){
            const severity=severityFor(name),item=button('',()=>{pool=name;selection=name;selectionChanged=false;selectionIdentity=selectionFingerprint();section='datasets';tab='overview';savePreferences();renderSection();renderPools();},{'data-pool':name,'data-severity':severity,'aria-pressed':name===pool});
            const diagnostic=diagnostics.get(name),native=diagnostic&&diagnostic.health!=='UNKNOWN'?diagnostic.health:info.Health;
            const label={ok:'Healthy',warning:'Warning',error:'Error',unknown:'Not checked'}[severity],health=node('span',(native||'UNKNOWN')+' · '+label+(diagnostic&&diagnostic.stale?' · stale':''),'zfsm-pool-health'),dot=node('span',undefined,'zfsm-status-dot');dot.dataset.severity=severity;dot.setAttribute('aria-hidden','true');health.prepend(dot);item.className='zfsm-pool-button';const usage=node('span',bytes(info.Used)+' / '+bytes(info.Size),'zfsm-muted');usage.title='Pool allocated / total';item.append(node('span',name,'zfsm-pool-name'),health,usage);poolHost.append(item);
        }
        if(focused){const target=[...poolHost.children].find(item=>item.dataset.pool===focused);if(target)target.focus({preventScroll:true});}
        sectionButtons.get('create').disabled=!pool||!poolFresh(pool);
        poolToolsButton.disabled=!pool;
    }
    function invalidateForm(){forms.dispose();activeForm=null;propertyEdited=false;if(actionDialog){const dialog=actionDialog;actionDialog=null;if(dialog.open)dialog.close();dialog.remove();}}
    function disposeSnapshots(){if(snapshotHost)zfsmDisposeSnapshots(snapshotHost);}
    function disposeExplorer(){if(explorer){explorer.dispose();explorer=null;}if(explorerDialog){explorerDialog.remove();explorerDialog=null;}}
    // The delete scope and its result belong to one visit of Jobs and to one set of filters.
    function resetJobsDelete(){jobsEverything=false;jobsNotice='';jobsDeleteError='';}
    function navigate(next){if(next==='datasets'){recoveryFiles(false);return;}section=next;renderSection();}
    function updateNavigation(){root.dataset.screen=section;const poolView=section==='datasets'&&poolTabs.has(tab);for(const [key,item]of sectionButtons){item.setAttribute('aria-pressed',String(section===key));item.setAttribute('aria-current',section===key?'page':'false');}poolToolsButton.setAttribute('aria-pressed',String(poolView));const datasetView=section==='datasets';datasetTools.hidden=!datasetView;poolHost.hidden=!datasetView;status.hidden=!datasetView&&status.dataset.error!=='true';screenTitle.textContent=({overview:'Overview',datasets:'Datasets',protection:'Snapshot Policies',replication:'Replication',jobs:'Jobs',settings:'Settings','protection-settings':'Settings',create:'Create dataset'})[section]||'Datasets';}
    function renderSection(){
        protection?.leave();
        if(section!=='jobs')resetJobsDelete();
        clearTimeout(diagnosticTimer);scrubReview='';
        invalidateForm();disposeSnapshots();disposeExplorer();viewGeneration++;snapshotHost=null;detailBody=null;browserHost=null;jobsHost=null;content.replaceChildren();
        updateNavigation();if(pool!==statusPool)updateStatus();renderCheck();
        if(section==='datasets'){
            if(!data){content.append(node('p','Click Refresh to load ZFS pools and datasets.','zfsm-notice'));return;}
            if(!Object.keys(data.pools).length){content.append(node('p','No imported ZFS pools.','zfsm-notice'));return;}
            if(!showRecoveryFiles&&selected()?.kind==='directory'&&servicePath(selection)){selection=selected().node.name;selectionIdentity=selectionFingerprint();}
            const area=node('div',undefined,'zfsm-workarea');browserHost=node('div',undefined,'zfsm-browser');const detail=node('section',undefined,'zfsm-detail');detailHeading=node('div',undefined,'zfsm-detail-heading');const tabs=node('nav',undefined,'zfsm-tabs');tabs.setAttribute('aria-label','Workspace tabs');
            const item=selected();if(!poolTabs.has(tab)&&!unchecked(pool))tab=compatibleTab(item,tab);
            for(const [key,label] of [['overview','Overview'],['properties','Properties'],['snapshots','Snapshots'],['files','File Manager / Diff'],['actions','Actions']]){const control=button(label,()=>chooseTab(key),{'data-tab':key});control.prepend(navigationIcon(key));control.disabled=Boolean(item&&compatibleTab(item,key)!==key);if(key==='files'&&control.disabled)control.title='Choose a filesystem dataset, then a snapshot to browse or compare.';if(key==='actions')control.title='Dataset and folder actions';tabs.append(control);}
            // The tabs describe the detail pane (the selected dataset), so they live inside it.
            detailBody=node('div');detail.append(detailHeading,tabs,detailBody);area.append(browserHost,detail);content.append(area);renderBrowser();renderTab();return;
        }
        const surface=node('section',undefined,'zfsm-section');content.append(surface);
        if(protectionSection()&&protection){surface.append(protectionHost);protection.render(section==='protection-settings'?'settings':section==='replication'?'replication':'policies');}
        else if(section==='overview'){renderDashboard(surface);}
        else if(section==='jobs'){const head=pageHeading(surface,'Jobs','Background operations, verified results and recovery.'),recovery=button('Show recovery files',()=>recoveryFiles(true));head.append(recovery);jobsHost=node('div');surface.append(jobsHost);renderJobs();loadJobs();}
        else if(section==='settings'){pageHeading(surface,'Settings','Plugin preferences and Sanoid / Syncoid integration.');const general=node('details',undefined,'zfsm-general-settings'),summary=node('summary','General settings');general.append(summary);const settingsHost=node('div');general.append(settingsHost);surface.append(general);general.addEventListener('toggle',()=>{if(general.open&&!settingsHost.hasChildNodes())openForm(settingsHost,'saveconfig',{datasets:Object.keys(data?.datasets||{}).flatMap(name=>flatten(name,false).filter(item=>item.kind==='dataset').map(item=>item.name))});});if(protection){surface.append(protectionHost);protection.render('settings');}}
        else if(section==='create'){if(!pool)surface.append(node('p','Select an imported pool first.','zfsm-notice'));else openForm(surface,'createdataset',selected()?context(selected()):{pool});}
    }
    function pageHeading(host,title,subtitle){const head=node('header',undefined,'zfsm-pagehead'),text=node('div');text.append(node('h2',title),node('p',subtitle,'zfsm-muted'));head.append(text);host.append(head);return head;}
    // The server pauses Director when its services did not start; an older server sends no `services`.
    let resumeStep='',resumeError='';
    function serviceState(){const state=jobs.services?.state;return ['failed','recovery','maintenance','starting'].includes(state)?state:'';}
    function servicesPaused(){return ['failed','recovery','maintenance'].includes(serviceState());}
    const STARTING='ZFS Director is starting. Scheduled jobs run again in a few minutes.';
    function pausedText(){const count=jobs.services.schedules;return 'ZFS Director is paused. '+(count>0?count+(count===1?' scheduled snapshot policy or replication is':' scheduled snapshot policies and replications are')+' not running.':'Background tasks are not running.');}
    // Lower case after "Reason: " only for an article; a name such as ZFS stays as delivered.
    function pausedReason(){const reason=jobs.services.reason;return typeof reason==='string'&&reason?'Reason: '+reason.replace(/^(The|A|An|This|Another) /,word=>word.toLowerCase()):'';}
    function resumeFailure(){return resumeError?'Start failed.'+(resumeError===jobs.services?.reason?'':' '+resumeError):'';}
    function startButton(){
        const busy=Boolean(resumeStep),control=button(busy?'Starting…':'Start now',resumeServices,{'data-service-action':'start'});
        // Not `disabled`: a disabled button would drop the keyboard focus.
        if(busy){control.setAttribute('aria-disabled','true');control.setAttribute('aria-busy','true');}
        return control;
    }
    function keepServiceFocus(){
        const held=document.activeElement;if(!held?.matches?.('[data-service-action]'))return ()=>{};
        return ()=>{const now=document.activeElement;if(now&&now!==document.body&&(now!==held||held.isConnected))return;(content.querySelector('[data-service-action]')||content.querySelector('button'))?.focus({preventScroll:true});};
    }
    function redrawServices(){const restore=keepServiceFocus();renderJobs();if(section==='overview'&&!explorer)renderSection();restore();}
    // Starting the services reads no pool. After a success only a new Jobs answer ends the busy state.
    async function resumeServices(){
        if(resumeStep)return;resumeStep='request';resumeError='';serviceAnnouncer.textContent='';redrawServices();
        try{
            const answer=await request({cmd:'resumeservices'});if(stopped)return;
            const failed=Object.values(answer.failed||{}).join(' ');
            if(failed||!answer.succeeded){resumeError=failed||'Invalid server response';if(answer.services)jobs={...jobs,services:answer.services};}
        }catch(error){if(stopped)return;resumeError=error.message;}
        resumeStep=resumeError?'':'verify';
        if(resumeError)serviceAnnouncer.textContent=[resumeFailure(),servicesPaused()?pausedReason():''].filter(Boolean).join(' ');
        redrawServices();loadJobs();
    }
    function serviceSummary(){
        const state=serviceState(),paused=servicesPaused(),li=node('li',undefined,'zfsm-summary-item zfsm-service-item');li.dataset.severity=paused?'warning':'info';
        const icon=node('span',paused?'⚠':'•','zfsm-health-icon'),text=node('div');icon.setAttribute('aria-hidden','true');li.append(icon,text);
        text.append(node('span',paused?pausedText():STARTING));
        if(!paused)return li;
        for(const [line,cls]of [[pausedReason(),'zfsm-muted'],[resumeFailure(),'zfsm-error-text']])if(line)text.append(node('small',line,cls));
        if(state==='failed')li.append(startButton());
        else if(state==='recovery')li.append(button('Open Jobs',()=>navigate('jobs'),{'data-service-action':'jobs'}));
        return li;
    }
    function serviceNotice(){
        const box=node('div',undefined,'zfsm-notice zfsm-service-notice');
        if(!servicesPaused()){box.textContent=STARTING;return box;}
        box.append(node('strong',pausedText()),node('span',[pausedReason(),'Queued tasks wait too.'].filter(Boolean).join(' ')));
        if(resumeFailure())box.append(node('span',resumeFailure(),'zfsm-error-text'));
        if(serviceState()!=='maintenance')box.append(startButton());
        return box;
    }
    function backgroundTaskStatus(){
        if(jobsError||!jobsScope||typeof jobs.worker_running!=='boolean')return 'Status unavailable';
        if(serviceState())return servicesPaused()?'Paused':'Starting';
        if(!jobs.worker_running)return 'Stopped';
        const active=jobs.counts?.active;
        if(!Number.isSafeInteger(active)||active<0)return 'Ready · Activity unavailable';
        return active===0?'Ready · No active jobs':active+' '+(active===1?'job':'jobs')+' queued or running';
    }
    function overviewPoolHealth(name){
        const diagnostic=diagnostics.get(name),reported=severityFor(name),severity=diagnostic?.stale&&reported!=='error'?'unknown':reported;
        const label={ok:'Healthy',warning:'Warning',error:'Error',unknown:'Not checked'}[severity],badge=node('span',undefined,'zfsm-overview-health zfsm-pool-health');
        badge.dataset.poolHealth=name;badge.dataset.severity=severity;badge.setAttribute('role','status');badge.setAttribute('aria-label',name+' · '+label+(diagnostic?.stale?' · stale':''));
        const icon=node('span',{ok:'✓',warning:'⚠',error:'✕',unknown:'?'}[severity],'zfsm-health-icon');icon.setAttribute('aria-hidden','true');badge.append(icon,node('span',label+(diagnostic?.stale?' · stale':'')));
        badge.title=(diagnostic?.reasons||[]).join(' · ')||({ok:'Verified ZFS pool diagnostics.',unknown:'Pool diagnostics are not currently verified.'}[severity]||'Review Pool & scrub diagnostics.');return badge;
    }
    // UX-013: one answer to "is everything OK": pool health from verified diagnostics (which
    // also carry space and replication-age alerts) and Jobs that need attention, with links.
    function dashboardSummary(){
        const box=node('section',undefined,'zfsm-dashboard-summary'),items=node('ul');box.setAttribute('aria-label','Status summary');
        const add=(severity,text,label,go)=>{const li=node('li',undefined,'zfsm-summary-item');li.dataset.severity=severity;const icon=node('span',{ok:'✓',warning:'⚠',error:'✕',unknown:'?',info:'•'}[severity],'zfsm-health-icon');icon.setAttribute('aria-hidden','true');li.append(icon,node('span',text));if(go)li.append(button(label,go));items.append(li);};
        const pools=Object.keys(data?.pools||{}),checked=[];let problems=0;
        for(const name of pools){const d=diagnostics.get(name),severity=d?.stale&&severityFor(name)!=='error'?'unknown':severityFor(name);
            if(severity==='ok')checked.push(name);else if(severity==='unknown')continue;else{problems++;add(severity,'Pool '+name+': '+((d?.reasons||[])[0]||(severity==='error'?'Error':'Warning')),'Open pool',()=>{pool=name;selection=name;selectionIdentity=selectionFingerprint();navigate('datasets');});}}
        if(serviceState())items.append(serviceSummary());
        const attention=Number(jobs.counts?.needs_attention),active=Number(jobs.counts?.active);
        if(Number.isFinite(attention)&&attention>0){problems++;add('warning',attention+(attention===1?' job needs':' jobs need')+' attention','Open Jobs',()=>{jobsFilter='needs_attention';jobsType='all';jobsPage=1;navigate('jobs');});}
        for(const failure of Array.isArray(jobs.policy_failures)?jobs.policy_failures:[]){problems++;add('warning','Snapshot policy '+failure.dataset+': last check failed','Open policy',()=>{protection?.select('policy',failure.id);navigate('protection');});}
        if(!problems){
            const unknown=pools.length-checked.length;
            if(!data||!pools.length)add('unknown','No current inventory. Refresh to check pools.');
            else if(unknown)add('unknown',checked.length+' of '+pools.length+' pools checked; the rest are not verified yet.');
            else add('ok','All '+pools.length+(pools.length===1?' pool is':' pools are')+' healthy'+(serviceState()?'.':' and no job needs attention.'));
        }
        if(Number.isFinite(active)&&active>0)add('info',active+' background '+(active===1?'job':'jobs')+' running','Open Jobs',()=>{jobsFilter='active';jobsType='all';jobsPage=1;navigate('jobs');});
        box.append(node('h3','Status'),items);box.dataset.state=problems||servicesPaused()?'attention':'ok';return box;
    }
    function renderDashboard(host){
        const head=pageHeading(host,'Overview','Pools, datasets and background operations.'),open=button('Open datasets',()=>navigate('datasets'),{class:'zfsm-primary'});head.append(open);
        const names=Object.keys(data?.pools||{}),missing=names.filter(unchecked);
        const metrics=node('div',undefined,'zfsm-dashboard-metrics'),datasetCount=!data?'Unknown':names.length&&missing.length===names.length?'Not checked yet':Object.keys(data.datasets||{}).reduce((n,name)=>n+flatten(name,false).filter(row=>row.kind==='dataset').length,0);
        for(const [label,value]of [['Imported pools',data?Object.keys(data.pools||{}).length:'Unknown'],['Datasets',datasetCount],['Background tasks',backgroundTaskStatus()]]){const metric=node('section',undefined,'zfsm-dashboard-metric');metric.append(node('span',label),node('strong',value));if(label==='Datasets'&&missing.length)metric.append(node('small',missing.map(name=>name+' not checked yet').join(', '),'zfsm-muted'));if(label==='Background tasks')metric.append(node('small','Prepares ZIP downloads, restores files and converts directories.','zfsm-muted'));metrics.append(metric);}host.append(metrics);
        host.append(dashboardSummary());
        const list=node('section',undefined,'zfsm-dashboard-pools');list.append(node('h3','Storage pools'));if(!data)list.append(node('p','No current inventory. Refresh to inspect actual ZFS state.','zfsm-muted'));else for(const [name,p]of Object.entries(data.pools||{})){const row=node('div',undefined,'zfsm-dashboard-pool');row.append(button(name,()=>{pool=name;selection=name;selectionIdentity=selectionFingerprint();navigate('datasets');}),overviewPoolHealth(name),node('span',p.Health||'UNKNOWN','zfsm-pool-state'),node('span',bytes(p.Used)+' / '+bytes(p.Size),'zfsm-pool-capacity'));list.append(row);const why=reasonBlock(name,'zfsm-dashboard-reasons',3);if(why)list.append(why);}host.append(list);if(data&&Object.keys(data.pools||{}).some(failure))host.append(node('p','Inventory is stale. Refresh before relying on these values.','zfsm-notice'));
    }
    function renderBrowser(){
        if(!browserHost)return;
        const focusedNode=document.activeElement?.dataset.node,focused=document.activeElement?.getAttribute('aria-label'),caret=document.activeElement?.selectionStart,scroll=browserHost.scrollTop;browserHost.replaceChildren();
        if(showRecoveryFiles){const notice=node('section',undefined,'zfsm-notice');notice.dataset.recoveryFiles='';notice.append(node('strong','Recovery files'),node('p','Service directories may contain operation journals or saved originals. Deleted files are not saved by a deletion journal. Cleanup is available only after a completed journal passes a fresh safety review.'),button('Hide recovery files',()=>recoveryFiles(false)));browserHost.append(notice);}
        const tools=node('div',undefined,'zfsm-browser-tools'),search=node('input'),filter=node('select');search.type='search';search.placeholder='Search datasets…';search.setAttribute('aria-label','Search datasets');search.value=browserQuery;
        filter.setAttribute('aria-label','Filter datasets');for(const [value,label]of [['all','All objects'],['filesystem','Filesystems'],['volume','Zvols'],['encrypted','Encrypted'],['locked','Locked'],['no-direct','No direct snapshots'],['no-tree','No snapshots incl. descendants'],['attention','Needs attention']]){const option=node('option',label);option.value=value;filter.append(option);}filter.value=browserFilter;
        search.addEventListener('input',()=>{browserQuery=search.value;browserPage=1;renderBrowser();});filter.addEventListener('change',()=>{browserFilter=filter.value;browserPage=1;renderBrowser();});
        // The clear control lives in the search field and only appears when there is something to clear.
        const clear=button('',()=>{browserQuery='';browserFilter='all';browserPage=1;renderBrowser();},{'aria-label':'Clear search',title:'Clear search',class:'zfsm-search-clear'});clear.append(node('span','×'));clear.hidden=!browserQuery&&browserFilter==='all';
        const field=node('div',undefined,'zfsm-search');field.append(search,clear);tools.append(field,filter);browserHost.append(tools);
        const query=browserQuery.trim().toLocaleLowerCase(),allRows=flatten(pool,false).filter(row=>row.kind!=='directory'||showRecoveryFiles||!servicePath(row.name));
        function snapshotTotal(n){return (n.snapshots||[]).length+Object.values(n.child||{}).reduce((sum,c)=>sum+snapshotTotal(c),0);}
        function matches(row){if(query&&!row.name.toLocaleLowerCase().includes(query))return false;const n=row.node;if(browserFilter==='all')return true;if(row.kind!=='dataset')return false;if(['filesystem','volume'].includes(browserFilter))return n.type===browserFilter;if(browserFilter==='encrypted')return n.encryption&&n.encryption!=='off';if(browserFilter==='locked')return n.keystatus==='unavailable';if(browserFilter==='no-direct')return snapshotsKnown(n)&&!(n.snapshots||[]).length;if(browserFilter==='no-tree')return snapshotsKnown(n)&&snapshotTotal(n)===0;return Boolean(n._error||n._snapshot_error||n.keystatus==='unavailable');}
        const filtering=Boolean(query)||browserFilter!=='all',matchesRows=allRows.filter(matches),visible=new Set(matchesRows.map(r=>r.name));
        if(filtering)for(const row of matchesRows){let name=row.name;while(name.includes('/')){name=name.slice(0,name.lastIndexOf('/'));visible.add(name);}}
        const candidates=filtering?allRows.filter(r=>visible.has(r.name)):flatten(pool,true).filter(row=>row.kind!=='directory'||showRecoveryFiles||!servicePath(row.name)),pages=Math.max(1,Math.ceil(candidates.length/200));browserPage=Math.min(browserPage,pages);
        if(unchecked(pool)){browserHost.append(node('p','No datasets read yet','zfsm-muted'));return;}
        const rows=candidates.slice((browserPage-1)*200,browserPage*200),count=node('p',(filtering?matchesRows.length+' matches · ':'')+candidates.length+' visible objects','zfsm-muted');browserHost.append(count);
        if(!matchesRows.length)browserHost.append(node('p','No matching datasets. Clear search or change the filter.','zfsm-notice'));
        if(pages>1){const previous=button('Previous datasets page',()=>{browserPage--;renderBrowser();}),next=button('Next datasets page',()=>{browserPage++;renderBrowser();});previous.disabled=browserPage===1;next.disabled=browserPage===pages;const paging=node('div',undefined,'zfsm-buttons');paging.append(previous,node('span','Page '+browserPage+' / '+pages),next);browserHost.append(paging);}

        function toggle(row){
            if(row.kind!=='dataset'||!(Object.keys(row.node.child||{}).length||(row.node.directories||[]).length))return node('span',undefined,'zfsm-tree-spacer');
            const control=button('',()=>{collapsed.has(row.name)?collapsed.delete(row.name):collapsed.add(row.name);savePreferences();renderBrowser();},{'aria-label':(collapsed.has(row.name)?'Expand ':'Collapse ')+row.name,'aria-expanded':!collapsed.has(row.name),class:'zfsm-tree-toggle'});control.append(zfsmCreateIcon(collapsed.has(row.name)?'chevron-right':'chevron-down'));return control;
        }
        function objectIcon(row){const marker=zfsmCreateIcon(row.kind==='directory'?'folder':row.name===pool?'pool':row.node.type==='volume'?'volume':row.node.origin&&row.node.origin!=='-'?'clone':'dataset');marker.classList.add('zfsm-object-icon');return marker;}
        if(layout==='tree')for(const row of rows){
            const line=node('div',undefined,'zfsm-tree-row');line.style.paddingLeft=(Math.min(row.depth,8)*18)+'px';
            line.append(toggle(row));
            const select=button('',()=>selectRow(row),{'data-node':row.name,'aria-pressed':selection===row.name,class:'zfsm-tree-node',title:row.name});const size=node('small',row.kind==='directory'?'Directory':row.node.type==='volume'?'Volume':bytes(row.node.used));size.title=row.kind==='directory'?'Directory listing':row.node.type==='volume'?'Volume size used':'Dataset used (including children & snapshots)';select.append(objectIcon(row),node('span',row.depth?row.name.split('/').pop():row.name,'zfsm-node-label'),size);if(row.node.keystatus==='unavailable'){const locked=node('small','Locked','zfsm-node-state');locked.prepend(zfsmCreateIcon('lock'));select.append(locked);}else if(row.node.encryption&&row.node.encryption!=='off')select.append(node('small','Encrypted'));line.append(select);browserHost.append(line);
            select.addEventListener('keydown',event=>{const items=[...browserHost.querySelectorAll('[data-node]')],index=items.indexOf(select);if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){event.preventDefault();items[event.key==='Home'?0:event.key==='End'?items.length-1:Math.max(0,Math.min(items.length-1,index+(event.key==='ArrowDown'?1:-1)))].focus();}else if(event.key==='ArrowRight'&&collapsed.has(row.name)){event.preventDefault();collapsed.delete(row.name);savePreferences();renderBrowser();}else if(event.key==='ArrowLeft'){event.preventDefault();collapsed.add(row.name);savePreferences();renderBrowser();}});
        }else{
            const wrap=node('div',undefined,'zfsm-table-wrap'),table=node('table',undefined,'zfsm-table zfsm-inventory-table'),head=node('thead'),tr=node('tr'),body=node('tbody');
            for(const label of ['Dataset / Directory','Type','Mountpoint','Referenced','Used','Free','Snapshots','Actions']){const th=node('th',label);th.scope='col';tr.append(th);}head.append(tr);table.append(head,body);wrap.append(table);browserHost.append(wrap);
            for(const row of rows){const line=node('tr'),first=node('td'),label=node('span',undefined,'zfsm-table-node'),select=button(row.name,()=>selectRow(row),{'data-node':row.name,'aria-pressed':selection===row.name});select.prepend(objectIcon(row));first.style.paddingLeft=(10+Math.min(row.depth,8)*12)+'px';label.append(toggle(row),select);first.append(label);line.append(first);
                const values=row.kind==='directory'?['Directory',row.name,'—','—','—','—']:[row.node.type,row.node.mountpoint||'none',bytes(row.node.referenced),bytes(row.node.used),bytes(row.node.available),snapshotCount(row.node)];values.forEach((value,index)=>{const cell=node('td',value);if(index>=2)cell.setAttribute('data-number','');line.append(cell);});const actionCell=node('td');actionCell.append(button('Actions',()=>{selectRow(row,'actions');},{'data-node-action':row.name}));line.append(actionCell);body.append(line);}
        }
        if(focusedNode){const target=[...browserHost.querySelectorAll('[data-node]')].find(n=>n.dataset.node===focusedNode);target?.focus({preventScroll:true});}else if(focused==='Search datasets'){search.focus({preventScroll:true});search.setSelectionRange(caret,caret);}else if(focused==='Filter datasets')filter.focus({preventScroll:true});browserHost.scrollTop=scroll;
    }
    function selectRow(row,nextTab){
        const position={top:browserHost?.scrollTop||0,left:browserHost?.scrollLeft||0,tableLeft:browserHost?.querySelector('.zfsm-table-wrap')?.scrollLeft||0},viewport={left:window.scrollX,top:window.scrollY},bodyTop=body.scrollTop,focused=document.activeElement,browserAction=browserHost?.contains(focused)?focused.dataset.nodeAction:null,browserFocus=browserHost?.contains(focused)?focused.dataset.node:null;
        selectionChanged=false;selection=row.name;selectionIdentity=selectionFingerprint(row);tab=compatibleTab(row,nextTab||(row.kind==='directory'&&servicePath(row.name)?'actions':datasetTab));if(nextTab&&row.kind==='dataset')datasetTab=tab;savePreferences();renderSection();
        if(browserHost){if(browserFocus)[...browserHost.querySelectorAll('[data-node]')].find(control=>control.dataset.node===browserFocus)?.focus({preventScroll:true});else if(browserAction)[...browserHost.querySelectorAll('[data-node-action]')].find(control=>control.dataset.nodeAction===browserAction)?.focus({preventScroll:true});browserHost.scrollTop=position.top;browserHost.scrollLeft=position.left;const table=browserHost.querySelector('.zfsm-table-wrap');if(table)table.scrollLeft=position.tableLeft;}
        // In the narrow layout the fixed-height frame scrolls the main body, not the tree.
        if(body.scrollTop!==bodyTop)body.scrollTop=bodyTop;
        if(window.scrollX!==viewport.left||window.scrollY!==viewport.top)window.scrollTo({...viewport,behavior:'instant'});
    }
    // From a blocked replication inspection, show the local destination snapshots that must be removed;
    // the rows are highlighted in the Snapshots tab instead of only being named in the dialog.
    function openDestinationSnapshots(dataset,entries){
        if(!data||typeof dataset!=='string'||dataset==='')return false;
        const poolName=Object.keys(data.pools||{}).find(name=>dataset===name||dataset.startsWith(name+'/'));
        if(!poolName)return false;
        const row=flatten(poolName,false).find(row=>row.kind==='dataset'&&row.name===dataset);
        if(!row)return false;
        const names=(Array.isArray(entries)?entries:[]).map(entry=>entry&&typeof entry.dataset==='string'&&typeof entry.snapshot==='string'?entry.dataset+'@'+entry.snapshot:'').filter(Boolean);
        if(!names.length)return false;
        snapshotFocus={dataset,names:[...new Set(names)]};
        pool=poolName;section='datasets';selectRow(row,'snapshots');renderPools();body.scrollTop=0;return true;
    }
    function snapshotError(item){return globalError||poolErrors.get(pool)||(data&&data.errors||{})[pool]||(item&&item._snapshot_error)||'';}
    function snapshotsLoaded(item){return Boolean(data&&data.pools[pool]&&data.pools[pool].Snapshots!==null&&poolFresh(pool)&&!snapshotError(item));}
    // Known includes a stored result: it can be shown and counted, never used for a change.
    function snapshotsKnown(item){return Boolean(data&&data.pools[pool]&&data.pools[pool].Snapshots!==null&&!snapshotError(item)&&(poolFresh(pool)||storedOnly(pool)));}
    function snapshotCount(item){return snapshotsKnown(item)?String((item.snapshots||[]).length):snapshotError(item)||!poolFresh(pool)?'Unavailable':'Loading…';}
    function updateHeading(){if(!detailHeading)return;const item=selected();detailHeading.replaceChildren(node('h2',poolTabs.has(tab)?pool:item?item.name:pool),node('div',poolTabs.has(tab)?'Pool statistics — operations affect the pool':item?(item.kind==='directory'?'Directory':(item.node.type||'filesystem')+' · '+(item.node.mountpoint||'none')):'','zfsm-muted'));if(selectionChanged){const warning=node('p','Selected object identity changed. Review the new object before making changes.','zfsm-error');warning.append(button('Review current object',()=>{selectionChanged=false;selectionIdentity=selectionFingerprint();renderSection();}));detailHeading.append(warning);}}
    function renderCurrentPoolTab(){
        const host=detailBody&&detailBody.querySelector('.zfsm-pool-tab-content');if(!host)return;
        if(tab==='devices'){host.replaceChildren();renderPoolDevices(host);}
        else {
            const target=pool;
            zfsmRenderPoolDiagnostics(host,diagnostics.get(target),tab,{reasonActions:reason=>reasonActions(target,reason),busy:scrubBusy.has(target),review:scrubReview===target,
                onReview:()=>{scrubReview=target;renderCurrentPoolTab();},onCancel:()=>{scrubReview='';renderCurrentPoolTab();},onScrub:()=>startScrub(target)});
        }
        scheduleDiagnostics();
    }
    function scheduleDiagnostics(){
        clearTimeout(diagnosticTimer);
        if(stopped||isCollapsed()||section!=='datasets'||tab!=='status'||!pool||scrubBusy.has(pool))return;
        diagnosticTimer=setTimeout(()=>{if(document.hidden)scheduleDiagnostics();else loadDiagnostics(pool);},5000);
    }
    async function startScrub(target){
        if(stopped||section!=='datasets'||tab!=='status'||scrubReview!==target||target!==pool||scrubBusy.has(target)||!zfsmCanStartScrub(diagnostics.get(target)))return;
        scrubBusy.add(target);scrubReview='';renderCurrentPoolTab();
        try{
            const answer=await request({cmd:'scrubpool',pool:target,confirmed:'1'});
            if(!answer||!answer.succeeded||!answer.failed)throw new Error('Invalid scrub response');
            const failures=Object.values(answer.failed),successes=Object.values(answer.succeeded);
            if(!failures.length&&!successes.length)throw new Error('Scrub result is not confirmed');
            if(!stopped)setStatus([...successes,...failures].join('; '),failures.length>0);
        }catch(error){if(!stopped)setStatus('Scrub result is not confirmed: '+error.message+' Inspect fresh pool status before retrying.',true);}
        finally{scrubBusy.delete(target);if(!stopped){await loadDiagnostics(target);if(section==='datasets'&&pool===target&&tab==='status')renderCurrentPoolTab();}}
    }
    function renderTab(){
        clearTimeout(diagnosticTimer);scrubReview='';
        if(!detailBody)return;invalidateForm();disposeSnapshots();disposeExplorer();viewGeneration++;snapshotHost=null;detailBody.replaceChildren();updateHeading();
        const area=detailBody.closest('.zfsm-workarea');area.dataset.activeTab=tab;area.dataset.poolView=String(poolTabs.has(tab));
        updateNavigation();
        const blank=!poolTabs.has(tab)&&unchecked(pool);detailHeading.hidden=blank;area.querySelector('.zfsm-tabs').hidden=blank;
        area.prepend(tab==='overview'?browserHost:detailBody.closest('.zfsm-detail'));
        for(const item of content.querySelectorAll('[data-tab]'))item.setAttribute('aria-pressed',String(item.dataset.tab===tab));
        renderStoredNotice();
        if(blank){renderUnchecked(detailBody);return;}
        if(poolTabs.has(tab)){
            const navigation=node('nav',undefined,'zfsm-pool-tabs');navigation.setAttribute('aria-label','Pool sections');
            for(const [key,label] of [['status','Status'],['information','Capacity'],['devices','Devices']]){const control=button(label,()=>chooseTab(key),{'data-tab':key,'aria-pressed':key===tab});control.prepend(navigationIcon(key));navigation.append(control);}
            detailBody.append(navigation,node('div',undefined,'zfsm-pool-tab-content'));renderCurrentPoolTab();return;
        }
        const item=selected();if(!item){detailBody.append(node('p','The selected object is no longer available. Refresh inventory.','zfsm-error'));return;}
        if(tab==='overview')renderOverview(detailBody,item);
        // The edit form reads the dataset, so it is offered only for a pool read in this page.
        else if(tab==='properties'){if(live(pool))openForm(detailBody,'editdatasetproperty',context(item));else renderDatasetInformation(detailBody,item);}
        else if(tab==='snapshots'){snapshotHost=node('div');detailBody.append(snapshotHost);renderSnapshots();}
        else if(tab==='files')renderFiles(detailBody,item);
        else if(tab==='actions')renderActions(detailBody,item);
    }
    function renderUnchecked(host){
        const box=node('div',undefined,'zfsm-unchecked'),text=node('span'),target=pool;box.append(zfsmCreateIcon('moon'),text);
        if(refreshing.has(target)){box.tabIndex=-1;text.append(node('strong','Reading ZFS datasets and snapshots…'));}
        else{text.append(node('strong','This pool has not been checked since the server started'),node('small','Pool health and capacity above are current.'+(autoRefreshed(target)?'':' Datasets and snapshots are read only when you ask'+(data?.pools?.[target]?.Media==='ssd'?'.':', because that can wake sleeping disks.'))));box.append(button('Check now',()=>inventory.refresh([target]),{class:'zfsm-primary'}));}
        host.append(box);
    }
    function renderOverview(host,item){
        if(item.kind==='directory'){host.append(node('p','Directory listing: '+item.name));return;}
        const all=node('details',undefined,'zfsm-all-properties'),summary=node('summary','All properties');all.append(summary);all.open=openAllProperties;openAllProperties=false;
        const allBody=node('div');all.append(allBody);renderDatasetInformation(allBody,item);
        const error=snapshotError(item.node);if(error)host.append(node('p',error,'zfsm-error'));
        const fresh=poolFresh(pool)&&!error&&!selectionChanged,quiet=!selectionChanged&&!failure(pool)&&!error,guid=String(item.node.guid||''),generation=viewGeneration,selectedPool=pool,stamp=generations.get(pool)||0,surface=node('div');host.append(surface,all);if(all.open&&typeof requestAnimationFrame==='function')requestAnimationFrame(()=>all.scrollIntoView?.({block:'start'}));
        const render=(properties,metadataState,metadataError)=>{surface.replaceChildren();zfsmRenderDatasetOverview(surface,{node:item.node,pool:selectedPool,fresh,quiet,loaded:snapshotsKnown(item.node),config,bytes,date,properties,propertiesFresh:metadataState==='loaded',metadataState,metadataError,onAction:action=>openAction(action,context(item)),onTab:chooseTab,onProtection:()=>navigate('protection')});};
        render(null,fresh&&/^[1-9][0-9]*$/.test(guid)?'loading':'stale');
        if(!fresh||!/^[1-9][0-9]*$/.test(guid))return;
        const current=()=>!stopped&&surface.isConnected&&host.contains(surface)&&generation===viewGeneration&&section==='datasets'&&tab==='overview'&&pool===selectedPool&&selection===item.name&&poolFresh(selectedPool)&&!selectionChanged&&selected()?.node===item.node&&String(selected()?.node.guid||'')===guid;
        // One read per object and per inventory read of its pool: later redraws reuse it.
        const known=metadata.get(item.name);if(known&&known.stamp===stamp&&known.guid===guid){render(known.properties,'loaded');return;}
        request({cmd:'getdatasetproperties',zdataset:item.name}).then(properties=>{
            const valid=properties&&!properties._error&&!properties.failed&&properties.name===item.name&&String(properties.guid||'')===guid;
            if(valid)metadata.set(item.name,{stamp,guid,properties});
            if(!current())return;
            if(!valid)throw Error('Property metadata is unavailable or the dataset identity changed. Refresh inventory.');
            render(properties,'loaded');
        }).catch(error=>{if(current())render(null,'unavailable',error.message);});
    }
    // Dataset information: one short list at a time, grouped into tabs instead of one tall page.
    let infoGroup='general';
    const infoGroups=[['general','General',/^(name|type|guid|creation|mountpoint|mounted|origin|canmount|readonly|pool|parent_name|parent_guid|children|snapshot_count)$/],['space','Space',/^(used|available|referenced|usedby|written|logicalused|logicalreferenced|quota|refquota|reservation|refreservation|compressratio|volsize|recordsize|volblocksize|compression|snapshot_limit|filesystem_limit)/],['encryption','Encryption',/^(encryption|keystatus|keylocation|keyformat|pbkdf|encryptionroot|key)/]];
    function infoGroupOf(key){for(const [id,,pattern] of infoGroups)if(pattern.test(key))return id;return 'other';}
    function renderDatasetInformation(host,item){
        if(item.kind==='directory')return;
        const error=data.errors&&data.errors[pool];if(error)host.append(node('p',error,'zfsm-error'));
        if(failure(pool))host.append(node('p','Cached inventory is stale. Refresh before acting on current state.','zfsm-notice'));
        const byteKeys=new Set(['used','available','referenced','usedbysnapshots','quota','recordsize','volblocksize','volsize']);
        const rows=new Map(infoGroups.map(([id])=>[id,[]]));rows.set('other',[]);
        for(const [key,value] of Object.entries(item.node)){
            if(value!==null&&typeof value==='object')continue;if(['_error','_snapshot_error'].includes(key))continue;
            let text=value===null?'—':String(value);if(key==='creation')text=date(value);else if(key==='compressratio')text=Number(value)/100+'x';else if(byteKeys.has(key))text=key==='quota'&&Number(value)===0?'Unlimited':bytes(value);
            rows.get(infoGroupOf(key)).push([key,text]);
        }
        const present=[...infoGroups.map(([id,label])=>[id,label]),['other','Other']].filter(([id])=>rows.get(id).length);
        if(!present.some(([id])=>id===infoGroup))infoGroup=present[0]?.[0]||'general';
        host.append(node('h3','Dataset information'));
        const list=node('dl',undefined,'zfsm-properties');
        const draw=()=>{list.replaceChildren();for(const [key,text] of rows.get(infoGroup)||[])list.append(node('dt',key),node('dd',text));};
        if(present.length>1){
            const bar=node('nav',undefined,'zfsm-subtabs');bar.setAttribute('aria-label','Dataset information groups');
            for(const [id,label] of present){const control=button(label+' · '+rows.get(id).length,()=>{infoGroup=id;for(const other of bar.querySelectorAll('button'))other.setAttribute('aria-pressed',String(other.dataset.group===id));draw();},{'data-group':id,'aria-pressed':String(id===infoGroup)});bar.append(control);}
            host.append(bar);
        }
        draw();host.append(list);
    }
    function renderPoolDevices(host){
        host.append(node('h3','Pool devices'),node('p','Pool: '+pool,'zfsm-muted'));
        const error=data.errors&&data.errors[pool];if(error)host.append(node('p',error,'zfsm-error'));
        if(failure(pool))host.append(node('p','Cached inventory is stale. Refresh before acting on current state.','zfsm-notice'));
        host.append(node('pre',data.devices[pool]||'No device list available.'));
    }
    function syncExplorerAvailability(){
        if(!explorer)return;
        const item=selected();
        if(!item||!data?.pools?.[pool]){explorer.setAvailable(false);return;}
        // Planned periodic refresh (e.g. every 30s on SSD pools) must not close the open File Manager
        // or flash "snapshot disappeared" while the pool is simply being re-read.
        if(refreshing.has(pool)&&!failure(pool)&&!snapshotError(item.node))return;
        const snaps=subtreeSnapshots(item.node);
        const match=snaps.find(s=>s.name===explorer.snapshot&&String(s.guid)===explorer.snapshotGuid);
        explorer.setAvailable(snapshotsLoaded(item.node)&&Boolean(match));
        explorer.updateSnapshots?.(snaps);
    }
    function renderSnapshots(){
        if(!snapshotHost)return;const item=selected();if(!item)return;
        if(explorer){syncExplorerAvailability();return;}
        const host=snapshotHost,selectedPool=pool,datasets=flatten(pool,false).filter(row=>row.kind==='dataset'&&(row.name===pool||row.name.startsWith(pool+'/')));
        const focus=snapshotFocus&&snapshotFocus.dataset===item.node.name?snapshotFocus:null;if(focus)snapshotFocus=null;
        zfsmRenderSnapshots(host,{node:item.node,pool,config,highlight:focus?{names:focus.names,note:'Highlighted snapshots are outside the replication source lineage. Destroy them here, then inspect the replication again.'}:null,loaded:snapshotsLoaded(item.node),stored:storedOnly(pool),snapshotError:snapshotError(item.node),datasets:datasets.map(row=>row.name),onDataset:name=>{
            if(stopped||section!=='datasets'||tab!=='snapshots'||pool!==selectedPool||snapshotHost!==host)return;
            const row=flatten(pool,false).find(row=>row.kind==='dataset'&&row.name===name&&(name===pool||name.startsWith(pool+'/')));
            if(row)selectRow(row,'snapshots');
        },onAction:(action,ctx)=>openAction(action,ctx)});
    }
    function renderFiles(host,item){
        if(!item)return;
        if(explorer){syncExplorerAvailability();return;}
        host.replaceChildren(node('h3','Snapshot File Manager / Diff'),node('p','Choose a snapshot to browse files, compare snapshots, prepare a ZIP or review a restore.','zfsm-muted'));
        const entry=node('div',undefined,'zfsm-file-entry'),label=node('label'),select=node('select'),empty=node('option','Choose snapshot');empty.value='';select.setAttribute('aria-label','Snapshot to browse');select.append(empty);
        const choices=subtreeSnapshots(item.node).filter(s=>/^[1-9][0-9]*$/.test(String(s.guid||'')));
        for(const snap of choices){const option=node('option',snap.name);option.value=snap.name;select.append(option);}
        label.append(node('span','Snapshot'),select);const open=button('Open File Manager / Diff',()=>{const snap=choices.find(s=>s.name===select.value);if(snap&&snapshotsLoaded(item.node))openAction('browsesnapshot',{...context(item),snapshot:snap.name});},{'data-open-file-manager':''});open.disabled=true;
        select.disabled=!snapshotsLoaded(item.node);select.addEventListener('change',()=>{open.disabled=!select.value||!snapshotsLoaded(item.node);});entry.append(label,open);host.append(entry);
        if(!snapshotsLoaded(item.node)){if(!storedOnly(pool))host.append(node('p',snapshotError(item.node)||'Refresh snapshot inventory before browsing.','zfsm-notice'));}else if(!choices.length)host.append(node('p','No snapshots are available for this dataset. Create one from Snapshots or Actions.','zfsm-notice'));
    }
    function renderActions(host,item){
        const bar=node('div',undefined,'zfsm-actions'),standard=node('div',undefined,'zfsm-action-group'),destructive=node('div',undefined,'zfsm-action-group'),ctx=context(item),danger=Number(config.destructive_mode)===1;
        const icons={
            editacl:['M12 3l8 4v6c0 4-8 8-8 8s-8-4-8-8V7Z M9 12l2 2 4-4','Inspect supported exact mountpoint ACL editing, native masks and rollback.'],
            setquota:['M4 4h16v16H4Z M8 8h8 M8 12h8 M8 16h4','Review and change numeric POSIX user/group byte or object limits.'],
            snapshotdataset:['M3 7h4l2-3h6l2 3h4v13H3Z M16 13a4 4 0 1 0-8 0 4 4 0 0 0 8 0','Use when you need a restore point before changing files.'],
            renamedataset:['m15 4 5 5-11 11H4v-5Z M13 6l5 5','Use when you want to change this dataset name or path.'],
            editdatasetproperty:['M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6','Use when you need to change storage behaviour, compression, limits or mountpoint.'],
            adddirectortlisting:['M3 6h7l2 3h9v11H3Z M12 12v6 M9 15h6','Lists the ordinary folders inside this dataset in the dataset tree.'],
            removedirectorylisting:['M3 6h7l2 3h9v11H3Z M9 15h6','Use when you want to hide ordinary directories from the list; files are kept.'],
            promotedataset:['M5 20V6h7 M9 9l3-3-3-3 M12 12h7v8h-7Z','Use when you need to reverse the clone dependency so the original dataset no longer owns its base snapshot.'],
            unlockdataset:['M6 10h13v11H5V10 M9 10V7a4 4 0 0 1 8 0 M12 14v3','Use when you need to load the encryption key and access this dataset.'],
            lockdataset:['M5 10h14v11H5Z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3','Use when you need to unmount this encrypted dataset and unload its key.'],
            destroydataset:['M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7','Use when you no longer need this dataset and its files. Review the deletion preview first.'],
            convertdirectory:['M3 6h7l2 3h9v11H3Z M7 14h10 M14 11l3 3-3 3','Use when you need to turn a directory into a separate ZFS dataset. Stop its writers first.'],
            movedirectory:['M3 6h7l2 3h9v11H3Z M8 15h8 M13 12l3 3-3 3','Use when you need to move or rename this ordinary directory.'],
            cleanupmutation:['M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7','Review a completed recovery journal and archive it before removing its empty container. Retained data stays protected.'],
            deletedirectory:['M3 6h18 M9 6V3h6v3 M6 6l1 15h10l1-15 M10 10v7 M14 10v7','Use when you no longer need this directory and its contents.']
        };
        function action(label,command,enabled=true,reason){
            const [drawing,help]=icons[command],control=button('',()=>openAction(command,ctx),{'aria-label':label,'aria-description':help,title:label+' — '+help,class:'zfsm-action-icon-button'});
            const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS(svg.namespaceURI,'path');
            svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');path.setAttribute('d',drawing);svg.append(path);control.append(svg,node('span',label,'zfsm-action-name'));control.dataset.description=help;control.classList.add('zfsm-action-label-button');
            if(['destroydataset','deletedirectory','cleanupmutation','lockdataset'].includes(command))control.classList.add('zfsm-danger');
            // Queued jobs (conversion) do not need the operation lock; every other action here does.
            const busy=operationNow&&command!=='convertdirectory'?'Wait: '+(operationNow.label||'another operation')+' is running':'';
            const issue=snapshotOperationIssue(command,ctx)||busy,blocked=!enabled||Boolean(issue),message=issue||(!enabled?reason:'');
            control.disabled=blocked;if(message){control.title=label+' — '+message;control.setAttribute('aria-description',message);}
            // One item keeps the action and the reason it is unavailable together in the grid.
            const wrapper=node('div',undefined,'zfsm-action-item');wrapper.append(control);
            if(blocked&&message&&message!==STORED){
                const note=node('p',message,'zfsm-muted zfsm-action-reason');
                if(message==='Needs Destructive Mode')note.append(' — ',button('Open Settings',()=>navigate('settings')));
                wrapper.append(note);
            }
            (['destroydataset','deletedirectory','cleanupmutation'].includes(command)?destructive:standard).append(wrapper);
        }
        if(item.kind==='directory'){
            if(/^\.zfsm-mutation-[a-f0-9]{48}$/.test(item.name.split('/').pop()))action('Clean completed recovery','cleanupmutation',danger,'Needs Destructive Mode');
            else if(/^\.zfsm-restore-\d{8}-\d{6}-[a-f0-9]{12}$/.test(item.name.split('/').pop())&&item.name.split('/').filter(part=>part.startsWith('.zfsm-')).length===1){
                // JOBS-007: the folder says what it holds even after its job record has expired.
                const about=node('p','Files replaced by a restore. Checking details…','zfsm-notice zfsm-action-span');about.dataset.retainedRestore='';bar.append(about);
                if(!poolFresh(pool))about.textContent='Files replaced by a restore. Refresh this pool to read its details.';
                else{
                    // One read per directory and per read of its pool: later redraws reuse it.
                    const stamp=generations.get(pool)||0;let known=restores.get(item.name);
                    if(known?.stamp!==stamp){known={stamp,answer:request({cmd:'restoreinfo',directory:item.name})};restores.set(item.name,known);known.answer.catch(()=>{if(restores.get(item.name)===known)restores.delete(item.name);});}
                    known.answer.then(info=>{if(!about.isConnected)return;about.textContent='Files replaced by a restore'+(info.snapshot?' from '+info.snapshot:'')+(info.restored_at?' on '+date(info.restored_at):' (changed '+(info.modified?date(info.modified):'at an unknown time')+')')+(info.destination?' in '+info.destination:' in '+info.directory)+'. Delete them when you no longer need them.';}).catch(()=>{if(about.isConnected)about.textContent='Files replaced by a restore. Details are unavailable.';});
                }
                action('Delete retained files','deletedirectory',danger,'Needs Destructive Mode');
            }
            else if(item.name.split('/').some(part=>part.startsWith('.zfsm-')))bar.append(node('p','Protected service directory. Retained data requires recovery review.','zfsm-notice zfsm-action-span'));
            else{action('Convert to dataset','convertdirectory',danger,'Needs Destructive Mode');action('Move / Rename','movedirectory',danger,'Needs Destructive Mode');action('Delete directory','deletedirectory',danger,'Needs Destructive Mode');}
        }
        else{
            action('Take snapshot','snapshotdataset');action('Rename dataset','renamedataset',item.name!==pool,'Not available for the pool root dataset.');
            action('Edit dataset','editdatasetproperty');
            if(item.node.type==='filesystem')action('User / group quotas','setquota');
            if(item.node.type==='filesystem')action('POSIX ACL editor','editacl');
            if(item.node.type!=='volume'){const listed=Array.isArray(config.directory_listing)&&config.directory_listing.includes(item.name);action(listed?'Hide folders in tree':'Show folders in tree',listed?'removedirectorylisting':'adddirectortlisting');}
            if(item.node.origin&&item.node.origin!=='-')action('Promote clone','promotedataset');
            if(item.node.type!=='volume'&&item.node.encryption&&item.node.encryption!=='off'&&item.node.encryptionroot===item.name&&item.node.keystatus!=='none'){
                const recovery=item.node.keystatus==='available'&&item.node._encryption_recovery;
                action(recovery?'Restore saved mounts':item.node.keystatus==='unavailable'?'Unlock dataset':'Lock dataset',recovery||item.node.keystatus==='unavailable'?'unlockdataset':'lockdataset',Boolean(recovery)||item.node.keystatus==='unavailable'||danger,'Needs Destructive Mode');
            }
            const poolRoot=item.name===pool;
            action('Destroy dataset','destroydataset',danger&&!poolRoot,poolRoot?'Not available for the pool root dataset.':'Needs Destructive Mode');
        }
        if(item.node.encryptionroot&&item.node.encryptionroot!=='none'&&item.node.encryptionroot!==item.name){const openRoot=node('div',undefined,'zfsm-action-item');openRoot.append(button('Open encryption root: '+item.node.encryptionroot,()=>{const row=flatten(pool,false).find(r=>r.name===item.node.encryptionroot);if(row)selectRow(row,'actions');}));standard.append(openRoot);}
        if(standard.childElementCount){const section=node('section',undefined,'zfsm-action-section');section.append(node('h3','Actions','zfsm-action-section-title'),standard);bar.append(section);}
        if(destructive.childElementCount){const section=node('section',undefined,'zfsm-action-section zfsm-action-danger-section');section.append(node('h3','Danger zone','zfsm-action-section-title'),node('p','Destructive operations. Review the exact preview before confirming.','zfsm-action-section-note'),destructive);bar.append(section);}
        host.append(bar);if(failure(pool)){const target=pool,notice=node('div',undefined,'zfsm-notice');notice.append(node('p','Stale data — last successful refresh '+(lastSuccess.get(target)||'unknown')+'. Refresh before making changes.'),button('Refresh inventory',()=>startCheck([target])));host.append(notice);}
    }
    function openForm(host,action,ctx,reveal=false){
        const opened={host,action,context:ctx};activeForm=opened;
        const position={left:window.scrollX,top:window.scrollY};let interacted=false;
        const userInput=()=>{interacted=true;};
        const events=['wheel','touchmove','keydown'];
        if(reveal)for(const event of events)window.addEventListener(event,userInput,{capture:true,passive:true});
        const cleanup=()=>{if(reveal)for(const event of events)window.removeEventListener(event,userInput,true);};
        const preserve=()=>{if(reveal&&!interacted&&activeForm===opened)window.scrollTo({...position,behavior:'instant'});};
        Promise.resolve(forms.render(host,action,ctx)).then(()=>{
            if(reveal&&!interacted&&activeForm===opened){const heading=host.querySelector('form h3');if(heading){heading.tabIndex=-1;heading.focus({preventScroll:true});}preserve();requestAnimationFrame(()=>{preserve();cleanup();});}else cleanup();
        }).catch(error=>{cleanup();if(activeForm===opened)host.append(node('p',error.message,'zfsm-error'));});
    }
    function closeActionForm(){
        const opener=actionDialog?.opener,inline=actionDialog?.inline,returnFocus=opener?.isConnected&&!opener.disabled&&opener!==document.body&&opener.getClientRects().length?opener:actionDialog?.returnFocus();
        invalidateForm();if(!stopped&&inline?.host.isConnected)openForm(inline.host,inline.action,inline.context);if(returnFocus?.isConnected)returnFocus.focus({preventScroll:true});
    }
    function openActionForm(action,ctx){
        const opener=document.activeElement,inline=actionDialog?actionDialog.inline:activeForm;invalidateForm();
        const dialog=node('dialog',undefined,'zfsm-action-dialog'),heading=node('header',undefined,'zfsm-action-heading'),title=node('h2'),host=node('div',undefined,'zfsm-action-form-host');
        dialog.opener=opener;dialog.inline=inline;actionDialog=dialog;
        dialog.returnFocus=()=>{
            let target;
            if(ctx.job?.id){const row=[...root.querySelectorAll('[data-job-id]')].find(item=>item.dataset.jobId===ctx.job.id);target=[...(row?.querySelectorAll('[data-job-action]')||[])].find(item=>item.dataset.jobAction===action&&!item.disabled)||row?.querySelector('summary');}
            else if(ctx.snapshot){const entry=[...root.querySelectorAll('[data-file-manager]')].find(item=>item.dataset.fileManager===ctx.snapshot);target=entry?.closest('tr')?.querySelector('summary[aria-label="Operations"]');}
            return target||[...(detailBody?.querySelectorAll('button[aria-label]')||[])].find(item=>!item.disabled&&item.getAttribute('aria-label')===opener?.getAttribute('aria-label'))||[...content.querySelectorAll('[data-tab]')].find(item=>item.dataset.tab===tab&&!item.disabled)||sectionButtons.get(section);
        };
        const close=button('Close',()=>{if(actionDialog===dialog)closeActionForm();},{'aria-label':'Close action'});heading.append(title,close);dialog.append(heading,host);root.append(dialog);
        dialog.addEventListener('cancel',event=>{event.preventDefault();if(actionDialog===dialog)closeActionForm();});
        openForm(host,action,ctx);title.textContent=host.querySelector('form')?.getAttribute('aria-label')||'Operation';dialog.setAttribute('aria-label',title.textContent);
        dialog.showModal();title.tabIndex=-1;title.focus({preventScroll:true});
    }
    function datasetSnapshotsFor(snapshotName){
        const ds=String(snapshotName||'').split('@')[0];
        if(!ds||!data?.datasets)return [];
        const p=ds.split('/')[0],rootNode=data.datasets[p];
        if(!rootNode)return [];
        const find=n=>{if(!n)return null;if(n.name===ds)return n;for(const c of Object.values(n.child||{})){const found=find(c);if(found)return found;}return null;};
        const target=find(rootNode);
        return Array.isArray(target?.snapshots)?target.snapshots.slice():[];
    }
    function openDiffJob(job){
        if(!job||!job.from_snapshot)return;
        const ds=String(job.dataset||job.from_snapshot.split('@')[0]),targetPool=ds.split('/')[0];
        if(data?.pools?.[targetPool]){pool=targetPool;selection=ds;selectionChanged=false;selectionIdentity=selectionFingerprint();section='datasets';tab='snapshots';renderSection();}
        openAction('browsesnapshot',{snapshot:job.from_snapshot,snapshotGuid:String(job.from_guid||''),diffJob:job});
    }
    function openAction(action,ctx){
        if(!detailBody&&!ctx?.diffJob)return;
        if(justExpired()&&!ctx?.diffJob)return;
        const currentItem=selected();if(currentItem)ctx={...context(currentItem),...ctx};
        if(action==='browsesnapshot'){
            const dsSnaps=datasetSnapshotsFor(ctx.snapshot);
            const foundSnap=(currentItem?subtreeSnapshots(currentItem.node):dsSnaps).find(snapshot=>snapshot.name===ctx.snapshot);
            const snapshotGuid=ctx.snapshotGuid||foundSnap?.guid||null;
            if(!/^[1-9][0-9]*$/.test(String(snapshotGuid||'')))return;
            invalidateForm();disposeSnapshots();disposeExplorer();detailBody?.querySelector('.zfsm-form-host')?.remove();
            const host=node('dialog',undefined,'zfsm-file-dialog');host.setAttribute('aria-label','Snapshot File Manager');root.append(host);explorerDialog=host;
            const close=()=>{disposeExplorer();if(tab==='files'&&detailBody){renderFiles(detailBody,selected());detailBody.querySelector('[aria-label="Snapshot to browse"]')?.focus({preventScroll:true});}else if(snapshotHost){renderSnapshots();[...snapshotHost.querySelectorAll('[data-file-manager]')].find(control=>control.dataset.fileManager===ctx.snapshot)?.focus({preventScroll:true});}};
            host.addEventListener('cancel',event=>{event.preventDefault();close();});
            explorer=zfsmCreateSnapshotExplorer({host,snapshot:ctx.snapshot,snapshotGuid:String(snapshotGuid),snapshots:dsSnaps,initialDiffJob:ctx.diffJob||null,request,getConfig:()=>config,onClose:close,onJobs:()=>{close();navigate('jobs');},onRefreshJobs:()=>loadJobs(),download:downloadSnapshot,
                // Without automatic refresh nothing may spin up disks unasked. An inventory cached without Media is unknown.
                askBeforeRead:Number(config.refresh_hdd)===0&&data?.pools?.[ctx.snapshot.split('@')[0].split('/')[0]]?.Media!=='ssd'});explorer.snapshot=ctx.snapshot;explorer.snapshotGuid=String(snapshotGuid);explorer.updateJobs(jobs.jobs);host.showModal();(host.querySelector('[data-spin-up]')||host.querySelector('[aria-label="Filter names"]')||host.querySelector('[data-diff-toggle]'))?.focus({preventScroll:true});return;
        }
        openActionForm(action,ctx);
    }
    function downloadSnapshot(fields,onError){
        // ZIP handoff needs a top-level attachment navigation in the in-app browser.
        // Keep the existing single-file flow and its asynchronous info check.
        // Keep CSRF in the authenticated POST body, never in an URL or a blob.
        const archive=['downloadsnapshotarchive','downloadsnapshotselection'].includes(fields.cmd),frame=archive?null:node('iframe');
        if(frame){frame.hidden=true;frame.name='zfsm-download-'+Date.now()+'-'+Math.random().toString(16).slice(2);frame.title='Snapshot download';}
        const form=node('form');form.hidden=true;form.method='POST';form.action=options.url;form.target=archive?'_blank':frame.name;if(archive)form.rel='noopener';
        // The token goes first: PHP drops the last fields of an oversized request.
        for(const [name,value]of Object.entries({csrf_token:options.csrf||'',...fields}))for(const item of Array.isArray(value)?value:[value]){const input=node('input');input.type='hidden';input.name=Array.isArray(value)?name+'[]':name;input.value=item;form.append(input);}
        if(frame){frame.addEventListener('load',()=>{try{const text=frame.contentDocument?.body?.textContent?.trim();if(text){const response=JSON.parse(text);if(response.failed)onError(Object.values(response.failed).join('; '));}}catch(_){onError('Download could not start. Check the browser session and try again.');}});document.body.append(frame);}
        document.body.append(form);try{form.submit();}finally{form.remove();}if(frame)setTimeout(()=>frame.remove(),120000);
        loadJobs();
    }
    function operationComplete(answer,action,ctx,metadata){
        if(stopped)return;
        propertyEdited=false;
        if(answer?.job?.id&&!['convertdirectory','cancelconversion','resumeconversion','publishconversion','cancelrestore','deletedirectory','destroydataset'].includes(action))loadJobs();
        if(action==='saveconfig'&&metadata&&metadata.settings&&answer&&answer.succeeded&&Object.keys(answer.succeeded).length&&answer.failed&&!Object.keys(answer.failed).length){
            const acknowledged=metadata.settings,listing=()=>JSON.stringify([config.dataset_exclusion||'',config.directory_listing||[]]),before=listing();
            config=Object.assign({},config,acknowledged,{dataset_exclusion:acknowledged.exclusion||'',...(typeof acknowledged.directory_listing==='string'?{directory_listing:acknowledged.directory_listing.split(/\r\n|\r|\n/).filter(Boolean)}:{})});
            // What is listed changed: a pool that is not read again by itself counts as the last check again.
            if(listing()!==before){for(const name of refreshing)if(!autoRefreshed(name))outrun.add(name);for(const name of [...livePools])if(!autoRefreshed(name)){livePools.delete(name);inventory.forget(name);}updateViews(true);}
            inventory.updateConfig(config);updateStatus();renderStoredNotice();
            if(activeForm)forms.render(activeForm.host,activeForm.action,activeForm.context);
            if(snapshotHost)renderSnapshots();
        }
        if(action==='cleanupmutation'&&answer?.succeeded&&Object.keys(answer.succeeded).length&&!Object.keys(answer.failed||{}).length){
            cleanupNotice.replaceChildren(node('strong','Recovery cleanup completed'),node('p',ctx.directory),node('p','Journal archive: '+answer.cleanup_archive),button('Dismiss',()=>{cleanupNotice.hidden=true;}));cleanupNotice.hidden=false;
        }
        if(['convertdirectory','cancelconversion','resumeconversion','publishconversion','cancelrestore','deletedirectory','destroydataset'].includes(action))loadJobs();
        else if(answer&&(answer.uncertain||(answer.succeeded&&Object.keys(answer.succeeded).length))){
            if(!data){inventory.load();return;}
            const automatic=Object.keys(data.pools).filter(autoRefreshed),changed=action==='saveconfig'?[]:poolsOf([ctx?.pool,ctx?.dataset,ctx?.snapshot,ctx?.directory]);
            inventory.refresh(changed.length?changed:automatic);
        }
    }
    // Pools named by datasets, snapshots or mounted paths.
    function poolsOf(values){
        const names=Object.keys(data?.pools||{}),found=new Set();
        for(const value of values){
            if(typeof value!=='string'||!value)continue;
            if(value.startsWith('/')){
                let best='',length=0;
                for(const name of names)for(const mount of [data.pools[name].MountPoint,...flatten(name,false).filter(row=>row.kind==='dataset').map(row=>row.node.mountpoint)])
                    if(typeof mount==='string'&&mount.startsWith('/')&&mount.length>length&&(value===mount||value.startsWith(mount+'/'))){best=name;length=mount.length;}
                if(best)found.add(best);
            }else{const name=value.split(/[\/@]/)[0];if(names.includes(name))found.add(name);}
        }
        return [...found];
    }
    function jobsFinished(list){
        const names=Object.keys(data?.pools||{}),read=new Set(),outdated=new Set();
        for(const job of list){
            const remote=job.definition?.mode==='remote';
            const pools=poolsOf([job.source,job.dataset,job.snapshot,job.destination,job.definition?.dataset,job.definition?.source,...(remote?[]:[job.target,job.definition?.target])]);
            // A scheduled or unattributed run is not a request to wake a sleeping pool: it only ends its freshness.
            const targets=pools.length?pools:names;
            for(const name of targets)if(autoRefreshed(name)||pools.length&&job.trigger!=='schedule')read.add(name);else outdated.add(name);
        }
        // Without a known pool only the list is worth asking for.
        if(!names.length){inventory.load();return;}
        for(const name of outdated)if(!read.has(name)&&(livePools.has(name)||refreshing.has(name))){outrun.add(name);live(name);}
        if(read.size)inventory.refresh([...read]);
    }
    function validDiagnostics(answer,name){
        if(!answer||answer.pool!==name||!['ok','warning','error','unknown'].includes(answer.severity)||typeof answer.health!=='string'||!Array.isArray(answer.reasons)||!Array.isArray(answer.command_errors))return false;
        const status=answer.status,info=answer.information,columns=['NAME','SIZE','ALLOC','FREE','CKPOINT','EXPANDSZ','FRAG','CAP','DEDUP','HEALTH','ALTROOT'];
        if(!status||typeof status.text!=='string'||!Array.isArray(status.rows)||!info||typeof info.text!=='string'||!Array.isArray(info.rows)||!Array.isArray(info.columns)||columns.some((value,index)=>info.columns[index]!==value)||info.columns.length!==columns.length)return false;
        if(answer.severity==='unknown')return answer.reasons.length>0;
        return typeof status.state==='string'&&status.rows.length>0&&info.rows.length>0&&status.rows[0].name===name&&info.rows[0].name===name&&status.rows.every(row=>row&&typeof row.name==='string'&&typeof row.state==='string'&&['read','write','cksum'].every(key=>(row.section==='spares'&&row[key]===null)||['string','number'].includes(typeof row[key])))&&info.rows.every(row=>row&&typeof row.name==='string'&&typeof row.health==='string');
    }
    async function loadDiagnostics(onlyPool){
        if(stopped||isCollapsed()||!data)return;
        if(diagnosticBusy){diagnosticPending=true;return;}diagnosticBusy=true;
        for(const name of Object.keys(data.pools)){
            if(onlyPool&&name!==onlyPool)continue;
            if(stopped||isCollapsed())break;
            try{
                const answer=await request({cmd:'pooldiagnostics',pool:name});
                if(stopped||isCollapsed())break;
                if(!validDiagnostics(answer,name))throw new Error(Object.values(answer.failed||{}).join('; ')||'Invalid pool diagnostic response');
                if(data.pools[name]){
                    if(answer.severity==='unknown'){
                        // Preserve incomplete provenance even when a known fault raises severity.
                        answer.stale=true;
                        const previous=diagnostics.get(name);
                        if(previous){
                            // An incomplete read cannot clear a device error merely by omitting that device.
                            const retainKnownErrors=knownDiagnosticError(previous);
                            const retainStatus=(retainKnownErrors||!answer.status.rows.length)&&previous.status,retainInformation=(retainKnownErrors||!answer.information.rows.length)&&previous.information;
                            if(retainStatus)answer.status=previous.status;
                            if(retainInformation)answer.information=previous.information;
                            if(retainKnownErrors&&previous.health)answer.health=previous.health;
                            if(retainStatus||retainInformation){answer.attempted_at=answer.collected_at;answer.collected_at=previous.collected_at;answer.stale=true;answer.reasons=[...new Set([...(previous.reasons||[]),...answer.reasons])];}
                        }
                        if(knownDiagnosticError(answer))answer.severity='error';
                    }
                    diagnostics.set(name,answer);
                }
            }catch(error){if(stopped)break;const previous=diagnostics.get(name)||{};diagnostics.set(name,Object.assign({},previous,{pool:name,health:previous.health||data.pools[name]&&data.pools[name].Health||'UNKNOWN',severity:knownDiagnosticError(previous)?'error':'unknown',stale:true,reasons:[...new Set([...(previous.reasons||[]),'Unable to refresh diagnostics: '+error.message])]}));}
            renderPools();if(section==='overview'&&!explorer)renderSection();else if(section==='datasets'&&pool===name&&['status','information'].includes(tab)&&detailBody)renderCurrentPoolTab();
        }
        diagnosticBusy=false;if(diagnosticPending&&!stopped&&!isCollapsed()){diagnosticPending=false;loadDiagnostics();}else{diagnosticPending=false;scheduleDiagnostics();}
    }
    function jobRequestFields(){return {cmd:'conversionjobs',page:String(section==='jobs'?jobsPage:1),page_size:String(section==='jobs'?jobsPageSize:10),...(section==='jobs'?{filter:jobsFilter,type:jobsType,sort:jobsSort,view:jobsView}:{})};}
    function operationText(op){return (op.label||'Another operation')+(op.subject?' · '+op.subject:'')+(Number.isInteger(op.minutes)?' · '+(op.minutes<1?'under 1 min':op.minutes+' min'):'');}
    // A hold must be seen on two polls in a row (about 2.5 s) before the bar appears, so the
    // second-long lock of a scheduled snapshot check does not flash the bar or redraw actions.
    let operationSeen='',readyDiffNotice=null;
    const seenDiffStates=new Map();
    function renderOperation(op){
        const reported=op&&typeof op==='object'&&!Array.isArray(op)?op:null,key=reported?JSON.stringify([reported.label,reported.subject,reported.job]):'';
        const next=reported&&(key===operationSeen||operationNow)?reported:null;operationSeen=key;
        const changed=Boolean(next)!==Boolean(operationNow);operationNow=next;
        if(!next){
            if(readyDiffNotice){
                const d=readyDiffNotice,sum=d.summary||{},cnt=sum.truncated?'More than '+(sum.limit||100000).toLocaleString()+' changes':Number(sum.total||0).toLocaleString()+' changes';
                operationNotice.replaceChildren(node('strong','Diff ready:'),node('span',d.dataset+' · '+cnt,'zfsm-operation-text'),button('Open Diff',()=>{readyDiffNotice=null;renderOperation(operationNow);openDiffJob(d);}),button('Dismiss',()=>{readyDiffNotice=null;renderOperation(operationNow);}));
                operationNotice.hidden=false;
            }else{operationNotice.hidden=true;operationNotice.replaceChildren();}
        }else{
            const parts=[node('span','',"zfsm-operation-pulse"),node('strong','Running now:'),node('span',operationText(next),'zfsm-operation-text'),node('span','Other changes wait until it finishes.','zfsm-muted')];
            const runningDiff=next.job?jobs.jobs.find(j=>j.id===next.job&&j.type==='diff'):null;
            if(runningDiff)parts.push(button('Open Diff',()=>openDiffJob(runningDiff)));
            if(next.job)parts.push(button('Open in Jobs',()=>{jobsExpanded.add(next.job);navigate('jobs');}));
            operationNotice.replaceChildren(...parts);operationNotice.hidden=false;
        }
        // Re-render dataset actions only when the bar appears or disappears and no modal explorer or form is open.
        if(changed&&section==='datasets'&&!activeForm&&!explorer)renderSection();
    }
    async function loadJobs(){
        if(stopped||isCollapsed()){jobsWaiting.splice(0).forEach(done=>done());return;}if(jobsBusy){jobsPending=true;return;}jobsBusy=true;clearTimeout(jobsTimer);
        const fields=jobRequestFields(),scope=JSON.stringify(fields),tracked=[...inventoryJobs.keys()],verifying=resumeStep==='verify';
        try{
            const answer=await request(fields);if(stopped||isCollapsed())return;
            if(scope!==JSON.stringify(jobRequestFields())){jobsPending=true;return;}
            if(!Array.isArray(answer.jobs))throw new Error(Object.values(answer.failed||{}).join('; ')||'Invalid jobs response');
            const active=job=>['queued','running'].includes(job.state),observed=new Map(answer.jobs.map(job=>[job.id,job]));
            for(const job of answer.jobs)if(inventoryJob(job)&&active(job))inventoryJobs.set(job.id,job);
            // Jobs registered after this read began belong to a newer observation.
            let complete=fields.filter===undefined;
            const hiddenActive=Number(answer.counts?.active)>answer.jobs.filter(active).length;
            if(!complete&&(tracked.some(id=>!observed.has(id))||hiddenActive)){
                // The legacy unfiltered page contains every active/attention Job,
                // regardless of the visible filter or completed-history page.
                const background=await request({cmd:'conversionjobs',page:'1',page_size:'1'});if(stopped||isCollapsed())return;
                if(scope!==JSON.stringify(jobRequestFields())){jobsPending=true;return;}
                if(!Array.isArray(background.jobs))throw new Error(Object.values(background.failed||{}).join('; ')||'Invalid background jobs response');
                for(const job of background.jobs){observed.set(job.id,job);if(inventoryJob(job)&&active(job))inventoryJobs.set(job.id,job);}
                complete=true;
            }
            const finished=[];
            for(const id of tracked){const job=observed.get(id);if(job? !active(job):complete){finished.push({...inventoryJobs.get(id),...job});inventoryJobs.delete(id);}}
            jobs=answer;jobsScope=scope;jobsError='';if(finished.length)jobsFinished(finished);
            if(verifying)resumeStep='';if(!servicesPaused())resumeError='';
        }
        catch(error){if(scope!==JSON.stringify(jobRequestFields()))jobsPending=true;else{jobsError='Job status unavailable. Retained results may be stale: '+error.message;if(verifying)resumeStep='';}}
        finally{jobsBusy=false;if(!jobsPending||stopped||isCollapsed())jobsWaiting.splice(0).forEach(done=>done());if(!stopped){for(const j of jobs.jobs){if(j.type==='diff'){const prev=seenDiffStates.get(j.id);if((prev==='queued'||prev==='running')&&j.state==='completed'&&!explorer){readyDiffNotice=j;}seenDiffStates.set(j.id,j.state);}}if(!jobsError)renderOperation(jobs.operation);const running=Number(jobs.counts?.active)||0;sectionButtons.get('jobs').querySelector('.zfsm-nav-label').textContent='Jobs'+(running>0?' · '+running:'');const restore=keepServiceFocus();renderJobs();if(section==='overview'&&!explorer)renderSection();restore();if(activeForm&&['cancelconversion','resumeconversion','cancelrestore'].includes(activeForm.action))forms.render(activeForm.host,activeForm.action,activeForm.context);explorer?.updateJobs?.(jobs.jobs);if(isCollapsed()){jobsPending=false;}else if(jobsPending){jobsPending=false;loadJobs();}else jobsTimer=setTimeout(loadJobs,2500);}}
    }
    // JOBS-003: a card says what the process was, where it went and how it ended, in words.
    const protectionStages={queued:'Waiting',inspecting:'Checking',transferring:'Sending data',finished:'Finished',cancelled:'Cancelled'};
    function protectionStage(job){return protectionStages[job.stage]||String(job.stage||'').replace(/_/g,' ');}
    function protectionStatusText(job){
        if(job.diagnostics?.issue)return 'Needs inspection: the job record cannot be read';
        if(job.state==='queued')return 'Waiting';
        if(job.state==='running'){const stage=protectionStage(job).toLowerCase();return stage?'Running: '+stage:'Running';}
        if(job.state==='completed')return '✓ Done';
        if(job.state==='failed')return 'Failed';
        if(job.state==='cancelled')return 'Cancelled';
        if(job.state==='recovery_required'&&job.type==='replication'&&job.verification?.error_code==='identity_changed')return 'Needs review: source or destination changed';
        if(job.state==='recovery_required')return 'Interrupted: check the '+(job.type==='replication'?'destination':'snapshots');
        return String(job.state);
    }
    const fileStages={queued:'waiting',planned:'getting ready',preparing:'preparing',validating:'checking the request',validating_request:'checking the request',preflight:'checking',acquiring_lock:'getting ready',awaiting_scan:'waiting for the scan',executing_operation:'working',comparing:'comparing snapshots',copying:'copying files',verifying:'verifying files',compressing:'making the ZIP',moving:'moving files',target_created:'preparing the new dataset',source_moved:'moving the original aside',creating:'creating the dataset',dataset_created:'creating the dataset',copy_verified:'copy verified',claiming:'keeping the original',source_retained:'keeping the original',reserving:'preparing the mount location',reserved:'mount location ready',mountpoint_pending:'updating the mount point',publishing:'mounting the dataset',published:'checking the mounted dataset'};
    const publishingWords={archive:'finishing the ZIP',restore:'putting files in place'};
    function fileStageWords(job){return job.stage==='publishing'&&publishingWords[job.type]||fileStages[job.stage]||String(job.stage||'').replace(/_/g,' ');}
    function fileJobStatusText(job,phase){
        if(job.diagnostics?.issue)return 'Needs inspection: the job record cannot be read';
        if(job.state==='queued')return 'Waiting';
        if(job.state==='running'){const stage=phase?phase.toLowerCase():fileStageWords(job);return stage?'Running: '+stage:'Running';}
        if(job.state==='completed'){
            if(job.type==='diff'&&job.summary)return '✓ Completed · '+(job.summary.truncated?'More than '+(job.summary.limit||100000).toLocaleString()+' changes':Number(job.summary.total||0).toLocaleString()+' changes');
            return '✓ Completed';
        }
        if(job.state==='failed'){const reason=String(job.error||'').split('\n')[0].trim();return 'Failed'+(reason?': '+(reason.length>80?reason.slice(0,77)+'...':reason):'');}
        if(job.state==='cancelled')return 'Cancelled';
        if(job.state==='recovery_required')return 'Needs attention: open the job to see what to check';
        return String(job.state).replace(/_/g,' ');
    }
    function jobTitleNode(job){
        const title=node('strong');
        {
            let kind,subject=job.source||job.id;
            if(job.diagnostics?.issue)kind='Unreadable job';
            else if(job.schema===4){kind=job.type==='replication'?'Replication':job.type==='policy'?'Snapshot policy':'Protection job';if(job.type==='replication'&&job.destination)subject=job.source+' → '+job.destination;}
            else if(job.schema===5)kind='Refused: conversion';
            else if(job.schema===6)kind=job.rejected?'Refused: deletion':job.kind==='directory'?'Delete directory':'Delete dataset';
            else if(job.type==='diff'){kind='Snapshot Diff';subject=(job.from_snapshot||job.source||job.id)+' → '+(job.is_live?'Current data':(job.to_snapshot||job.target||''));}
            else if(job.type==='restore'){kind='Restore';subject=(job.snapshot||job.source||job.id)+(job.target?' → '+job.target:'');}
            else if(job.type==='archive'){kind='ZIP';subject=job.snapshot||job.source||job.id;}
            else if(job.type==='conversion'){kind='Conversion';if(job.dataset&&job.source)subject=job.source+' → '+job.dataset;}
            else kind='Job';
            title.append(kind+' · '+subject);
        }
        if(job.schema===4){const line=[job.definition_name,job.trigger==='schedule'?'scheduled':job.trigger==='manual'?'manual run':null].filter(Boolean).join(' · ');if(line)title.append(node('small',line,'zfsm-job-subtitle'));}
        return title;
    }
    function renderJobs(){
        if(!jobsHost)return;
        
        for(const detail of jobsHost.querySelectorAll('[data-job-id] > details')){const id=detail.closest('[data-job-id]').dataset.jobId;detail.open?jobsExpanded.add(id):jobsExpanded.delete(id);}
        for(const detail of jobsHost.querySelectorAll('[data-job-diagnostics]')){const id=detail.closest('[data-job-id]').dataset.jobId;detail.open?jobsDiagnosticsExpanded.add(id):jobsDiagnosticsExpanded.delete(id);}
        const copyNodes=new Map([...jobsHost.querySelectorAll('[data-job-id]')].map(row=>[row.dataset.jobId,[...row.querySelectorAll('[data-copy-status],[data-copy-fallback]')]]));
        const focusedNode=jobsHost.contains(document.activeElement)?document.activeElement:null;
        const focused=focusedNode?.getAttribute('aria-label'),focusedSummary=focusedNode?.tagName==='SUMMARY'?focusedNode.closest('[data-job-id]')?.dataset.jobId:null,focusedDiagnostics=Boolean(focusedNode?.closest('[data-job-diagnostics]'));
        jobsHost.replaceChildren();
        if(jobsScope!==JSON.stringify(jobRequestFields())){const notice=node('p',jobsError||'Loading current jobs…',jobsError?'zfsm-error':'zfsm-notice');notice.setAttribute('role',jobsError?'alert':'status');jobsHost.append(notice);return;}
        const toolbar=node('div',undefined,'zfsm-buttons zfsm-jobs-toolbar');
        function choice(label,values,current,change){const wrap=node('label'),select=node('select');select.setAttribute('aria-label',label);for(const [value,caption]of values){const option=node('option',caption);option.value=value;select.append(option);}select.value=current;select.addEventListener('change',()=>{change(select.value);jobsPage=1;loadJobs();});wrap.append(node('span',label+' '),select);toolbar.append(wrap);}
        // UX-003: status and type are separate; together they reach every former category.
        choice('Job status',[['all','All'],['active','Active'],['needs_attention','Needs attention'],['completed','Completed']],['all','active','needs_attention','completed'].includes(jobsFilter)?jobsFilter:'all',value=>{jobsFilter=value;resetJobsDelete();});
        choice('Job type',[['all','All types'],['restore','Restore'],['archive','ZIP'],['diff','Snapshot Diff'],['conversion','Conversion'],['deletion','Deletion'],['policy','Snapshot policies'],['replication','Replication']],jobsType,value=>{jobsType=value;resetJobsDelete();});
        choice('Sort jobs',[['newest','Newest first'],['oldest','Oldest first'],['attention','Attention first']],jobsSort,value=>jobsSort=value);
        choice('Jobs per page',[[10,'10'],[25,'25'],[50,'50'],[100,'100']],jobsPageSize,value=>{jobsPageSize=Number(value);savePreferences();});
        {const wrap=node('label',undefined,'zfsm-jobs-archive-toggle'),box=node('input');box.type='checkbox';box.checked=jobsEverything;box.setAttribute('aria-label','Everything, ignore the filters');box.addEventListener('change',()=>{jobsEverything=box.checked;renderJobs();});wrap.append(box,node('span','Everything, ignore the filters'));toolbar.append(wrap);}
        const drop=button('Delete finished jobs',async()=>{if(jobsVisibilityBusy)return;jobsVisibilityBusy=true;jobsNotice='';jobsDeleteError='';try{const answer=await request({cmd:'deletefinishedjobs',filter:jobsFilter,type:jobsType,everything:jobsEverything?'1':'0'});if(!answer.succeeded||Object.keys(answer.failed||{}).length)throw new Error(Object.values(answer.failed||{}).join('; ')||'Invalid response');jobsNotice=answer.succeeded.jobs||'';jobsPage=1;await loadJobs();}catch(error){jobsDeleteError='Unable to delete job records: '+error.message;renderJobs();}finally{jobsVisibilityBusy=false;renderJobs();}});drop.disabled=!!jobsError||jobsVisibilityBusy;drop.classList.add('zfsm-danger');toolbar.append(drop);jobsHost.append(toolbar);
        if(jobsDeleteError){const failed=node('p',jobsDeleteError,'zfsm-error');failed.setAttribute('role','alert');jobsHost.append(failed);}
        if(jobsNotice){const done=node('p',jobsNotice,'zfsm-notice');done.setAttribute('role','status');done.dataset.jobsDeleted='';jobsHost.append(done);}

        {const days=jobs.history?.policy?.days??7,keep=days===0?'Finished jobs are kept until you delete them.':'Finished jobs are deleted after '+days+(days===1?' day':' days')+'.',line=node('p',keep+' Change it in Settings.'+(jobs.history?.last_cleanup?.blocked&&jobs.history.last_cleanup.warning?' Cleanup is blocked: '+jobs.history.last_cleanup.warning:''),'zfsm-muted');line.dataset.jobsRetention='';jobsHost.append(line);}
        if(jobs.pagination){const p=jobs.pagination,bar=node('div',undefined,'zfsm-buttons'),previous=button('Previous jobs',()=>{jobsPage=p.page-1;loadJobs();}),next=button('Next jobs',()=>{jobsPage=p.page+1;loadJobs();});previous.disabled=!p.has_previous||Boolean(jobsError);next.disabled=!p.has_next||Boolean(jobsError);bar.append(previous,node('span','Page '+p.page+' / '+p.pages+' · '+p.total+' total'),next);jobsHost.append(bar);}if(jobsError){const error=node('p',jobsError,'zfsm-error');error.setAttribute('role','alert');jobsHost.append(error);}
        if(!jobs.jobs.length)jobsHost.append(node('p','No background jobs.','zfsm-notice'));
        let previousGroup='';
        for(const job of jobs.jobs){
            const group=job.group||(['queued','running'].includes(job.state)?'active':job.state==='completed'?'completed':'needs_attention');if(group!==previousGroup){jobsHost.append(node('h3',{active:'Active',needs_attention:'Needs Attention',completed:'Completed'}[group]));previousGroup=group;}
            const warning=typeof zfsmProtectionJobWarning==='function'?zfsmProtectionJobWarning(job):null;
            const copiedPhase=job.type==='conversion'&&job.state==='running'&&!jobsError?(job.stage==='copying'&&job.progress?.stage==='verifying'?'Verifying files':({copy_verified:'Copy verified',claiming:'Retaining original',source_retained:'Verifying retained original',reserving:'Preparing mount location',reserved:'Mount location ready',mountpoint_pending:'Updating dataset mountpoint',publishing:'Mounting dataset',published:'Checking mounted dataset'}[job.stage]||'')):'';
            const isRestore=job.type==='restore',isArchive=job.type==='archive',isDiff=job.type==='diff',isDeletion=job.type==='deletion',deletionStage=({planned:'Waiting to start',validating:'Checking target and protection',scanning:'Counting selected objects',deleting:job.kind==='directory'?'Deleting directory contents':'Deleting reviewed ZFS objects',verifying:'Verifying deletion',completed:'Completed',interrupted:'Inspection required',preflight_rejected:'Request refused',preflight_failed:'Safety check failed'})[(job.state==='running'?job.progress?.stage:null)||job.stage]||job.stage,row=node('div',undefined,'zfsm-job');row.dataset.jobId=job.id;row.append(jobTitleNode(job),node('div',warning?'⚠ '+warning.title:job.schema===4?protectionStatusText(job):!isDeletion?fileJobStatusText(job,job.stage==='copying'?copiedPhase:''):job.state==='recovery_required'?'Needs attention: deletion was interrupted':(job.state==='completed'?'✓ ':'')+({queued:'Queued',running:'In progress',completed:'Completed',failed:'Failed',recovery_required:'Inspection required',cancelled:'Cancelled'})[job.state]+(job.state==='completed'?'':' · '+deletionStage),job.state==='completed'&&!warning?'zfsm-success':'zfsm-job-status'));
            row.lastElementChild.setAttribute('role','status');row.lastElementChild.setAttribute('aria-label','Job '+job.id+' status');
            if(warning)row.lastElementChild.dataset.severity='warning';
            if(job.created)row.append(node('p','Queued: '+date(job.created),'zfsm-muted'));
            const attemptStart=job.state==='queued'?null:job.started_at,attemptEnd=job.state==='queued'?null:job.finished_at;
            const timestamp=value=>typeof value==='number'&&value>0?value*1000:typeof value==='string'&&value.trim()!==''?Date.parse(value):NaN;
            const started=timestamp(attemptStart),finished=timestamp(attemptEnd),ended=Number.isFinite(finished)?finished:job.state==='running'&&(jobs.worker_running||job.execution_active===true)&&!jobsError?Date.now():NaN;
            row.append(node('p','Attempt started: '+(Number.isFinite(started)?date(attemptStart):'Unknown'),'zfsm-muted'),node('p','Attempt finished: '+(Number.isFinite(finished)?date(attemptEnd):'Unknown'),'zfsm-muted'),node('p','Attempt elapsed: '+(Number.isFinite(started)&&Number.isFinite(ended)&&ended>=started?Math.floor((ended-started)/1000)+' s':'Unknown'),'zfsm-muted'));
            if(job.updated)row.append(node('p','Last update: '+date(job.updated),'zfsm-muted'));
            if(Number.isSafeInteger(job.repeats?.count)&&job.repeats.count>0){const repeated=node('p','Refused again '+job.repeats.count+(job.repeats.count===1?' time':' times')+(job.repeats.last_seen?', last at '+date(job.repeats.last_seen):'')+'. Nothing ran.','zfsm-muted');repeated.dataset.jobRepeats=String(job.repeats.count);row.append(repeated);}
            if(isDeletion){
                if(['queued','running'].includes(job.state)){const progress=node('progress');progress.max=100;progress.setAttribute('aria-label','Deletion progress');const measured=job.kind==='directory'&&Number.isSafeInteger(job.progress?.removed)&&job.progress.removed>=0&&Number.isSafeInteger(job.progress?.total)&&job.progress.total>0&&job.progress.removed<=job.progress.total;if(measured)progress.value=Math.floor(100*job.progress.removed/job.progress.total);row.append(progress,node('span',measured?job.progress.removed+' / '+job.progress.total+' objects deleted · '+progress.value+'%':deletionStage+'…','zfsm-muted'));}
                if(job.result?.summary){const result=node('p',job.result.summary,'zfsm-notice');result.dataset.deletionResult='';result.setAttribute('role','status');row.append(result);}
            }else if(job.progress||copiedPhase){const progress=node('progress');progress.max=100;const measured=typeof job.progress?.percent==='number'&&Number.isFinite(job.progress.percent);if(copiedPhase||measured)progress.value=copiedPhase?100:Math.max(0,Math.min(100,job.progress.percent));progress.setAttribute('aria-label',isRestore?'Restore progress':isArchive?'ZIP progress':job.type==='replication'?'Replication progress':job.type==='policy'?'Snapshot policy progress':'Conversion progress');if(copiedPhase)progress.setAttribute('aria-valuetext','Copying 100%; '+copiedPhase+'. Conversion is not finished.');
                const detail=isRestore||isArchive?bytes(job.progress?.bytes)+' / '+bytes(job.bytes??job.progress?.total)+(job.progress?.current?' · '+job.progress.current:''):[job.progress?.rate,job.progress?.remaining].filter(value=>typeof value==='string'&&value.trim()).map(value=>value.trim()).join(' · ');
                row.append(progress,node('span',copiedPhase?'Copying: 100% · '+copiedPhase+'…':[measured?progress.value+'%':(job.schema===4?protectionStage(job):String(job.stage))+'…',detail].filter(Boolean).join(' · '),'zfsm-muted'));}
            else if(['queued','running'].includes(job.state)){const progress=node('progress');progress.setAttribute('aria-label',isRestore?'Restore progress':isArchive?'ZIP progress':job.type==='replication'?'Replication progress':job.type==='policy'?'Snapshot policy progress':'Conversion progress');row.append(progress,...(job.schema===4&&job.state==='running'?[]:[node('span',job.state==='queued'?'Waiting to start…':'Working · '+fileStageWords(job)+' · percentage unavailable','zfsm-muted')]));}
            for(const [key,label] of [['error','Error'],['target','Target'],...(isRestore&&job.state!=='completed'?[['staging','Copied files retained at']]:[])])if(job[key]){let text=key==='error'?String(job[key]):label+': '+job[key];if(key==='error'&&job.schema===4&&typeof zfsmProtectionReasonText==='function')text=zfsmProtectionReasonText(text,job.target||job.definition?.target||'');const message=node('p',text,key==='error'?'zfsm-error':'zfsm-muted');if(key==='error')message.setAttribute('role','alert');row.append(message);}
            if(job.hold_owned===true&&!['queued','running'].includes(job.state)){const kept=node('p','Kept: it holds a snapshot. Release the hold to delete it.','zfsm-muted');kept.dataset.jobKept='';row.append(kept);}
            if(job.recovery){const recovery=job.recovery,structured=typeof recovery==='object',location=structured?recovery.location:null;row.append(node('p',isDeletion?'Recovery journal'+(typeof location==='string'?': '+location:'')+'. This records the operation; deleted files are not saved.':structured?'Recovery information requires inspection. Open Technical diagnostics for the recorded details.':(isRestore?'Previous files retained at: ':'Retained original: ')+recovery,'zfsm-muted'));}
            const details=node('details'),summary=node('summary','Inspect job / recovery information');summary.setAttribute('aria-label','Inspect job '+job.id+' / recovery information');details.open=jobsExpanded.has(job.id);details.addEventListener('toggle',()=>{details.open?jobsExpanded.add(job.id):jobsExpanded.delete(job.id);});details.append(summary,node('h4','Stage history'));
            const history=Array.isArray(job.stage_history)?job.stage_history:[];
            if(job.stage_history_complete!==true)details.append(node('p','Stage history: Unknown before recording began. Earlier stages and attempts are unavailable.','zfsm-muted'));
            if(Number.isInteger(job.stage_history_dropped)&&job.stage_history_dropped>0)details.append(node('p',job.stage_history_dropped+' earlier stage events omitted; only the newest recorded events are retained.','zfsm-muted'));
            const timeline=node('ol');timeline.dataset.stageHistory='';timeline.setAttribute('aria-label','Recorded job stages');
            for(const event of history){const attempt=Number.isInteger(event.attempt)?event.attempt===0?'Before first attempt':(job.stage_history_complete===true?'Attempt ':'Recorded attempt ')+event.attempt:'Attempt Unknown';timeline.append(node('li',(event.at?date(event.at):'Time Unknown')+' · '+attempt+' · '+String(event.state||'Unknown')+' · '+String(event.stage||'Unknown')));}
            const technical=node('details');technical.dataset.jobDiagnostics='';technical.open=jobsDiagnosticsExpanded.has(job.id);technical.append(node('summary','Technical diagnostics'),node('pre',JSON.stringify({id:job.id,type:job.type,schema:job.schema,stage:job.stage,recovery:job.recovery,diagnostics:job.diagnostics,retained_data:job.retained_data,...(job.schema===4?{verified_outcome:job.verified_outcome,verification:job.verification}: {})},null,2)));details.append(timeline,technical);if(job.schema===4)details.prepend(node('p','Verified outcome: '+String(job.verified_outcome||'unknown')+' · Exit code: '+String(job.verification?.exit_code??'Unknown')));row.append(details);
            const controls=node('div',undefined,'zfsm-buttons');controls.append(button('Copy',()=>copyActivity(row,job),{'aria-label':'Copy job '+job.id}));
            function control(label,action){controls.append(button(label,()=>openActionForm(action,{job}),{'data-job-action':action}));}
            if(job.schema===4&&!jobsError&&job.actions?.cancel)controls.append(button('Cancel protection run',async()=>{try{const answer=await request({cmd:'protectioncancel',job_id:job.id});if(Object.keys(answer.failed||{}).length)throw new Error(Object.values(answer.failed).join('; '));await loadJobs();}catch(error){jobsError=error.message;renderJobs();}}));else if(isDiff&&!jobsError&&job.actions?.cancel)controls.append(button('Cancel',async()=>{try{const answer=await request({cmd:'cancelsnapshotdiff',job_id:job.id});if(Object.keys(answer.failed||{}).length)throw new Error(Object.values(answer.failed).join('; '));await loadJobs();}catch(error){jobsError=error.message;renderJobs();}},{'data-job-action':'cancelsnapshotdiff'}));else if(!jobsError&&(job.actions?job.actions.cancel:job.schema===1&&['queued','running'].includes(job.state)))control('Cancel',isRestore||isArchive?'cancelrestore':'cancelconversion');
            if(!jobsError&&(job.actions?job.actions.resume:job.schema===1&&!isRestore&&!isArchive&&!isDiff&&(['cancelled','failed','recovery_required'].includes(job.state)||(['queued','running'].includes(job.state)&&!jobs.worker_running))))control('Resume','resumeconversion');
            if(!jobsError&&job.actions?.publish===true)control('Publish verified copy','publishconversion');
            if(isDiff&&(job.actions?.open_diff||['queued','running'].includes(job.state)))controls.append(button('Open Diff',()=>openDiffJob(job),{'data-open-diff':job.id}));
            if(isDiff&&!jobsError&&job.actions?.delete){const del=button('Delete',async()=>{try{const answer=await request({cmd:'deletesnapshotdiff',job_id:job.id});if(Object.keys(answer.failed||{}).length)throw new Error(Object.values(answer.failed).join('; '));jobsNotice=answer.succeeded?.jobs||'Deleted comparison result.';await loadJobs();}catch(error){jobsDeleteError='Unable to delete comparison: '+error.message;renderJobs();}},{'data-delete-diff':job.id});del.classList.add('zfsm-danger');controls.append(del);}
            if(isDiff&&job.state==='completed')row.append(node('p',job.cache_status==='ready'?'Cached in RAM · expires: '+date(Number(job.expires))+(job.notify_sent?' · Unraid notify sent':''):'Diff cache expired or removed. Compare again to reload.','zfsm-muted'));
            if(isArchive&&job.state==='completed'&&!job.archive_removed&&Number(job.expires)*1000>Date.now())controls.append(button('↓ Download ZIP',()=>downloadSnapshot({cmd:'downloadsnapshotarchive',job_id:job.id},message=>{row.append(node('p',message,'zfsm-error'));})));
            if(isArchive&&job.state==='completed')row.append(node('p',job.archive_removed?'ZIP expired. Prepare a new archive.':'ZIP expires: '+date(Number(job.expires)), 'zfsm-muted'));
            row.append(controls,...(copyNodes.get(job.id)||[]));summary.classList.add('zfsm-job-summary');summary.replaceChildren(row.children[0],row.children[1],node('span',job.created?date(job.created):'Unknown','zfsm-muted'));const visible=[...row.children].filter(child=>(['queued','running'].includes(job.state)&&(child.tagName==='PROGRESS'||child.previousElementSibling?.tagName==='PROGRESS'))||child.getAttribute('role')==='alert'||child.dataset.jobKept!==undefined);const extra=[...row.children].filter(child=>child!==details&&!visible.includes(child));if(visible.length){const feedback=node('span',undefined,'zfsm-job-feedback');feedback.append(...visible);summary.append(feedback);}for(const child of extra)details.append(child);row.replaceChildren(details);if(isDeletion){const result=details.querySelector('[data-deletion-result]');if(result)row.append(result);}if(warning){const notice=node('p',warning.summary,'zfsm-notice');notice.dataset.severity='warning';notice.setAttribute('role','status');summary.after(notice);}jobsHost.append(row);
        }
        if(focusedNode?.isConnected&&jobsHost.contains(focusedNode))focusedNode.focus({preventScroll:true});
        else if(focusedSummary)[...jobsHost.querySelectorAll('[data-job-id]')].find(row=>row.dataset.jobId===focusedSummary)?.querySelector(focusedDiagnostics?'[data-job-diagnostics] > summary':'summary')?.focus({preventScroll:true});
        else if(focused)[...jobsHost.querySelectorAll('[aria-label]')].find(item=>item.getAttribute('aria-label')===focused)?.focus({preventScroll:true});
        jobsHost.prepend(serviceState()?serviceNotice():node('p',backgroundTaskStatus()+(jobs.worker_running?'.':'. Queued tasks wait for the background worker.'),'zfsm-notice'));
    }
    // Copy of a job's redacted record for a bug report (secure clipboard or a manual fallback).
    function redactedActivity(value) {
        if(Array.isArray(value))return value.map(redactedActivity);
        if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,/password|passphrase|secret|token|credential|authorization|cookie|keymaterial|(?:api|private|encryption|access|signing|client)key|^key$/i.test(key.replace(/[^a-z0-9]/gi,''))?'[redacted]':redactedActivity(item)]));
        return value;
    }
    async function copyActivity(host,value) {
        const text=JSON.stringify(redactedActivity(value),null,2),document=host.ownerDocument;
        let notice=host.querySelector('[data-copy-status]');if(!notice){notice=document.createElement('p');notice.dataset.copyStatus='';notice.setAttribute('role','status');host.append(notice);}
        host.querySelector('[data-copy-fallback]')?.remove();
        try{
            if(window.isSecureContext&&typeof window.navigator.clipboard?.writeText==='function')await window.navigator.clipboard.writeText(text);
            else {
                if(typeof document.execCommand!=='function')throw new Error('Clipboard API unavailable');
                const previous=document.activeElement,temporary=document.createElement('textarea');temporary.value=text;temporary.readOnly=true;temporary.tabIndex=-1;temporary.setAttribute('aria-hidden','true');temporary.style.cssText='position:fixed;opacity:0;pointer-events:none';document.body.append(temporary);
                try{temporary.focus({preventScroll:true});temporary.select();if(document.execCommand('copy')!==true)throw new Error('Clipboard copy was refused');}
                finally{temporary.remove();if(previous?.isConnected)previous.focus({preventScroll:true});}
            }
            notice.textContent='Copied redacted event data.';
        }catch(error){
            notice.textContent='Copy unavailable. Select and copy the redacted data below manually.';
            const fallback=document.createElement('textarea');fallback.dataset.copyFallback='';fallback.readOnly=true;fallback.setAttribute('aria-label','Redacted event data to copy manually');fallback.value=text;host.append(fallback);fallback.focus();fallback.select();
        }
    }
    function applyInventory(next,complete,info){
        const newCycle=next!==lastInventory,previousPool=pool,previousSelection=selection,before=data;lastInventory=next;data=next;globalError='';
        // A pool created again under its name keeps nothing of the old one.
        for(const [name,info] of Object.entries(before&&before!==next?before.pools:{}))if(data.pools[name]&&data.pools[name].Guid!==info.Guid)for(const known of [livePools,lastSuccess,lastChecked,poolErrors,diagnostics])known.delete(name);
        // A pool that left the list has to be read again when it returns.
        for(const name of livePools)if(!data.pools[name])livePools.delete(name);
        if(!info.stored)for(const name of info.pools){
            if(complete)refreshing.delete(name);
            poolErrors.delete(name);
            if(!data.pools[name]||data.errors?.[name])livePools.delete(name);
            else if(complete){livePools.add(name);liveAt.set(name,Date.now());lastSuccess.set(name,date(new Date()));generations.set(name,(generations.get(name)||0)+1);}
        }
        // A stored record shown in place of the tree of this page is older than a failed read: its error goes.
        else for(const [name,info] of Object.entries(data.pools))if(info.CheckedAt&&!livePools.has(name))poolErrors.delete(name);
        checkRead(info.stored?[]:info.pools,complete);
        if(complete){progressMessage='';for(const name of lastChecked.keys())if(!info.checked.has(name))lastChecked.delete(name);for(const [name,time] of info.checked)lastChecked.set(name,time);if(!info.stored)checkSettled(info.pools);}
        if(!data.pools[pool]){pool=Object.keys(data.pools)[0]||'';selection=pool;}
        // A link or a saved selection in a pool not read yet waits for its datasets.
        if(pool&&!selected()&&!(unchecked(pool)&&!selectionIdentity&&selection.startsWith(pool+'/')))selection=pool;
        const changedTarget=previousPool!==pool||previousSelection!==selection;if(changedTarget||!selectionIdentity)selectionIdentity=selectionFingerprint();else if(selectionIdentity!==selectionFingerprint())selectionChanged=true;
        const restore=keepFocus();renderPools();updateStatus();
        if(changedTarget&&activeForm)setStatus('The selected object disappeared; its operation form has been closed.',true);
        // An answer about other pools leaves the selected one as it is on screen.
        const affected=changedTarget||info.stored||info.pools.includes(pool);
        if(section==='datasets'){
            const blank=Boolean(detailBody?.querySelector(':scope > .zfsm-unchecked'));
            if(explorer){renderBrowser();updateHeading();renderStoredNotice();syncExplorerAvailability();}
            else if(changedTarget||!pool||!browserHost||affected&&(blank||!poolTabs.has(tab)&&unchecked(pool)))renderSection();
            else if(affected){renderBrowser();updateHeading();renderStoredNotice();if(tab==='snapshots')renderSnapshots();else if(tab==='files'){renderFiles(detailBody,selected());}else if(tab==='devices'){renderCurrentPoolTab();}else if(tab==='properties'){if(!activeForm)renderTab();}else if(!activeForm&&['overview','details'].includes(tab)){detailBody.replaceChildren();const item=selected();if(item)(tab==='details'?renderDatasetInformation:renderOverview)(detailBody,item);}else if((!activeForm||actionDialog)&&tab==='actions'){detailBody.replaceChildren();renderActions(detailBody,selected());}}
        }else if(section==='overview'&&!explorer)renderSection();else if(section==='create'&&(!activeForm||previousPool!==pool)&&!explorer)renderSection();
        if(activeForm&&affected)forms.render(activeForm.host,activeForm.action,activeForm.context);
        if(collapsible)updateCollapseUI();
        if(newCycle&&!isCollapsed())loadDiagnostics();
        restore();
        if(complete&&!info.stored)sweep();
    }
    // A redraw after a read or an expiry must not drop keyboard focus to the page. Returns the step that follows it.
    function keepFocus(){
        const held=document.activeElement;
        if(!content.contains(held))return ()=>{};
        const key=item=>item.getAttribute('aria-label')||item.dataset.tab||item.dataset.node||item.name||(['BUTTON','SUMMARY'].includes(item.tagName)?item.textContent:''),wanted=key(held);
        const usable=item=>item&&!item.disabled&&!item.closest('[hidden]');
        return ()=>{
            const now=document.activeElement;
            if(now&&now!==document.body&&(now!==held||held.isConnected&&usable(held)))return;
            const target=wanted&&[...content.querySelectorAll(held.tagName)].find(item=>key(item)===wanted&&usable(item))
                ||content.querySelector('.zfsm-unchecked[tabindex]')||[...content.querySelectorAll('[data-tab][aria-pressed="true"]')].find(usable)||[...content.querySelectorAll('button')].find(usable);
            target?.focus({preventScroll:true});
        };
    }
    // Redraws what depends on freshness; selected is false when only another pool changed.
    function updateViews(current){
        const restore=keepFocus();renderPools();if(section==='overview'&&!explorer)renderSection();
        if(!current){restore();return;}
        renderBrowser();
        if(section==='datasets'&&detailBody){
            if(explorer){renderStoredNotice();syncExplorerAvailability();}
            else if(!poolTabs.has(tab)&&unchecked(pool))renderTab();
            else{renderStoredNotice();if(tab==='snapshots')renderSnapshots();else if(tab==='files'){renderFiles(detailBody,selected());}else if(['status','information','devices'].includes(tab))renderCurrentPoolTab();else if(['overview','details','actions'].includes(tab)&&(!activeForm||actionDialog&&tab==='actions')){detailBody.replaceChildren();const item=selected();if(item)(tab==='details'?renderDatasetInformation:tab==='actions'?renderActions:renderOverview)(detailBody,item);}}
        }
        if(activeForm)forms.render(activeForm.host,activeForm.action,activeForm.context);
        restore();
    }
    function inventoryStarted(names){
        globalError='';for(const name of names){check?.waiting.delete(name);outrun.delete(name);refreshing.add(name);poolErrors.delete(name);}
        const current=!names.length||names.includes(pool);updateViews(current);if(current)updateStatus();
    }
    function inventoryQueued(names){
        for(const name of names)refreshing.add(name);
        const current=names.includes(pool);updateViews(current);if(current)updateStatus();
    }
    function inventoryFailed(names,message){
        progressMessage='';if(!names.length)globalError=message;if(checking())for(const name of names){check.good.delete(name);if(!check.waiting.has(name))check.bad.add(name);}
        for(const name of names){refreshing.delete(name);livePools.delete(name);poolErrors.set(name,message);}
        for(const name of names.length?names:Object.keys(data&&data.pools||{})){const previous=diagnostics.get(name)||{};diagnostics.set(name,Object.assign({},previous,{pool:name,severity:knownDiagnosticError(previous)?'error':'unknown',stale:true,reasons:[...new Set([...(previous.reasons||[]),'Inventory refresh failed; retained diagnostics may be stale.'])]}));}
        updateViews(!names.length||names.includes(pool));updateStatus();
        if(names.length&&!names.includes(pool))setStatus(names.join(', ')+': '+message,true);
        if(checking()&&!names.length&&!check.pending.size)check.lost=true;
        checkSettled(names);
    }
    const inventory=createZFSMInventoryController({url:options.url,csrf:options.csrf,config,request,isPaused:isCollapsed,wanted:pools=>checking()&&(!pools?.length||pools.some(name=>check.names.includes(name)&&!check.waiting.has(name))),spinner:active=>{refreshBusy=Boolean(active);if(!active){for(const name of refreshing){livePools.delete(name);inventory.forget(name);}refreshing.clear();if(checking()){finishCheck();return;}}renderCheck();},configChanged:next=>{config=next;},started:inventoryStarted,queued:inventoryQueued,failed:inventoryFailed,progress:message=>{progressMessage=message;updateStatus();},render:applyInventory});
    function setMainCollapsed(next,persist=true){
        if(!collapsible)return;
        const wasCollapsed=mainCollapsed;
        mainCollapsed=Boolean(next);
        savedMainCollapsed=mainCollapsed;
        if(persist)savePreferences();
        if(mainCollapsed){
            if(root.dataset.overlay==='true')setOverlay(false);
            root.dataset.collapsed='true';
            clearTimeout(jobsTimer);jobsTimer=null;
            clearTimeout(diagnosticTimer);diagnosticTimer=null;
            // A check the user started goes on, also when it still waits for a running read.
            inventory.pause(checking()?[...check.waiting]:[]);
            protection?.leave();
        }else{
            delete root.dataset.collapsed;
        }
        updateCollapseUI();
        renderCheck();
        sizeFrame();
        if(wasCollapsed&&!mainCollapsed&&!stopped){
            inventory.load();
            loadJobs();
            if(protection&&!protectionChecked){
                protectionChecked=true;
                protection.availability().catch(()=>{protectionButton.hidden=true;replicationButton.hidden=true;});
            }
            if(protection&&(protectionSection()||section==='settings'))protection.render(section==='settings'||section==='protection-settings'?'settings':section==='replication'?'replication':'policies');
        }
    }
    // The age counts before an edit does (a laptop may have slept); closing or clearing releases a held pool.
    const edited=event=>{if(!held())sweep();if(tab==='properties'&&event.target.closest?.('.zfsm-property-field'))propertyEdited=true;};
    for(const type of ['input','change'])root.addEventListener(type,edited,true);
    const released=()=>{if([...livePools].some(lapsed))queueMicrotask(sweep);};
    for(const type of ['click','change','keyup'])root.addEventListener(type,released);
    document.addEventListener('visibilitychange',sweep);
    const ageTimer=setInterval(tickAge,60000);document.addEventListener('visibilitychange',tickAge);
    if(['overview','datasets','protection','replication','jobs','settings','create'].includes(query.get('section')))section=query.get('section');
    if(query.get('pool'))pool=query.get('pool');if(query.get('dataset'))selection=query.get('dataset');if(query.get('tab')==='snapshots')tab=datasetTab='snapshots';
    if(query.get('tab')==='pool-status')tab='status';
    renderSection();
    if(!isCollapsed()){
        loadJobs();
        inventory.load();
        if(protection){protectionChecked=true;protection.availability().catch(()=>{protectionButton.hidden=true;replicationButton.hidden=true;});}
    }
    return {refresh:()=>{if(!isCollapsed())inventory.refresh();},stop:()=>{if(stopped)return;stopped=true;window.removeEventListener('resize',sizeFrame);window.removeEventListener('load',sizeFrame);window.removeEventListener('keydown',overlayKey);document.documentElement.style.overflow='';frameObserver?.disconnect();window.removeEventListener('wheel',modalScrollGuard,true);window.removeEventListener('touchmove',modalScrollGuard,true);protection?.stop();inventory.stop();clearTimeout(expiryTimer);clearInterval(checkTicker);clearTimeout(checkDone);document.removeEventListener('visibilitychange',sweep);clearInterval(ageTimer);document.removeEventListener('visibilitychange',tickAge);for(const type of ['input','change'])root.removeEventListener(type,edited,true);for(const type of ['click','change','keyup'])root.removeEventListener(type,released);clearTimeout(jobsTimer);clearTimeout(diagnosticTimer);invalidateForm();disposeSnapshots();disposeExplorer();themeObserver.disconnect();media.removeEventListener('change',themeListener);for(const controller of controllers)controller.abort();controllers.clear();},getState:()=>({section,tab,pool,selection,layout,theme,collapsed:isCollapsed()})};
}
