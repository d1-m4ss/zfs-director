import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {JSDOM} from 'jsdom';
import {runtime} from './php-runtime.mjs';

const settle=async()=>{for(let i=0;i<80;i++)await Promise.resolve();};

const baseSettings={
  refresh_interval:'30',
  lazy_load:'0',
  sanoid_integration:'0',
  destructive_mode:'0',
  exclusion:'',
  directory_listing:'',
  snap_max_days_alert:'30',
  snap_pattern:'Y-m-d-His',
  snap_prefix:'auto-'
};

async function mountWorkspace(options={}){
  const url=options.url||'http://fixture.local/Main';
  const dom=new JSDOM('<main id="zfsm-workspace"></main>',{url,runScripts:'outside-only',pretendToBeVisual:true});
  const w=dom.window;
  const root=w.document.querySelector('main');
  if(options.preferences)w.localStorage.setItem('zfsm-workspace-preferences-v1',JSON.stringify(options.preferences));
  const scheduled=[];
  w.setTimeout=(fn,ms)=>{const id=scheduled.length+1;scheduled.push({id,fn,ms,cleared:false});return id;};
  w.clearTimeout=id=>{const row=scheduled.find(item=>item.id===id);if(row)row.cleared=true;};
  w.matchMedia=()=>({matches:false,addEventListener(){},removeEventListener(){}});
  w.zfsmFormatDateTime=String;
  w.scrollTo=()=>{};
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;};
  for(const name of ['ZFSMInventory','ZFSMForms','ZFSMSnapshots','ZFSMExplorer','ZFSMPoolView','ZFSMOverview','ZFSMProtection','ZFSMWorkspace']){
    w.eval(readFileSync('src/frontend/'+name+'.js','utf8'));
  }
  const calls=[];
  const app=w.zfsmCreateWorkspace({
    root,
    hostTheme:'black',
    collapsible:options.collapsible,
    config:{refresh_hdd:options.refresh_interval??30,refresh_ssd:options.refresh_interval??30,menu_location:'Main:2'},
    request:async fields=>{
      calls.push(fields);
      if(fields.cmd==='protectiondetect')return {installed:false,enabled:false,visible:false,compatible:false,state:'disabled',issues:[]};
      if(fields.cmd==='inventory')return {
        op:'getAll',
        data:{
          pools:{cache:{Health:'ONLINE',Size:1000,Used:100,Snapshots:0}},
          datasets:{cache:{name:'cache',guid:'1',type:'filesystem',child:{},snapshots:[],directories:[]}},
          devices:{cache:''},
          errors:{}
        }
      };
      if(fields.cmd==='pooldiagnostics')throw Error('Diagnostics unavailable');
      if(fields.cmd==='conversionjobs')return {jobs:[],worker_running:true,counts:{active:0,needs_attention:0,completed:0}};
      throw Error('Unexpected '+fields.cmd);
    }
  });
  await settle();
  return {w,root,app,calls,scheduled,close(){app.stop();w.close();}};
}

