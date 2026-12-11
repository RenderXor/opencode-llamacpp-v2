import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { optionsKey } from '../lib/options.js';
import { presetFingerprint } from '../lib/reasoning.js';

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
    storage.remove=async key=>storage.data.delete(key);
    let handlers={};
    let propsCalls=0;
    let serverPropsCalls=0;
    let reloadCalls=0;
    let sseCalls=0;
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
        register:async (definition,rpcHandlers)=>{
          assert.equal(definition.id,'opencode-llamacpp-v2');
          handlers=rpcHandlers;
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
    pushEvent({type:'session.step.started',data:{sessionID:'s1',model:{providerID:'llama.cpp',id:'inkling-2-mini'}}});
    pushEvent({type:'session.step.first-token',data:{sessionID:'s1'}});
    await new Promise(resolve=>setTimeout(resolve,50));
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

    assert.equal(commands[0].name,'llamacpp-refresh');
    const reloadsAfterSetup=provider.reloads;
    await commands[0].execute();
    assert.equal(provider.reloads,reloadsAfterSetup,'unchanged catalog must not reload');
    assert.equal(propsCalls,2,'loaded models are re-checked on refresh');
    assert.ok(serverPropsCalls > 1,'se vuelve a detectar el servidor en cada refresco');
    assert.equal(reloadCalls,1,'el comando manual recarga las fuentes del router');
    assert.equal(storage.sets,1,'unchanged capabilities must not rewrite the cache');
    assert.equal(toastEvents().length,1);
    assert.equal(toastEvents()[0].data.variant,'success');
    assert.equal(toastEvents()[0].data.message, 'Catalog updated: 2 models');

    // Same connection and catalog, but a rotated key must update the provider.
    credential.key='rotated-secret';
    await commands[0].execute();
    assert.equal(provider.reloads,reloadsAfterSetup+1);
    assert.equal(provider.last.info.settings.apiKey,'rotated-secret');
    assert.equal(reloadCalls,2);
    assert.equal(toastEvents().length,2);
    assert.equal(toastEvents()[1].data.variant,'success');

    // Options over RPC: read, update, reset and last-write-wins.
    assert.deepEqual(Object.keys(handlers).sort(),['applyOptions','getOptions','getSamplingRecommendations','resetOptions','updateOptions']);
    const key=optionsKey(undefined);
    const initial=await handlers.getOptions({});
    assert.equal(initial.effective.maxOutputTokens,65536);
    assert.deepEqual(initial.overrides,{});
    assert.equal(initial.defaults.maxOutputTokens,32000);

    const invalidUpdate=handlers.updateOptions({});
    assert.equal(typeof invalidUpdate?.then,'function','los handlers RPC siempre devuelven una promesa');
    await invalidUpdate;

    const reloadsBeforeUpdate=provider.reloads;
    const updated=await handlers.updateOptions({
      options:{...initial.effective,maxOutputTokens:4096,reasoning:{...initial.effective.reasoning,enabled:false}},
    });
    assert.equal(updated.effective.maxOutputTokens,4096);
    assert.deepEqual(updated.overrides,{maxOutputTokens:4096,reasoning:{enabled:false}});
    assert.deepEqual(storage.data.get(key),{version:1,values:{maxOutputTokens:4096,reasoning:{enabled:false}}});
    assert.ok(provider.reloads>reloadsBeforeUpdate);
    assert.equal(provider.last.models[0].limit.output,4096);
    assert.deepEqual(provider.last.models[0].variants,[]);

    const reset=await handlers.resetOptions({});
    assert.equal(reset.effective.maxOutputTokens,65536);
    assert.equal(storage.data.has(key),false);
    assert.equal(provider.last.models[0].limit.output,65536);
    assert.ok(provider.last.models[0].variants.length>0);

    await Promise.all([
      handlers.updateOptions({options:{...reset.effective,maxOutputTokens:2048}}),
      handlers.updateOptions({options:{...reset.effective,maxOutputTokens:1024}}),
    ]);
    assert.equal((await handlers.getOptions({})).effective.maxOutputTokens,1024);
    assert.deepEqual(storage.data.get(key),{version:1,values:{maxOutputTokens:1024}});
    assert.equal(provider.last.models[0].limit.output,1024,'el catálogo final es el de la última llamada');

    const realRemove=storage.remove;
    storage.remove=async()=>{ throw new Error('disk'); };
    await assert.rejects(handlers.resetOptions({}),'un borrado fallido no puede fingir éxito');
    assert.equal((await handlers.getOptions({})).effective.maxOutputTokens,1024);
    storage.remove=realRemove;

    const realSet=storage.set;
    storage.set=async(keyName,value)=>{
      if(keyName===key) throw new Error('disk');
      return realSet(keyName,value);
    };
    await assert.rejects(handlers.updateOptions({
      options:{...(await handlers.getOptions({})).effective,maxOutputTokens:777},
    }));
    storage.set=realSet;
    assert.equal((await handlers.getOptions({})).effective.maxOutputTokens,1024,'un guardado fallido no cambia el estado');

    const finalReset=await handlers.resetOptions({});
    assert.deepEqual(finalReset.overrides,{});
    assert.equal(storage.data.has(key),false);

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

const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const routerReply = (...ids) => ({
  ok: true,
  json: async () => ({ data: ids.map(id => ({ id, status: { value: 'unloaded', args: ['-c', '4096'] } })) }),
});

async function withRouterHost(run, { sse = false, baseURL, storage = new Map(), configure } = {}) {
  const source = (await readFile(join(root, 'index.js'), 'utf8'))
    .replace("'@opencode/plugin'", "'./test/mock-opencode.js'")
    .replace("'./rpc.js'", "'./test/mock-rpc.js'")
    .replace(/from '\.\/([^']+)'/g, (_, file) => `from '${pathToFileURL(join(root, file)).href}'`);
  const { default: plugin } = await import(`data:text/javascript,${encodeURIComponent(source)}`);
  const originalFetch = globalThis.fetch;
  const host = {
    account: 'a', key: 'original', requests: [], publications: [], notices: [],
    list: async () => routerReply('a-model'), storage,
  };
  configure?.(host);
  const events = [];
  let wake;
  host.emit = async (type, data) => {
    events.push({ type, data: data ?? { integrationID: 'llama.cpp' } });
    wake?.();
    await nextTurn();
  };
  const registration = { dispose: async () => {} };
  let render;
  const ctx = {
    options: { maxOutputTokens: 2048 },
    storage: {
      get: async key => host.storage.get(key),
      set: async (key, value) => {
        if (host.failStorage) throw new Error('Disco no disponible');
        await host.beforeWrite?.(key, value);
        host.storage.set(key, value);
      },
      remove: async key => host.storage.delete(key),
    },
    integration: {
      transform: async () => registration,
      reload: async () => {},
      connection: {
        active: async () => ({ type: 'credential', id: host.account }),
        resolve: async ({ id }) => ({ type: 'key', key: host.key, metadata: { baseURL: baseURL ?? `http://${id}.invalid` } }),
        status: async ({ status }) => { host.connectionStatus = status; },
      },
    },
    provider: {
      transform: async callback => { render = callback; return registration; },
      reload: async () => {
        if (host.failPublication) {
          host.failPublication = false;
          throw new Error('Publicación no disponible');
        }
        await host.beforePublication?.();
        let provider;
        render({ add: value => { provider = value; } });
        host.publications.push(provider);
        await host.afterPublication?.();
      },
    },
    session: { hook: async (name, callback, options) => {
      if (name === 'http.request') {
        assert.deepEqual(options, { providerID: 'llama.cpp' });
        host.requestHook = callback;
      }
      return registration;
    } },
    command: { transform: async callback => {
      callback({ add: command => { host.refresh = command.execute; } });
      return registration;
    } },
    model: {
      default: async () => host.defaultModel,
      list: async () => host.models ?? [],
    },
    experimental: { generate: { text: async input => {
      host.experimental = input;
      return { text: host.experimentalReply ?? '{}' };
    } } },
    rpc: { register: async (_, handlers) => {
      host.rpc = handlers;
      return { ...registration, events: { emit: async (name, data) => host.notices.push({ name, data }) } };
    } },
    event: { subscribe: async function* ({ signal }) {
      signal.addEventListener('abort', () => wake?.(), { once: true });
      while (!signal.aborted) {
        if (!events.length) await new Promise(resolve => { wake = resolve; });
        if (!signal.aborted) yield events.shift();
      }
    } },
  };
  globalThis.fetch = async (input, request) => {
    const url = new URL(input);
    if (url.pathname === '/health') {
      if (host.probeStatus) return { ok:false, status:host.probeStatus };
      return {ok:true,json:async()=>host.kind === 'strata' ? {service:'strata',model:'shared',family:'qwen4'} : {status:'ok'}};
    }
    if (url.pathname === '/props' && !url.searchParams.has('model')) {
      if (host.probeStatus) return { ok:false, status:host.probeStatus };
      return { ok: true, json: async () => (host.propsKind ?? host.kind) === 'strata'
        ? { build_info:'Strata 0.1.77', models_autoload:true } : { role:'router' } };
    }
    if (url.pathname === '/models/sse') {
      if (!sse) return { ok: false, status: 404 };
      return { ok: true, body: new ReadableStream({
        start(controller) {
          host.progress = payload => controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(payload)}\n\n`));
          request.signal.addEventListener('abort', () => controller.close(), { once: true });
        },
      }) };
    }
    host.requests.push(url);
    return host.list(url, request);
  };
  try {
    const cleanup = await plugin.setup(ctx);
    host.close = async () => {
      if (host.closed) return;
      host.closed = true;
      await cleanup();
    };
    await run(host);
  } finally {
    await host.close?.();
    globalThis.fetch = originalFetch;
  }
}

test('cambia de router a Strata y vuelve usando la misma conexión', async () => {
  await withRouterHost(async host => {
    assert.equal(host.publications.at(-1).models[0].id,'a-model');
    host.kind = 'strata';
    await host.refresh();
    assert.equal(host.publications.at(-1).models[0].id,'shared');
    assert.equal(host.publications.at(-1).models[0].name,'shared (strata)');
    assert.equal(host.publications.at(-1).models[0].limit.context,262144);
    assert.deepEqual(host.publications.at(-1).models[0].variants.map(v=>v.id),['none','low','medium','high']);
    host.kind = 'llamacpp';
    await host.refresh();
    assert.equal(host.publications.at(-1).models[0].id,'a-model');
    assert.equal(host.publications.at(-1).models[0].name,'a-model');
  }, {configure: host => {
    host.kind = 'llamacpp';
    host.list = async url => {
      if (url.pathname === '/v1/models') return {ok:true,json:async()=>({data:[{id:'shared',status:{value:'loaded'},context_length:262144,limit:{output:262136}}]})};
      if (url.pathname === '/props') return {ok:true,json:async()=>({default_generation_settings:{n_ctx:262144},chat_template:'{% if enable_thinking %}',chat_template_caps:{supports_tools:true}})};
      return routerReply('a-model');
    };
  }});
});

test('desactivar Strata retira su catálogo sin depender del servidor y persiste entre arranques', async () => {
  const storage = new Map();
  const configure = host => {
    host.kind = 'strata';
    host.list = async url => url.pathname === '/v1/models'
      ? { ok:true, json:async () => ({ data:[{ id:'shared', context_length:8192 }] }) }
      : { ok:false, status:503 };
  };
  await withRouterHost(async host => {
    assert.equal((await host.rpc.getOptions()).effective.strataEnabled, true);
    host.probeStatus = 503;
    await host.rpc.applyOptions({ operation:'patch', path:'strataEnabled', value:false });
    assert.equal(host.publications.at(-1), undefined);
    assert.deepEqual((await host.rpc.getOptions()).samplingModels, []);
    host.kind = 'llamacpp';
    host.probeStatus = undefined;
    host.list = async () => routerReply('router-model');
    await host.refresh();
    assert.equal(host.publications.at(-1).models[0].id, 'router-model');
  }, { storage, configure });
  await withRouterHost(async host => {
    assert.equal((await host.rpc.getOptions()).effective.strataEnabled, false);
    assert.equal(host.requests.some(url => url.pathname === '/v1/models'), false);
    const restored = await host.rpc.applyOptions({ operation:'patch', path:'strataEnabled', value:true });
    assert.equal(restored.application, 'applied');
    assert.equal(host.publications.at(-1).models[0].id, 'shared');
  }, { storage, configure });
});

test('retira el catálogo antiguo si el nuevo servidor está identificado pero falla', async () => {
  await withRouterHost(async host => {
    host.kind = 'strata';
    await host.refresh();
    assert.equal(host.publications.at(-1), undefined);
    host.failCatalog = false;
    await host.refresh();
    assert.equal(host.publications.at(-1).models[0].id, 'shared');
  }, {configure: host => {
    host.kind = 'llamacpp';
    host.failCatalog = true;
    host.list = async url => {
      if (url.pathname === '/v1/models') return host.failCatalog
        ? {ok:false,status:503}
        : {ok:true,json:async()=>({data:[{id:'shared',context_length:8192}]})};
      return routerReply('a-model');
    };
  }});
});

test('no confunde un catálogo ambiguo con un router si desaparecen las sondas de Strata', async () => {
  await withRouterHost(async host => {
    host.kind = 'strata';
    await host.refresh();
    assert.equal(host.publications.at(-1), undefined);
    host.probeStatus = 503;
    await host.refresh();
    assert.equal(host.publications.at(-1), undefined);
  }, {configure:host=>{
    host.kind='llamacpp';
    host.list = async url => {
      if (url.pathname === '/v1/models') return { ok:false, status:503 };
      return host.probeStatus ? { ok:true, json:async () => ({ data:[] }) } : routerReply('a-model');
    };
  }});
});

test('vuelve a un router antiguo sin sondas después de conectar con Strata', async () => {
  await withRouterHost(async host => {
    assert.equal(host.publications.at(-1).models[0].id, 'shared');
    host.probeStatus = 404;
    host.list = async () => routerReply('legacy-router-model');
    await host.refresh();
    assert.equal(host.publications.at(-1).models[0].id, 'legacy-router-model');
    assert.ok(host.requests.some(url => url.pathname === '/models' && url.searchParams.get('reload') === '1'));
  }, { configure:host => {
    host.kind = 'strata';
    host.list = async url => url.pathname === '/v1/models'
      ? { ok:true, json:async () => ({ data:[{ id:'shared', owned_by:'strata', context_length:8192 }] }) }
      : { ok:false, status:404 };
  } });
});

for (const routerProps of [true, false]) {
  test(`no publica una mezcla de Strata y llama.cpp (${routerProps ? 'sondas' : 'catálogo'})`, async () => {
    await withRouterHost(async host => {
      const before = host.publications.length;
      host.kind = 'strata';
      if (routerProps) host.propsKind = 'llamacpp';
      await host.refresh();
      assert.equal(host.publications.slice(before).some(provider => provider?.models.length), false);
      if (routerProps) assert.equal(host.publications.at(-1).models[0].id, 'router-model');
    }, { configure:host => {
      host.list = async () => ({ ok:true, json:async () => ({ data:[{
        id:'router-model', owned_by:'llamacpp', status:{ value:'loaded', args:['-c', '4096'] },
      }] }) });
    } });
  });
}

for (const status of [401, 403]) {
  test(`marca needs_auth si las sondas dejan de aceptar la credencial de Strata (${status})`, async () => {
    await withRouterHost(async host => {
      const before = host.publications.length;
      host.probeStatus = status;
      host.list = async () => ({ ok:false, status:status === 403 ? 404 : status });
      await host.refresh();
      assert.equal(host.connectionStatus?.status, 'needs_auth');
      assert.equal(host.publications.length, before);
    }, { configure:host => {
      host.kind = 'strata';
      host.list = async () => ({ ok:true, json:async () => ({ data:[{ id:'shared', context_length:8192 }] }) });
    } });
  });
}

test('Strata no conserva capacidades ni ajustes de muestreo si no puede verificarlos tras un reinicio', async () => {
  await withRouterHost(async host => {
    const first = host.publications.at(-1).models[0];
    assert.equal(first.capabilities.tools, true);
    assert.ok(first.variants.length);
    assert.equal((await host.rpc.getOptions()).samplingModels[0].defaults.temperature, 0.15);
    host.restarted = true;
    await host.refresh();
    const current = host.publications.at(-1).models[0];
    assert.equal(current.limit.context, 32768);
    assert.equal(current.capabilities.tools, false);
    assert.deepEqual(current.variants, []);
    assert.deepEqual((await host.rpc.getOptions()).samplingModels[0].defaults, {});
  }, { configure:host => {
    host.kind = 'strata';
    host.list = async url => {
      if (url.pathname === '/v1/models') return { ok:true, json:async () => ({ data:[{
        id:'shared', owned_by:'strata', status:{ value:'loaded' },
        created:host.restarted ? 2 : 1, context_length:host.restarted ? 32768 : 8192,
      }] }) };
      if (host.restarted) return { ok:false, status:404 };
      return { ok:true, json:async () => ({
        chat_template:'{% if enable_thinking %}', chat_template_caps:{ supports_tools:true },
        default_generation_settings:{ params:{ temperature:0.15 } },
      }) };
    };
  } });
});

test('Strata no hereda capacidades de llama.cpp aunque coincidan URL e ID', async () => {
  const id = 'shared';
  const baseURL = 'http://same.invalid/v1';
  const storage = new Map([['reasoning-cache-v1',{version:1,entries:{
    [`${baseURL}|${id}`]: {fingerprint:presetFingerprint({id,status:{value:'unloaded'}}),supports:true,levels:['high'],tools:true,capturedAt:1},
  }}]]);
  await withRouterHost(async host => {
    const model = host.publications.at(-1).models[0];
    assert.equal(model.id,id);
    assert.equal(model.capabilities.tools,false);
    assert.deepEqual(model.variants,[]);
  }, {baseURL,storage,configure:host=>{
    host.kind='strata';
    host.list=async url => url.pathname === '/v1/models'
      ? {ok:true,json:async()=>({data:[{id,status:{value:'unloaded'},context_length:8192}]})}
      : {ok:false,status:404};
  }});
});

test('only llama.cpp compaction changes its actual outgoing HTTP payload', async t => {
  const outgoing = [];
  const send = globalThis.fetch;
  const server = createServer(async (req, res) => {
    let text = '';
    for await (const chunk of req) text += chunk;
    outgoing.push({ body: text, header: req.headers['x-keep'] });
    res.end('ok');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  const storage = new Map([[optionsKey(undefined), { version: 1, values: { fallbackContext: 4096 } }]]);
  const models = {
    toggle: ['{% if enable_thinking is false %}<think></think>{% endif %}', []],
    alias: ["{% if not thinking is defined %}{% set thinking = enable_thinking %}{% endif %}{% if thinking %}<think>{% endif %}", ['max']],
    native: ["{% if reasoning_effort == 'none' %}Direct answer{% endif %}", ['medium', 'none', 'low']],
    effort: ["{% if reasoning_effort == 'low' %}<ifm|think_faster>{% endif %}", ['high', 'low', 'minimal']],
    harmony: ['{{ "Reasoning: " + reasoning_effort }}<|channel|>analysis<|message|>', ['none', 'minimal', 'high', 'low']],
    budget: ["{% if '</think>' in content %}{% endif %}{% if add_generation_prompt %}{{ '<｜Assistant｜><think>\\n' }}{% endif %}", []],
    plain: ['{{ messages }}', []],
    uncached: ['{% if not enable_thinking %}<think></think>{% endif %}', []],
    unavailable: ['', []],
  };
  const original = {
    reasoning_effort: 'high',
    chat_template_kwargs: { enable_thinking: true, reasoning_effort: 'high', custom: 'leave' },
    thinking_budget_tokens: 3000,
    reasoning_budget_message: 'inherited',
    temperature: 0.6,
    messages: [{ role: 'user', content: 'Please summarize.' }],
  };
  const post = async (host, id, { kind = 'compaction', providerID = 'llama.cpp', sessionID = 'manual', raw } = {}) => {
    const text = raw ?? JSON.stringify({ model: id, ...original }, null, 2);
    const event = {
      kind, sessionID, agent: 'build', model: { providerID, id, variant: 'high' },
      request: new Request(`${baseURL}/v1/chat/completions?trace=keep`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), 'x-keep': 'yes' },
        body: text,
      }),
    };
    const current = event.request;
    await host.requestHook(event);
    assert.deepEqual(event.model, { providerID, id, variant: 'high' });
    assert.equal(event.request.url, current.url);
    const response = await send(event.request);
    await response.text();
    assert.equal(outgoing.at(-1).header, 'yes');
    return { changed: event.request !== current, body: outgoing.at(-1).body };
  };
  const configureRouter = async host => {
    host.list = async url => {
      if (url.pathname !== '/props') {
        return { ok: true, json: async () => ({
          data: Object.keys(models).map(id => ({
            id, status: { value: ['uncached', 'unavailable'].includes(id) ? 'unloaded' : 'loaded', args: ['-c', '4096'] },
          })),
        }) };
      }
      const id = url.searchParams.get('model');
      assert.equal(url.searchParams.get('autoload'), 'false');
      if (id === 'unavailable') return { ok: false, status: 404 };
      const [chat_template, levels] = models[id];
      return { ok: true, json: async () => ({
        chat_template,
        chat_template_caps: {
          supports_reasoning_effort: levels.length > 0,
          reasoning_effort_levels: levels,
          reasoning_effort_rejected: id === 'effort' ? ['minimal'] : [],
        },
      }) };
    };
    await host.refresh();
  };

  await withRouterHost(async host => {
    await configureRouter(host);
    assert.deepEqual(await post(host, 'native'), {
      changed: false, body: JSON.stringify({ model: 'native', ...original }, null, 2),
    });
    const publications = host.publications.length;
    const updated = await host.rpc.applyOptions({ operation: 'patch', path: 'compaction.reasoning', value: false });
    assert.equal(updated.application, 'applied');
    assert.equal(host.publications.length, publications);
    assert.deepEqual(storage.get(optionsKey(undefined)), { version: 1, values: {
      compaction: { reasoning: false }, fallbackContext: 4096,
    } });

    for (const [id, sessionID, effort, thinking] of [
      ['toggle', 'manual', 'none', false],
      ['alias', 'manual', 'none', false],
      ['native', 'automatic', 'none', false],
      ['effort', 'background', 'low', true],
      ['harmony', 'manual', 'low', true],
      ['uncached', 'background', 'none', false],
    ]) {
      const withAlias = id === 'alias';
      const result = await post(host, id, {
        sessionID,
        ...(withAlias ? { raw: JSON.stringify({
          model: id, ...original, chat_template_kwargs: { ...original.chat_template_kwargs, thinking: true },
        }) } : {}),
      });
      assert.equal(result.changed, true, id);
      const expected = { model: id, ...original, chat_template_kwargs: { enable_thinking: thinking, custom: 'leave' } };
      expected.reasoning_effort = effort;
      if (withAlias) expected.chat_template_kwargs.thinking = false;
      assert.deepEqual(JSON.parse(result.body), expected, id);
    }

    const budget = JSON.parse((await post(host, 'budget')).body);
    assert.equal(budget.reasoning_budget_tokens, 0);
    assert.equal(budget.reasoning_budget_message, '');
    assert.equal(Object.hasOwn(budget, 'thinking_budget_tokens'), false);
    const malformed = '{ not JSON';
    assert.deepEqual(await post(host, 'native', { raw: malformed }), { changed: false, body: malformed });
    for (const [id, options] of [
      ['plain', {}], ['unavailable', {}], ['native', { providerID: 'other' }],
      ...['primary', 'title', 'generate'].map(kind => ['native', { kind }]),
    ]) {
      assert.deepEqual(await post(host, id, options), {
        changed: false, body: JSON.stringify({ model: id, ...original }, null, 2),
      });
    }
    await host.rpc.applyOptions({ operation: 'patch', path: 'reasoning.enabled', value: false });
    assert.deepEqual(host.publications.at(-1).models.find(model => model.id === 'native').variants, []);
    assert.equal(JSON.parse((await post(host, 'native')).body).reasoning_effort, 'none');
  }, { baseURL, storage });

  await withRouterHost(async host => {
    await configureRouter(host);
    assert.equal(JSON.parse((await post(host, 'native')).body).reasoning_effort, 'none');
    await host.rpc.applyOptions({ operation: 'reset' });
    assert.equal((await post(host, 'native')).changed, false);
  }, { baseURL, storage });
});

test('language changes are persisted, delivered to clients and restored after reactivation', async () => {
  const storage = new Map();
  await withRouterHost(async host => {
    const changed = await host.rpc.applyOptions({ operation: 'patch', path: 'language', value: 'es' });
    assert.equal(changed.application, 'applied');
    assert.deepEqual(host.notices.at(-1), { name: 'language', data: { value: 'es' } });
    assert.deepEqual(storage.get(optionsKey(undefined)), { version: 1, values: { language: 'es' } });
    const { compaction, language, ...legacyOptions } = changed.snapshot.effective;
    await host.rpc.updateOptions({ options: legacyOptions });
    assert.equal((await host.rpc.getOptions({})).effective.language, 'es');
  }, { storage });

  await withRouterHost(async host => {
    await host.refresh();
    assert.equal(host.notices.at(-1).data.message, 'Catálogo actualizado: 1 modelo');
    assert.equal(host.notices.at(-1).data.key, 'catalogOneModel');
    await host.rpc.resetOptions({});
    assert.deepEqual(host.notices.at(-1), { name: 'language', data: { value: 'auto' } });
    assert.equal(storage.has(optionsKey(undefined)), false);
  }, { storage });
});

test('omite searchName cuando el modelo no declara una ruta de archivo', async () => {
  await withRouterHost(async host => {
    const snapshot = await host.rpc.getOptions();
    const model = snapshot.samplingModels.find(item => item.id === 'a-model');
    assert.equal(Object.hasOwn(model, 'searchName'), false);
  });
});

test('importing the main profile works without none and preserves saved settings', async () => {
  await withRouterHost(async host => {
    const model = 'a-model';
    const patch = (path, value) => host.rpc.applyOptions({ operation: 'patch', path, key: model, value });
    const sample = (mode, field, value) => patch('sampling', { mode, field, value });
    const initial = await host.rpc.getOptions();
    assert.equal(initial.samplingModels.find(entry => entry.id === model).hasNone, false);
    await sample('thinking', 'temperature', 0.6);
    await sample('noThinking', 'temperature', 0.4);
    const result = await patch('sampling.import', { thinking: { temperature: 1, top_k: 40 } });
    assert.deepEqual(result.snapshot.effective.sampling[model], {
      thinking: { temperature: 0.6, top_k: 40 }, noThinking: { temperature: 0.4 },
    });
    const saved = host.storage.get(optionsKey(undefined));
    assert.deepEqual(saved.values.sampling[model], result.snapshot.effective.sampling[model]);
  });
});

test('el muestreo se guarda por modo y solo modifica los campos editados de la petición', async () => {
  await withRouterHost(async host => {
    let loaded = true;
    let temperature = 1;
    host.list = async url => url.pathname === '/props'
      ? { ok: true, json: async () => ({
        chat_template: '{{ enable_thinking }}',
        chat_template_caps: { supports_reasoning_effort: true, reasoning_effort_levels: ['high'] },
        default_generation_settings: { params: { temperature: 1, top_p: 0.95, min_p: 0 } },
      }) }
      : { ok: true, json: async () => ({ data: [{
        id: 'a-model', status: {
          value: loaded ? 'loaded' : 'unloaded',
          preset: `[a-model]\nmodel = a.gguf\ntemp = ${temperature}\n`,
          args: ['-c', '4096'],
        },
      }] }) };
    await host.refresh();
    loaded = false;
    await host.refresh();
    const snapshot = await host.rpc.getOptions();
    assert.deepEqual(snapshot.samplingModels, [{
      id: 'a-model', name: 'a-model', hasNone: true, resident: false, searchName: 'a',
      defaults: { temperature: 1, top_p: 0.95, min_p: 0 },
    }]);
    assert.deepEqual(snapshot.detectedVariants, [
      { model: 'a-model', id: 'none', thinkingOff: true },
      { model: 'a-model', id: 'high', thinkingOff: false },
    ]);

    const original = { model: 'a-model', top_k: 20 };
    async function body(variant, { providerID = 'llama.cpp', url = 'http://a.invalid/v1/chat/completions' } = {}) {
      const event = {
        model: { providerID, id: 'a-model', variant },
        kind: 'primary',
        request: new Request(url, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(variant === 'none'
            ? { ...original, chat_template_kwargs: { enable_thinking: false } }
            : original),
        }),
      };
      await host.requestHook(event);
      return event.request.json();
    }
    const none = { ...original, chat_template_kwargs: { enable_thinking: false } };
    const save = (mode, field, value) => host.rpc.applyOptions({
      operation: 'patch', path: 'sampling', key: 'a-model', value: { mode, field, value },
    });
    await Promise.all([save('thinking', 'temperature', 0), save('noThinking', 'top_p', 0.8)]);
    assert.deepEqual(await body(), { ...original, temperature: 0 });
    assert.deepEqual(await body('high'), { ...original, temperature: 0 });
    assert.deepEqual(await body('none'), { ...none, top_p: 0.8 });
    assert.deepEqual(await body('none', { url: 'http://a.invalid/v1/chat/completions?trace=test' }), { ...none, top_p: 0.8 });
    assert.deepEqual(await body(undefined, { providerID: 'other' }), original);
    assert.deepEqual(await body(undefined, { url: 'http://b.invalid/v1/chat/completions' }), original);
    await assert.rejects(save('noThinking', 'top_p', 1.1), /Invalid option change/);

    const updated = await host.rpc.getOptions();
    assert.deepEqual(updated.overrides.sampling, {
      'a-model': { thinking: { temperature: 0 }, noThinking: { top_p: 0.8 } },
    });
    assert.deepEqual([...host.storage.entries()].find(([key]) => key.startsWith('options-v1:'))[1].values.sampling,
      updated.overrides.sampling);
    const { sampling, ...oldOptions } = updated.effective;
    await host.rpc.updateOptions({ options: { ...oldOptions, maxOutputTokens: 1024 } });
    assert.deepEqual((await host.rpc.getOptions()).effective.sampling, sampling);
    await save('noThinking', 'top_p', null);
    assert.deepEqual(await body('none'), none);
    await host.rpc.applyOptions({
      operation: 'patch', path: 'sampling.import', key: 'a-model',
      value: { thinking: { temperature: 1, top_p: 0.9 }, noThinking: { top_p: 0.8 } },
    });
    assert.deepEqual(await body('high'), { ...original, temperature: 0, top_p: 0.9 });
    assert.deepEqual(await body('none'), { ...none, top_p: 0.8 });
    await host.rpc.applyOptions({
      operation: 'patch', path: 'sampling.replace', key: 'a-model', value: { thinking: { temperature: 0.5 } },
    });
    assert.deepEqual(await body('high'), { ...original, temperature: 0.5, top_p: 0.9 });
    await host.rpc.applyOptions({ operation: 'reset' });
    assert.deepEqual(await body(), original);

    temperature = 0.2;
    await host.refresh();
    assert.deepEqual((await host.rpc.getOptions()).samplingModels[0], {
      id: 'a-model', name: 'a-model', hasNone: true, resident: false, searchName: 'a', defaults: {},
    });
  });
});

test('una ficha incompleta se completa con un modelo ya cargado y sin razonamiento', async () => {
  await withRouterHost(async host => {
    let assistantBody;
    host.list = async (url, request) => {
      if (url.hostname === 'huggingface.co') {
        if (url.pathname === '/api/models') {
          return new Response(JSON.stringify([{ id: 'acme/Target-GGUF', tags: ['base_model:acme/Target'] }]));
        }
        if (url.pathname === '/acme/Target/raw/main/README.md') {
          return new Response('Thinking Mode: temperature=0.9\nUse temperature 0.7 for quick replies.');
        }
        return new Response('', { status: 404 });
      }
      if (url.pathname === '/props' && url.searchParams.has('model')) {
        return { ok: true, json: async () => ({
          chat_template: '{{ enable_thinking }}',
          chat_template_caps: { supports_reasoning_effort: true, reasoning_effort_levels: ['high'] },
          default_generation_settings: { params: { temperature: 1 } },
        }) };
      }
      if (url.pathname === '/models') {
        return { ok: true, json: async () => ({ data: [
          { id: 'target-model', status: { value: 'loaded', args: ['-c', '4096'] } },
          { id: 'assistant-model', status: { value: 'loaded', args: ['-c', '4096', '--jinja'] } },
        ] }) };
      }
      if (url.pathname === '/v1/chat/completions') {
        assistantBody = JSON.parse(request.body);
        assert.equal(url.searchParams.get('autoload'), 'false');
        return { ok: true, json: async () => ({ choices: [{ message: {
          content: '{"thinking":{"temperature":0.9},"noThinking":{"temperature":0.7,"top_p":0.4}}',
        } }] }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };
    await host.refresh();
    const result = await host.rpc.getSamplingRecommendations({ model: 'target-model' });
    assert.deepEqual(result.profiles, { thinking: { temperature: 0.9 }, noThinking: { temperature: 0.7 } });
    assert.equal(result.method, 'mixed');
    assert.equal(result.assistant, 'assistant-model');
    assert.equal(assistantBody.model, 'assistant-model');
    assert.equal(assistantBody.temperature, 0);
    assert.deepEqual(assistantBody.chat_template_kwargs, { enable_thinking: false });
    assert.deepEqual(assistantBody.response_format, { type: 'json_object' });
  });
});

test('usa el modelo seleccionado de otro proveedor con su variante sin razonamiento', async () => {
  await withRouterHost(async host => {
    host.list = async url => {
      if (url.hostname !== 'huggingface.co') return { ok: false, status: 404, json: async () => ({}) };
      if (url.pathname === '/api/models') {
        return new Response(JSON.stringify([{ id: 'acme/Target-GGUF', tags: ['base_model:acme/Target'] }]));
      }
      if (url.pathname === '/acme/Target/raw/main/README.md') {
        return new Response('Thinking Mode: temperature=0.9\nUse temperature 0.7 for quick replies.');
      }
      return new Response('', { status: 404 });
    };
    host.experimentalReply = '{"thinking":{"temperature":0.9},"noThinking":{"temperature":0.7,"top_p":0.5}}';
    await host.emit('session.model.selected', {
      sessionID: 'ses_test', model: { providerID: 'deepseek', id: 'deepseek-chat', variant: 'none' },
    });
    const result = await host.rpc.getSamplingRecommendations({ model: 'target-model' });
    assert.deepEqual(result.profiles, { thinking: { temperature: 0.9 }, noThinking: { temperature: 0.7 } });
    assert.equal(result.method, 'mixed');
    assert.equal(result.assistant, 'deepseek-chat');
    assert.deepEqual(host.experimental.model, { providerID: 'deepseek', id: 'deepseek-chat', variant: 'none' });
    assert.equal(host.requests.some(url => url.pathname === '/v1/chat/completions'), false);
  });
});

test('consulta la nueva cuenta aunque el refresco anterior siga en curso', async () => {
  await withRouterHost(async host => {
    const response = Promise.withResolvers();
    host.list = url => url.hostname === 'a.invalid' ? response.promise : routerReply('b-model');
    await host.emit('credential.updated');
    host.account = 'b';
    await host.emit('credential.switched');
    response.resolve(routerReply('stale-model'));
    await nextTurn();
    assert.deepEqual(host.publications.at(-1)?.models.map(model => model.id), ['b-model']);
    assert.equal(host.publications.some(item => item?.models.some(model => model.id === 'stale-model')), false);
  });
});

test('envía reload=1 aunque falle el refresco que tenía delante', async () => {
  await withRouterHost(async host => {
    const response = Promise.withResolvers();
    host.list = url => url.searchParams.has('reload') ? routerReply('a-model') : response.promise;
    await host.emit('credential.updated');
    const manual = host.refresh();
    response.resolve({ ok: false, status: 503 });
    await manual;
    assert.equal(host.requests.filter(url => url.searchParams.get('reload') === '1').length, 1);
    assert.equal(host.notices.at(-1).data.variant, 'success');
  });
});

test('una rotación con el mismo ID invalida la respuesta anterior', async () => {
  await withRouterHost(async host => {
    const response = Promise.withResolvers();
    host.list = (_, request) => request.headers.Authorization === 'Bearer original'
      ? response.promise
      : routerReply('new-model');
    await host.emit('credential.updated');
    host.key = 'rotated';
    await host.emit('credential.updated');
    response.resolve(routerReply('stale-model'));
    await nextTurn();
    assert.equal(host.publications.at(-1)?.info.settings.apiKey, 'rotated');
    assert.equal(host.publications.some(item => item?.models.some(model => model.id === 'stale-model')), false);
  });
});

test('el cierre descarta el resultado en curso y no inicia el refresco pendiente', async () => {
  await withRouterHost(async host => {
    const response = Promise.withResolvers();
    host.list = () => response.promise;
    await host.emit('credential.updated');
    const manual = host.refresh();
    await host.close();
    response.resolve(routerReply('stale-model'));
    await manual;
    assert.equal(host.requests.length, 2);
    assert.deepEqual(host.publications.at(-1)?.models.map(model => model.id), ['a-model']);
  });
});

test('el cierre resuelve la tanda activa sin esperar la respuesta del router', async () => {
  await withRouterHost(async host => {
    const response = Promise.withResolvers();
    let signal;
    host.list = (_, request) => {
      signal = request.signal;
      return response.promise;
    };
    let settled = false;
    const manual = host.refresh().then(() => { settled = true; });
    await nextTurn();
    await host.close();
    await nextTurn();
    const completedOnClose = settled;
    const abortedOnClose = signal.aborted;
    response.resolve(routerReply('stale-model'));
    await manual;
    assert.equal(completedOnClose, true);
    assert.equal(abortedOnClose, true);
    assert.deepEqual(host.notices, []);
  });
});

test('el cierre no rearma el reloj ni ejecuta escrituras pendientes', async t => {
  const timer = t.mock.method(globalThis, 'setInterval', () => ({}));
  await withRouterHost(async host => {
    const entered = Promise.withResolvers();
    const written = Promise.withResolvers();
    host.beforeWrite = () => {
      entered.resolve();
      return written.promise;
    };
    const first = host.rpc.applyOptions({ operation: 'patch', path: 'refreshIntervalSeconds', value: 30 });
    await entered.promise;
    const second = host.rpc.applyOptions({ operation: 'patch', path: 'maxOutputTokens', value: 777 });
    const secondResult = second.then(() => 'saved', () => 'closed');
    await host.close();
    written.resolve();
    assert.equal((await first).application, 'pending');
    assert.equal(await secondResult, 'closed');
    assert.equal(timer.mock.callCount(), 0);
    assert.deepEqual(host.storage.get(optionsKey(undefined)).values, { refreshIntervalSeconds: 30 });
  });
});

test('publica cero modelos cuando el inventario es válido pero está vacío o filtrado', async () => {
  await withRouterHost(async host => {
    host.list = () => routerReply();
    await host.refresh();
    assert.deepEqual(host.publications.at(-1)?.models ?? [], []);
    assert.match(host.notices.at(-1).data.message, /0 models/);

    host.list = () => routerReply('other-model');
    await host.refresh();
    assert.equal(host.publications.at(-1).models[0].id, 'other-model');
    host.list = () => ({ ok: true, json: async () => ({
      data: [{ id: 'other-model', status: { value: 'incomplete' } }],
    }) });
    await host.refresh();
    assert.deepEqual(host.publications.at(-1)?.models ?? [], []);
    assert.equal(host.notices.at(-1).data.variant, 'warning');
  });
});

test('un fallo de lectura o validación conserva el último catálogo válido', async () => {
  await withRouterHost(async host => {
    for (const response of [{ ok: false, status: 503 }, { ok: true, json: async () => ({}) }]) {
      host.list = () => response;
      await host.refresh();
      assert.deepEqual(host.publications.at(-1).models.map(model => model.id), ['a-model']);
      assert.equal(host.notices.at(-1).data.variant, 'error');
    }
  });
});

test('reintenta publicar el mismo catálogo si provider.reload falló', async () => {
  await withRouterHost(async host => {
    host.list = () => routerReply('new-model');
    host.failPublication = true;
    await host.refresh();
    assert.equal(host.notices.at(-1).data.variant, 'error');
    assert.equal(host.publications.at(-1).models[0].id, 'a-model');
    await host.refresh();
    assert.equal(host.publications.at(-1).models[0].id, 'new-model');
    assert.equal(host.notices.at(-1).data.variant, 'success');
  });
});

test('no expone un candidato invalidado por una rotación antes del transform', async () => {
  await withRouterHost(async host => {
    const entered = Promise.withResolvers();
    const resume = Promise.withResolvers();
    host.beforePublication = () => {
      entered.resolve();
      return resume.promise;
    };
    host.list = () => routerReply('stale-model');
    const refresh = host.refresh();
    await entered.promise;
    host.key = 'rotated';
    host.list = () => ({ ok: false, status: 503 });
    await host.emit('credential.updated');
    resume.resolve();
    await refresh;
    await nextTurn();
    assert.equal(host.publications.some(item => item?.models.some(model => model.id === 'stale-model')), false);
    assert.equal(host.publications.at(-1)?.models[0].id, 'a-model');
  });
});

test('retira un catálogo no confirmado si el host ya lo reconstruyó', async () => {
  await withRouterHost(async host => {
    host.list = () => routerReply('unconfirmed-model');
    host.afterPublication = () => {
      host.afterPublication = undefined;
      throw new Error('Fallo después de reconstruir el registro');
    };
    await host.refresh();
    assert.equal(host.notices.at(-1).data.variant, 'error');
    host.list = () => ({ ok: false, status: 503 });
    await host.refresh();
    assert.equal(host.publications.at(-1)?.models[0].id, 'a-model');
  });
});

test('restaura el catálogo confirmado si la revisión cambia tras ejecutar el transform', async () => {
  await withRouterHost(async host => {
    host.list = () => routerReply('unconfirmed-model');
    host.afterPublication = async () => {
      host.afterPublication = undefined;
      host.key = 'rotated';
      host.list = () => ({ ok: false, status: 503 });
      await host.emit('credential.updated');
    };
    await host.refresh();
    await nextTurn();
    assert.equal(host.publications.at(-1)?.models[0].id, 'a-model');
  });
});

test('dos clientes pueden editar campos y claves distintas sin pisarse', async () => {
  await withRouterHost(async host => {
    await Promise.all([
      host.rpc.applyOptions({ operation: 'patch', path: 'maxOutputTokens', value: 1024 }),
      host.rpc.applyOptions({ operation: 'patch', path: 'fallbackContext', value: 16384 }),
      host.rpc.applyOptions({ operation: 'patch', path: 'reasoning.budgets', key: 'low', value: 512 }),
      host.rpc.applyOptions({ operation: 'patch', path: 'reasoning.budgets', key: 'high', value: 8192 }),
    ]);
    const { effective } = await host.rpc.getOptions({});
    assert.equal(effective.maxOutputTokens, 1024);
    assert.equal(effective.fallbackContext, 16384);
    assert.deepEqual(effective.reasoning.budgets, { low: 512, high: 8192 });
  });
});

test('una opción guardada queda pendiente tras un 503 y se aplica al recuperarse el router', async () => {
  await withRouterHost(async host => {
    host.list = () => ({ ok: false, status: 503 });
    const updated = await host.rpc.applyOptions({ operation: 'patch', path: 'maxOutputTokens', value: 1024 });
    assert.equal(updated.application, 'pending');
    assert.equal(updated.snapshot.effective.maxOutputTokens, 1024);
    assert.equal(host.storage.get(optionsKey(undefined)).values.maxOutputTokens, 1024);
    assert.equal(host.publications.at(-1).models[0].limit.output, 2048);
    host.list = () => routerReply('a-model');
    await host.refresh();
    assert.equal(host.publications.at(-1).models[0].limit.output, 1024);
    host.list = () => ({ ok: false, status: 503 });
    const reset = await host.rpc.applyOptions({ operation: 'reset' });
    assert.equal(reset.application, 'pending');
    assert.equal(reset.snapshot.effective.maxOutputTokens, 2048);
    assert.equal(host.storage.has(optionsKey(undefined)), false);
  });
});

test('un parche inválido o un fallo de almacenamiento no cambia las opciones', async () => {
  await withRouterHost(async host => {
    for (const patch of [
      { path: 'reasoning.unknown', value: true },
      { path: 'maxOutputTokens', value: '1024' },
      { path: 'fallbackContext', value: 1024, key: 'wrong' },
      { path: 'reasoning.budgets', value: 1024 },
    ]) await assert.rejects(host.rpc.applyOptions({ operation: 'patch', ...patch }), /Invalid option change/);
    host.failStorage = true;
    await assert.rejects(host.rpc.applyOptions({ operation: 'patch', path: 'maxOutputTokens', value: 777 }), /Disco/);
    assert.equal(host.storage.has(optionsKey(undefined)), false);
    assert.equal((await host.rpc.getOptions({})).effective.maxOutputTokens, 2048);
    assert.equal(host.publications.at(-1).models[0].limit.output, 2048);
  });
});

test('al terminar una descarga el plugin emite su estado y refresca los modelos', async () => {
  await withRouterHost(async host => {
    const cases = [
      { event: 'download_finished', status: 'downloaded', data: {} },
      { event: 'download_failed', status: 'failed', data: {} },
      { event: 'download_failed', status: 'incomplete', data: { stopped: true } },
    ];
    for (const { event, status, data } of cases) {
      const previous = host.requests.length;
      host.progress({ model: 'a-model', event, data });
      await nextTurn();
      assert.equal(host.notices.at(-1)?.data.status, status);
      assert.equal(host.requests.length, previous + 1);
      assert.equal(host.requests.at(-1).searchParams.has('reload'), false);
    }
  }, { sse: true });
});
