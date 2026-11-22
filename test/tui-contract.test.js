import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root=dirname(dirname(fileURLToPath(import.meta.url)));

test('TUI registration contract shows toasts and resubscribes after reconnect', async () => {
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
    assert.equal(plugin.id,'opencode-llamacpp-v2.tui');

    const toasts=[];
    const listeners=[];
    let rpcCalls=0;
    let serverUnsubscribed=false;
    let connectedHandler;
    const context={
      client:{rpc:definition=>{
        assert.equal(definition.id,'opencode-llamacpp-v2');
        rpcCalls++;
        return {events:{on:(name,cb)=>{
          assert.equal(name,'toast');
          listeners.push(cb);
          return ()=>{
            const index=listeners.indexOf(cb);
            if(index!==-1) listeners.splice(index,1);
          };
        }}};
      }},
      data:{on:(name,cb)=>{
        assert.equal(name,'server.connected');
        connectedHandler=cb;
        return ()=>{serverUnsubscribed=true;};
      }},
      ui:{toast:{show:options=>toasts.push(options)}},
    };

    const cleanup=await plugin.setup(context);
    assert.equal(rpcCalls,1);
    assert.equal(listeners.length,1);

    listeners[0]({data:{title:'llama.cpp',message:'Catálogo actualizado: 2 modelos',variant:'success',duration:4000}});
    assert.deepEqual(toasts[0],{
      title:'llama.cpp',
      message:'Catálogo actualizado: 2 modelos',
      variant:'success',
      duration:4000,
    });

    listeners[0]({data:{message:'Sin metadatos opcionales'}});
    assert.equal(toasts[1].title,'llama.cpp');
    assert.equal(toasts[1].variant,'info');
    assert.equal('duration' in toasts[1],false);

    connectedHandler();
    assert.equal(rpcCalls,2);
    assert.equal(listeners.length,1);

    listeners[0]({data:{message:'Tras reconectar',variant:'warning'}});
    assert.equal(toasts[2].message,'Tras reconectar');
    assert.equal(toasts[2].variant,'warning');

    cleanup();
    assert.equal(serverUnsubscribed,true);
    assert.equal(listeners.length,0);
  } finally {
    await unlink(tmp).catch(()=>{});
  }
});
