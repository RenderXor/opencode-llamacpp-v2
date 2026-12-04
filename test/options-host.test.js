import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root=dirname(dirname(fileURLToPath(import.meta.url)));

test('las opciones funcionan sin ctx.storage', async () => {
  const source=await readFile(join(root,'index.js'),'utf8');
  const altered=source.replace("from '@opencode/plugin'", "from './test/mock-opencode.js'")
    .replace("from './rpc.js'", "from './test/mock-rpc.js'");
  const tmp=join(root,`__mock_options_${process.pid}.mjs`);
  await writeFile(tmp,altered);
  let cleanup=null;
  try {
    const mod=await import(pathToFileURL(tmp).href);
    let handlers={};
    const ctx={
      options:{maxOutputTokens:1000},
      integration:{
        transform:async cb=>{cb({update:()=>{},method:{update:()=>{}}});return {dispose:async()=>{}};},
        reload:async()=>{},
        connection:{active:async()=>undefined,resolve:async()=>undefined,status:async()=>{}},
      },
      provider:{
        transform:async()=>({dispose:async()=>{}}),
        reload:async()=>{},
      },
      rpc:{
        register:async (definition,rpcHandlers)=>{
          handlers=rpcHandlers;
          return {events:{emit:async()=>{}},dispose:async()=>{}};
        },
      },
      command:{transform:async cb=>{cb({add:()=>{}});return {dispose:async()=>{}};}},
      event:{subscribe:()=>(async function*(){})()},
    };
    cleanup=await mod.default.setup(ctx);
    const initial=await handlers.getOptions({});
    assert.equal(initial.effective.maxOutputTokens,1000);
    assert.deepEqual(initial.overrides,{});

    const updated=await handlers.updateOptions({
      options:{...initial.effective,maxOutputTokens:2048},
    });
    assert.equal(updated.effective.maxOutputTokens,2048);
    assert.deepEqual(updated.overrides,{maxOutputTokens:2048});

    const reset=await handlers.resetOptions({});
    assert.equal(reset.effective.maxOutputTokens,1000);
    assert.deepEqual(reset.overrides,{});

    const saved=await handlers.applyOptions({operation:'patch',path:'maxOutputTokens',value:2048});
    assert.equal(saved.application,'pending','sin conexión no hay un catálogo al que aplicar el cambio');
    assert.equal(saved.snapshot.effective.maxOutputTokens,2048);
  } finally {
    if(cleanup) await cleanup();
    await unlink(tmp).catch(()=>{});
  }
});
