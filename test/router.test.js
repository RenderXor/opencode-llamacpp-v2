import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeBaseURL, routerModelsURL, serverPropsURL, serverSSEURL, parseServerProps, assertRouterRole, flagValue, configuredContext, mapModel, parseRouterCatalog } from '../lib/router.js';
import * as router from '../lib/router.js';

test('identifica Strata antes que los campos compatibles con el router', () => {
  assert.equal(router.detectServerKind({service:'strata'}, {models_autoload:true}), 'strata');
  assert.equal(router.detectServerKind(null, {build_info:'Strata 0.1.77', models_autoload:true}), 'strata');
  assert.equal(router.detectServerKind(null, {role:'router'}), 'llamacpp');
  assert.equal(router.detectServerKind({status:'ok'}, null), undefined);
});

test('las rutas por servidor conservan el prefijo y reload solo afecta al router', () => {
  const base = 'http://127.0.0.1:8080/proxy/v1';
  assert.equal(router.serverHealthURL(base), 'http://127.0.0.1:8080/proxy/health');
  assert.equal(router.serverModelsURL(base, 'strata', {reload:true}), 'http://127.0.0.1:8080/proxy/v1/models');
  assert.equal(router.serverModelsURL(base, 'llamacpp', {reload:true}), 'http://127.0.0.1:8080/proxy/models?reload=1');
});

test('mapea límites, modalidades y esfuerzos nativos de Strata', () => {
  const id = 'qwen4-35b-a3b-gsq-rco-iq3_xxs';
  const payload = { data: [{ id, status: {value:'loaded'}, limit:{context:262144,output:262136}, meta:{n_ctx:262144}, architecture:{input_modalities:['text'],output_modalities:['text']} }] };
  const options = { outputTokens:300000, strataModel:{id,family:'qwen4'}, props:{[id]:{nCtx:262144,slots:2}}, caps:{[id]:{tools:true,thinking:true}} };
  const result = router.parseStrataCatalog(payload, options).models[0];
  assert.equal(result.context,262144);
  assert.equal(result.output,262136);
  assert.deepEqual(result.capabilities.input,['text']);
  assert.equal(result.capabilities.tools,true);
  assert.equal(result.compatibility.reasoningField,'reasoning_content');
  assert.deepEqual(result.variants.map(x=>x.id),['none','low','medium','high']);
  assert.deepEqual(result.variants[1].settings,{reasoningEffort:'low'});
  const budgeted = router.parseStrataCatalog(payload,{...options,reasoning:{budgets:{low:1234}}}).models[0];
  assert.deepEqual(budgeted.variants[1].body,{reasoning_budget_tokens:1234});
  assert.equal(budgeted.variants[2].body,undefined);
  assert.equal(router.parseStrataCatalog(payload,{...options,outputTokens:32000}).models[0].output,32000);
  assert.deepEqual(router.parseStrataCatalog(payload,{...options,reasoning:{enabled:false}}).models[0].variants,[]);
});

test('Strata acepta catálogo vacío y no inventa capacidades sin propiedades', () => {
  assert.deepEqual(router.parseStrataCatalog({data:[]}).models,[]);
  const model = {id:'unknown',context_length:8192,limit:{output:4096}};
  const result = router.parseStrataCatalog({data:[model]}).models[0];
  assert.equal(result.context,8192);
  assert.equal(result.output,4096);
  assert.equal(result.capabilities.tools,false);
  assert.deepEqual(result.variants,[]);
  const unloaded = {...model,status:{value:'unloaded'}};
  assert.equal(router.parseStrataCatalog({data:[unloaded]}).models.length,0);
  assert.equal(router.parseStrataCatalog({data:[unloaded]},{autoload:true}).models[0].resident,false);
});

test('no separa el contexto de Strata por número de slots sin props', () => {
  const model = {id:'unknown',context_length:8192,status:{value:'loaded'}};
  const result = router.parseStrataCatalog({data:[model]},{props:{unknown:{slots:2}}}).models[0];
  assert.equal(result.context,8192);
});

const fixture = (id, ctx, max=262144, additions={}) => ({
  id, created: 1795341231, status: {
    value:'unloaded',
    args:['llama-server','--model',`/models/${id}.gguf`,'--jinja','--ctx-size',String(ctx),'--fit','off','--reasoning','on'],
  },
  architecture:{input_modalities:['text'],output_modalities:['text']},
  context_length:max,
  ...additions,
});

