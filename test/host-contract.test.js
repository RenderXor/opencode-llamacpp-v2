import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root=dirname(dirname(fileURLToPath(import.meta.url)));

test('OpenCode V2 registration contract with a fake host (not a real OpenCode E2E test)', async () => {
  const source=await readFile(join(root,'index.js'),'utf8');
  const altered=source.replace("from '@opencode/plugin'", "from './test/mock-opencode.js'")
    .replace("from './rpc.js'", "from './test/mock-rpc.js'");
  assert.notEqual(source,altered,'source must import plugin');
  assert.match(altered,/mock-opencode\.js/,'source must import the plugin mock');
  assert.match(altered,/mock-rpc\.js/,'source must import the RPC mock');
  const tmp=join(root,`__mock_index_${process.pid}.mjs`);
  const originalFetch=globalThis.fetch;
  let cleanup=null;
  let cleaned=false;
  await writeFile(tmp,altered);
  try {
    const mod=await import(pathToFileURL(tmp).href);
    const plugin=mod.default;
    assert.equal(plugin.id,'opencode-llamacpp-v2');
    const integration={refs:new Map(),methods:[],transforms:[]};
    const provider={last:null,cb:null,reloads:0};
    const rpcEvents=[];
    let rpcDisposed=false;
    const commands=[];
    const eventQueue=[];
    let wakeEvent;
    const pushEvent=event=>{eventQueue.push(event);wakeEvent?.();};
    const storage={data:new Map(),sets:0};
    storage.get=async key=>storage.data.get(key);
    storage.set=async (key,value)=>{storage.sets++;storage.data.set(key,value);};
    let propsCalls=0;
    let serverPropsCalls=0;
    let reloadCalls=0;
    let sseCalls=0;
    let slotsCalls=0;
    const slotsState={decoded:0,processed:620,total:1000};
    const connection={type:'credential',id:'cred-test'};
    const credential={type:'key',key:'fake-test-secret',metadata:{baseURL:'http://127.0.0.1:8080/v1'}};
    const payload={data:[{
      id:'inkling-2-mini',status:{value:'unloaded',args:['llama-server','--ctx-size','131072','--fit','off','--port','0'],preset:'[inkling-2-mini]\nmodel = inkling.gguf\nctx-size = 131072\n'},
      architecture:{input_modalities:['text'],output_modalities:['text']},context_length:1048576,
    },{
      id:'zzz-fallback',status:{value:'unloaded',args:['llama-server']},
      architecture:{input_modalities:['text'],output_modalities:['text']},
    }]};
    globalThis.fetch=async (url,req)=>{
      if(url==='http://127.0.0.1:8080/props'){
        serverPropsCalls++;
        assert.equal(req.headers.Authorization,`Bearer ${credential.key}`);
        return {ok:true,json:async()=>({
          role:'router',
          models_autoload:true,
          max_instances:4,
          build_info:'b12631',
        })};
      }
      if(url.endsWith('/props?model=inkling-2-mini&autoload=false')){
        propsCalls++;
        assert.equal(req.headers.Authorization,`Bearer ${credential.key}`);
        return {ok:true,json:async()=>({
          build_info:'b12631',
          chat_template_caps:{
            supports_reasoning_effort:true,
            reasoning_effort_levels:['none','low','high'],
            reasoning_effort_rejected:[],
            supports_tools:false,
            supports_tool_calls:false,
          },
        })};
      }
      if(url==='http://127.0.0.1:8080/models/sse'){
        sseCalls++;
        assert.equal(req.headers.Authorization,`Bearer ${credential.key}`);
        return {ok:true,body:new ReadableStream({
          start(controller){
            controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify({
              model:'inkling-2-mini',
              event:'status_change',
              data:{
                status:'loading',
                progress:{stages:['text_model','mmproj_model'],current:'text_model',value:0.5},
              },
            })+'\n\n'));
            controller.close();
          },
        })};
      }
      if(url==='http://127.0.0.1:8080/slots?model=inkling-2-mini'){
        slotsCalls++;
        assert.equal(req.headers.Authorization,`Bearer ${credential.key}`);
        return {ok:true,json:async()=>({
          id:0,
          is_processing:true,
          id_task:7,
          n_prompt_tokens:slotsState.total,
          n_prompt_tokens_processed:slotsState.decoded>0?slotsState.total:slotsState.processed,
          n_prompt_tokens_cache:0,
          next_token:[{n_decoded:slotsState.decoded,n_remain:100}],
        })};
      }
      assert.ok(url.startsWith('http://127.0.0.1:8080/models'),url);
      if(url.includes('reload=1')) reloadCalls++;
      assert.equal(req.headers.Authorization,`Bearer ${credential.key}`);
      // The real router reports the request time here; it must not affect the catalog.
      payload.data[0].created=Math.floor(Date.now()/1000);
      return {ok:true,json:async()=>payload};
    };
    const ctx={
      options:{maxOutputTokens:65536,fallbackContext:65536},
      storage,
      integration:{
        transform:async cb=>{
          cb({
            get:id=>integration.refs.get(id),
            update:(id,action)=>{
              const ref=integration.refs.get(id)??{id,name:id};action(ref);integration.refs.set(id,ref);
            },
            method:{update:item=>integration.methods.push(item)},
          });
          return {dispose:async()=>{}};
        },
        reload:async()=>{},
        connection:{active:async()=>connection,resolve:async()=>credential,status:async()=>{}},
      },
      provider:{
        transform:async cb=>{provider.cb=cb;return {dispose:async()=>{}};},
        reload:async()=>{
          provider.reloads++;
          let def=null;
          provider.cb({add:x=>{def=x;}});
          provider.last=def;
        },
      },
      rpc:{
        register:async (definition,handlers)=>{
          assert.equal(definition.id,'opencode-llamacpp-v2');
          assert.deepEqual(handlers,{});
          return {
            events:{emit:async(name,data)=>{rpcEvents.push({name,data});}},
            dispose:async()=>{rpcDisposed=true;},
          };
        },
      },
      command:{transform:async cb=>{
        cb({add:item=>commands.push(item)});return {dispose:async()=>{}};
      }},
      event:{subscribe:({signal})=>(async function*(){
        while(!signal.aborted){
          if(!eventQueue.length){
            await new Promise(resolve=>{
              if(signal.aborted) return resolve();
              wakeEvent=resolve;
              signal.addEventListener('abort',resolve,{once:true});
            });
            wakeEvent=undefined;
          }
          while(eventQueue.length) yield eventQueue.shift();
        }
      })()},
    };
    cleanup=await plugin.setup(ctx);
    assert.equal(integration.refs.get('llama.cpp').name,'llama.cpp');
    assert.equal(integration.methods[0].method.type,'key');
    assert.equal(integration.methods[0].method.form[0].key,'baseURL');
    assert.equal(provider.last.info.id,'llama.cpp');
    assert.equal(provider.last.info.settings.baseURL,'http://127.0.0.1:8080/v1');
    assert.equal(provider.last.info.settings.apiKey,'fake-test-secret');
    assert.equal(provider.last.info.integrationID,'llama.cpp');
    assert.equal(provider.last.sourceConnection.id,'cred-test');
    assert.equal(provider.last.models.length,2);
    assert.equal(provider.last.models[0].providerID,'llama.cpp');
    assert.equal(provider.last.models[0].limit.context,131072);
    assert.equal(provider.last.models[0].limit.output,65536);
    assert.equal(provider.last.models[0].capabilities.tools,true);
    assert.equal(provider.last.models[0].time.released,0);
    assert.deepEqual(provider.last.models[0].variants,[]);
    assert.equal(propsCalls,0,'un modelo no residente no se consulta con /props');
    assert.equal(serverPropsCalls,1,'el rol del router se comprueba una vez por conexión');
    assert.equal(reloadCalls,0,'el arranque no fuerza una recarga de fuentes');
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(sseCalls,1,'se abre /models/sse una vez');
    const progressEvents=()=>rpcEvents.filter(event=>event.name==='progress');
    const toastEvents=()=>rpcEvents.filter(event=>event.name==='toast');
    const loadEvents=()=>progressEvents().filter(event=>event.data.phase==='load');
    const prefillEvents=()=>progressEvents().filter(event=>event.data.phase==='prefill');
    assert.equal(loadEvents().length,1);
    assert.deepEqual(loadEvents()[0].data,{
      model:'inkling-2-mini',
      event:'status_change',
      status:'loading',
      phase:'load',
      value:0.25,
      stageValue:0.5,
      current:'text_model',
      stages:['text_model','mmproj_model'],
    });
    assert.equal(provider.last.models[1].limit.context,65536);
    assert.equal(provider.last.models[1].capabilities.tools,true);

    // Selecting a model still does not load it; the first token does.
    pushEvent({type:'session.model.selected',data:{sessionID:'s1',model:{providerID:'llama.cpp',id:'inkling-2-mini'}}});
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(propsCalls,0,'seleccionar un modelo no lo carga');

    payload.data[0].status.value='loaded';
    // The step starts the /slots poller; the first sample is shown as prefill.
    const prefillBefore=prefillEvents().length;
    slotsCalls=0;
    pushEvent({type:'session.step.started',data:{sessionID:'s1',model:{providerID:'llama.cpp',id:'inkling-2-mini'}}});
    await new Promise(resolve=>setTimeout(resolve,40));
    assert.equal(slotsCalls,1,'el prefill consulta /slots una vez');
    assert.equal(prefillEvents().length,prefillBefore+1);
    assert.equal(prefillEvents()[prefillBefore].data.value,0.62);

    // `session.step.first-token` opens the provider stream before the real first
    // token, so it must not stop the poller.
    pushEvent({type:'session.step.first-token',data:{sessionID:'s1'}});
    await new Promise(resolve=>setTimeout(resolve,1100));
    assert.ok(slotsCalls>=2,'el primer token no detiene el sondeo');
    assert.equal(prefillEvents().length,prefillBefore+2,'sigue emitiendo el prefill');
    assert.equal(prefillEvents()[prefillBefore+1].data.value,0.62);
    assert.equal(propsCalls,1,'el primer token descubre un modelo ya cargado');
    assert.deepEqual(provider.last.models[0].variants,[
      {id:'none',settings:{reasoningEffort:'none'}},
      {id:'low',settings:{reasoningEffort:'low'}},
      {id:'high',settings:{reasoningEffort:'high'}},
    ]);
    assert.equal(provider.last.models[0].capabilities.tools,false,'la plantilla no admite herramientas');
    const cache=storage.data.get('reasoning-cache-v1');
    assert.equal(cache.version,1);
    assert.deepEqual(cache.entries['http://127.0.0.1:8080/v1|inkling-2-mini'].levels,['none','low','high']);
    assert.equal(cache.entries['http://127.0.0.1:8080/v1|inkling-2-mini'].tools,false);

    // A second first-token in the same process must not repeat /props.
    pushEvent({type:'session.step.first-token',data:{sessionID:'s1'}});
    await new Promise(resolve=>setTimeout(resolve,20));
    assert.equal(propsCalls,1,'las capacidades ya capturadas no se repiten');

    // When the slot starts generating the poller emits 100% and stops.
    slotsState.decoded=1;
    await new Promise(resolve=>setTimeout(resolve,1100));
    const last=prefillEvents().at(-1);
    assert.equal(last.data.value,1,'el prefill termina al empezar la generación');
    const callsAtEnd=slotsCalls;
    await new Promise(resolve=>setTimeout(resolve,1200));
    assert.equal(slotsCalls,callsAtEnd,'el sondeo se detiene tras la generación');

    // Cancelling or failing the step hides the bar instead of faking 100%.
    slotsState.decoded=0;
    slotsState.processed=620;
    pushEvent({type:'session.step.started',data:{sessionID:'s1'}});
    await new Promise(resolve=>setTimeout(resolve,60));
    pushEvent({type:'session.step.ended',data:{sessionID:'s1'}});
    await new Promise(resolve=>setTimeout(resolve,40));
    const cancelled=prefillEvents().at(-1);
    assert.equal(cancelled.data.status,'idle','al cancelar no se muestra un 100% falso');
    assert.equal(cancelled.data.value,undefined);

    assert.equal(commands[0].name,'llamacpp-refresh');
    const reloadsAfterSetup=provider.reloads;
    await commands[0].execute();
    assert.equal(provider.reloads,reloadsAfterSetup,'unchanged catalog must not reload');
    assert.equal(propsCalls,2,'loaded models are re-checked on refresh');
    assert.equal(serverPropsCalls,1,'las props del router se reutilizan durante la sesión');
    assert.equal(reloadCalls,1,'el comando manual recarga las fuentes del router');
    assert.equal(storage.sets,1,'unchanged capabilities must not rewrite the cache');
    assert.equal(toastEvents().length,1);
    assert.equal(toastEvents()[0].data.variant,'success');
    assert.match(toastEvents()[0].data.message,/2 modelos/);

    // Same connection and catalog, but a rotated key must update the provider.
    credential.key='rotated-secret';
    await commands[0].execute();
    assert.equal(provider.reloads,reloadsAfterSetup+1);
    assert.equal(provider.last.info.settings.apiKey,'rotated-secret');
    assert.equal(reloadCalls,2);
    assert.equal(toastEvents().length,2);
    assert.equal(toastEvents()[1].data.variant,'success');

    globalThis.fetch=async()=>({ok:false,status:500,json:async()=>({})});
    await commands[0].execute();
    assert.equal(toastEvents().length,3);
    assert.equal(toastEvents()[2].data.variant,'error');
    assert.match(toastEvents()[2].data.message,/HTTP 500/);

    await cleanup();
    cleaned=true;
    assert.equal(rpcDisposed,true);
  } finally {
    if(!cleaned && cleanup){ try { await cleanup(); } catch { /* best effort */ } }
    globalThis.fetch=originalFetch;
    await unlink(tmp).catch(()=>{});
  }
});