test('PHP schema, loadConfig, validate, save, and protection settings handle menu_location',async()=>{
  const php=await runtime();
  try{
    const encoded=Buffer.from(JSON.stringify(baseSettings)).toString('base64');
    const result=await php.run({code:`<?php require '/app/harness.php';
      $GLOBALS['plugin']='zfs.master.ui';
      $GLOBALS['plugin_config']='/menu-settings.cfg';
      function parse_plugin_cfg($p,$s){return is_file($GLOBALS['plugin_config'])?(parse_ini_file($GLOBALS['plugin_config'],true,INI_SCANNER_NORMAL)?:[]):[];}
      $base=json_decode(base64_decode('${encoded}'),true);

      $schema=zfsmSettingsSchema();
      $defaultLoaded=loadConfig(['general'=>[]]);
      $invalidLoaded=loadConfig(['general'=>['menu_location'=>'Bogus']]);
      $legacyToolsLoaded=loadConfig(['general'=>['menu_location'=>'UNRAID-OS']]);
      $utilLoaded=loadConfig(['general'=>['menu_location'=>'Utilities']]);

      $validResults=[];
      foreach(['Main:2','Utilities'] as $loc){
        $v=zfsmValidateSettings($base+['menu_location'=>$loc]);
        $validResults[$loc]=$v['valid'];
      }
      $badString=zfsmValidateSettings($base+['menu_location'=>'Dashboard']);
      $badTools=zfsmValidateSettings($base+['menu_location'=>'UNRAID-OS']);
      $badNull=zfsmValidateSettings($base+['menu_location'=>null]);
      $badArray=zfsmValidateSettings($base+['menu_location'=>['Main:2']]);

      file_put_contents($GLOBALS['plugin_config'],"[general]\\n");
      $saveUtil=zfsmSaveSettings($base+['menu_location'=>'Utilities']);
      $afterUtil=parse_ini_file($GLOBALS['plugin_config'],true,INI_SCANNER_NORMAL);

      // Omitting menu_location preserves the stored value.
      $saveOmit=zfsmSaveSettings($base);
      $afterOmit=parse_ini_file($GLOBALS['plugin_config'],true,INI_SCANNER_NORMAL);

      // zfsmProtectionSettings preserves menu_location.
      $protSave=zfsmProtectionSettings(['enabled'=>'0']);
      $afterProt=parse_ini_file($GLOBALS['plugin_config'],true,INI_SCANNER_NORMAL);

      $saveMain=zfsmSaveSettings($base+['menu_location'=>'Main:2']);
      $afterMain=parse_ini_file($GLOBALS['plugin_config'],true,INI_SCANNER_NORMAL);

      echo json_encode([
        'schema_entry'=>$schema['menu_location']??null,
        'default_loaded'=>$defaultLoaded['menu_location']??null,
        'invalid_loaded'=>$invalidLoaded['menu_location']??null,
        'legacy_tools_loaded'=>$legacyToolsLoaded['menu_location']??null,
        'util_loaded'=>$utilLoaded['menu_location']??null,
        'valid_results'=>$validResults,
        'bad_string'=>$badString,
        'bad_tools'=>$badTools,
        'bad_null'=>$badNull,
        'bad_array'=>$badArray,
        'save_util_failed'=>$saveUtil['failed'],
        'after_util'=>$afterUtil['general']['menu_location']??null,
        'save_omit_failed'=>$saveOmit['failed'],
        'after_omit'=>$afterOmit['general']['menu_location']??null,
        'prot_failed'=>$protSave['failed'],
        'after_prot'=>$afterProt['general']['menu_location']??null,
        'save_main_failed'=>$saveMain['failed'],
        'after_main'=>$afterMain['general']['menu_location']??null
      ],JSON_THROW_ON_ERROR);
    `});
    assert.equal(result.exitCode,0,result.errors);
    assert.equal(result.errors,'');
    const out=JSON.parse(result.text);
    assert.equal(out.schema_entry.type,'string');
    assert.equal(out.schema_entry.default,'Main:2');
    assert.equal(out.schema_entry.optional,true);
    assert.equal(out.default_loaded,'Main:2');
    assert.equal(out.invalid_loaded,'Main:2');
    assert.equal(out.legacy_tools_loaded,'Main:2');
    assert.equal(out.util_loaded,'Utilities');
    assert.deepEqual(out.valid_results,{'Main:2':true,'Utilities':true});
    for(const bad of [out.bad_string,out.bad_tools,out.bad_null,out.bad_array]){
      assert.equal(bad.valid,false);
      assert.equal(bad.errors.menu_location,'Choose Main tab or Settings only.');
    }
    assert.deepEqual(out.save_util_failed,[]);
    assert.equal(out.after_util,'Utilities');
    assert.deepEqual(out.save_omit_failed,[]);
    assert.equal(out.after_omit,'Utilities');
    assert.deepEqual(out.prot_failed,[]);
    assert.equal(out.after_prot,'Utilities');
    assert.deepEqual(out.save_main_failed,[]);
    assert.equal(out.after_main,'Main:2');
  }finally{php.exit();}
});

