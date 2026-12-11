import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLevels,
  parseCaps,
  parseProps,
  isResident,
  variantsFor,
  presetFingerprint,
  cachedCaps,
  cacheKey,
  decodeCache,
  pruneCache,
  propsURL,
} from '../lib/reasoning.js';

test('normaliza niveles válidos, elimina duplicados y descarta basura', () => {
  assert.deepEqual(
    normalizeLevels(['low', ' high ', 'low', '', 'bad level', 3, 'none']),
    ['low', 'high', 'none'],
  );
  assert.deepEqual(normalizeLevels('low'), []);
  assert.deepEqual(normalizeLevels(undefined), []);
});

test('parseCaps extrae niveles, rechazados y build', () => {
  assert.deepEqual(parseCaps({
    build_info: 'b12631',
    chat_template_caps: {
      supports_reasoning_effort: true,
      reasoning_effort_levels: ['none', 'low', 'high'],
      reasoning_effort_rejected: ['bad'],
    },
  }), {
    supports: true,
    levels: ['none', 'low', 'high'],
    rejected: ['bad'],
    thinking: false,
    tools: true,
    build: 'b12631',
  });
});

test('isResident incluye instancias cargadas y dormidas', () => {
  assert.equal(isResident({ status: { value: 'loaded' } }), true);
  assert.equal(isResident({ status: { value: 'sleeping' } }), true);
  assert.equal(isResident({ status: { value: 'unloaded' } }), false);
  assert.equal(isResident({}), false);
});

test('parseCaps devuelve null cuando llama.cpp no ofrece la información', () => {
  assert.equal(parseCaps(null), null);
  assert.equal(parseCaps({}), null);
  assert.equal(parseCaps({ chat_template_caps: 'nope' }), null);
});

test('parseCaps distingue un modelo sin effort de uno desconocido', () => {
  assert.deepEqual(parseCaps({
    chat_template_caps: { supports_reasoning_effort: false },
  }), {
    supports: false,
    levels: [],
    rejected: [],
    thinking: false,
    tools: true,
    build: undefined,
  });
});

test('parseCaps detecta enable_thinking cuando no hay niveles de esfuerzo', () => {
  const caps = parseCaps({
    chat_template: "{%- if enable_thinking is defined and enable_thinking is false %}<no_think>{% endif %}",
    chat_template_caps: { supports_reasoning_effort: false },
  });
  assert.deepEqual(caps, {
    supports: false,
    levels: [],
    rejected: [],
    thinking: true,
    templateControls: { thinkingToggle: true, thinkingBlock: false, effortHint: false },
    tools: true,
    build: undefined,
  });
});

test('parseCaps detecta una plantilla sin herramientas', () => {
  assert.equal(parseCaps({ chat_template_caps: { supports_tools: false } }).tools, false);
  assert.equal(parseCaps({ chat_template_caps: { supports_tool_calls: false } }).tools, false);
  assert.equal(parseCaps({ chat_template_caps: { supports_tools: true } }).tools, true);
});

test('parseProps lee el contexto por slot, los slots y las modalidades', () => {
  assert.deepEqual(parseProps({
    default_generation_settings: { n_ctx: 65536 },
    total_slots: 4,
    modalities: { vision: true, audio: false, video: true },
    build_info: 'b12631',
    chat_template_caps: { supports_tools: false },
  }), {
    caps: {
      supports: false,
      levels: [],
      rejected: [],
      thinking: false,
      tools: false,
      build: 'b12631',
    },
    nCtx: 65536,
    slots: 4,
    modalities: { image: true, audio: false, video: true },
    build: 'b12631',
  });
});

test('parseProps usa meta.n_ctx si no hay default_generation_settings', () => {
  assert.equal(parseProps({ meta: { n_ctx: 32768 } }).nCtx, 32768);
});

test('parseProps devuelve null cuando no hay datos útiles', () => {
  assert.equal(parseProps(null), null);
  assert.equal(parseProps({}), null);
  assert.equal(parseProps({ default_generation_settings: {} }), null);
});

