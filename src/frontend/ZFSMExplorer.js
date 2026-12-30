/* ZFS Director vector branding added on 2026-10-16; GPL-2.0-or-later. */
/* Snapshot files stay read-only. Restores use explicit previews and worker jobs. */
(function(global){
 'use strict';
 function el(tag,text,cls){const n=document.createElement(tag);if(text!==undefined)n.textContent=String(text);if(cls)n.className=cls;return n;}
 const documentPath='M5 3h9l5 5v13H5Z M14 3v5h5 ';
 const drawings={
  director:'M3 7a6 2.5 0 1 0 12 0 6 2.5 0 1 0-12 0 M3 7v6c0 3.3 12 3.3 12 0V7 M3 13v6c0 3.3 12 3.3 12 0v-6 M14 3h7v7 M21 3l-8 8',
  pool:'M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0 M4 6v6c0 4 16 4 16 0V6 M4 12v6c0 4 16 4 16 0v-6',
  dataset:'M3 6h7l2 3h9v11H3Z M13 13h5v4h-5Z',
  folder:'M3 6h7l2 3h9v11H3Z',
  clone:'M3 4h12v4H7v9H3Z M7 8h7l2 3h5v10H7Z',
  volume:'M4 3h16v7H4Z M4 14h16v7H4Z M7 6h1 M7 17h1 M12 6h5 M12 17h5',
  snapshot:'M3 6h7l2 3h8v3 M3 6v14h8 M16 12a5 5 0 1 0 0 10 5 5 0 1 0 0-10 M16 14v3l2 1',
  lock:'M6 10h12v11H6Z M8 10V7a4 4 0 0 1 8 0v3 M12 14v3',
  file:documentPath,
  text:documentPath+'M8 12h8 M8 15h8 M8 18h5',
  code:documentPath+'M10 12l-2 3 2 3 M14 12l2 3-2 3',
  pdf:documentPath+'M8 18v-6h3v3H8 M14 12v6 M14 12h2 M14 15h2',
  image:'M3 3h18v18H3Z M3 17l6-6 5 5 3-3 4 4 M15 7h2v2h-2Z',
  video:'M3 5h13v14H3Z M16 10l5-3v10l-5-3 M8 9l4 3-4 3Z',
  audio:documentPath+'M14 11v6 M14 11l3-1 M11 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  archive:documentPath+'M10 9h2 M12 11h2 M10 13h2 M12 15h2 M10 17h4v2h-4Z',
  link:'M10 13a5 5 0 0 0 7.54 .54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71 M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
  unavailable:'M4 4h16v16H4Z M4 20 20 4',
  download:'M12 3v12 M7 10l5 5 5-5 M4 17v4h16v-4',
  restore:'M4 10a8 8 0 1 1 0 7 M4 4v6h6 M12 7v6l4 2',
  eye:'M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z M15 12a3 3 0 1 0-6 0 3 3 0 0 0 6 0',
  refresh:'M20 9a8 8 0 1 0 0 7 M20 3v6h-6',up:'M12 21V4 M5 11l7-7 7 7',back:'M20 12H4 M11 5l-7 7 7 7',
  'chevron-left':'M15 5l-7 7 7 7','chevron-right':'M9 5l7 7-7 7','chevron-down':'M5 9l7 7 7-7',
  check:'M4 4h16v16H4Z M7 12l3 3 7-7',clear:'M5 5h14v14H5Z M9 9l6 6 M15 9l-6 6',close:'M6 6l12 12 M18 6 6 18',moon:'M20 14.5A8 8 0 1 1 9.5 4 6.5 6.5 0 0 0 20 14.5Z',expand:'M14 4h6v6 M20 4l-7 7 M10 20H4v-6 M4 20l7-7',
  details:'M5 3h14v18H5Z M8 7h8 M8 11h8 M8 15h4',space:'M12 3a9 9 0 1 0 9 9 M12 3v9h9 M16 3v5h5',
  shield:'M12 3l8 3v6c0 5-8 9-8 9s-8-4-8-9V6Z M8 12l3 3 5-6',users:'M8 3a3 3 0 1 0 0 6 3 3 0 1 0 0-6 M3 20v-5a5 5 0 0 1 10 0v5 M16 4a3 3 0 0 1 0 6 M17 13a4 4 0 0 1 4 4v3'
 };
 function icon(kind){kind=Object.hasOwn(drawings,kind)?kind:'file';const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),p=document.createElementNS(svg.namespaceURI,'path');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('focusable','false');svg.setAttribute('class','zfsm-icon');svg.dataset.icon=kind;p.setAttribute('d',drawings[kind]);svg.append(p);return svg;}
 function fileIcon(entry){
  if(entry.type==='directory')return icon('folder');if(entry.type==='symlink')return icon('link');if(entry.type!=='file')return icon('unavailable');
  const extension=String(entry.name||'').split('.').pop().toLowerCase();
  for(const [kind,extensions]of [['image',['jpg','jpeg','png','gif','webp','avif','heic','svg','tiff','bmp']],['video',['mp4','mkv','mov','webm','avi','m4v']],['audio',['mp3','flac','wav','aac','ogg','m4a']],['archive',['zip','gz','bz2','xz','zst','tar','7z','rar']],['pdf',['pdf']],['code',['json','yaml','yml','xml','html','css','js','ts','php','py','sh','sql','toml']],['text',['txt','md','log','csv','ini','conf']]])if(extensions.includes(extension))return icon(kind);
  return icon('file');
 }
 function button(label,run,kind,help,visibleLabel){const b=el('button',kind?undefined:label,kind?'zfsm-action-icon-button':'');b.type='button';b.setAttribute('aria-label',label);b.title=help?label+' — '+help:label;if(help)b.setAttribute('aria-description',help);if(kind){b.append(icon(kind));if(visibleLabel){b.append(el('span',visibleLabel));b.classList.add('zfsm-action-label-button');}}b.addEventListener('click',run);return b;}
 function bytes(value){const n=Number(value)||0;const u=['B','KiB','MiB','GiB','TiB'],p=n>0?Math.min(4,Math.floor(Math.log(n)/Math.log(1024))):0;return (n/1024**p).toLocaleString(undefined,{maximumFractionDigits:1})+' '+u[p];}
 function create(options){
  const host=options.host,snapshot=options.snapshot,events=new AbortController(),chosen=new Map(),dataset=snapshot.split('@')[0];
  let asleep=Boolean(options.askBeforeRead),path='',hidden=false,offset=0,total=0,disposed=false,generation=0,timer=null,ready=false,guid=options.snapshotGuid||null,restoreAllowed=false,preview=null,formGeneration=0,formBusy=false,formDiffMode=false,available=true,selectionOpen=false;
  let datasetSnaps=Array.isArray(options.snapshots)?options.snapshots.slice():[];
  let diffOn=Boolean(options.initialDiffJob),diffShowing=false,diffInfo=null,diffJob=options.initialDiffJob||null,diffPage=null,diffPath='',diffView='folders',diffKinds=new Set(['added','modified','deleted','renamed']),diffFilter='',diffOffset=0,diffSelected=new Map(),diffElapsedTimer=null,diffFilterTimer=null,diffBusy=false,diffStaleLive=false,diffReadyPending=false,diffPrefix='',diffGeneration=0;
  const unavailableMessage='Snapshot inventory is unavailable or the snapshot disappeared. Refresh before restoring.';
  host.replaceChildren();host.classList.add('zfsm-explorer');host.tabIndex=-1;
  const top=el('header',undefined,'zfsm-explorer-header'),heading=el('h3','Snapshot File Manager / Diff'),identity=el('p',snapshot,'zfsm-muted'),notice=el('p','Read-only snapshot · Select files to download or restore.','zfsm-muted'),title=el('div');
  const diffToggle=el('button',undefined,'zfsm-diff-toggle');diffToggle.type='button';diffToggle.dataset.diffToggle='';diffToggle.setAttribute('aria-pressed',String(diffOn));
  const diffPill=el('span',undefined,'zfsm-diff-toggle-pill');diffPill.setAttribute('aria-hidden','true');
  const diffToggleText=el('span',diffOn?'Diff: On':'Diff: Off');diffToggle.append(diffPill,diffToggleText);
  const close=button('Close File Manager',options.onClose,'close',undefined,'Close');
  const headerActions=el('div',undefined,'zfsm-explorer-header-actions');headerActions.append(diffToggle,close);
  heading.prepend(icon('snapshot'));title.append(heading,identity,notice);top.append(title,headerActions);host.append(top);
  // Diff inline panels (hidden while Diff: Off)
  const diffBar=el('div',undefined,'zfsm-diff-bar'),diffSelectLabel=el('label','Compare with'),diffSelect=el('select'),diffWritten=el('span',undefined,'zfsm-diff-written'),diffCompareBtn=el('button','Compare','zfsm-primary'),diffSummaryRight=el('span',undefined,'zfsm-diff-summary-right');
  diffSelect.setAttribute('aria-label','Compare with');diffSelectLabel.append(diffSelect);diffCompareBtn.type='button';diffCompareBtn.dataset.diffCompare='';diffCompareBtn.disabled=true;
  diffBar.append(diffSelectLabel,diffWritten,diffCompareBtn,diffSummaryRight);diffBar.hidden=true;
  const diffRunningBar=el('div',undefined,'zfsm-diff-running');diffRunningBar.setAttribute('role','status');diffRunningBar.hidden=true;
  const diffBanner=el('div',undefined,'zfsm-diff-banner');diffBanner.hidden=true;
  const diffDirection=el('div',undefined,'zfsm-diff-direction');diffDirection.hidden=true;
  const diffNavRow=el('div',undefined,'zfsm-diff-navrow'),diffCrumbs=el('nav',undefined,'zfsm-explorer-path'),diffSeg=el('div',undefined,'zfsm-diff-seg');
  diffCrumbs.setAttribute('aria-label','Diff path');diffSeg.setAttribute('role','group');diffSeg.setAttribute('aria-label','Diff view mode');
  const segFolders=el('button','Folders'),segFlat=el('button','All changes');segFolders.type='button';segFlat.type='button';segFolders.setAttribute('aria-pressed','true');segFlat.setAttribute('aria-pressed','false');
  diffSeg.append(segFolders,segFlat);diffNavRow.append(diffCrumbs,diffSeg);diffNavRow.hidden=true;
  const diffToolbar=el('div',undefined,'zfsm-diff-toolbar'),diffKindsWrap=el('div',undefined,'zfsm-diff-kinds'),diffSearch=el('input');
  diffKindsWrap.setAttribute('role','group');diffKindsWrap.setAttribute('aria-label','Filter by change kind');
  diffSearch.type='search';diffSearch.placeholder='Filter names…';diffSearch.setAttribute('aria-label','Filter diff names');diffSearch.autocomplete='off';
  const diffKindButtons=new Map();
  for(const [k,label]of[['added','Added'],['modified','Modified'],['deleted','Deleted'],['renamed','Renamed']]){
   const b=el('button',undefined,'zfsm-diff-kind');b.type='button';b.dataset.kind=k;b.setAttribute('aria-pressed','true');
   const t=el('span',label),n=el('span','0','zfsm-diff-kind-n');b.append(t,n);
   b.addEventListener('click',()=>{if(diffKinds.has(k))diffKinds.delete(k);else diffKinds.add(k);b.setAttribute('aria-pressed',String(diffKinds.has(k)));diffOffset=0;loadDiffPage();});
   diffKindButtons.set(k,{button:b,count:n});diffKindsWrap.append(b);
  }
  diffToolbar.append(diffKindsWrap,diffSearch);diffToolbar.hidden=true;
  const diffControls=el('div',undefined,'zfsm-diff-controls'),diffSelBar=el('div',undefined,'zfsm-buttons zfsm-diff-selection'),diffPagBar=el('div',undefined,'zfsm-buttons zfsm-diff-pagination'),diffBulkBar=el('div',undefined,'zfsm-buttons zfsm-diff-bulk');
  const diffSelAll=button('Select all diff entries on this page',()=>{for(const row of (diffPage?.entries||[]))if(!row.is_nav_folder&&isDiffRowRestorable(row)&&row.available!==false)diffSelected.set(row.path,row);syncDiffSelection();},'check',undefined,'Select all on this page');
  const diffSelClear=button('Clear diff selection',()=>{diffSelected.clear();syncDiffSelection();},'clear',undefined,'Clear selection');
  const diffSelCount=el('span','0 selected','zfsm-muted');diffSelCount.style.fontFamily='var(--font-mono)';diffSelCount.style.fontSize='11px';
  const diffPrev=button('Previous diff page',()=>{diffOffset=Math.max(0,diffOffset-200);loadDiffPage();},'chevron-left',undefined,'Previous');
  const diffNext=button('Next diff page',()=>{diffOffset+=200;loadDiffPage();},'chevron-right',undefined,'Next');
  const diffPageCount=el('span',undefined,'zfsm-muted');
  const diffBulkRestore=button('Restore selected changes',()=>openDiffRestore([...diffSelected.values()]),'restore',undefined,'Restore…');
  const diffBulkZip=button('Download selected diff files as ZIP',()=>queueDiffArchive([...diffSelected.values()]),'archive',undefined,'Download ZIP');
  diffSelBar.append(diffSelAll,diffSelClear,diffSelCount);diffPagBar.append(diffPrev,diffPageCount,diffNext);diffBulkBar.append(diffBulkRestore,diffBulkZip);
  diffControls.append(diffSelBar,diffPagBar,diffBulkBar);diffControls.hidden=true;
  const diffWrap=el('div',undefined,'zfsm-diff-list');diffWrap.hidden=true;
  const jobStatus=el('section',undefined,'zfsm-explorer-jobs'),jobLine=el('div',undefined,'zfsm-explorer-job-summary'),jobMessage=el('span'),jobProgress=el('progress'),jobAlert=button('Operation errors',()=>{jobDetails.open=true;syncContent();markErrorsViewed();},undefined,undefined,'');
  const jobDetails=el('details'),jobToggle=el('summary','Details'),jobList=el('div',undefined,'zfsm-explorer-job-list'),viewedErrors=new Set();let downloadJob=null,downloadBusy=false;
  const jobAlertMessage=el('span');jobAlert.replaceChildren(jobAlertMessage);jobMessage.setAttribute('role','status');jobMessage.setAttribute('aria-live','polite');jobProgress.max=100;jobProgress.setAttribute('aria-label','Operation progress');jobAlert.className='zfsm-error';jobAlert.hidden=true;
  const downloadZip=button('Download ZIP',async()=>{if(downloadBusy||!downloadJob)return;const id=downloadJob.id;downloadBusy=true;downloadZip.disabled=true;try{await options.download({cmd:'downloadsnapshotarchive',job_id:id},text=>status(text,true));if(!disposed)status('Download requested. Check browser Downloads for the saved file.');}catch(error){if(!disposed)status(error.message,true);}finally{downloadBusy=false;downloadZip.disabled=false;}},'download','The browser saves the ready ZIP. Temporary ZIPs expire after one hour.','Download');
  jobDetails.append(jobToggle);jobDetails.addEventListener('toggle',()=>{syncContent();if(jobDetails.open)markErrorsViewed();},{signal:events.signal});jobLine.append(jobMessage,jobProgress,downloadZip,jobAlert,jobDetails);jobStatus.append(jobLine);jobStatus.hidden=true;host.append(jobStatus);
  const bar=el('div',undefined,'zfsm-explorer-toolbar'),crumbs=el('nav',undefined,'zfsm-explorer-path');crumbs.setAttribute('aria-label','Snapshot path');
  const filter=el('input');filter.type='search';filter.placeholder='Filter names…';filter.setAttribute('aria-label','Filter names');filter.autocomplete='off';
  const sort=el('select');sort.setAttribute('aria-label','Sort files');for(const [value,label]of[['name:asc','Name A–Z'],['name:desc','Name Z–A'],['size:desc','Largest first'],['size:asc','Smallest first'],['mtime:desc','Newest first'],['mtime:asc','Oldest first']]){const o=el('option',label);o.value=value;sort.append(o);}
  const kind=el('select');kind.setAttribute('aria-label','File types');for(const [value,label]of[['all','All types'],['file','Files only'],['directory','Folders only']]){const o=el('option',label);o.value=value;kind.append(o);}
  const showHidden=button('Show hidden files',()=>{hidden=!hidden;showHidden.setAttribute('aria-pressed',String(hidden));offset=0;load();},'eye','Show files and folders whose names start with a dot. Off by default.');showHidden.setAttribute('aria-pressed','false');
  const up=button('Parent folder',()=>go(path.split('/').slice(0,-1).join('/')),'up'),refresh=button('Refresh files',()=>load(),'refresh');
  bar.append(up,filter,kind,sort,showHidden,refresh);host.append(diffBar,diffRunningBar,diffBanner,diffDirection,diffNavRow,diffToolbar,diffControls,crumbs,jobStatus,bar);identity.title=snapshot;
  const result=el('div',undefined,'zfsm-explorer-status');result.setAttribute('role','status');
  const wrap=el('div',undefined,'zfsm-explorer-list'),table=el('table',undefined,'zfsm-table zfsm-file-table'),head=el('thead'),header=el('tr'),body=el('tbody');
  for(const name of ['Select','Name','Size','Modified','Actions']){const th=el('th',name);th.scope='col';header.append(th);}head.append(header);table.append(head,body);
  const loader=el('div',undefined,'zfsm-explorer-loading'),failure=el('div',undefined,'zfsm-explorer-failure');loader.setAttribute('role','status');loader.setAttribute('aria-live','polite');loader.setAttribute('aria-atomic','false');loader.hidden=true;failure.hidden=true;wrap.append(loader,failure,table);
  const footer=el('div',undefined,'zfsm-explorer-controls'),selectionBar=el('div',undefined,'zfsm-buttons zfsm-explorer-selection'),paginationBar=el('div',undefined,'zfsm-buttons zfsm-explorer-pagination'),count=button('Review selected files',openSelection,'details','See and remove selected paths across all folders and pages.','Selected: 0'),selectionContext=el('small',undefined,'zfsm-explorer-selection-context'),previous=button('Previous page',()=>{offset=Math.max(0,offset-200);load();},'chevron-left',undefined,'Previous'),next=button('Next page',()=>{offset+=200;load();},'chevron-right',undefined,'Next'),pageCount=el('span',undefined,'zfsm-muted'),all=button('Select page',()=>{for(const row of currentEntries)if(row.available)chosen.set(row.path,row);syncSelection();},'check',undefined,'Select page'),clear=button('Clear selection',()=>{chosen.clear();syncSelection();},'clear',undefined,'Clear selection');
  const restore=button('Restore selected',openRestore,'restore','Recover selected files or folders. Hidden descendants are included when a folder is selected.','Restore files');
  const zipHelp='Up to 512 MiB: the ZIP is prepared in the background and kept for 1 hour. Larger selections are sent straight to your browser. Selected folders include hidden contents.';
  const archive=button('Download selected as ZIP',()=>queueArchive([...chosen.keys()],archive),'archive',zipHelp,'Prepare ZIP');
  archive.title=zipHelp;
  const bulk=el('div',undefined,'zfsm-buttons zfsm-explorer-bulk');selectionBar.append(all,clear,count,selectionContext);bulk.append(restore,archive);paginationBar.append(previous,pageCount,next);footer.append(selectionBar,paginationBar,bulk);footer.setAttribute('aria-label','File selection and pagination');const form=el('div',undefined,'zfsm-explorer-restore'),content=el('div',undefined,'zfsm-explorer-body'),selectionReview=el('section',undefined,'zfsm-explorer-selection-review');jobList.hidden=true;selectionReview.hidden=true;selectionReview.setAttribute('aria-label','Selected paths');content.append(jobList,selectionReview,form,wrap,diffWrap);host.append(result,footer,content,el('footer','Selection persists across folders and pages · Restores require a separate preview and confirmation.','zfsm-explorer-footer'));
  const trackedJobs=new Map(),downloading=new Set();let jobFingerprint='',archiveBusy=false;
  // dropNotice outlives the status reset at the end of a folder load that is still running.
  let currentEntries=[],dropNotice='';
  let spinnerTimer,slowTimer,loaderText=null;
  function clearLoaderTimers(){clearTimeout(spinnerTimer);clearTimeout(slowTimer);}
  // A spinner already on screen stays there when a newer load replaces the running one.
  function startLoading(){
   clearLoaderTimers();table.hidden=true;failure.hidden=true;failure.replaceChildren();loader.hidden=false;table.setAttribute('aria-busy','true');pageCount.textContent='';
   if(loaderText)loaderText.querySelector('small')?.remove();
   else spinnerTimer=setTimeout(()=>{const spin=el('span',undefined,'zfsm-spinner');spin.setAttribute('aria-hidden','true');loaderText=el('span');loaderText.append(el('strong','Reading snapshot folder…'));loader.append(spin,loaderText);},150);
   slowTimer=setTimeout(()=>loaderText?.append(el('small','Still reading. If this pool is on hard disks, they may be waking up. This can take up to a minute.')),4000);
  }
  function stopLoading(){clearLoaderTimers();loaderText=null;loader.replaceChildren();loader.hidden=true;table.setAttribute('aria-busy','false');table.hidden=!failure.hidden;}
  function showTimeout(){
   const message=el('p','⚠ Reading the snapshot folder timed out.','zfsm-error'),retry=el('button','Try again');message.setAttribute('role','alert');retry.type='button';retry.addEventListener('click',()=>{filter.focus({preventScroll:true});load();});
   failure.replaceChildren(message,retry);failure.hidden=false;
  }
  function status(text,error=false,success=false){result.className=error?'zfsm-error':success?'zfsm-success':'zfsm-explorer-status';result.textContent=(error?'⚠ ':success?'✓ ':'')+text;result.setAttribute('role',error?'alert':'status');}
  function invalidatePreview(){preview=null;formGeneration++;form.querySelector('.zfsm-restore-review')?.remove();}
  function syncAvailability(){
   const usable=ready&&available,formUsable=(formDiffMode||ready)&&available;
   restore.disabled=!usable||!chosen.size||!restoreAllowed||formBusy||archiveBusy||Number(options.getConfig().destructive_mode)!==1;
   archive.disabled=archiveBusy||!usable||!chosen.size;
   all.disabled=!usable||!currentEntries.some(entry=>entry.available);clear.disabled=!chosen.size||formBusy;
   count.disabled=!chosen.size||formBusy;
   previous.disabled=!usable||offset===0;next.disabled=!usable||offset+200>=total;body.inert=!usable;
   for(const row of body.querySelectorAll('tr[data-entry]')){
    const entry=currentEntries.find(entry=>entry.path===row.dataset.entry),select=row.querySelector('input[type=checkbox]');
    if(select)select.disabled=!usable||!entry?.available||formBusy;
    for(const action of row.querySelectorAll('button'))action.disabled=!usable||!entry?.available||downloading.has(entry.path)||(action.dataset.archive!==undefined&&archiveBusy);
   }
   for(const action of form.querySelectorAll('button,input,select'))action.disabled=action.dataset.dismiss===undefined&&(!formUsable||formBusy);
   const start=form.querySelector('[data-start-restore]'),confirmation=form.querySelector('.zfsm-restore-review input[type=checkbox]');
   if(start)start.disabled=!formUsable||formBusy||!preview||!confirmation?.checked;
  }
  function syncSelection(){
   for(const check of body.querySelectorAll('input[type=checkbox]'))check.checked=chosen.has(check.dataset.path);
   const folders=[...chosen.values()].filter(entry=>entry.type==='directory').length,links=[...chosen.values()].filter(entry=>entry.type==='symlink').length,files=chosen.size-folders-links,outside=[...chosen.keys()].filter(selected=>!currentEntries.some(entry=>entry.path===selected)).length;
   const kinds=folders&&(files||links)||files&&links?'items':folders?'folder'+(folders===1?'':'s'):links?'symlink'+(links===1?'':'s'):'file'+(files===1?'':'s');
   count.querySelector('span').textContent='Selected: '+chosen.size+(chosen.size?' '+kinds:'');
   selectionContext.textContent=chosen.size?['Across all folders and pages',outside?outside+' outside this view':'',files?files+' file'+(files===1?'':'s'):'',links?links+' symbolic link'+(links===1?'':'s'):'',folders?folders+' folder'+(folders===1?'':'s'):''].filter(Boolean).join(' · '):'';selectionContext.hidden=!chosen.size;
   archive.querySelector('span').textContent='Prepare ZIP'+(chosen.size?' ('+chosen.size+')':'');archive.title=zipHelp;
   const download=form.querySelector('.zfsm-explorer-download');if(download&&download.dataset.selection!==selectionKey())closeRestore();
   if(selectionOpen)renderSelectionReview();invalidatePreview();syncAvailability();
  }
  function selectionKey(){return JSON.stringify([...chosen.keys()]);}
  function entryIdentity(entry){return JSON.stringify([entry.type,entry.size,entry.mtime,entry.dev??null,entry.ino??null]);}
  function reconcileSelection(entries){
   const visible=new Map(entries.map(entry=>[entry.path,entry]));let removed=0;
   for(const [selectedPath,old]of chosen){
    const fresh=visible.get(selectedPath),parent=selectedPath.includes('/')?selectedPath.slice(0,selectedPath.lastIndexOf('/')):'';
    const covered=offset===0&&total<=200&&parent===path&&(kind.value==='all'||old.type===kind.value)&&(hidden||!old.name.startsWith('.'))&&old.name.toLocaleLowerCase().includes(filter.value.toLocaleLowerCase());
    if(fresh?(!fresh.available||entryIdentity(fresh)!==entryIdentity(old)):covered){chosen.delete(selectedPath);removed++;}
   }
   return removed;
  }
  function breadcrumbs(){crumbs.replaceChildren(button('Snapshot root',()=>go(''),'snapshot',undefined,'Snapshot root'));let p='';for(const part of path.split('/').filter(Boolean)){p+=(p?'/':'')+part;const dest=p;crumbs.append(el('span','/'),button(part,()=>go(dest),'folder',undefined,part));}up.disabled=!path;}
  function syncContent(){
   const reviewing=Boolean(form.childElementCount),showingDiff=diffOn&&diffShowing&&!reviewing&&!jobDetails.open&&!selectionOpen;
   diffBar.hidden=!diffOn||reviewing;
   diffRunningBar.hidden=!diffOn||!shouldShowDiffRunning();
   diffBanner.hidden=!diffOn||!diffBanner.childElementCount||reviewing;
   diffDirection.hidden=!showingDiff||!diffDirection.childElementCount;
   diffNavRow.hidden=!showingDiff||Boolean(diffPage?.truncated)||Boolean(diffPage?.cache_missing);
   diffToolbar.hidden=!showingDiff||Boolean(diffPage?.truncated)||Boolean(diffPage?.cache_missing);
   diffControls.hidden=!showingDiff||Boolean(diffPage?.truncated)||Boolean(diffPage?.cache_missing);
   diffWrap.hidden=!showingDiff;
   jobList.hidden=!jobDetails.open;selectionReview.hidden=!selectionOpen||jobDetails.open||reviewing;form.hidden=jobDetails.open||selectionOpen;
   const showBrowseList=!reviewing&&!jobDetails.open&&!selectionOpen&&!showingDiff,showBrowseControls=!reviewing&&!showingDiff&&!asleep;
   wrap.hidden=!showBrowseList;crumbs.hidden=!showBrowseControls;bar.hidden=!showBrowseControls;footer.hidden=!showBrowseControls;
   notice.textContent=diffOn?'Read-only comparison · Nothing is changed until you restore.':'Read-only snapshot · Select files to download or restore.';
  }
  function closeRestore(){formDiffMode=false;invalidatePreview();form.replaceChildren();syncContent();content.scrollTop=0;}
  function openSelection(){if(!chosen.size||formBusy)return;closeRestore();jobDetails.open=false;selectionOpen=true;renderSelectionReview();syncContent();content.scrollTop=0;}
  function renderSelectionReview(){selectionReview.replaceChildren(el('h4','Selected across all folders and pages'),button('Back to files',()=>{selectionOpen=false;syncContent();count.focus({preventScroll:true});}));const list=el('ul');for(const [selected,entry]of chosen){const row=el('li'),name=el('span',selected),remove=button('Remove selected '+selected,()=>{chosen.delete(selected);syncSelection();selectionReview.querySelector('button')?.focus({preventScroll:true});},'clear',undefined,'Remove');name.prepend(icon(entry.type==='directory'?'folder':entry.type==='symlink'?'link':'file'));row.append(name,remove);list.append(row);}selectionReview.append(chosen.size?list:el('p','Nothing selected.'));}
  function go(nextPath){if(formBusy||!ready||!available)return;path=nextPath;offset=0;filter.value='';selectionOpen=false;closeRestore();filter.focus({preventScroll:true});load();}
  async function checked(fields){const payload=fields.snapshot&&fields.snapshot_guid===undefined?{...fields,snapshot_guid:guid||''}:fields;const answer=await options.request(payload);if(answer.failed&&Object.keys(answer.failed).length)throw Error(Object.values(answer.failed).join('; '));return answer;}
  async function load(){
   if(disposed||asleep)return;jobDetails.open=false;selectionOpen=false;syncContent();const mine=++generation;ready=false;refresh.disabled=true;invalidatePreview();syncAvailability();status('');startLoading();breadcrumbs();
   const [key,direction]=sort.value.split(':');
   try{
    const answer=await checked({cmd:'snapshotfiles',snapshot,path,filter:filter.value,kind:kind.value,sort:key,direction,offset:String(offset),hidden:hidden?'1':'0'});
    if(disposed||mine!==generation)return;
    if(answer.snapshot!==snapshot||answer.path!==path||!Array.isArray(answer.entries)||typeof answer.snapshot_guid!=='string'||!answer.snapshot_guid||!Number.isSafeInteger(answer.total)||answer.total<0||answer.entries.length>200||answer.entries.some(entry=>!entry||typeof entry.name!=='string'||typeof entry.path!=='string'||!['file','directory','symlink','special','other'].includes(entry.type)||typeof entry.available!=='boolean'||!Number.isFinite(entry.size)||!Number.isFinite(entry.mtime)))throw Error('Invalid snapshot file response');
    if(guid&&guid!==answer.snapshot_guid){chosen.clear();syncSelection();throw Error('This snapshot was replaced. Close the explorer and reopen it.');}
    guid=answer.snapshot_guid;restoreAllowed=answer.restore_available===true;currentEntries=answer.entries;total=answer.total;if(offset>0&&offset>=total){offset=0;await load();return;}const removed=reconcileSelection(currentEntries);
    body.replaceChildren();for(const entry of currentEntries){
     const row=el('tr');row.dataset.entry=entry.path;const select=el('td'),check=el('input');check.type='checkbox';check.dataset.path=entry.path;check.setAttribute('aria-label','Select '+entry.name);check.disabled=!entry.available;check.addEventListener('change',()=>{if(!ready||!available||formBusy)return;check.checked?chosen.set(entry.path,entry):chosen.delete(entry.path);syncSelection();});select.append(check);
     const name=el('td'),label=entry.type==='directory'?button('Open '+entry.name,()=>go(entry.path)):el('span');label.replaceChildren(fileIcon(entry),el('span',entry.name));label.classList.add('zfsm-file-name');if(entry.type==='directory')label.disabled=!entry.available;name.append(label);if(entry.type==='symlink'||!entry.available)name.append(el('small',entry.type==='symlink'?(entry.available?'Symbolic link · restored as a link, not followed':'Symbolic link · not selectable (absolute, escaping or unsupported target)'):'Unavailable or unsupported','zfsm-muted'));
     const size=el('td',entry.type==='directory'?'Folder':bytes(entry.size)),date=el('td',global.zfsmFormatDateTime(entry.available||entry.mtime?entry.mtime:null)),download=el('td');size.dataset.label='Size';date.dataset.label='Modified';
     if(entry.available&&['file','directory'].includes(entry.type)){
      const directory=entry.type==='directory',action=button((directory?'Prepare ZIP ':'Download file ')+entry.name,()=>directory?queueArchive([entry.path],action):downloadFile(entry),directory?'archive':'download',directory?'Prepare this folder as a ZIP in the background.':'Download this saved file directly without a ZIP job.',directory?'ZIP':'Download');
      if(directory)action.dataset.archive='';download.append(action);
     }
     row.append(select,name,size,date,download);body.append(row);
    }
    ready=true;pageCount.textContent='Page '+(Math.floor(offset/200)+1)+' / '+Math.max(1,Math.ceil(total/200))+' · Items '+(total?(offset+1)+'–'+Math.min(offset+200,total)+' of '+total:'0 of 0');
    status(removed?removed+' changed or missing item(s) removed from selection. Review the selection before continuing.':dropNotice||(total?'':'No matching files in this folder.'));dropNotice='';syncSelection();
   }catch(error){if(!disposed&&mine===generation){dropNotice='';if(/Request timed out|File request timed out/.test(error.message))showTimeout();else status(error.message,true);currentEntries=[];body.replaceChildren();syncAvailability();}}
   finally{if(!disposed&&mine===generation){stopLoading();refresh.disabled=false;syncAvailability();}}
  }
  // Automatic refresh is off and the disks may be asleep: nothing is read before this click.
  function showSleeping(){
   const panel=el('div',undefined,'zfsm-explorer-sleeping'),text=el('span');text.append(el('strong','Files have not been read yet'),el('small','Automatic refresh is off, so this snapshot is not read until you ask. If the disks of this pool are asleep, reading the files will spin them up. This can take up to a minute.'));
   const spin=button('Spin up and show files',()=>{asleep=false;panel.remove();syncContent();filter.focus({preventScroll:true});load();});spin.className='zfsm-primary';spin.dataset.spinUp='';
   panel.append(icon('moon'),text,spin);table.hidden=true;wrap.prepend(panel);breadcrumbs();syncContent();syncAvailability();
  }
  async function downloadFile(entry){
   if(disposed||!ready||!available||downloading.has(entry.path))return;
   const mine=generation,expectedGuid=guid;downloading.add(entry.path);syncAvailability();
   try{
    const info=await checked({cmd:'snapshotfileinfo',snapshot,path:entry.path});
    if(disposed||!ready||!available||mine!==generation||expectedGuid!==guid)return;
    if(info.ready!==true||!Number.isSafeInteger(info.size)||info.size!==entry.size)throw Error('The file changed or is unavailable. Refresh files before downloading.');
    await options.download({cmd:'downloadsnapshotfile',snapshot,snapshot_guid:expectedGuid,path:entry.path},message=>{if(!disposed)status(message,true);});
    if(!disposed)status('Download requested. Check browser Downloads for the saved file.');
   }catch(error){if(!disposed)status(error.message,true);}
   finally{downloading.delete(entry.path);if(!disposed)syncAvailability();}
  }
  // The size decides the delivery: a temporary ZIP on the dataset, or a stream to the browser.
  async function queueArchive(selection,source){
   if(archiveBusy||!selection.length||!ready||!available)return;archiveBusy=true;source.setAttribute('aria-busy','true');syncAvailability();
   // A folder row asks for one path, so only leaving its folder makes the answer obsolete.
   const expected=guid,key=selectionKey(),folder=path,row=source!==archive;let failed=false;
   // The count goes before the paths: PHP drops the last fields of an oversized request.
   const fields={snapshot,snapshot_guid:expected,selection_count:selection.length,selection};
   try{
    const estimate=await checked({cmd:'snapshotarchiveestimate',...fields});if(disposed||expected!==guid)return;
    // An inventory refresh does not drop the answer: the server checks the GUID again.
    if(row?folder!==path:key!==selectionKey()){const text=(row?'Folder':'Selection')+' changed. Prepare the ZIP again.';status(text);if(table.getAttribute('aria-busy')==='true')dropNotice=text;return;}
    if(!['archive','stream'].includes(estimate.delivery)||!['bytes','files','directories','symlinks','limit'].every(name=>Number.isSafeInteger(estimate[name])&&estimate[name]>=0))throw Error('Invalid download size response');
    if(estimate.delivery==='stream'){openDownload(fields,estimate,source);return;}
    const result=await checked({cmd:'archivesnapshotfiles',...fields});if(disposed)return;trackedJobs.set(result.job.id,result.job);renderJobStatus();status(result.worker_warning||'ZIP preparation queued. Progress appears above.',Boolean(result.worker_warning));
   }
   catch(error){if(!disposed){failed=true;status(error.message,true);}}
   finally{archiveBusy=false;source.removeAttribute('aria-busy');if(!disposed){syncAvailability();if(failed)restoreFocus(source);}}
  }
  // The busy source button lost the focus; take it back unless the user has moved elsewhere.
  function restoreFocus(source){const active=host.ownerDocument.activeElement;if(!active||active===host.ownerDocument.body||active===source)focusSource(source);}
  function focusSource(source){(source.isConnected&&!source.disabled?source:filter).focus({preventScroll:true});}
  // The server counts the parent folders of the selection too; they are not what was selected.
  function contents(selection,estimate){
   const parents=new Set();for(const item of selection){const parts=item.split('/');while(parts.length>1){parts.pop();parents.add(parts.join('/'));}}
   const outside=[...parents].filter(parent=>!selection.some(item=>parent===item||parent.startsWith(item+'/'))).length;
   return [[estimate.directories-outside,'folder'],[estimate.files,'file'],[estimate.symlinks,'symbolic link']].filter(([n])=>n>0).map(([n,word])=>n.toLocaleString()+' '+word+(n===1?'':'s')).join(' · ');
  }
  function openDownload(fields,estimate,source,isDiffDownload=false){
   invalidatePreview();formDiffMode=Boolean(isDiffDownload);form.replaceChildren();selectionOpen=false;jobDetails.open=false;content.scrollTop=0;
   const panel=el('div',undefined,'zfsm-explorer-download'),title=el('h4','Download as ZIP'),actions=el('div',undefined,'zfsm-download-actions');title.tabIndex=-1;panel.dataset.selection=selectionKey();
   const back=()=>{closeRestore();syncAvailability();focusSource(source);};
   const start=button('Download now',async()=>{
    if((!isDiffDownload&&!ready)||!available)return;back();
    try{await options.download({cmd:'downloadsnapshotselection',...fields},message=>{if(!disposed)status(message,true);});if(!disposed)status('Download requested. Check browser Downloads for the saved file.');}
    catch(error){if(!disposed)status(error.message,true);}
   });start.className='zfsm-primary';
   const cancel=button('Cancel',back);cancel.dataset.dismiss='';actions.append(start,cancel);
   panel.append(title,el('div',bytes(estimate.bytes),'zfsm-download-size'),el('div',contents(fields.selection,estimate),'zfsm-muted'),
    el('p',(estimate.reason==='readonly'?'This dataset is read-only':'This selection is larger than '+bytes(estimate.limit))+', so the ZIP is sent straight to your browser. No temporary file is written to the pool.'),
    el('p','Keep this browser open until the download finishes. An interrupted download has to start again.','zfsm-notice'),actions);
   form.append(panel);syncContent();syncAvailability();title.focus({preventScroll:true});
  }
  function updateJobs(jobs){
   if(disposed)return;
   for(const job of jobs){
    const matchesExplorer=trackedJobs.has(job.id)||job.snapshot===snapshot||(diffJob&&[diffJob.from_snapshot,diffJob.to_snapshot].includes(job.snapshot));
    if(['restore','archive'].includes(job.type)&&matchesExplorer){
     const prev=trackedJobs.get(job.id);
     trackedJobs.set(job.id,job);
     if(job.type==='restore'&&job.state==='completed'&&prev?.state!=='completed'&&diffJob?.is_live){diffStaleLive=true;renderDiffBanner();}
    }else if(job.type==='restore'&&job.state==='completed'&&diffJob?.is_live&&job.dataset===dataset){
     if(!trackedJobs.has(job.id)){diffStaleLive=true;renderDiffBanner();}
    }
    if(job.type==='diff'&&diffJob&&job.id===diffJob.id){
     const prevState=diffJob.state;
     diffJob=job;
     if(prevState!==job.state){
      if(job.state==='completed'){
       stopDiffElapsedTimer();
       if(form.childElementCount){diffReadyPending=true;renderDiffRunning();}
       else{diffReadyPending=false;diffShowing=true;diffOffset=0;diffPath=job.prefix||'';diffSelected.clear();syncDiffSelection();loadDiffPage();}
      }else if(['failed','cancelled'].includes(job.state)){
       stopDiffElapsedTimer();renderDiffRunning();renderDiffBanner();
      }else renderDiffRunning();
     }else if(['queued','running'].includes(job.state))renderDiffRunning();
    }
   }
   renderJobStatus();
  }
  function needsAttention(job){return !['queued','running','completed','cancelled'].includes(job.state);}
  function errorKey(job){return JSON.stringify([job.id,job.state,job.error]);}
  function markErrorsViewed(){for(const job of trackedJobs.values())if(needsAttention(job))viewedErrors.add(errorKey(job));jobAlert.hidden=true;jobAlertMessage.removeAttribute('role');}
  function jobLabel(job){const type=job.type==='archive'?'ZIP':'Restore',percent=typeof job.progress?.percent==='number'&&Number.isFinite(job.progress.percent)?Math.max(0,Math.min(100,job.progress.percent)):null,state={queued:'Queued',running:'Running'+(percent===null?'':' · '+percent+'%'),completed:'Completed',failed:'Failed',recovery_required:'Recovery required',cancelled:'Cancelled'}[job.state]||'Recovery required';return type+' · '+(job.type==='archive'&&job.state==='completed'&&(job.archive_removed||Number(job.expires)*1000<=Date.now())?'Expired — prepare again':state);}
  function renderJobStatus(){
   const jobs=[...trackedJobs.values()].sort((a,b)=>b.id.localeCompare(a.id)),fingerprint=JSON.stringify(jobs.map(job=>({...job,expired:job.type==='archive'&&Number(job.expires)*1000<=Date.now()})));if(fingerprint===jobFingerprint)return;jobFingerprint=fingerprint;jobStatus.hidden=!jobs.length;if(!jobs.length)return;
   const latest=jobs[0],label=jobLabel(latest),active=['queued','running'].includes(latest.state),unseen=jobs.filter(job=>needsAttention(job)&&!viewedErrors.has(errorKey(job)));
   if(jobMessage.textContent!==label)jobMessage.textContent=label;jobMessage.className=needsAttention(latest)?'zfsm-error':latest.state==='completed'?'zfsm-success':'';
   jobProgress.hidden=!active;if(typeof latest.progress?.percent==='number'&&Number.isFinite(latest.progress.percent))jobProgress.value=Math.max(0,Math.min(100,latest.progress.percent));else jobProgress.removeAttribute('value');
   downloadJob=jobs.find(job=>job.type==='archive'&&job.state==='completed'&&!job.archive_removed&&Number(job.expires)*1000>Date.now())||null;downloadZip.hidden=!downloadJob;downloadZip.disabled=downloadBusy;downloadZip.title=downloadJob?'Download ZIP '+downloadJob.id:'';
   jobToggle.textContent='Details'+(jobs.length>1?' (+'+(jobs.length-1)+')':'');jobAlertMessage.textContent=unseen.length+' operation'+(unseen.length===1?' needs':'s need')+' attention';jobAlert.hidden=!unseen.length||jobDetails.open;if(jobAlert.hidden)jobAlertMessage.removeAttribute('role');else jobAlertMessage.setAttribute('role','alert');
   const focused=jobList.contains(document.activeElement)?{id:document.activeElement.closest('[data-job-id]')?.dataset.jobId,action:document.activeElement.dataset.jobAction}:null;jobList.replaceChildren();
   for(const job of jobs){
    const zip=job.type==='archive',complete=job.state==='completed',expired=zip&&(job.archive_removed||Number(job.expires)*1000<=Date.now());
    const card=el('div',undefined,'zfsm-explorer-job');card.dataset.jobId=job.id;card.append(el('strong',jobLabel(job)),el('small',job.id,'zfsm-muted'));
    if(job.error)card.append(el('p',job.error,'zfsm-error'));
    if(complete&&!expired&&zip&&job.id!==downloadJob?.id){const download=button('Download ZIP '+job.id,async()=>{try{await options.download({cmd:'downloadsnapshotarchive',job_id:job.id},text=>status(text,true));}catch(error){if(!disposed)status(error.message,true);}},'download',undefined,'Download');download.dataset.jobAction='download';card.append(download);}
    if(!zip&&job.target)card.append(el('p',job.target,'zfsm-muted'));
    const view=button('View job',()=>options.onJobs());view.dataset.jobAction='view';card.append(view);jobList.append(card);
   }
   syncContent();if(jobDetails.open)markErrorsViewed();if(focused)for(const action of jobList.querySelectorAll('button'))if(action.closest('[data-job-id]').dataset.jobId===focused.id&&action.dataset.jobAction===focused.action){action.focus({preventScroll:true});break;}
  }
  function openRestore(override){
   const diffMode=Boolean(override&&override.diffItems);
   if(!diffMode&&restore.disabled)return;
   if(diffMode&&(formBusy||!available||Number(options.getConfig().destructive_mode)!==1)){status(Number(options.getConfig().destructive_mode)!==1?'Restore is disabled while Destructive Mode is off in Settings.':'Restore is currently unavailable.',true);return;}
   if(diffMode&&!diffJob?.is_live&&override.diffItems.some(i=>i.kind==='added')&&override.diffItems.some(i=>i.kind==='deleted')){
    status('Added items exist only in Newer (To) and Deleted items exist only in Older (From). Restore them separately.',true);return;
   }
   invalidatePreview();formDiffMode=diffMode;form.replaceChildren();selectionOpen=false;wrap.hidden=true;bar.hidden=true;footer.hidden=true;jobDetails.open=false;content.scrollTop=0;
   const title=el('h4','Restore selected files'),grid=el('div',undefined,'zfsm-explorer-restore-fields'),modeLabel=el('label','Restore destination'),mode=el('select'),targetLabel=el('label','New folder name'),target=el('input');
   let versionSelect=null,sourceSnap=snapshot,sourceGuid=guid,diffPaths=null;
   if(diffMode){
    const items=override.diffItems,single=items.length===1?items[0]:null;
    const fromSnap=diffJob?.from_snapshot||snapshot,fromGuid=diffJob?.from_guid||guid,toSnap=diffJob?.to_snapshot||null,toGuid=diffJob?.to_guid||null,isLive=Boolean(diffJob?.is_live);
    const fromLabel='Older (From): '+shortSnapWithDate(fromSnap,diffJob?.from_creation),toLabel=toSnap?'Newer (To): '+shortSnapWithDate(toSnap,diffJob?.to_creation):'Current data';
    const hasAdded=items.some(i=>i.kind==='added'),allDeleted=items.every(i=>i.kind==='deleted'),pickToDefault=hasAdded&&!isLive&&Boolean(toSnap);
    if(pickToDefault){sourceSnap=toSnap;sourceGuid=toGuid;}
    else{sourceSnap=fromSnap;sourceGuid=fromGuid;}
    const ctxBox=el('div',undefined,'zfsm-muted');ctxBox.style.fontSize='12px';
    if(single){
     ctxBox.textContent='Selected: '+single.path+' ('+single.kind+(single.old_path?' ← '+single.old_path:'')+')';
     if((single.kind==='modified'||single.kind==='renamed')&&!isLive&&toSnap){
      const vLabel=el('label','Version');versionSelect=el('select');versionSelect.setAttribute('aria-label','Version');
      const o1=el('option',fromLabel+(single.old_path?' · Old path ('+single.old_path+')':''));o1.value='from';
      const o2=el('option',toLabel+(single.old_path?' · New path ('+single.path+')':''));o2.value='to';
      versionSelect.append(o1,o2);vLabel.append(versionSelect);form.append(vLabel);
      versionSelect.addEventListener('change',()=>{invalidatePreview();});
     }else{
      const fixed=el('p','Version: '+(pickToDefault?toLabel:fromLabel)+(allDeleted?' (only available side)':''),'zfsm-muted');
      form.append(fixed);
     }
    }else{
     const byKind={added:0,modified:0,deleted:0,renamed:0};for(const i of items)if(byKind[i.kind]!==undefined)byKind[i.kind]++;
     const parts=Object.entries(byKind).filter(([,n])=>n>0).map(([k,n])=>n+' '+k);
     ctxBox.textContent='Selection: '+items.length+' items ('+parts.join(' · ')+') · Source: '+(pickToDefault?toLabel:fromLabel);
    }
    form.append(ctxBox);
    diffPaths=()=>items.map(i=>{
     const pickTo=versionSelect?versionSelect.value==='to':pickToDefault;
     return !pickTo&&i.old_path?i.old_path:i.path;
    });
   }
   mode.setAttribute('aria-label','Restore destination');for(const [value,label]of[['new','New folder (recommended)'],['overwrite','Original location / existing folder']]){const o=el('option',label);o.value=value;mode.append(o);}
   const defaultOverwrite=diffMode&&override.diffItems.every(i=>i.kind==='deleted');
   if(defaultOverwrite){mode.value='overwrite';target.value='';targetLabel.firstChild.textContent='Folder inside this dataset (blank = original root)';}
   else target.value='restored-'+new Date().toISOString().slice(0,19).replace(/[:T]/g,'-');
   target.setAttribute('aria-label','Restore folder');modeLabel.append(mode);targetLabel.append(target);grid.append(modeLabel,targetLabel);
   const hint=el('p','A selected folder includes all its contents, including hidden files. Symbolic links are restored as links without following their targets; absolute, escaping or unsupported links and special files are refused.','zfsm-muted'),review=button('Review restore',async()=>{
    if(formBusy||!available||(!diffMode&&!ready))return;invalidatePreview();const mine=formGeneration;formBusy=true;syncAvailability();
    try{
     let useSnap=sourceSnap,useGuid=sourceGuid,selected;
     if(diffMode){
      if(versionSelect&&versionSelect.value==='to'&&diffJob?.to_snapshot){useSnap=diffJob.to_snapshot;useGuid=diffJob.to_guid;}
      else if(versionSelect&&versionSelect.value==='from'){useSnap=diffJob?.from_snapshot||snapshot;useGuid=diffJob?.from_guid||guid;}
      selected=diffPaths();
     }else selected=[...chosen.keys()];
     if(!selected.length)throw Error('Select files or folders first');
     const answer=await checked({cmd:'previewrestore',snapshot:useSnap,snapshot_guid:useGuid,target:target.value,mode:mode.value,selection_count:selected.length,selection:selected});
     if(disposed||mine!==formGeneration)return;const links=previewLinks(answer);preview=answer;renderReview(answer,links,useSnap);
    }catch(error){if(!disposed&&mine===formGeneration)status(error.message,true);}
    finally{formBusy=false;if(!disposed)syncAvailability();}
   });
   const cancel=button('Close restore form',()=>{if(formBusy)return;closeRestore();(diffMode?diffToggle:restore).focus({preventScroll:true});});
   mode.addEventListener('change',()=>{target.value=mode.value==='new'?'restored-'+new Date().toISOString().slice(0,10):'';targetLabel.firstChild.textContent=mode.value==='new'?'New folder name':'Folder inside this dataset (blank = original root)';invalidatePreview();});target.addEventListener('input',invalidatePreview);
   form.append(title,grid,hint,review,cancel);syncContent();syncAvailability();
  }
  function previewLinks(answer){
   if(!answer||answer.links===undefined)return [];
   if(!Array.isArray(answer.links)||answer.links.some(link=>!link||typeof link.path!=='string'||typeof link.target!=='string'))throw Error('Invalid restore preview');
   if(answer.symlinks!==undefined&&(!Number.isSafeInteger(answer.symlinks)||answer.symlinks!==answer.links.length))throw Error('Invalid restore preview');
   return answer.links;
  }
  function renderReview(answer,links,sourceSnap){
   const panel=el('section',undefined,'zfsm-restore-review zfsm-preview'),linkSummary=links.length?' · '+links.length+(links.length===1?' symbolic link':' symbolic links'):'';
   panel.append(el('h4','Review restore'),el('p','Source: '+(sourceSnap||snapshot)),el('p',answer.files+' files'+linkSummary+' · '+bytes(answer.bytes)),el('p','Destination: '+answer.target));
   const selected=el('ul'),shown=answer.selection.slice(0,100);for(const p of shown)selected.append(el('li',p));
   panel.append(el('strong','Selected paths'+(answer.selection.length>100?' (first 100 of '+answer.selection.length+')':'')),selected);
   if(answer.selection.length>100)panel.append(el('p','and '+(answer.selection.length-100)+' more','zfsm-muted'));
   if(links.length){panel.append(el('strong','Symbolic links (restored as links; targets are not followed)'));const list=el('ul');list.className='zfsm-links';for(const link of links)list.append(el('li',link.path+' → '+link.target));panel.append(list);}
   if(answer.conflicts.length){panel.append(el('p','These current files will be replaced. Their previous contents will be retained in this job’s recovery folder.','zfsm-notice'));const conflicts=el('ul');conflicts.className='zfsm-conflicts';for(const path of answer.conflicts)conflicts.append(el('li',path));panel.append(conflicts);}else panel.append(el('p','No current files will be replaced.','zfsm-notice'));
   panel.append(el('p','Stop applications writing to these paths before starting. The snapshot is protected while copying; other current files are kept.','zfsm-muted'));
   const label=el('label',undefined,'zfsm-checkbox'),confirm=el('input');confirm.type='checkbox';label.append(confirm,el('span','I confirm this selection and destination'+(answer.conflicts.length?' and the listed replacements.':'.')));
   const start=button('Start restore',async()=>{
    if(!confirm.checked||preview!==answer||formBusy||!available)return;formBusy=true;syncAvailability();
    try{const result=await checked({cmd:'restoresnapshotfiles',preview_id:answer.id,preview_token:answer.token,confirmed:'1'});if(disposed)return;
     closeRestore();chosen.clear();diffSelected.clear();syncSelection();syncDiffSelection();trackedJobs.set(result.job.id,{...result.job,type:'restore'});renderJobStatus();options.onRefreshJobs?.();status('Restore queued. Track progress above or in Jobs.');if(result.worker_warning)status(result.worker_warning,true);
    }catch(error){if(!disposed){invalidatePreview();status(error.message+' Review again before retrying.',true);}}
    finally{formBusy=false;if(!disposed)syncAvailability();}
   });start.dataset.startRestore='';start.disabled=true;confirm.addEventListener('change',()=>{syncAvailability();});panel.append(label,start);form.append(panel);
  }
  /* ---------- Unified Snapshot Diff controller ---------- */
  function shortSnap(name){const s=String(name||'');const i=s.indexOf('@');return i>=0?s.slice(i+1):s;}
  function shortSnapWithDate(name,creation){const d=creation?global.zfsmFormatDateTime(creation):'';return (d?d+' · ':'')+shortSnap(name);}
  function formatElapsed(sec){const s=Math.max(0,Math.floor(Number(sec)||0)),m=Math.floor(s/60),r=s%60;return m+' min '+r+' s';}
  function middleTruncate(text,max=56){const s=String(text||'');if(s.length<=max)return s;const head=Math.ceil((max-1)*0.6),tail=max-1-head;return s.slice(0,head)+'…'+s.slice(s.length-tail);}
  function isDiffRowRestorable(row){return !(row.kind==='added'&&diffJob?.is_live);}
  function shouldShowDiffRunning(){return Boolean(diffJob&&(['queued','running'].includes(diffJob.state)||diffReadyPending));}
  function stopDiffElapsedTimer(){clearInterval(diffElapsedTimer);diffElapsedTimer=null;}
  function startDiffElapsedTimer(){
   stopDiffElapsedTimer();
   if(!diffJob||!['queued','running'].includes(diffJob.state))return;
   diffElapsedTimer=setInterval(()=>{if(disposed||!diffJob||!['queued','running'].includes(diffJob.state)){stopDiffElapsedTimer();return;}renderDiffRunning();},1000);
  }
  function populateDiffSelect(){
   const prev=diffSelect.value;
   diffSelect.replaceChildren();
   const placeholder=el('option','Choose snapshot or Current data…');placeholder.value='';diffSelect.append(placeholder);
   const liveOpt=el('option','Current data');liveOpt.value='__live__';diffSelect.append(liveOpt);
   const others=datasetSnaps.filter(s=>s&&s.name&&s.name!==snapshot&&s.name.startsWith(dataset+'@')).sort((a,b)=>Number(b.creation||0)-Number(a.creation||0));
   for(const s of others){
    const d=s.creation?global.zfsmFormatDateTime(s.creation)+' — ':'';
    const o=el('option',d+shortSnap(s.name));o.value=s.name;diffSelect.append(o);
   }
   if(prev&&[...diffSelect.options].some(o=>o.value===prev))diffSelect.value=prev;
   else if(diffJob){diffSelect.value=diffJob.is_live?'__live__':(diffJob.to_snapshot===snapshot?diffJob.from_snapshot:diffJob.to_snapshot)||'';}
  }
  function renderDiffRunning(){
   diffRunningBar.replaceChildren();
   if(!shouldShowDiffRunning()){syncContent();return;}
   if(diffReadyPending&&diffJob?.state==='completed'){
    const sum=diffJob.summary||{},cnt=sum.truncated?'More than '+(sum.limit||100000).toLocaleString()+' changes':Number(sum.total||0).toLocaleString()+' changes';
    const showBtn=button('Show diff',()=>{diffReadyPending=false;closeRestore();diffShowing=true;diffOffset=0;diffPath=diffJob.prefix||'';diffSelected.clear();syncDiffSelection();loadDiffPage();});showBtn.className='zfsm-primary';
    diffRunningBar.append(el('strong','Diff ready · '+cnt),showBtn);syncContent();return;
   }
   const queued=diffJob.state==='queued';
   const startedMs=diffJob.started_at?Date.parse(diffJob.started_at):Date.parse(diffJob.created||'');
   const elapsedSec=Number.isFinite(diffJob.progress?.elapsed)?diffJob.progress.elapsed:(Number.isFinite(startedMs)?Math.max(0,Math.floor((Date.now()-startedMs)/1000)):0);
   const barEl=el('span',undefined,'zfsm-diff-running-bar');barEl.setAttribute('aria-hidden','true');
   const cancelBtn=button('Cancel',async()=>{try{cancelBtn.disabled=true;await checked({cmd:'cancelsnapshotdiff',job_id:diffJob.id});options.onRefreshJobs?.();}catch(e){status(e.message,true);}finally{cancelBtn.disabled=false;}});cancelBtn.style.marginLeft='auto';
   diffRunningBar.append(el('strong',queued?'Waiting to start…':'Comparing…'),el('span',formatElapsed(elapsedSec),'zfsm-mono'),barEl,el('span','ZFS reports no progress · You can keep browsing this snapshot below.','zfsm-muted'),cancelBtn);
   syncContent();
  }
  function renderDiffBanner(){
   diffBanner.replaceChildren();diffBanner.removeAttribute('data-severity');
   if(diffStaleLive&&diffJob?.is_live){
    diffBanner.dataset.severity='warning';
    const again=button('Compare again',()=>startDiff(true));again.className='zfsm-primary';again.style.marginLeft='auto';
    diffBanner.append(el('strong','Current data changed after this comparison.'),el('span','Compare again.'),again);
   }else if(diffJob&&diffJob.state==='failed'&&diffJob.error){
    diffBanner.dataset.severity='danger';
    const retry=button('Try again',()=>startDiff(true));retry.style.marginLeft='auto';
    diffBanner.append(el('strong','Comparison failed: '),el('span',diffJob.error),retry);
   }else if(diffJob&&diffJob.state==='cancelled'){
    diffBanner.dataset.severity='warning';
    const again=button('Compare again',()=>startDiff(true));again.style.marginLeft='auto';
    diffBanner.append(el('span',diffJob.error||'Comparison cancelled. Temporary snapshot holds were released.'),again);
   }else if(diffJob&&diffJob.cleanup_error){
    diffBanner.dataset.severity='warning';
    diffBanner.append(el('span',diffJob.cleanup_error));
   }else if(diffInfo?.swapped){
    diffBanner.append(el('span','The older snapshot is always on the left. Sides were swapped.'));
   }else if(diffInfo?.child_datasets?.length){
    diffBanner.append(el('span','Child datasets are not compared here: '+diffInfo.child_datasets.join(', ')+'.'));
   }
   syncContent();
  }
  async function fetchDiffInfo(){
   const target=diffSelect.value;
   diffInfo=null;diffWritten.textContent='';diffCompareBtn.hidden=false;diffCompareBtn.disabled=!target||diffBusy;
   if(!target){renderDiffBanner();return;}
   if(asleep){
    diffWritten.textContent='Pool disks may be asleep · Click Compare to wake and compare.';
    diffCompareBtn.textContent='Compare';
    renderDiffBanner();return;
   }
   const targetSnap=datasetSnaps.find(s=>s.name===target);
   try{
    const info=await checked({cmd:'snapshotdiffinfo',snapshot,snapshot_guid:guid||'',compare_with:target,compare_guid:targetSnap?String(targetSnap.guid||''):''});
    if(disposed||diffSelect.value!==target)return;
    diffInfo=info;
    if(info.zero_written){
     diffWritten.textContent='Nothing was written between these snapshots. No changes.';
     diffCompareBtn.hidden=true;diffCompareBtn.disabled=true;
    }else{
     diffWritten.textContent=(info.written!==null&&info.written!==undefined?bytes(info.written)+' written':'Ready to compare');
     diffWritten.title='Space written between the two sides as ZFS counts it (compressed blocks and metadata), not the size of the listed files.';
     diffCompareBtn.hidden=false;diffCompareBtn.disabled=false;
     diffCompareBtn.textContent=info.reusable_job?.state==='completed'?'Show cached diff':'Compare';
    }
    renderDiffBanner();
   }catch(e){if(!disposed){diffWritten.textContent='';diffCompareBtn.disabled=true;status(e.message,true);}}
  }
  async function startDiff(force=false,prefix=''){
   const target=diffSelect.value||(diffJob?(diffJob.is_live?'__live__':(diffJob.to_snapshot===snapshot?diffJob.from_snapshot:diffJob.to_snapshot)):'');
   if(!target||diffBusy)return;
   if(asleep){asleep=false;wrap.querySelector('.zfsm-explorer-sleeping')?.remove();}
   diffGeneration++;
   diffBusy=true;diffCompareBtn.disabled=true;diffStaleLive=false;diffPrefix=prefix;
   const targetSnap=datasetSnaps.find(s=>s.name===target);
   try{
    const ans=await checked({cmd:'startsnapshotdiff',snapshot,snapshot_guid:guid||'',compare_with:target,compare_guid:targetSnap?String(targetSnap.guid||''):'',prefix,force:force?'1':'0'});
    if(disposed)return;
    diffJob=ans.job;
    options.onRefreshJobs?.();
    if(diffJob.state==='completed'){
     diffShowing=true;diffPath=prefix;diffOffset=0;diffSelected.clear();syncDiffSelection();await loadDiffPage();
    }else{
     renderDiffRunning();startDiffElapsedTimer();
    }
    if(ans.worker_warning)status(ans.worker_warning,true);
   }catch(e){if(!disposed)status(e.message,true);}
   finally{diffBusy=false;diffCompareBtn.disabled=!diffSelect.value;syncContent();}
  }
  function renderDiffBreadcrumbs(){
   diffCrumbs.replaceChildren(button('Diff root',()=>{diffPath='';diffOffset=0;loadDiffPage();},'snapshot',undefined,'Diff root'));
   let p='';for(const part of diffPath.split('/').filter(Boolean)){p+=(p?'/':'')+part;const dest=p;diffCrumbs.append(el('span','/'),button(part,()=>{diffPath=dest;diffOffset=0;loadDiffPage();},'folder',undefined,part));}
  }
  function syncDiffSelection(){
   const n=diffSelected.size;
   diffSelCount.textContent=n+' selected';
   diffSelClear.disabled=!n;
   diffBulkRestore.disabled=!n||!available||Number(options.getConfig().destructive_mode)!==1;
   diffBulkZip.disabled=!n||!available||archiveBusy;
   for(const chk of diffWrap.querySelectorAll('input[type=checkbox][data-diff-path]'))chk.checked=diffSelected.has(chk.dataset.diffPath);
  }
  function diffRowSnapshot(row){
   if(row.kind==='deleted')return {snap:diffJob.from_snapshot,snapGuid:diffJob.from_guid,path:row.old_path||row.path};
   if(diffJob.is_live)return {snap:diffJob.from_snapshot,snapGuid:diffJob.from_guid,path:row.old_path||row.path};
   return {snap:diffJob.to_snapshot,snapGuid:diffJob.to_guid,path:row.path};
  }
  function openDiffRestore(items){if(!items.length)return;openRestore({diffItems:items});}
  async function queueDiffArchive(items){
   if(!items.length||!diffJob)return;
   if(!diffJob.is_live&&items.some(i=>i.kind==='added')&&items.some(i=>i.kind==='deleted')){
    status('Added items exist only in Newer (To) and Deleted items exist only in Older (From). Download them separately.',true);return;
   }
   const useTo=!diffJob.is_live&&items.some(i=>i.kind==='added');
   const useSnap=useTo?diffJob.to_snapshot:diffJob.from_snapshot,useGuid=useTo?diffJob.to_guid:diffJob.from_guid;
   const paths=items.map(i=>!useTo&&i.old_path?i.old_path:i.path);
   if(archiveBusy||!available)return;archiveBusy=true;syncDiffSelection();
   try{
    const fields={snapshot:useSnap,snapshot_guid:useGuid,selection_count:paths.length,selection:paths};
    const estimate=await checked({cmd:'snapshotarchiveestimate',...fields});if(disposed)return;
    if(estimate.delivery==='stream'){openDownload(fields,estimate,diffBulkZip,true);return;}
    const res=await checked({cmd:'archivesnapshotfiles',...fields});if(disposed)return;
    trackedJobs.set(res.job.id,res.job);renderJobStatus();options.onRefreshJobs?.();
    status(res.worker_warning||'ZIP preparation queued. Progress appears above.',Boolean(res.worker_warning));
   }catch(e){if(!disposed)status(e.message,true);}
   finally{archiveBusy=false;if(!disposed)syncDiffSelection();}
  }
  async function loadDiffPage(){
   if(disposed||!diffJob)return;
   const mine=++diffGeneration;
   try{
    const kindsCsv=diffKinds.size?[...diffKinds].join(','):'none';
    const page=await checked({cmd:'snapshotdiffpage',job_id:diffJob.id,path:diffPath,view:diffView,kinds:kindsCsv,filter:diffFilter,offset:String(diffOffset),limit:'200',enrich:asleep?'0':'1'});
    if(disposed||mine!==diffGeneration)return;
    diffPage=page;
    if(page.job)diffJob=page.job;
    if(page.cache_missing){
     diffWrap.replaceChildren();
     const box=el('div',undefined,'zfsm-diff-empty'),again=button('Compare again',()=>startDiff(true,diffJob.prefix||''));again.className='zfsm-primary';
     box.append(el('strong','Previous result is no longer available'),el('p','Temporary comparison results are kept in memory and cleared on expiry or reboot.'),again);
     diffWrap.append(box);syncContent();return;
    }
    const counts=page.counts||{total:0,added:0,modified:0,deleted:0,renamed:0};
    diffSummaryRight.textContent=page.truncated?'More than '+(page.limit||100000).toLocaleString()+' changes':Number(counts.total||0).toLocaleString()+' changes'+(diffJob.written!==null&&diffJob.written!==undefined?' · '+bytes(diffJob.written)+' written':'');
    diffDirection.replaceChildren(el('span','Older (From):'),el('code',shortSnapWithDate(diffJob.from_snapshot,diffJob.from_creation)),el('span','→'),el('span','Newer (To):'),el('code',diffJob.is_live?'Current data':shortSnapWithDate(diffJob.to_snapshot,diffJob.to_creation)));
    for(const [k,ctrl]of diffKindButtons)ctrl.count.textContent=Number(counts[k]||0).toLocaleString();
    renderDiffBreadcrumbs();
    segFolders.setAttribute('aria-pressed',String(diffView==='folders'));segFlat.setAttribute('aria-pressed',String(diffView==='flat'));
    diffWrap.replaceChildren();
    if(page.truncated){
     const banner=el('div',undefined,'zfsm-diff-banner');banner.dataset.severity='warning';
     banner.append(el('strong','More than '+(page.limit||100000).toLocaleString()+' changes. The list is not shown.'),el('span','Click a folder below to compare only that folder with full change labels.'));
     const t=el('table',undefined,'zfsm-table zfsm-diff-overflow-table'),th=el('thead'),hr=el('tr'),tb=el('tbody');
     for(const h of ['Top-level folder','Changes','Actions']){const c=el('th',h);c.scope='col';hr.append(c);}th.append(hr);t.append(th,tb);
     for(const f of (page.top_folders||[])){
      const r=el('tr'),c1=el('td'),c2=el('td',Number(f.count).toLocaleString()),c3=el('td');
      const nameSpan=el('span',undefined,'zfsm-file-name');nameSpan.append(icon('folder'),el('span',f.name));c1.append(nameSpan);
      if(f.name!=='(root files)'&&f.name!=='(root)'){
       const nextPrefix=(diffJob.prefix?diffJob.prefix+'/':'')+f.name;
       const drill=button('Compare folder',()=>startDiff(true,nextPrefix));c3.append(drill);
      }
      r.append(c1,c2,c3);tb.append(r);
     }
     diffWrap.append(banner,t);syncContent();return;
    }
    const entries=page.entries||[];
    if(!entries.length){
     const box=el('div',undefined,'zfsm-diff-empty');
     if((counts.total||0)===0){box.append(el('strong','No changes between these snapshots.'),el('p','No files or folders were added, modified, deleted or renamed between the two selected points.'));}
     else{
      const clr=button('Clear filters',()=>{diffKinds=new Set(['added','modified','deleted','renamed']);for(const [,c]of diffKindButtons)c.button.setAttribute('aria-pressed','true');diffFilter='';diffSearch.value='';diffOffset=0;loadDiffPage();});
      box.append(el('strong','Nothing matches the filter.'),el('p','Active filters hide all '+Number(counts.total).toLocaleString()+' changes in this view.'),clr);
     }
     diffWrap.append(box);
     diffPageCount.textContent='Page 1 / 1 · Items 0 of 0';diffPrev.disabled=true;diffNext.disabled=true;
     syncDiffSelection();syncContent();return;
    }
    const t=el('table',undefined,'zfsm-table zfsm-diff-table'),th=el('thead'),hr=el('tr'),tb=el('tbody');
    for(const [h,cls]of[['Select',''],['Name',''],['Change','zfsm-diff-change-col'],['Size',''],['Modified',''],['Actions','']]){const c=el('th',h,cls||undefined);c.scope='col';hr.append(c);}
    th.append(hr);t.append(th,tb);
    for(const row of entries){
     const tr=el('tr');
     if(row.is_nav_folder){
      const cSel=el('td'),cName=el('td'),cChg=el('td',row.change_count+' '+(row.change_count===1?'change':'changes'),'zfsm-muted'),cSize=el('td','Folder'),cMod=el('td','—','zfsm-muted'),cAct=el('td');
      const openDir=button('Open '+row.name,()=>{diffPath=row.path;diffOffset=0;loadDiffPage();});openDir.replaceChildren(icon('folder'),el('span',row.name));openDir.classList.add('zfsm-file-name');
      cName.append(openDir);tr.append(cSel,cName,cChg,cSize,cMod,cAct);tb.append(tr);continue;
     }
     const restorable=isDiffRowRestorable(row)&&row.available!==false;
     const cSel=el('td'),chk=el('input');chk.type='checkbox';chk.dataset.diffPath=row.path;chk.checked=diffSelected.has(row.path);chk.disabled=!restorable;chk.setAttribute('aria-label','Select '+row.path);
     chk.addEventListener('change',()=>{chk.checked?diffSelected.set(row.path,row):diffSelected.delete(row.path);syncDiffSelection();});cSel.append(chk);
     const cName=el('td'),displayName=diffView==='flat'?row.path:(row.name||row.path),labelEl=el('span',undefined,'zfsm-file-name');
     labelEl.title=row.path;labelEl.append(fileIcon({type:row.entry_type,name:displayName}),el('span',middleTruncate(displayName)));cName.append(labelEl);
     if(row.old_path)cName.append(el('span','← '+row.old_path,'zfsm-diff-oldpath'));
     if(row.entry_type==='symlink')cName.append(el('small',row.available!==false?'Symbolic link · restored as a link, not followed':'Symbolic link · not selectable (absolute, escaping or unsupported target)','zfsm-muted'));
     const cChg=el('td',undefined,'zfsm-diff-change-col'),stack=el('div',undefined,'zfsm-diff-change-stack'),badge=el('span',{added:'Added',modified:'Modified',deleted:'Deleted',renamed:'Renamed'}[row.kind]||row.kind,'zfsm-diff-badge');
     badge.dataset.kind=row.kind;stack.append(badge);
     if(row.attributes_only)stack.append(el('span','Attributes only','zfsm-diff-change-sub'));
     else if(row.renamed_modified)stack.append(el('span','and modified','zfsm-diff-change-sub'));
     else if(row.replaced)stack.append(el('span','Replaced','zfsm-diff-change-sub'));
     cChg.append(stack);
     const sizeText=row.entry_type==='directory'?'Folder':row.entry_type==='symlink'?'Symlink':(row.size!==null&&row.size!==undefined?bytes(row.size):'—');
     const cSize=el('td',sizeText),cMod=el('td',row.mtime?global.zfsmFormatDateTime(row.mtime):'—'),cAct=el('td'),actWrap=el('div',undefined,'zfsm-diff-row-actions');
     if(row.entry_type==='file'&&row.available!==false&&!(row.kind==='added'&&diffJob.is_live)){
      const dlTarget=diffRowSnapshot(row);
      actWrap.append(button('Download '+displayName,()=>{options.download({cmd:'downloadsnapshotfile',snapshot:dlTarget.snap,snapshot_guid:dlTarget.snapGuid,path:dlTarget.path},m=>{if(!disposed)status(m,true);});},'download',undefined,'Download'));
     }
     if(restorable){
      actWrap.append(button('Restore '+displayName,()=>openDiffRestore([row]),'restore',undefined,'Restore…'));
     }else if(row.kind==='added'&&diffJob.is_live){
      const note=el('span','In Current data','zfsm-muted');note.title='Already in Current data; nothing to restore from the older snapshot.';actWrap.append(note);
     }
     cAct.append(actWrap);tr.append(cSel,cName,cChg,cSize,cMod,cAct);tb.append(tr);
    }
    diffWrap.append(t);
    const totalRows=Number(page.total||0);
    diffPageCount.textContent='Page '+(Math.floor(diffOffset/200)+1)+' / '+Math.max(1,Math.ceil(totalRows/200))+' · Items '+(totalRows?(diffOffset+1)+'–'+Math.min(diffOffset+200,totalRows)+' of '+totalRows:'0 of 0');
    diffPrev.disabled=diffOffset===0;diffNext.disabled=diffOffset+200>=totalRows;
    renderDiffBanner();syncDiffSelection();syncContent();
   }catch(e){if(!disposed)status(e.message,true);}
  }
  diffToggle.addEventListener('click',()=>{
   diffOn=!diffOn;diffToggle.setAttribute('aria-pressed',String(diffOn));diffToggleText.textContent=diffOn?'Diff: On':'Diff: Off';
   if(diffOn){populateDiffSelect();if(diffJob?.state==='completed'){diffShowing=true;loadDiffPage();}else if(diffSelect.value)fetchDiffInfo();}
   else{diffGeneration++;diffShowing=false;}
   syncContent();
  });
  diffSelect.addEventListener('change',()=>{diffGeneration++;diffShowing=false;diffJob=null;diffPage=null;diffStaleLive=false;diffReadyPending=false;diffSelected.clear();syncDiffSelection();stopDiffElapsedTimer();fetchDiffInfo();syncContent();});
  diffCompareBtn.addEventListener('click',()=>startDiff(false,''));
  segFolders.addEventListener('click',()=>{if(diffView==='folders')return;diffView='folders';diffOffset=0;loadDiffPage();});
  segFlat.addEventListener('click',()=>{if(diffView==='flat')return;diffView='flat';diffOffset=0;loadDiffPage();});
  diffSearch.addEventListener('input',()=>{clearTimeout(diffFilterTimer);diffFilter=diffSearch.value;diffOffset=0;diffFilterTimer=setTimeout(loadDiffPage,160);},{signal:events.signal});
  filter.addEventListener('input',()=>{clearTimeout(timer);offset=0;generation++;ready=false;invalidatePreview();syncAvailability();timer=setTimeout(load,160);},{signal:events.signal});
  sort.addEventListener('change',()=>{offset=0;load();},{signal:events.signal});
  kind.addEventListener('change',()=>{offset=0;load();},{signal:events.signal});
  host.addEventListener('keydown',event=>{
   if(asleep||diffOn&&diffShowing)return;
   if(event.key==='Escape'&&filter.value){event.preventDefault();filter.value='';offset=0;load();return;}
   if(event.ctrlKey||event.metaKey||event.altKey||event.key.length!==1||event.target.closest('input,select,textarea')||(event.key===' '&&event.target.closest('button'))||form.contains(event.target))return;
   event.preventDefault();filter.focus({preventScroll:true});filter.value+=event.key;filter.dispatchEvent(new Event('input'));
  },{signal:events.signal});
  if(asleep)showSleeping();else{filter.focus({preventScroll:true});load();}
  if(options.initialDiffJob){
   populateDiffSelect();
   if(diffJob.state==='completed'){diffPath=diffJob.prefix||'';diffShowing=true;loadDiffPage();}
   else{renderDiffRunning();startDiffElapsedTimer();}
   syncContent();
  }
  return {updateJobs,updateSnapshots(list){if(Array.isArray(list)){datasetSnaps=list.filter(s=>s&&s.name&&s.name.startsWith(dataset+'@'));if(diffOn)populateDiffSelect();}},dispose(){disposed=true;generation++;formGeneration++;clearTimeout(timer);clearTimeout(diffFilterTimer);stopDiffElapsedTimer();clearLoaderTimers();events.abort();},setAvailable(value){available=value;syncAvailability();syncDiffSelection();if(!value){invalidatePreview();status(unavailableMessage,true);}else if(result.textContent==='⚠ '+unavailableMessage)status('');},getState(){return {path,hidden,filter:filter.value,selection:[...chosen.keys()],diffOn,diffShowing,diffView,diffPath};}};
 }
 global.zfsmCreateIcon=icon;global.zfsmCreateFileIcon=fileIcon;global.zfsmCreateSnapshotExplorer=create;
})(window);
