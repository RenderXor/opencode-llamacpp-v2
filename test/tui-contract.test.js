import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root=dirname(dirname(fileURLToPath(import.meta.url)));

// Aplana un nodo de texto (con hijos inline anidados) a su cadena visible.
const flatten=node=>{
  if(typeof node==='string') return node;
  const children=node?.props?.children;
  if(Array.isArray(children)) return children.map(flatten).join('');
  return typeof children==='string'?children:'';
};

test('TUI registration contract shows toasts and progress and resubscribes after reconnect', async () => {
  const source=await readFile(join(root,'tui.js'),'utf8');
  const altered=source
    .replace("from '@opencode/plugin/tui'", "from './test/mock-tui.js'")
    .replace("from './rpc.js'", "from './test/mock-rpc.js'")
    .replace("from '@opentui/solid/jsx-runtime'", "from './test/mock-opentui-jsx.js'");
  assert.match(altered,/mock-tui\.js/,'source must import the TUI mock');
  assert.match(altered,/mock-rpc\.js/,'source must import the RPC mock');
  assert.match(altered,/mock-opentui-jsx\.js/,'source must import the JSX mock');
  const tmp=join(root,`__mock_tui_${process.pid}.mjs`);
  await writeFile(tmp,altered);
  let cleanup=null;
  let cleaned=false;
  try {
    const mod=await import(pathToFileURL(tmp).href);
    const plugin=mod.default;
    assert.equal(plugin.id,'opencode-llamacpp-v2.tui');

    const toasts=[];
    const listeners=new Map();
    const slots=[];
    const layers=[];
    let getOptionsCalls=0;
    const changes=[];
    const snapshot={
      config:{maxOutputTokens:32000,fallbackContext:0,refreshIntervalSeconds:0,reasoning:{enabled:true,cache:true,levels:[],models:{},budgets:{}}},
      overrides:{},
      effective:{maxOutputTokens:32000,fallbackContext:0,refreshIntervalSeconds:0,reasoning:{enabled:true,cache:true,levels:[],models:{},budgets:{}}},
      defaults:{maxOutputTokens:32000,fallbackContext:0,refreshIntervalSeconds:0,reasoning:{enabled:true,cache:true,levels:[],models:{},budgets:{}}},
    };
    const state={model:'',status:'idle',value:null,current:'',stages:[]};
    let rpcCalls=0;
    let serverUnsubscribed=false;
    let connectedHandler;
    const context={
      options: { language: 'es' },
      client:{rpc:definition=>{
        assert.equal(definition.id,'opencode-llamacpp-v2');
        rpcCalls++;
        return {events:{on:(name,cb)=>{
          if(!listeners.has(name)) listeners.set(name,[]);
          listeners.get(name).push(cb);
          return ()=>{
            const list=listeners.get(name);
            const index=list.indexOf(cb);
            if(index!==-1) list.splice(index,1);
          };
        }},
        getOptions:async()=>{getOptionsCalls++;return snapshot;},
         applyOptions:async input=>{changes.push(input);return {snapshot,application:'applied'};}};
      }},
      data:{on:(name,cb)=>{
        assert.equal(name,'server.connected');
        connectedHandler=cb;
        return ()=>{serverUnsubscribed=true;};
      }},
      storage:{memory:(key,{initial})=>{
        Object.assign(state,initial);
        return [state,mutation=>mutation(state)];
      }},
      theme:{text:{base:'white'}},
      keymap:{layer:factory=>{layers.push(factory());}},
      ui:{
        toast:{show:options=>toasts.push(options)},
        dialog:{select:async()=>undefined,prompt:async()=>undefined,alert:async()=>{}},
        slot:claim=>{
          slots.push(claim);
          return ()=>{
            const index=slots.indexOf(claim);
            if(index!==-1) slots.splice(index,1);
          };
        },
      },
    };

    cleanup=await plugin.setup(context);
    assert.equal(rpcCalls,1);
    assert.equal(listeners.get('toast').length,1);
    assert.equal(listeners.get('progress').length,1);
    assert.equal(slots.length,1);
    assert.equal(slots[0].append,'prompt.footer.status');
    assert.equal(slots[0].render(),null,'sin actividad no se pinta nada');

    listeners.get('toast')[0]({data:{title:'llama.cpp',message:'Catálogo actualizado: 2 modelos',variant:'success',duration:4000}});
    assert.deepEqual(toasts[0],{
      title:'llama.cpp',
      message:'Catálogo actualizado: 2 modelos',
      variant:'success',
      duration:4000,
    });

    listeners.get('toast')[0]({data:{message:'Sin metadatos opcionales'}});
    assert.equal(toasts[1].title,'llama.cpp');
    assert.equal(toasts[1].variant,'info');
    assert.equal('duration' in toasts[1],false);

    listeners.get('toast')[0]({data:{message:'Catalog updated: 2 models', key:'catalogUpdated', values:{ count:2 }}});
    assert.equal(toasts.at(-1).message, 'Catálogo actualizado: 2 modelos');

    listeners.get('progress')[0]({data:{
      model:'qwen3.5-4b-mtp',
      status:'loading',
      value:0.25,
      current:'text_model',
      stages:['text_model','mmproj_model'],
    }});
    const loading=slots[0].render();
    assert.equal(loading.type,'text');
    assert.equal(loading.props.fg,'white');
    const loadingText=flatten(loading);
    assert.match(loadingText,/qwen3\.5-4b-mtp/);
    assert.doesNotMatch(loadingText,/text_model/);
    assert.match(loadingText,/25%/);
    assert.match(loadingText,/▬/);
    assert.doesNotMatch(loadingText,/█|░/);
    const spans=loading.props.children.filter(node=>typeof node==='object'&&node.type==='span');
    assert.equal(spans.length,2,'la barra lleva relleno verde y resto tenue');
    assert.equal(spans[0].props.style?.fg,'#179a20');
    assert.equal(flatten(spans[0]),'▬▬▬');
    assert.equal(spans[1].props.style?.fg,'white');
    assert.equal(flatten(spans[1]),'▬'.repeat(9));

    listeners.get('progress')[0]({data:{
      model:'qwen3.5-4b-mtp',status:'loading',value:0.75,current:'mmproj_model',
    }});
    const advanced=slots[0].render();
    assert.match(flatten(advanced),/mmproj_model.*75%/);
    assert.equal(flatten(advanced.props.children.find(node=>node.props?.style?.fg==='#179a20')),'▬'.repeat(9));

    listeners.get('progress')[0]({data:{model:'qwen3.5-4b-mtp',status:'loaded',value:1}});
    const loaded=slots[0].render();
    assert.match(flatten(loaded),/100%/);

    const progress = data => listeners.get('progress')[0]({ data });
    progress({model:'active',status:'downloading',phase:'download',value:0.5});
    progress({model:'other',status:'downloaded',phase:'download',value:1});
    assert.match(flatten(slots[0].render()),/active.*50%/);
    progress({model:'active',status:'downloaded',phase:'download',value:1});
    assert.match(flatten(slots[0].render()),/active.*100%/);
    progress({model:'active',status:'downloading',phase:'download',value:0.5});
    progress({model:'active',status:'failed',phase:'download'});
    assert.match(flatten(slots[0].render()),/error al descargar/);
    progress({model:'active',status:'downloading',phase:'download',value:0.5});
    progress({model:'active',status:'incomplete',phase:'download'});
    assert.equal(slots[0].render(),null);
    progress({model:'active',status:'failed',phase:'load'});
    assert.match(flatten(slots[0].render()),/error al cargar/);

    connectedHandler();
    assert.equal(rpcCalls,2);
    assert.equal(listeners.get('toast').length,1);
    assert.equal(listeners.get('progress').length,1);

    listeners.get('toast')[0]({data:{message:'Tras reconectar',variant:'warning'}});
    assert.equal(toasts.at(-1).message,'Tras reconectar');
    assert.equal(toasts.at(-1).variant,'warning');
    listeners.get('language')[0]({ data: { value: 'en' } });
    listeners.get('toast')[0]({ data: { message: 'Fallback', key: 'noConnection' } });
    assert.match(toasts.at(-1).message, /^No active connection/);
    listeners.get('language')[0]({ data: { value: 'es' } });

    assert.equal(layers.length,1);
    const command=layers[0].commands[0];
    assert.equal(command.id,'llamacpp.options');
    assert.equal(command.palette,true);
    assert.equal(command.group,'llama.cpp');
    assert.deepEqual(command.slash,{name:'llamacpp-options'});
    context.data.location = {
      default: () => ({ directory: root }),
      model: {
        sync: async () => {},
        list: () => [
          { id: 'test', providerID: 'llama.cpp', variants: [
            { id: 'low', body: { reasoning_budget_tokens: 512 } }, { id: 'medium' },
            { id: 'none', body: { chat_template_kwargs: { enable_thinking: false } } },
          ] },
          { id: 'external', providerID: 'other', variants: [{ id: 'other-private-level' }] },
        ],
      },
    };
    const choices=['advanced','reasoning.budgets','low',undefined];
    context.ui.dialog.select=async dialog=>{
       if(dialog.title==='Límites de tokens de razonamiento') {
         assert.deepEqual(dialog.options.map(option=>option.value),['low','medium','none']);
         assert.equal(dialog.options[0].description, '512 tokens · por defecto · 1 modelo');
         assert.equal(dialog.options[2].disabled,true);
      }
      return choices.shift();
    };
    context.ui.dialog.alert=async()=>{choices.length=0;};
    context.ui.dialog.prompt=async dialog=>{
      assert.equal(dialog.value,'512');
      return '1024';
    };
    await command.run();
    assert.equal(getOptionsCalls,3);
    assert.deepEqual(changes,[{operation:'patch',path:'reasoning.budgets',key:'low',value:1024}]);

    cleanup();
    cleaned=true;
    assert.equal(serverUnsubscribed,true);
    assert.equal(listeners.get('toast').length,0);
    assert.equal(listeners.get('progress').length,0);
    assert.equal(listeners.get('language').length,0);
    assert.equal(slots.length,0);
  } finally {
    if(!cleaned && cleanup){ try { cleanup(); } catch { /* best effort */ } }
    await unlink(tmp).catch(()=>{});
  }
});