test('la caché invalida el muestreo al cambiar el preset y conserva los esfuerzos', () => {
  const model = { id: 'm', status: { preset: 'model = m.gguf\ntemp = 0.7' } };
  const updated = { id: 'm', status: { preset: 'model = m.gguf\ntemp = 0.2' } };
  const baseURL = 'http://localhost:8080/v1';
  const entries = { [cacheKey(baseURL, model.id)]: {
    fingerprint: presetFingerprint(model),
    samplingFingerprint: 'valor-anterior',
    sampling: { temperature: 0.7 },
    levels: ['high'],
  } };
  const cached = cachedCaps(updated, baseURL, entries);
  assert.deepEqual(cached.levels, ['high']);
  assert.equal(cached.sampling, undefined);
});

test('variantsFor publica niveles con presupuesto cuando solo hay enable_thinking', () => {
  assert.deepEqual(
    variantsFor('qwen', { supports: false, levels: [], rejected: [], thinking: true }, {}),
    [
      { id: 'none', body: { chat_template_kwargs: { enable_thinking: false } } },
      {
        id: 'low',
        body: { chat_template_kwargs: { enable_thinking: true }, reasoning_budget_tokens: 512 },
      },
      {
        id: 'medium',
        body: { chat_template_kwargs: { enable_thinking: true }, reasoning_budget_tokens: 2048 },
      },
      {
        id: 'high',
        body: { chat_template_kwargs: { enable_thinking: true }, reasoning_budget_tokens: 8192 },
      },
      { id: 'max', body: { chat_template_kwargs: { enable_thinking: true } } },
    ],
  );
});

test('variantsFor añade none explícito sin sustituir los esfuerzos nativos', () => {
  assert.deepEqual(
    variantsFor('qwen4', { supports: true, levels: ['low', 'high', 'xhigh'], thinking: true }),
    [
      { id: 'none', body: { chat_template_kwargs: { enable_thinking: false } } },
      { id: 'low', settings: { reasoningEffort: 'low' } },
      { id: 'high', settings: { reasoningEffort: 'high' } },
      { id: 'xhigh', settings: { reasoningEffort: 'xhigh' } },
    ],
  );
});

test('variantsFor no duplica none cuando el modelo también lo anuncia como esfuerzo', () => {
  assert.deepEqual(
    variantsFor('model', { supports: true, levels: ['none', 'high'], thinking: true }, {
      budgets: { none: 512, high: 4096 },
    }),
    [
      { id: 'none', body: { chat_template_kwargs: { enable_thinking: false } } },
      { id: 'high', settings: { reasoningEffort: 'high' }, body: { reasoning_budget_tokens: 4096 } },
    ],
  );
});

test('variantsFor no publica toggle sin enable_thinking', () => {
  assert.deepEqual(
    variantsFor('model', { supports: false, levels: [], rejected: [], thinking: false }, {}),
    [],
  );
});

test('variantsFor publica solo los niveles descubiertos y válidos', () => {
  assert.deepEqual(
    variantsFor('model', { supports: true, levels: ['low', 'high', 'bad'], rejected: ['bad'] }, {}),
    [
      { id: 'low', settings: { reasoningEffort: 'low' } },
      { id: 'high', settings: { reasoningEffort: 'high' } },
    ],
  );
});

test('variantsFor no inventa niveles cuando llama.cpp dice que no hay effort', () => {
  assert.deepEqual(
    variantsFor('model', { supports: false, levels: [], rejected: [] }, { levels: ['low', 'high'] }),
    [],
  );
});

test('variantsFor no usa el fallback si todos los niveles anunciados fueron rechazados', () => {
  assert.deepEqual(
    variantsFor('model', { supports: true, levels: ['low', 'high'], rejected: ['low', 'high'] }, { levels: ['low', 'high'] }),
    [],
  );
});

test('parseCaps ignora enable_thinking mencionado solo en comentarios Jinja', () => {
  const caps = parseCaps({
    chat_template: '{# the caller may pass enable_thinking here #}hello',
    chat_template_caps: { supports_reasoning_effort: false, reasoning_effort_levels: [] },
  });
  assert.equal(caps.thinking, false);
  assert.deepEqual(variantsFor('model', caps, {}), []);
});

