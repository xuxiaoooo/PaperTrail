import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const profile=mkdtempSync(join(tmpdir(),'papertrail-hidden-'));
const local=name=>fileURLToPath(new URL(name,import.meta.url));
function read(path){
  const input=JSON.stringify({browser_module:local('./fixture_scholarone.mjs'),profile_dir:profile,
    login_url:'https://mc.manuscriptcentral.com/'+path,tracked:[{number:'TEST-123'}],interactive:false});
  const result=spawnSync(process.execPath,[local('../../src/readers/scis_reader.mjs')],{input,encoding:'utf8',timeout:30000});
  assert.ok(result.stdout,result.error?.message||result.stderr);
  return JSON.parse(result.stdout);
}
try{
  const result=read('sample');
  assert.equal(result.ok,true,JSON.stringify(result));
  assert.equal(result.rows[0].raw_status,'Under Review');
  assert.deepEqual(read('challenge'),{ok:false,code:'verification_required'});
  console.log('Headless ScholarOne reads the remembered dashboard and stops on a security challenge.');
}finally{rmSync(profile,{force:true,recursive:true});}
