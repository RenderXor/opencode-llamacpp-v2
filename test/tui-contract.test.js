import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root=dirname(dirname(fileURLToPath(import.meta.url)));

test('TUI registration contract shows toasts from the RPC event', async () => {
  const source=await readFile(join(root,'tui.js'),'utf8');
  const altered=source
    .replace("from '@opencode/plugin/tui'", "from './test/mock-tui.js'")
    .replace("from './rpc.js'", "from './test/mock-rpc.js'");
  assert.match(altered,/mock-tui\.js/,'source must import the TUI mock');
  assert.match(altered,/mock-rpc\.js/,'source must import the RPC mock');
  const tmp=join(root,`__mock_tui_${process.pid}.mjs`);
  await writeFile(tmp,altered);
  try {
    const mod=await import(pathToFileURL(tmp).href);
    const plugin=mod.default;
    assert.equal(plugin.id,'local.llamacpp-router.tui');

    const toasts=[];
    let unsubscribeCalled=false;
    let listener;
    const context={
      client:{rpc:definition=>{
        assert.equal(definition.id,'local.llamacpp-router');
        return {events:{on:(name,cb)=>{
          assert.equal(name,'toast');
          listener=cb;
          return ()=>{unsubscribeCalled=true;};
        }}};
      }},
      ui:{toast:{show:options=>toasts.push(options)}},
    };

    const cleanup=await plugin.setup(context);
    listener({data:{title:'llama.cpp',message:'Catálogo actualizado: 2 modelos',variant:'success',duration:4000}});
    assert.deepEqual(toasts[0],{
      title:'llama.cpp',
      message:'Catálogo actualizado: 2 modelos',
      variant:'success',
      duration:4000,
    });

    listener({data:{message:'Sin metadatos opcionales'}});
    assert.equal(toasts[1].title,'llama.cpp');
    assert.equal(toasts[1].variant,'info');
    assert.equal('duration' in toasts[1],false);

    cleanup();
    assert.equal(unsubscribeCalled,true);
  } finally {
    await unlink(tmp).catch(()=>{});
  }
});
