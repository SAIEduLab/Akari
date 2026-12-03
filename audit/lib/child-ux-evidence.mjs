import {inputInventory} from './input-snapshot.cjs';
import fs from 'node:fs';
import path from 'node:path';
import cp from 'node:child_process';
import assert from 'node:assert/strict';
import {sha} from './product-test-host.mjs';
import {verifyAcceptanceExecution,acceptanceCommands,acceptanceIds} from './gate-contract.mjs';
import {acceptanceShards} from './shard-plan.cjs';
import {verifyAcceptanceShardReceipt,mergeAcceptanceShards} from './shard-evidence.mjs';
import {verifyChildMatrix,verifyChildLanguage,verifyProvenance,verifyNeeds,verifyRetryHistory} from './child-ux-contract.mjs';
import {verifyInsertionContextReport} from './insertion-context-contract.mjs';
import {verifySpeechNameLayoutReport} from './speech-name-layout-contract.mjs';
import {verifyPreviewReport,speechPreviewNegativeIds} from './speech-preview-contract.mjs';
import {verifyComponentControls} from './component-controls-contract.mjs';
import {verifyChildDiagnosticsReport,childDiagnosticsNegativeIds} from './child-diagnostics-contract.mjs';
import {verifyCodeAssistReport,verifyCodeAssistBrowserReport,verifyCodeAssistVerification} from './code-assist-contract.mjs';
import {refusedAs} from './refusal.cjs';
export const requiredBundleFiles={composition:['execution.json','child-ux-static.json','child-ux-matrix.json','ux-normal-matrix.json','aggregate.json','code-assist-node.json','code-assist-browser.json','code-assist-verify.json'],editing:['execution.json','child-ux-language.json','child-language-ui.json','insertion-context.json','speech-name-layout.json','speech-preview.json','component-controls.json','child-diagnostics.json']};
export function verifyReportPlatform(file,report,platform){
  const actual={
    'insertion-context.json':()=>report.execution?.platform,
    'speech-name-layout.json':()=>report.environment?.os,
    'speech-preview.json':()=>report.environment?.os,
    'component-controls.json':()=>report.platform,
    'child-diagnostics.json':()=>report.environment?.platform,
  }[file];assert.ok(actual,'platform-bearing required report');assert.equal(actual(),platform,'same OS for '+file);
}
export function evidenceFiles(dir,prefix=''){
  return fs.readdirSync(path.join(dir,prefix),{withFileTypes:true}).flatMap(e=>{const f=prefix+e.name;assert.ok(!e.isSymbolicLink());return e.isDirectory()?evidenceFiles(dir,f+'/'):f==='child-ux-bundle.json'?[]:[f];}).sort();
}
const read=(dir,name)=>JSON.parse(fs.readFileSync(path.join(dir,name)));
export function verifyBundleHeader(b,kind,inputs,provenance){
  assert.equal(b.schema,'akari-child-ux-bundle-v1');assert.equal(b.kind,kind);assert.equal(b.status,'PASS');assert.deepEqual(b.snapshot,inputs);verifyProvenance(b.provenance,provenance);
  assert.deepEqual(b.required,requiredBundleFiles[kind]);for(const f of b.required)assert.ok(Object.hasOwn(b.files,f),'missing required result '+f);
  for(const [f,h]of Object.entries(b.files)){assert.ok(!path.isAbsolute(f)&&!f.split(/[\\/]/).includes('..'));assert.match(h,/^[a-f0-9]{64}$/);}
  assert.equal(b.humanAcceptance,'UNVERIFIED');assert.equal(b.realIME,'UNVERIFIED');
}
function controlRows(proof,expected){assert.deepEqual(proof.controls.map(c=>c.id),expected);for(const c of proof.controls)assert.equal(c.rejected,true);assert.equal(proof.controlClassification,'SYNTHETIC_VALIDATION_ONLY');}
export const matrixControlIds=['missing','duplicate','failed','skipped','cancelled','timeout','snapshot','provenance','platform','route-missing','route-direction','source-drift','project-drift','history-drift','value','actor','order','branch','repeat-count','displayed-block-value','displayed-block-operator','displayed-block-heading','displayed-block-missing','displayed-block-hidden','fixed-string-B16','fixed-number-B17','fixed-string-B18','same-result-wrong-expression-B16','same-result-wrong-expression-B17','same-result-wrong-expression-B18','wrong-command-label','wrong-expression-label','wrong-heading-label','displayed-unit-missing','displayed-unit-wrong','displayed-unit-hidden','displayed-count-unit','missing-screenshot'];
export const languageControlIds=['missing','duplicate','failed','snapshot','platform','provenance','required-hint-missing','hidden-support','missing-frame','missing-artifact','artifact-hash','vocabulary-omitted','vocabulary-auto-approved','frame-and-inventory-omitted'];
export const staticControlIds=['needs-missing','needs-failed','needs-skipped','needs-cancelled','needs-timeout','provenance-sha','provenance-run','provenance-attempt','manual-prediction-missing','manual-prediction-after','manual-source-assisted-first','manual-solution-provided','manual-no-return','manual-child-guarantee','history-missing-attempt','history-wrong-sha','mixed-os/insertion','mixed-os/names','mixed-os/preview','mixed-os/components','mixed-os/diagnostics','manual-no-hash','manual-no-counts','manual-no-vocabulary-review','manual-no-real-ime-detail','manual-duplicate-kind'];
function verifyProof(p,schema,inputs,provenance){assert.equal(p.schema,schema);assert.equal(p.status,'PASS');assert.deepEqual(p.snapshot,inputs);verifyProvenance(p.provenance,provenance);}
export function verifyBundleResults(kind,dir,inputs,provenance){
  const execution=read(dir,'execution.json');verifyAcceptanceExecution(execution,kind,inputs);
  for(const row of execution.steps){assert.equal(path.basename(row.log),row.log);assert.ok(fs.statSync(path.join(dir,row.log)).isFile());}
  if(kind==='composition'){
    verifyCodeAssistReport(read(dir,'code-assist-node.json'));verifyCodeAssistBrowserReport(read(dir,'code-assist-browser.json'));verifyCodeAssistVerification(read(dir,'code-assist-verify.json'),fs.readFileSync(path.join(dir,'code-assist-node.json')),fs.readFileSync(path.join(dir,'code-assist-browser.json')));
    const fixed=read(dir,'aggregate.json');assert.equal(fixed.status,'MACHINE_PASS');assert.equal(fixed.uxAcceptance,false);
    // Execute only the unchanged independent validators, never the browser tasks again.
    const before=sha(fs.readFileSync(path.join(dir,'aggregate.json')));
    const check=cp.spawnSync(process.execPath,['audit/tests/actions-transfer-verify.mjs',dir],{encoding:'utf8',maxBuffer:64*1024*1024});
    assert.equal(check.status,0,'existing fixed-acceptance validators: '+check.stderr);assert.equal(sha(fs.readFileSync(path.join(dir,'aggregate.json'))),before,'existing aggregate must already be genuine');
    const stat=read(dir,'child-ux-static.json');verifyProof(stat,'akari-child-ux-static-v1',inputs,provenance);controlRows(stat,staticControlIds);
    const proof=read(dir,'child-ux-matrix.json');verifyProof(proof,'akari-child-ux-matrix-proof-v1',inputs,provenance);controlRows(proof,matrixControlIds);
    assert.equal(proof.inputSha256,sha(fs.readFileSync(path.join(dir,'ux-normal-matrix.json'))));
    assert.deepEqual(proof.result,verifyChildMatrix(read(dir,'ux-normal-matrix.json'),inputs,provenance,path.join(dir,'ux-normal-matrix.json')));
  }else{
    assert.equal(kind,'editing');
    for(const file of ['insertion-context.json','speech-name-layout.json','speech-preview.json','component-controls.json','child-diagnostics.json'])verifyReportPlatform(file,read(dir,file),provenance.platform);
    verifyInsertionContextReport(read(dir,'insertion-context.json'));verifySpeechNameLayoutReport(read(dir,'speech-name-layout.json'),inputs);
    verifyPreviewReport(read(dir,'speech-preview.json'),inputs);verifyComponentControls(read(dir,'component-controls.json'),inputs);verifyChildDiagnosticsReport(read(dir,'child-diagnostics.json'),inputs);
    // The validators ran every listed rejection control (one taken out of a table would leave it out here).
    assert.deepEqual(read(dir,'speech-preview-verification.json').negativeControls.map(r=>r.id),speechPreviewNegativeIds);
    assert.deepEqual(read(dir,'child-diagnostics-negative.json').results.map(r=>r.id),childDiagnosticsNegativeIds);
    const proof=read(dir,'child-ux-language.json');verifyProof(proof,'akari-child-ux-language-proof-v1',inputs,provenance);controlRows(proof,languageControlIds);
    assert.equal(proof.inputSha256,sha(fs.readFileSync(path.join(dir,'child-language-ui.json'))));
    assert.deepEqual(proof.result,verifyChildLanguage(read(dir,'child-language-ui.json'),inputs,provenance,path.join(dir,'child-language-ui.json'),proof.inventory));
  }
}
export function sealChildBundle(kind,dir,inputs,provenance){
  assert.ok(!fs.existsSync(path.join(dir,'child-ux-bundle.json')),'fresh bundle required');verifyBundleResults(kind,dir,inputs,provenance);
  fs.writeFileSync(path.join(dir,'input-inventory.json'),JSON.stringify(inputInventory(),null,2)+'\n');
  const files=Object.fromEntries(evidenceFiles(dir).map(f=>[f,sha(fs.readFileSync(path.join(dir,f)))]));
  const b={schema:'akari-child-ux-bundle-v1',kind,status:'PASS',snapshot:inputs,provenance,required:requiredBundleFiles[kind],files,humanAcceptance:'UNVERIFIED',realIME:'UNVERIFIED'};
  verifyBundleHeader(b,kind,inputs,provenance);fs.writeFileSync(path.join(dir,'child-ux-bundle.json'),JSON.stringify(b,null,2)+'\n');return b;
}
export function verifyChildBundle(kind,dir,inputs,provenance){
  const b=read(dir,'child-ux-bundle.json');verifyBundleHeader(b,kind,inputs,provenance);assert.deepEqual(Object.keys(b.files),evidenceFiles(dir));
  verifyBundleFileHashes(b,dir);assert.deepEqual(read(dir,'input-inventory.json'),inputInventory());
  verifyBundleResults(kind,dir,inputs,provenance);return b;
}
export function verifyBundleFileHashes(b,dir){for(const [f,h]of Object.entries(b.files))assert.equal(sha(fs.readFileSync(path.join(dir,f))),h,'actual artifact '+f);}
export const aggregateControlIds=['bundle-missing','bundle-failed','bundle-snapshot','bundle-sha','bundle-run','bundle-attempt','bundle-platform','bundle-required-result','bundle-required-set','bundle-artifact-hash','bundle-unsafe-path','bundle-fake-human-pass','bundle-valid-format-wrong-hash'];
export function verifyChildAggregate(dirs,needs,history,inputs,provenance){
  verifyNeeds(needs);assert.deepEqual(Object.keys(dirs).sort(),['composition','editing']);
  const bundles=Object.entries(dirs).map(([kind,dir])=>verifyChildBundle(kind,dir,inputs,provenance));
  const retry=verifyRetryHistory(history,provenance),base=bundles.find(b=>b.kind==='composition');verifyBundleHeader(base,'composition',inputs,provenance);
  const mutations=[
    b=>delete b.schema,b=>b.status='FAIL',b=>b.snapshot.productSha256='0'.repeat(64),b=>b.provenance.testedCommit='0'.repeat(40),
    b=>b.provenance.run='wrong',b=>b.provenance.attempt='999',b=>b.provenance.platform='wrong',b=>delete b.files[b.required[0]],
    b=>b.required.pop(),b=>b.files[b.required[0]]='wrong',b=>b.files['../escape']='0'.repeat(64),b=>b.humanAcceptance='PASS'];
  const controlProvenance={...provenance,run:'00000000001',attempt:'1'},controlBase={...structuredClone(base),provenance:structuredClone(controlProvenance)};
  const controls=mutations.map((mutate,i)=>{const bad=structuredClone(controlBase);mutate(bad);assert.throws(()=>verifyBundleHeader(bad,'composition',inputs,controlProvenance),refusedAs('child-ux-evidence#1'));return{id:aggregateControlIds[i],rejected:true};});
  const f=base.required[0],badHash='0'.repeat(64);assert.notEqual(base.files[f],badHash);const bad=structuredClone(base);bad.files[f]=badHash;
  verifyBundleHeader(bad,'composition',inputs,provenance);assert.throws(()=>verifyBundleFileHashes(bad,dirs.composition),error=>error?.code==='ERR_ASSERTION'&&error.message.startsWith('actual artifact '+f+'\n'),'valid-format hash of actual required evidence cannot be forged');
  controls.push({id:aggregateControlIds.at(-1),rejected:true});
  return {schema:'akari-child-ux-aggregate-v1',status:'MACHINE_PASS',snapshot:inputs,provenance,bundles:bundles.map(b=>({kind:b.kind,required:b.required,files:Object.keys(b.files).length})),
    tasks:24,machineRoutes:48,controls,controlClassification:'SYNTHETIC_VALIDATION_ONLY',retry,humanAcceptance:'UNVERIFIED',realIME:'UNVERIFIED',scratchComparison:'UNVERIFIED',realChild:'UNVERIFIED'};
}
// CI shards of a sharded acceptance kind: each seals its own steps; the aggregate verifies every
// shard, merges them into the kind directory and seals that as the ordinary kind bundle.
const shardFiles=dir=>evidenceFiles(dir).filter(f=>f!=='child-ux-shard.json');
function verifyShardHeader(b,kind,shard,inputs,provenance){
  assert.equal(b.schema,'akari-child-ux-shard-v1');assert.equal(b.kind,kind);assert.equal(b.shard,shard);assert.equal(b.status,'PASS');assert.deepEqual(b.snapshot,inputs);verifyProvenance(b.provenance,provenance);
  for(const [f,h]of Object.entries(b.files)){assert.ok(!path.isAbsolute(f)&&!f.split(/[\/]/).includes('..'));assert.match(h,/^[a-f0-9]{64}$/);}
  assert.equal(b.humanAcceptance,'UNVERIFIED');assert.equal(b.realIME,'UNVERIFIED');
}
function verifyShardSteps(kind,shard,dir,inputs){
  const receipt=read(dir,'execution-shard.json');verifyAcceptanceShardReceipt(receipt,kind,shard,inputs,acceptanceIds(kind));
  for(const row of receipt.steps)assert.ok(fs.statSync(path.join(dir,row.log)).isFile(),'log '+row.log);
}
export function sealChildShard(kind,shard,dir,inputs,provenance){
  assert.ok(!fs.existsSync(path.join(dir,'child-ux-shard.json')),'fresh shard bundle required');verifyShardSteps(kind,shard,dir,inputs);
  fs.writeFileSync(path.join(dir,'input-inventory.json'),JSON.stringify(inputInventory(),null,2)+'\n');
  const files=Object.fromEntries(shardFiles(dir).map(f=>[f,sha(fs.readFileSync(path.join(dir,f)))]));
  const b={schema:'akari-child-ux-shard-v1',kind,shard,status:'PASS',snapshot:inputs,provenance,files,humanAcceptance:'UNVERIFIED',realIME:'UNVERIFIED'};
  verifyShardHeader(b,kind,shard,inputs,provenance);fs.writeFileSync(path.join(dir,'child-ux-shard.json'),JSON.stringify(b,null,2)+'\n');return b;
}
export function verifyChildShard(kind,shard,dir,inputs,provenance){
  const b=read(dir,'child-ux-shard.json');verifyShardHeader(b,kind,shard,inputs,provenance);
  assert.deepEqual(Object.keys(b.files),shardFiles(dir),'shard file set');verifyBundleFileHashes(b,dir);
  assert.deepEqual(read(dir,'input-inventory.json'),inputInventory());verifyShardSteps(kind,shard,dir,inputs);return b;
}
// shards: {kind: {shard: directory}}. Returns {kind: merged directory} after sealing each merged kind.
export function mergeChildShards(shards,inputs,provenance,outFor){
  const merged={};
  for(const [kind,dirs] of Object.entries(shards)){
    assert.ok(Object.hasOwn(acceptanceShards,kind),'unsharded kind delivered as shards: '+kind);
    for(const [shard,dir] of Object.entries(dirs))verifyChildShard(kind,shard,dir,inputs,provenance);
    const out=outFor(kind);mergeAcceptanceShards(kind,dirs,out,inputs,acceptanceCommands[kind],acceptanceIds(kind));
    sealChildBundle(kind,out,inputs,provenance);merged[kind]=out;
  }
  for(const kind of Object.keys(acceptanceShards))assert.ok(merged[kind],'missing shards of '+kind);
  return merged;
}
