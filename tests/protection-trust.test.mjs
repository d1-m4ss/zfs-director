import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {runtime} from './php-runtime.mjs';

test('refused Sanoid files are explained with a repair that never widens trust', async()=>{
 const php=await runtime();
 try{
  php.writeFile('/app/protection-trust.php',await readFile('tests/protection-trust.php'));
  const result=await php.run({scriptPath:'/app/protection-trust.php'});
  assert.equal(result.errors,'',result.text);assert.equal(result.exitCode,0,result.text);
 }finally{php.exit();}
});