test('propsURL omite autoload=false solo cuando se pide autoload', () => {
  assert.equal(
    propsURL('http://127.0.0.1:8080/v1', 'qwen 3.5'),
    'http://127.0.0.1:8080/props?model=qwen%203.5&autoload=false',
  );
  assert.equal(
    propsURL('http://127.0.0.1:8080/v1', 'qwen 3.5', { autoload: true }),
    'http://127.0.0.1:8080/props?model=qwen%203.5',
  );
});

test('decodeCache poda las entradas por encima del máximo al leer', () => {
  const entries = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [
    `k${i}`, { fingerprint: 'f', capturedAt: i },
  ]));
  assert.equal(Object.keys(decodeCache({ version: 1, entries }).entries).length, 200);
});

test('variantsFor usa el fallback por modelo y luego el global', () => {
  const reasoning = { models: { model: ['high'] }, levels: ['low'] };
  assert.deepEqual(variantsFor('model', null, reasoning), [
    { id: 'high', settings: { reasoningEffort: 'high' } },
  ]);
  assert.deepEqual(variantsFor('otro', null, reasoning), [
    { id: 'low', settings: { reasoningEffort: 'low' } },
  ]);
});

test('variantsFor aplica presupuestos por nivel', () => {
  assert.deepEqual(
    variantsFor('model', null, {
      levels: ['low', 'high'],
      budgets: { high: 4096 },
    }),
    [
      { id: 'low', settings: { reasoningEffort: 'low' } },
      { id: 'high', settings: { reasoningEffort: 'high' }, body: { reasoning_budget_tokens: 4096 } },
    ],
  );
});

test('variantsFor permite sobrescribir los presupuestos por defecto', () => {
  const variants = variantsFor(
    'qwen',
    { supports: false, levels: [], rejected: [], thinking: true },
    { budgets: { none: 64, high: 4096, max: 1024 } },
  );
  assert.deepEqual(variants.find(variant => variant.id === 'none').body, {
    chat_template_kwargs: { enable_thinking: false },
  });
  assert.deepEqual(
    variants.find(variant => variant.id === 'high').body,
    { chat_template_kwargs: { enable_thinking: true }, reasoning_budget_tokens: 4096 },
  );
  assert.deepEqual(
    variants.find(variant => variant.id === 'max').body,
    { chat_template_kwargs: { enable_thinking: true }, reasoning_budget_tokens: 1024 },
  );
});

test('variantsFor conserva el presupuesto para un nivel none nativo', () => {
  const [variant] = variantsFor('model', { supports: true, levels: ['none'] }, { budgets: { none: 128 } });
  assert.deepEqual(variant, { id: 'none', settings: { reasoningEffort: 'none' }, body: { reasoning_budget_tokens: 128 } });
});

test('variantsFor añade el presupuesto de usuario a niveles de esfuerzo', () => {
  assert.deepEqual(
    variantsFor('model', { supports: true, levels: ['high'], rejected: [] }, { budgets: { high: 4096 } }),
    [
      {
        id: 'high',
        settings: { reasoningEffort: 'high' },
        body: { reasoning_budget_tokens: 4096 },
      },
    ],
  );
});

test('variantsFor respeta enabled=false', () => {
  assert.deepEqual(
    variantsFor('model', { supports: true, levels: ['low'] }, { enabled: false }),
    [],
  );
});

test('la huella depende del preset y no del puerto volátil', () => {
  const model = {
    id: 'model',
    status: {
      value: 'unloaded',
      args: ['llama-server', '--model', 'model.gguf', '--port', '0'],
      preset: '[model]\nmodel = model.gguf\n',
    },
  };
  const first = presetFingerprint(model);
  const second = presetFingerprint({
    ...model,
    status: { ...model.status, args: [...model.status.args.slice(0, -1), '62141'] },
  });
  const changed = presetFingerprint({
    ...model,
    status: { ...model.status, preset: '[model]\nmodel = other.gguf\n' },
  });
  assert.equal(first, second);
  assert.notEqual(first, changed);
});