test('simulated Unraid PageBuilder parse_ini_string, Menu=, and ZFSMasterSettings Cond= resolve properly across all modes',async()=>{
  const directorHead=readFileSync('src/ZFSDirector.page','utf8').split(/\r?\n---\r?\n/)[0];
  const settingsHead=readFileSync('src/ZFSMasterSettings.page','utf8').split(/\r?\n---\r?\n/)[0];
  const php=await runtime();
  try{
    const cfgPath='/boot/config/plugins/zfs.master.ui/zfs.master.ui.cfg';
    const dHeadB64=Buffer.from(directorHead).toString('base64');
    const sHeadB64=Buffer.from(settingsHead).toString('base64');
    const result=await php.run({code:`<?php
      @mkdir(dirname('${cfgPath}'),0755,true);
      $directorIni=parse_ini_string(base64_decode('${dHeadB64}'),false,INI_SCANNER_RAW);
      $settingsIni=parse_ini_string(base64_decode('${sHeadB64}'),false,INI_SCANNER_RAW);
      $directorNorm=parse_ini_string(base64_decode('${dHeadB64}'),false,INI_SCANNER_NORMAL);
      $settingsNorm=parse_ini_string(base64_decode('${sHeadB64}'),false,INI_SCANNER_NORMAL);
      $menuSpec=$directorIni['Menu']??'';
      $condExpr=$settingsIni['Cond']??'';
      function sim_get_file_key($spec){
        [$file,$rest]=explode(' ',$spec,2);
        [$key,$default]=explode('=',$rest,2);
        $var=is_file($file)?@parse_ini_file($file):false;
        return (is_array($var)&&isset($var[$key])&&$var[$key]!=='')?$var[$key]:$default;
      }
      function sim_cond($expr){
        return (bool)eval('return ('.$expr.');');
      }
      $cases=[
        'missing'=>null,
        'no_key'=>"[general]\\nrefresh_interval=\\"30\\"\\n",
        'main'=>"[general]\\nmenu_location=\\"Main:2\\"\\n",
        'tools'=>"[general]\\nmenu_location=\\"UNRAID-OS\\"\\n",
        'utilities'=>"[general]\\nmenu_location=\\"Utilities\\"\\n"
      ];
      $out=['ini_match'=>($directorIni===$directorNorm&&$settingsIni===$settingsNorm),'cases'=>[]];
      foreach($cases as $label=>$content){
        @unlink('${cfgPath}');
        if($content!==null)file_put_contents('${cfgPath}',$content);
        $out['cases'][$label]=['menu'=>sim_get_file_key($menuSpec),'settings_visible'=>sim_cond($condExpr)];
      }
      echo json_encode($out,JSON_THROW_ON_ERROR);
    `});
    assert.equal(result.exitCode,0,result.errors);
    assert.equal(result.errors,'');
    const parsed=JSON.parse(result.text);
    assert.equal(parsed.ini_match,true);
    assert.deepEqual(parsed.cases,{
      missing:{menu:'Main:2',settings_visible:true},
      no_key:{menu:'Main:2',settings_visible:true},
      main:{menu:'Main:2',settings_visible:true},
      tools:{menu:'UNRAID-OS',settings_visible:false},
      utilities:{menu:'Utilities',settings_visible:false}
    });
  }finally{php.exit();}
});