test('/v1 base URL and reverse proxy prefix', () => {
  assert.equal(normalizeBaseURL('http://127.0.0.1:8080/v1'), 'http://127.0.0.1:8080/v1');
  assert.equal(normalizeBaseURL('http://127.0.0.1:8080'), 'http://127.0.0.1:8080/v1');
  assert.equal(routerModelsURL(normalizeBaseURL('https://server/llama/v1')), 'https://server/llama/models');
  assert.throws(()=>normalizeBaseURL('ftp://host'),/http/);
  assert.throws(()=>normalizeBaseURL('http://user:secret@host'),/credentials/);
});

test('el refresco manual pide al router que recargue sus fuentes', () => {
  assert.equal(
    routerModelsURL(normalizeBaseURL('https://server/llama/v1'), { reload: true }),
    'https://server/llama/models?reload=1',
  );
});

test('serverPropsURL quita /v1 y conserva el prefijo del proxy', () => {
  assert.equal(serverPropsURL('https://host/llama/v1'), 'https://host/llama/props');
});

test('serverSSEURL apunta a /models/sse', () => {
  assert.equal(serverSSEURL('https://host/llama/v1'), 'https://host/llama/models/sse');
});

test('parseServerProps lee el rol, autoload y el máximo de instancias', () => {
  assert.deepEqual(parseServerProps({
    role: 'router',
    models_autoload: false,
    max_instances: 4,
    build_info: 'b12631',
  }), {
    role: 'router',
    autoload: false,
    maxInstances: 4,
    build: 'b12631',
  });
  assert.deepEqual(parseServerProps({ build_info: 'b12631' }), {
    role: undefined,
    autoload: undefined,
    maxInstances: undefined,
    build: 'b12631',
  });
  assert.equal(parseServerProps({}), null);
  assert.equal(parseServerProps(null), null);
});

test('assertRouterRole rechaza un servidor que no está en modo router', () => {
  assert.doesNotThrow(() => assertRouterRole({ role: 'router' }));
  assert.doesNotThrow(() => assertRouterRole({ autoload: true }));
  assert.doesNotThrow(() => assertRouterRole({ maxInstances: 1 }));
  assert.doesNotThrow(() => assertRouterRole(null));
  assert.throws(() => assertRouterRole({ role: 'instance' }), /router/);
  assert.throws(() => assertRouterRole({ build: 'b12631' }), /router/);
});

test('reads the fixed context, not the advertised training context', () => {
  const model=fixture('inkling-2-mini',131072,1048576);
  const result=mapModel(model);
  assert.equal(result.context,131072);
  assert.equal(result.contextSource,'fixed-preset');
  assert.equal(result.output,32000);
  assert.equal(result.capabilities.tools,true);
  assert.deepEqual(result.capabilities.input,['text']);
  assert.equal('created' in result,false);
});

test('four non-standard configured contexts', () => {
  const cases=[['qwen3.8-27b',49152],['qwen3.8-27b-gsq-rco',65000],
    ['swift-1.5-qwen2.8-27b-gsq-rco',35000],['ternary-bonsai-2-27b',65536]];
  for(const [id, size] of cases) assert.equal(mapModel(fixture(id,size)).context,size);
});

test('recognizes fixed config in preset string as fallback', () => {
  const model=fixture('model',131072);
  model.status.args=['llama-server'];
  model.status.preset='[model]\nctx-size = 65000\nfit = off\n';
  assert.equal(configuredContext(model).context,65000);
});

test('accepts an explicit context regardless of --fit', () => {
  const model=fixture('explicit',131072);
  model.status.args=['llama-server','--ctx-size','131072','--fit','on'];
  assert.equal(configuredContext(model).context,131072);
  model.status.args=['llama-server','--ctx-size','131072'];
  assert.equal(configuredContext(model).context,131072);
});

test('uses the default fallback context when none is defined', () => {
  const model=fixture('no-context',131072);
  model.status.args=['llama-server','--fit','on'];
  model.context_length=undefined;
  assert.equal(configuredContext(model).context,null);
  const result=mapModel(model);
  assert.equal(result.context,131072);
  assert.equal(result.contextSource,'fallback');
});

test('usa el contexto entrenado cuando no hay contexto configurado', () => {
  const model=fixture('trained',0,32768);
  model.status.args=['llama-server'];
  const result=mapModel(model,{fallbackContext:131072});
  assert.equal(result.context,32768);
  assert.equal(result.contextSource,'trained-context');
});

test('divide el contexto entrenado entre cuatro slots con KV no unificado', () => {
  const model=fixture('trained-parallel',0,32768);
  for (const contextArgs of [[], ['--ctx-size', '0']]) {
    model.status.args=['llama-server',...contextArgs,'--parallel','4','--no-kv-unified','--fit','off'];
    const result=mapModel(model);
    assert.equal(result.context,8192);
    assert.equal(result.output,8192);
  }
});