test('el comando sobrevive si el host no tiene toast y el RPC falla', async () => {
  const source=await readFile(join(root,'tui.js'),'utf8');
  const altered=source
    .replace("from '@opencode/plugin/tui'", "from './test/mock-tui.js'")
    .replace("from './rpc.js'", "from './test/mock-rpc.js'")
    .replace("from '@opentui/solid/jsx-runtime'", "from './test/mock-opentui-jsx.js'");
  const tmp=join(root,`__mock_tui_guard_${process.pid}.mjs`);
  await writeFile(tmp,altered);
  let cleanup=null;
  try {
    const mod=await import(pathToFileURL(tmp).href);
    const layers=[];
    const context={
      client:{rpc:()=>{throw new Error('sin servidor')}},
      data:{on:()=>()=>{}},
      storage:{memory:(key,{initial})=>{
        const state={...initial};
        return [state,mutation=>mutation(state)];
      }},
      theme:{text:{base:'white'}},
      keymap:{layer:factory=>{layers.push(factory());}},
      ui:{
        dialog:{select:async()=>undefined,prompt:async()=>undefined,alert:async()=>{}},
        slot:()=>()=>{},
      },
    };
    cleanup=await mod.default.setup(context);
    await assert.doesNotReject(layers[0].commands[0].run());
  } finally {
    if(cleanup) await cleanup();
    await unlink(tmp).catch(()=>{});
  }
});