test('ZFSDirector.page enables collapsible only on embedded Non-tabbed Main overview',async()=>{
  const pageText=readFileSync('src/ZFSDirector.page','utf8');
  const match=pageText.match(/\$zfsm_menu_location\s*=[\s\S]*?\$zfsm_collapsible\s*=[^;]+;/);
  assert.ok(match,'Could not extract $zfsm_collapsible logic from src/ZFSDirector.page');
  const snippet=Buffer.from(match[0]).toString('base64');
  const php=await runtime();
  try{
    const result=await php.run({code:`<?php
      $snippet=base64_decode('${snippet}');
      function eval_case($tabs,$menu,$uri,$pageName=null,$myPageName=null){
        $zfsm_display=['tabs'=>$tabs];
        $zfsm_cfg=['menu_location'=>$menu];
        $_SERVER['REQUEST_URI']=$uri;
        if($pageName!==null)$name=$pageName;
        if($myPageName!==null)$myPage=['name'=>$myPageName];
        eval($GLOBALS['snippet']);
        return $zfsm_collapsible;
      }
      $GLOBALS['snippet']=$snippet;
      echo json_encode([
        'nontabbed_main_name'=>eval_case('1','Main:2','/Main','Main'),
        'nontabbed_main_mypage_shadowed_name'=>eval_case('1','Main:2','/Main','ZFSDirector','Main'),
        'nontabbed_main_uri_only'=>eval_case('1','Main:2','/Main',null),
        'nontabbed_main_slash'=>eval_case('1','Main:2','/Main/',null),
        'nontabbed_main_query'=>eval_case('1','Main:2','/Main?foo=bar',null),
        'tabbed_main'=>eval_case('0','Main:2','/Main','Main'),
        'main_director_subpage'=>eval_case('1','Main:2','/Main/ZFSDirector','ZFSDirector'),
        'main_director_stale_name'=>eval_case('1','Main:2','/Main/ZFSDirector','Main'),
        'tools_page'=>eval_case('1','Main:2','/Tools/ZFSDirector','ZFSDirector'),
        'settings_page'=>eval_case('1','Main:2','/Settings/ZFSDirector','ZFSDirector'),
        'menu_tools'=>eval_case('1','UNRAID-OS','/Main','Main'),
        'menu_utilities'=>eval_case('1','Utilities','/Main','Main'),
        'dashboard_page'=>eval_case('1','Main:2','/Dashboard',null)
      ],JSON_THROW_ON_ERROR);
    `});
    assert.equal(result.exitCode,0,result.errors);
    assert.equal(result.errors,'');
    assert.deepEqual(JSON.parse(result.text),{
      nontabbed_main_name:true,
      nontabbed_main_mypage_shadowed_name:true,
      nontabbed_main_uri_only:true,
      nontabbed_main_slash:true,
      nontabbed_main_query:true,
      tabbed_main:false,
      main_director_subpage:false,
      main_director_stale_name:false,
      tools_page:false,
      settings_page:false,
      menu_tools:false,
      menu_utilities:false,
      dashboard_page:false
    });
  }finally{php.exit();}
});

test('ZFSMForms renders menu_location select, sends it in validation and save payloads, and shows it in review',async()=>{
  const dom=new JSDOM('<main></main>',{url:'http://fixture.local',runScripts:'outside-only'});
  const w=dom.window;
  const root=w.document.querySelector('main');
  w.eval(readFileSync('src/frontend/ZFSMForms.js','utf8'));
  const calls=[];
  const forms=w.zfsmCreateInlineForms({
    getConfig:()=>({refresh_hdd:30,refresh_ssd:30,lazy_load:0,destructive_mode:0,dataset_exclusion:'',snap_max_days_alert:30,snap_pattern:'Y-m-d-His',snap_prefix:'auto-',space_warning_percent:80,space_critical_percent:90,job_retention_days:7}),
    request:async data=>{
      calls.push(data);
      if(data.cmd==='validatesettings')return {valid:true,errors:{},snapshot_preview:'cache/data@auto-2026-01-01-000000'};
      if(data.cmd==='saveconfig')return {succeeded:{settings:0},failed:{}};
      throw Error('Unexpected '+data.cmd);
    }
  });
  try{
    await forms.render(root,'saveconfig',{});
    await settle();
    const select=root.querySelector('[name="menu_location"]');
    assert.ok(select);
    assert.deepEqual([...select.options].map(o=>[o.value,o.textContent]),[
      ['Main:2','Main tab (default)'],
      ['Utilities','Settings only (hide Main tab)']
    ]);
    assert.equal(select.value,'Main:2');
    assert.match(select.closest('.zfsm-field').textContent,/reloading the Unraid WebGUI page/i);
    select.value='Utilities';
    select.dispatchEvent(new w.Event('change',{bubbles:true}));
    await settle();
    const lastValidation=calls.filter(c=>c.cmd==='validatesettings').at(-1);
    assert.equal(lastValidation.settings.menu_location,'Utilities');
    root.querySelector('form').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
    const confirmPanel=root.querySelector('.zfsm-confirmation');
    assert.ok(confirmPanel);
    assert.match(confirmPanel.textContent,/Unraid menu location/);
    assert.match(confirmPanel.textContent,/Settings only \(hide Main tab\)/);
    confirmPanel.querySelector('[data-confirm-operation]').click();
    await settle();
    const saveCall=calls.find(c=>c.cmd==='saveconfig');
    assert.ok(saveCall);
    assert.equal(saveCall.settings.menu_location,'Utilities');
  }finally{forms.dispose();w.close();}
});