test('reconoce el alias negativo posterior a -kvu', () => {
  const model=fixture('trained-parallel',0,32768);
  model.status.args=['llama-server','--parallel','4','-kvu','-no-kvu'];
  assert.equal(mapModel(model).context,8192);
});

test('no divide el contexto entrenado con KV unificado ni el valor por slot de /props', () => {
  const model=fixture('trained-parallel',0,32768);
  model.status.args=['llama-server','--parallel','4','-kvu'];
  assert.equal(mapModel(model).context,32768);
  model.status.value='loaded';
  model.status.args=['llama-server','--parallel','4','--no-kv-unified'];
  assert.equal(mapModel(model,{props:{[model.id]:{nCtx:8192,slots:4}}}).context,8192);
});

test('usa memory.max.n_ctx medido y lo divide por slots si el KV no es unificado', () => {
  const model=fixture('measured',0,32768);
  model.status.args=['llama-server','--parallel','4'];
  model.memory={max:{n_ctx:65536}};
  const result=mapModel(model,{fallbackContext:131072});
  assert.equal(result.context,16384);
  assert.equal(result.contextSource,'memory-max');
});

test('fallback context is configurable and zero disables it', () => {
  const model=fixture('no-context',131072);
  model.status.args=['llama-server'];
  model.context_length=undefined;
  assert.equal(mapModel(model,{fallbackContext:32768}).context,32768);
  assert.equal(mapModel(model,{fallbackContext:0}).error,'no-context: no valid context size');
});

test('omits models that are not available even with a fallback', () => {
  for (const status of [
    {value:'downloading'},
    {value:'incomplete'},
    {value:'unloaded',failed:true},
  ]) {
    const model=fixture('not-ready',131072);
    model.status={...model.status,...status,args:['llama-server']};
    assert.ok(mapModel(model).error);
  }
});

test('prefer measured effective context if loaded', () => {
  const model=fixture('loaded',131072);
  model.status.value='loaded';
  model.memory={effective:{n_ctx:65000}};
  assert.equal(configuredContext(model).context,65000);
});

test('divides the fixed context by parallel slots without unified KV', () => {
  const model=fixture('parallel',131072);
  model.status.args.push('--parallel','4');
  assert.equal(mapModel(model).context,32768);
});

test('keeps the full context with unified KV', () => {
  const model=fixture('unified',131072);
  model.status.args.push('--parallel','4','--kv-unified');
  assert.equal(mapModel(model).context,131072);
});

test('reads parallel and kv-unified from the preset', () => {
  const model=fixture('preset',131072);
  model.status.args=['llama-server'];
  model.status.preset='[model]\nctx-size = 131072\nparallel = 4\nkv-unified = on\n';
  assert.equal(mapModel(model).context,131072);
  model.status.preset='[model]\nctx-size = 131072\nparallel = 4\nkv-unified = off\n';
  assert.equal(mapModel(model).context,32768);
});

test('divides fallback context by parallel slots', () => {
  const model=fixture('fallback-parallel',131072);
  model.status.args=['llama-server','--parallel','4'];
  model.context_length=undefined;
  assert.equal(mapModel(model,{fallbackContext:65536}).context,16384);
});

test('uses meta context for sleeping models without dividing it again', () => {
  const model=fixture('sleeping',131072);
  model.status.value='sleeping';
  model.status.args=['llama-server','--parallel','4'];
  model.meta={n_ctx:65536};
  const result=mapModel(model);
  assert.equal(result.context,65536);
  assert.equal(result.contextSource,'loaded-meta');
});

test('prefiere n_ctx y total_slots de /props para modelos residentes', () => {
  const model=fixture('loaded-props',131072);
  model.status.value='loaded';
  model.status.args=['llama-server','--parallel','2'];
  model.memory={effective:{n_ctx:131072}};
  const result=mapModel(model,{
    props:{ 'loaded-props':{ nCtx:40960, slots:2 } },
  });
  assert.equal(result.context,40960);
  assert.equal(result.contextSource,'loaded-props');
});

test('las modalidades de /props corrigen a las de architecture', () => {
  const model=fixture('vision',131072,262144,{
    architecture:{input_modalities:['text','image'],output_modalities:['text']},
  });
  const result=mapModel(model,{
    props:{ vision:{ modalities:{ image:false, video:true, audio:false } } },
  });
  assert.deepEqual(result.capabilities.input,['text','video']);
});

