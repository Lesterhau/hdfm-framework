import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readFile, access, rm, symlink, mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {nativeStatus, plantingNames, parseCsv} from '../scripts/native-status.mjs';

const checklist = 'name,native\nFictiona alba,true\nFictiona rubra,false\n';
const convert = names => nativeStatus(names, checklist, 'Fictional regional checklist', '2026-01-01');
test('exact matches return recorded booleans and source date in planting order', () => {
  assert.deepEqual(convert(['Fictiona rubra','Fictiona alba']),{
    species:[{name:'Fictiona rubra',native:false},{name:'Fictiona alba',native:true}],
    native_status_source:'Fictional regional checklist (2026-01-01)'
  });
});
test('uppercase spreadsheet booleans are accepted without accepting mixed case', () => {
  const upper = 'name,native\nFictiona alba,TRUE\nFictiona rubra,FALSE\n';
  assert.deepEqual(nativeStatus(['Fictiona rubra','Fictiona alba'],upper,'Fictional regional checklist','2026-01-01'),convert(['Fictiona rubra','Fictiona alba']));
  assert.equal(nativeStatus(['Fictiona alba'],checklist+'Fictiona alba,TRUE\n','Fictional','2026-01-01').species[0].native,true);
  assert.throws(()=>nativeStatus(['Fictiona alba'],checklist+'Fictiona alba,FALSE\n','Fictional','2026-01-01'),/Conflicting/);
  for (const v of ['True','False','TrUe','1','0','yes','no']) {
    assert.throws(()=>nativeStatus(['Fictiona alba'],'name,native\nFictiona alba,'+v+'\n','Fictional','2026-01-01'));
  }
});
test('text, BOM, CRLF and CSV column with quotes, commas and embedded newlines', () => {
  assert.deepEqual(plantingNames('\uFEFFFictiona alba\r\nFictiona rubra\r\n'),['Fictiona alba','Fictiona rubra']);
  assert.deepEqual(plantingNames('scientific,notes\r\n"Fictiona alba","a, ""b""\r\nc"\r\n','scientific'),['Fictiona alba']);
});
test('unmatched, including case and spelling differences, are all reported', () => {
  assert.throws(()=>convert(['fictiona alba','Fictiona albo','Fictiona alba']), e=>/fictiona alba/.test(e.message)&&/Fictiona albo/.test(e.message));
});
test('conflicting duplicates, blanks, unknown statuses and malformed rows fail', () => {
  for (const csv of [checklist+'Fictiona alba,false\n', 'name,native\n,true\n', 'name,native\nFictiona alba,unknown\n','name,native\nFictiona alba,True\n','name,native\nFictiona alba,\n','name,native\nFictiona alba,true,extra\n','name,name,native\nFictiona alba,Fictiona alba,true\n']) {
    assert.throws(()=>nativeStatus(['Fictiona alba'],csv,'Fictional','2026-01-01'));
  }
  assert.throws(()=>parseCsv('"name"junk,native'));
  assert.throws(()=>parseCsv('"unclosed'));
  assert.throws(()=>plantingNames('name,label\nFictiona alba,a\n','missing'));
  assert.throws(()=>plantingNames('Fictiona alba\n\nFictiona rubra'));
});
test('same exact duplicate status does not infer a new value', () => {
  assert.equal(nativeStatus(['Fictiona alba'],checklist+'Fictiona alba,true\n','Fictional','2026-01-01').species[0].native,true);
});
test('source and date validated; species list count constrained', () => {
  assert.throws(()=>nativeStatus(['Fictiona alba'],checklist,'','2026-01-01'));
  assert.throws(()=>nativeStatus(['Fictiona alba'],checklist,'Fictional','2026-02-30'));
  assert.throws(()=>convert([]));
  assert.throws(()=>convert(Array(201).fill('Fictiona alba')));
  assert.equal(convert(Array(200).fill('Fictiona alba')).species.length,200);
});
test('CLI emits exact JSON, refuses partial output or overwriting existing file', async () => {
  const dir=await mkdtemp(join(tmpdir(),'dfm-native-test-'));
  try {
    const plant=join(dir,'plant.txt'), table=join(dir,'check.csv'), output=join(dir,'out.json'), fail=join(dir,'fail.json');
    const cli=fileURLToPath(new URL('../scripts/native-status.mjs',import.meta.url));
    const run=out=>spawnSync(process.execPath,[cli,plant,table,out,'Fictional regional checklist','2026-01-01'],{encoding:'utf8'});
    await writeFile(plant,'Fictiona alba\nFictiona rubra\n');await writeFile(table,checklist);
    const first=run(output);assert.equal(first.status,0,first.stderr);
    assert.deepEqual(JSON.parse(await readFile(output,'utf8')),convert(['Fictiona alba','Fictiona rubra']));
    await writeFile(plant,'Fictiona alba\nFictiona unknown\n');
    const bad=run(fail);assert.notEqual(bad.status,0);assert.match(bad.stderr,/Fictiona unknown/);await assert.rejects(access(fail));
    await writeFile(plant,'Fictiona alba\n');
    assert.notEqual(run(output).status,0);
    assert.deepEqual(JSON.parse(await readFile(output,'utf8')),convert(['Fictiona alba','Fictiona rubra']));
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('CLI launches through a symlinked directory and creates validated output', async () => {
  const dir=await mkdtemp(join(tmpdir(),'dfm-native-symlink-'));
  try {
    const real=join(dir,'real'), alias=join(dir,'alias');
    await mkdir(real);
    const source=fileURLToPath(new URL('../scripts/native-status.mjs',import.meta.url));
    await writeFile(join(real,'native-status.mjs'),await readFile(source));
    await symlink(real,alias,'junction');
    const plant=join(dir,'plant.txt'), table=join(dir,'check.csv'), output=join(dir,'out.json');
    await writeFile(plant,'Fictiona alba\nFictiona rubra\n'); await writeFile(table,checklist);
    const child=spawnSync(process.execPath,[join(alias,'native-status.mjs'),plant,table,output,'Fictional regional checklist','2026-01-01'],{encoding:'utf8'});
    assert.equal(child.status,0,child.stderr);
    assert.deepEqual(JSON.parse(await readFile(output,'utf8')),convert(['Fictiona alba','Fictiona rubra']));
  } finally {await rm(dir,{recursive:true,force:true});}
});
