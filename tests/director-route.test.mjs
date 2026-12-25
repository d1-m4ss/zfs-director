import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

test('canonical Director page is the only Director block embedded into native Main and supports cfg-driven menu and collapsible mode',()=>{
 const pages=readdirSync('src').filter(name=>name.endsWith('.page')).map(name=>({name,text:readFileSync('src/'+name,'utf8')}));
 const main=pages.filter(page=>/^Menu="[^"]*menu_location=Main:2"$/m.test(page.text));assert.equal(main.length,1);assert.equal(main[0].name,'ZFSDirector.page');assert.match(main[0].text,/zfsmCreateWorkspace/);
 assert.match(main[0].text,/^Menu="\/boot\/config\/plugins\/zfs\.master\.ui\/zfs\.master\.ui\.cfg menu_location=Main:2"$/m);
 assert.match(main[0].text,/collapsible:\s*<\?=json_encode\(\$zfsm_collapsible\)\?>/);
 const settingsAlias=pages.find(page=>page.name==='ZFSMasterSettings.page');
 assert.ok(settingsAlias);
 assert.match(settingsAlias.text,/^Cond="\(@parse_ini_file\('\/boot\/config\/plugins\/zfs\.master\.ui\/zfs\.master\.ui\.cfg'\)\['menu_location'\]\?\?'Main:2'\)!='Utilities'"$/m);
 for(const page of pages){
  const icon=page.text.match(/^Icon="([^"]+\.png)"$/m);
  if(icon)assert.ok(existsSync('src/images/'+icon[1]),page.name+' Icon '+icon[1]+' must exist in src/images/');
  const tag=page.text.match(/^Tag="([^"]+\.png)"$/m);
  if(tag)assert.ok(existsSync('src/icons/'+tag[1]),page.name+' Tag '+tag[1]+' must exist in src/icons/');
 }
 assert.equal(JSON.parse(readFileSync('src/plugin.json')).launch,'Main/ZFSDirector');
});
test('legacy launch keeps bookmark query and fragment and redirects only to the canonical local route',()=>{
 const alias=readFileSync('src/ZFSMaster.page','utf8');assert.match(alias,/window.location.replace/);
 const scripts=[...alias.matchAll(/<script>([\s\S]*?)<\/script>/g)];assert.equal(scripts.length,1);
 for(const [search,hash,want] of [['','','/Main/ZFSDirector'],['?section=settings','#advanced','/Main/ZFSDirector?section=settings#advanced'],['?pool=cache&dataset=cache%2Ftest&tab=snapshots','','/Main/ZFSDirector?pool=cache&dataset=cache%2Ftest&tab=snapshots'],['?redirect=https://example.invalid','#x','/Main/ZFSDirector?redirect=https://example.invalid#x']]){
  let redirected;runInNewContext(scripts[0][1],{window:{location:{search,hash,replace:value=>{redirected=value;}}}});assert.equal(redirected,want);
 }
 assert.doesNotMatch(alias,/zfsmCreateWorkspace|Menu="Main/);
});