test('workspace collapsible: false renders no toggle button and loads normally',async()=>{
  const t=await mountWorkspace({collapsible:false});
  try{
    assert.equal(t.root.querySelector('[data-collapse-toggle]'),null);
    assert.equal(t.app.getState().collapsed,false);
    assert.equal(t.calls.filter(c=>c.cmd==='inventory').length,1);
    assert.equal(t.calls.filter(c=>c.cmd==='conversionjobs').length,1);
  }finally{t.close();}
});

test('workspace collapsible: true expands by default, collapses cleanly, persists preference, exits overlay, pauses timers, and resumes on expand',async()=>{
  const t=await mountWorkspace({collapsible:true,refresh_hdd:30,refresh_ssd:30});
  try{
    const toggle=t.root.querySelector('[data-collapse-toggle]');
    assert.ok(toggle);
    assert.equal(toggle.getAttribute('aria-expanded'),'true');
    assert.equal(t.app.getState().collapsed,false);
    assert.equal(t.root.dataset.collapsed,undefined);
    assert.equal(t.calls.filter(c=>c.cmd==='inventory').length,1);
    assert.equal(t.calls.filter(c=>c.cmd==='conversionjobs').length,1);

    // Open overlay before collapsing; collapse must exit overlay.
    t.root.querySelector('[data-overlay-toggle]').click();
    assert.equal(t.root.dataset.overlay,'true');

    toggle.click();
    await settle();
    assert.equal(t.root.dataset.collapsed,'true');
    assert.equal(t.root.querySelector('.zfsm-sidebar').hidden,true);
    assert.equal(t.root.querySelector('.zfsm-main-body').hidden,true);
    assert.equal(t.root.dataset.overlay,'false');
    assert.equal(toggle.getAttribute('aria-expanded'),'false');
    assert.equal(t.app.getState().collapsed,true);
    assert.equal(t.root.style.getPropertyValue('--zfsm-frame-height'),'');
    assert.match(t.root.querySelector('.zfsm-collapsed-summary').textContent,/1 pool · collapsed/);
    assert.equal(JSON.parse(t.w.localStorage.getItem('zfsm-workspace-preferences-v1')).mainCollapsed,true);

    // All scheduled polling timers must be cleared while collapsed.
    assert.equal(t.scheduled.filter(item=>!item.cleared&&(item.ms===2500||item.ms===30000||item.ms===5000)).length,0);
    const invBefore=t.calls.filter(c=>c.cmd==='inventory').length;
    const jobsBefore=t.calls.filter(c=>c.cmd==='conversionjobs').length;
    t.app.refresh();
    await settle();
    assert.equal(t.calls.filter(c=>c.cmd==='inventory').length,invBefore);
    assert.equal(t.calls.filter(c=>c.cmd==='conversionjobs').length,jobsBefore);

    toggle.click();
    await settle();
    assert.equal(t.root.dataset.collapsed,undefined);
    assert.equal(t.root.querySelector('.zfsm-sidebar').hidden,false);
    assert.equal(t.root.querySelector('.zfsm-main-body').hidden,false);
    assert.equal(toggle.getAttribute('aria-expanded'),'true');
    assert.equal(t.app.getState().collapsed,false);
    assert.equal(JSON.parse(t.w.localStorage.getItem('zfsm-workspace-preferences-v1')).mainCollapsed,false);
    assert.equal(t.calls.filter(c=>c.cmd==='inventory').length,invBefore+1);
    assert.equal(t.calls.filter(c=>c.cmd==='conversionjobs').length,jobsBefore+1);
  }finally{t.close();}
});