test('la huella ignora claves del preset ajenas a la plantilla', () => {
  const base = {
    id: 'model',
    status: { preset: '[model]\nmodel = model.gguf\ntemperature = 1.0\nctx-size = 131072\n' },
  };
  const changed = {
    id: 'model',
    status: { preset: '[model]\nmodel = model.gguf\ntemperature = 0.2\nctx-size = 65536\n' },
  };
  assert.equal(presetFingerprint(base), presetFingerprint(changed));
});

test('la huella usa los argumentos si no hay preset, sin el puerto', () => {
  const model = {
    id: 'model',
    status: { args: ['llama-server', '--model', 'model.gguf', '--port', '0'] },
  };
  const first = presetFingerprint(model);
  const second = presetFingerprint({
    id: 'model',
    status: { args: ['llama-server', '--model', 'model.gguf', '--port', '62141'] },
  });
  assert.equal(first, second);
});

test('propsURL apunta a /props con autoload=false y codifica el modelo', () => {
  assert.equal(
    propsURL('http://127.0.0.1:8080/v1', 'a b'),
    'http://127.0.0.1:8080/props?model=a%20b&autoload=false',
  );
  assert.equal(
    propsURL('https://host/llama/v1', 'qwen'),
    'https://host/llama/props?model=qwen&autoload=false',
  );
});

test('cacheKey separa la conexión y el modelo', () => {
  assert.equal(cacheKey('http://127.0.0.1:8080/v1', 'model'), 'http://127.0.0.1:8080/v1|model');
});

test('cachedCaps solo aplica la entrada si coinciden URL y huella', () => {
  const model = { id: 'model', status: { preset: '[model]\nmodel = model.gguf\n' } };
  const key = 'http://127.0.0.1:8080/v1|model';
  const entry = {
    fingerprint: presetFingerprint(model),
    supports: true,
    levels: ['low'],
    rejected: [],
    capturedAt: 1,
  };
  assert.deepEqual(cachedCaps(model, 'http://127.0.0.1:8080/v1', { [key]: entry }), entry);
  assert.equal(
    cachedCaps(model, 'http://127.0.0.1:8080/v1', { [key]: { ...entry, fingerprint: 'other' } }),
    undefined,
  );
  assert.equal(cachedCaps(model, 'http://other:8080/v1', { [key]: entry }), undefined);
});

test('pruneCache conserva las entradas más recientes', () => {
  const entries = Object.fromEntries(
    Array.from({ length: 5 }, (_, index) => [`model-${index}`, { capturedAt: index }]),
  );
  assert.deepEqual(Object.keys(pruneCache(entries, 3)), ['model-4', 'model-3', 'model-2']);
  assert.equal(Object.keys(pruneCache(entries, 10)).length, 5);
});

test('decodeCache descarta documentos y entradas inválidas', () => {
  assert.deepEqual(decodeCache(undefined), { version: 1, entries: {} });
  assert.deepEqual(decodeCache({ version: 2, entries: {} }), { version: 1, entries: {} });
  assert.deepEqual(decodeCache({
    version: 1,
    entries: {
      valid: { fingerprint: 'abc', levels: ['low'], rejected: [], capturedAt: 10 },
      missing: { levels: ['low'] },
      wrong: 'nope',
    },
  }), {
    version: 1,
    entries: {
      valid: { fingerprint: 'abc', supports: false, levels: ['low'], rejected: [], thinking: false, tools: true, capturedAt: 10 },
    },
  });
  const thinking = decodeCache({
    version: 1,
    entries: { valid: { fingerprint: 'abc', thinking: true, capturedAt: 10 } },
  });
  assert.equal(thinking.entries.valid.thinking, true);
  const noTools = decodeCache({
    version: 1,
    entries: { valid: { fingerprint: 'abc', tools: false, capturedAt: 10 } },
  });
  assert.equal(noTools.entries.valid.tools, false);
});