test('publica variantes de razonamiento desde los caps descubiertos', () => {
  const model=fixture('inkling',131072);
  const result=mapModel(model,{
    caps:{ inkling:{ supports:true, levels:['low','high'], rejected:[] } },
  });
  assert.deepEqual(result.variants,[
    { id:'low', settings:{ reasoningEffort:'low' } },
    { id:'high', settings:{ reasoningEffort:'high' } },
  ]);
});

test('conserva el nombre del archivo local para buscar su ficha', () => {
  const model = fixture('cyber', 131072);
  model.status.args = ['llama-server', '--model', '/models/Cyber-Tiel-Coder-35B-A3B-MTP.gguf'];
  assert.equal(mapModel(model).searchName, 'Cyber-Tiel-Coder-35B-A3B-MTP');
});

test('sin caps ni configuración no publica variantes', () => {
  assert.deepEqual(mapModel(fixture('plain',131072)).variants,[]);
});

test('usa los niveles de reserva cuando no hay caps', () => {
  const result=mapModel(fixture('unknown',131072),{
    reasoning:{
      enabled:true,
      levels:['low','high'],
      models:{},
      budgets:{ high:2048 },
    },
  });
  assert.deepEqual(result.variants,[
    { id:'low', settings:{ reasoningEffort:'low' } },
    { id:'high', settings:{ reasoningEffort:'high' }, body:{ reasoning_budget_tokens:2048 } },
  ]);
});

test('sets reasoning compatibility for auto and deepseek', () => {
  assert.deepEqual(mapModel(fixture('auto',131072)).compatibility,{reasoningField:'reasoning_content'});
  const deepseek=fixture('deepseek',131072);
  deepseek.status.args.push('--reasoning-format','deepseek');
  assert.deepEqual(mapModel(deepseek).compatibility,{reasoningField:'reasoning_content'});
  const none=fixture('none',131072);
  none.status.args.push('--reasoning-format','none');
  assert.equal(mapModel(none).compatibility,undefined);
});

test('modalities and tool capability', () => {
  const model=fixture('gemma4-e2b',131072,131072,{
    architecture:{input_modalities:['text','image','audio'],output_modalities:['text']},
  });
  const result=mapModel(model);
  assert.deepEqual(result.capabilities.input,['text','image','audio']);
  assert.equal(result.capabilities.tools,true);
});

test('advertises tools only when the template supports them',()=>{
  assert.equal(mapModel(fixture('some',131072)).capabilities.tools,true);
  assert.equal(mapModel(fixture('other',49152),{
    caps:{ other:{ supports:false, levels:[], rejected:[], tools:false } },
  }).capabilities.tools,false);
});

test('output cap can be configured, never exceeds context or explicit n-predict',()=>{
  const model=fixture('q',49152);
  model.status.args.push('--n-predict','4096');
  assert.equal(mapModel(model,{outputTokens:65536}).output,4096);
  model.status.args.pop(); model.status.args.pop();
  assert.equal(mapModel(model,{outputTokens:65536}).output,49152);
});

test('rejects invalid catalog and can still skip models without context',()=>{
  assert.throws(()=>parseRouterCatalog({foo:[]}),/data/);
  const good=fixture('good',131072);
  const bad=fixture('bad',131072);
  bad.status.args=['llama-server'];
  bad.context_length=undefined;
  const result=parseRouterCatalog({data:[bad,good]},{fallbackContext:0});
  assert.equal(result.models.length,1);
  assert.equal(result.skipped.length,1);
  assert.equal(result.models[0].id,'good');
});

test('rechaza un catálogo que no incluye estado por modelo', () => {
  assert.throws(() => parseRouterCatalog({
    data: [{ id: 'single-model', architecture: { input_modalities: ['text'], output_modalities: ['text'] } }],
  }), /router/);
});

test('keeps models without context by using the fallback',()=>{
  const bad=fixture('bad',131072);
  bad.status.args=['llama-server'];
  bad.context_length=undefined;
  const result=parseRouterCatalog({data:[bad]});
  assert.equal(result.models.length,1);
  assert.equal(result.skipped.length,0);
  assert.equal(result.models[0].context,131072);
  assert.equal(result.models[0].contextSource,'fallback');
});

test('avoids non-chat output-only modalities',()=>{
  const result=mapModel(fixture('decision',131072,262144,{
    architecture:{input_modalities:['text'],output_modalities:['decisions']}
  }));
  assert.ok(result.error);
});

test('supports both --flag value and --flag=value',()=>{
  assert.equal(flagValue(['--ctx-size=35000'],['--ctx-size']),'35000');
  assert.equal(flagValue(['--ctx-size','35000'],['--ctx-size']),'35000');
});