test('workspace collapsible: true with saved mainCollapsed makes zero backend requests until expanded',async()=>{
  const t=await mountWorkspace({collapsible:true,preferences:{mainCollapsed:true}});
  try{
    assert.equal(t.root.dataset.collapsed,'true');
    assert.equal(t.root.querySelector('.zfsm-sidebar').hidden,true);
    assert.equal(t.root.querySelector('.zfsm-main-body').hidden,true);
    assert.equal(t.app.getState().collapsed,true);
    assert.equal(t.calls.length,0);
    assert.match(t.root.querySelector('.zfsm-collapsed-summary').textContent,/Collapsed — expand to load ZFS inventory/);
    assert.equal(t.root.style.getPropertyValue('--zfsm-frame-height'),'');

    t.root.querySelector('[data-collapse-toggle]').click();
    await settle();
    assert.equal(t.root.dataset.collapsed,undefined);
    assert.equal(t.app.getState().collapsed,false);
    assert.equal(t.calls.filter(c=>c.cmd==='inventory').length,1);
    assert.equal(t.calls.filter(c=>c.cmd==='conversionjobs').length,1);
    assert.equal(t.calls.filter(c=>c.cmd==='protectiondetect').length,1);
  }finally{t.close();}
});

test('workspace collapsible: true with saved mainCollapsed plus deep-link query starts expanded',async()=>{
  const t=await mountWorkspace({collapsible:true,url:'http://fixture.local/Main?section=settings',preferences:{mainCollapsed:true}});
  try{
    assert.equal(t.root.dataset.collapsed,undefined);
    assert.equal(t.app.getState().collapsed,false);
    assert.equal(t.app.getState().section,'settings');
    assert.equal(t.calls.filter(c=>c.cmd==='inventory').length,1);
    assert.equal(t.calls.filter(c=>c.cmd==='conversionjobs').length,1);
  }finally{t.close();}
});

test('ZFSMInventory stops per-pool snapshot fetches when paused mid-cycle',async()=>{
  const dom=new JSDOM('<main></main>',{url:'http://fixture.local',runScripts:'outside-only'});
  const w=dom.window;
  w.zfsmFormatDateTime=String;
  w.eval(readFileSync('src/frontend/ZFSMInventory.js','utf8'));
  let paused=false;
  const requested=[];
  const spinnerStates=[];
  const ctrl=w.createZFSMInventoryController({
    config:{refresh_hdd:30,refresh_ssd:30},
    isPaused:()=>paused,
    started(){},
    failed(){},
    progress(){},
    spinner(active){spinnerStates.push(active);},
    configChanged(){},
    render(){},
    request:async fields=>{
      requested.push(fields);
      if(fields.cmd==='inventory'){
        paused=true;
        return {
          op:'getDatasets',
          data:{
            pools:{pool1:{Health:'ONLINE'},pool2:{Health:'ONLINE'}},
            datasets:{pool1:{name:'pool1'},pool2:{name:'pool2'}},
            devices:{pool1:'',pool2:''},
            errors:{}
          }
        };
      }
      throw Error('Should not request '+fields.cmd+' while paused');
    }
  });
  try{
    ctrl.refresh();
    await settle();
    assert.deepEqual(requested.map(item=>item.cmd),['inventory']);
    assert.equal(spinnerStates.at(-1),false);
  }finally{ctrl.stop();w.close();}
});
