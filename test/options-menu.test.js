import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openOptionsMenu, toggleLevel, parseBudget } from '../lib/options-menu.js';

function baseSnapshot() {
  return {
    config: {
      maxOutputTokens: 32000,
      fallbackContext: 0,
      refreshIntervalSeconds: 0,
      reasoning: { enabled: true, cache: true, levels: [], models: {}, budgets: {} },
    },
    overrides: {},
    effective: {
      maxOutputTokens: 32000,
      fallbackContext: 0,
      refreshIntervalSeconds: 0,
      reasoning: { enabled: true, cache: true, levels: [], models: {}, budgets: {} },
    },
    defaults: {
      maxOutputTokens: 32000,
      fallbackContext: 0,
      refreshIntervalSeconds: 0,
      reasoning: { enabled: true, cache: true, levels: [], models: {}, budgets: {} },
    },
  };
}

function scripted(script) {
  const calls = [];
  let index = 0;
  const next = async (kind, options) => {
    calls.push({ kind, options });
    const value = script[index];
    index++;
    return value;
  };
  return {
    calls,
    select: options => next('select', options),
    prompt: options => next('prompt', options),
    alert: async options => { calls.push({ kind: 'alert', options }); },
  };
}

function harness(script, { snapshot = baseSnapshot(), rejectGet = false, application = 'applied' } = {}) {
  const dialog = scripted(script);
  const updates = [];
  const resets = [];
  const toasts = [];
  let current = snapshot;
  const rpc = {
    getOptions: async () => {
      if (rejectGet) throw new Error('sin conexión');
      return current;
    },
    applyOptions: async input => {
      if (input.operation === 'reset') resets.push(input);
      else updates.push(input);
      return { snapshot: current, application };
    },
    getSamplingRecommendations: async () => ({ candidates: [], sources: [], method: 'card', profiles: {} }),
  };
  return { dialog, updates, resets, toasts, rpc };
}

function menu(harnessed) {
  return openOptionsMenu({
    rpc: harnessed.rpc,
    dialog: harnessed.dialog,
    toast: { show: options => harnessed.toasts.push(options) },
    models: async () => [{ id: 'm1', name: 'Modelo 1' }],
  });
}

test('un modelo nunca cargado avisa y ofrece ambos perfiles y autocompletar', async () => {
  const snapshot = baseSnapshot();
  snapshot.samplingModels = [{ id: 'nuevo', name: 'Modelo nuevo', hasNone: false, resident: false, defaults: {} }];
  const h = harness(['sampling', 'nuevo', undefined, undefined], { snapshot });
  await menu(h);
  const notice = h.dialog.calls.find(call => call.kind === 'alert');
  assert.ok(notice);
  assert.match(notice.options.message, /no se ha cargado/i);
  assert.match(notice.options.message, /carga el modelo una vez/i);
  const modes = h.dialog.calls.find(call => call.options?.title === 'Modelo nuevo');
  assert.deepEqual(modes.options.options.map(option => option.value), ['thinking', 'noThinking', 'autocomplete']);
  assert.match(modes.options.options.find(option => option.value === 'noThinking').description, /cargar/i);
  assert.deepEqual(h.updates, []);
});

test('el muestreo muestra el valor del servidor y guarda un único campo para none', async () => {
  const snapshot = baseSnapshot();
  snapshot.effective.sampling = { m1: { thinking: { temperature: 0.9 } } };
  snapshot.samplingModels = [{
    id: 'm1', name: 'Modelo 1', hasNone: true, defaults: { temperature: 1, top_p: 0.949999988079071 },
  }];
  const h = harness(['sampling', 'm1', 'noThinking', 'temperature', '0,7'], { snapshot });
  await menu(h);
  assert.equal(h.dialog.calls[3].options.options.find(option => option.value === 'top_p').description, '0.95 · servidor');
  assert.equal(h.dialog.calls[4].options.value, '1');
  assert.deepEqual(h.updates, [{
    operation: 'patch', path: 'sampling', key: 'm1',
    value: { mode: 'noThinking', field: 'temperature', value: 0.7 },
  }]);
});

test('el muestreo permite confirmar sin cambios un valor precargado en notación científica', async () => {
  const snapshot = baseSnapshot();
  snapshot.samplingModels = [{ id: 'm1', name: 'Modelo 1', hasNone: true, defaults: { min_p: 1e-7 } }];
  const h = harness(['sampling', 'm1', 'noThinking', 'min_p', '1e-7'], { snapshot });
  await menu(h);
  assert.equal(h.dialog.calls[4].options.value, '1e-7');
  assert.ok(!h.dialog.calls.some(call => call.kind === 'alert'));
  assert.deepEqual(h.updates, []);
});

test('Esc retrocede un nivel cada vez en el muestreo sin guardar cambios', async () => {
  const snapshot = baseSnapshot();
  snapshot.samplingModels = [{ id: 'm1', name: 'Modelo 1', hasNone: true, defaults: { temperature: 1 } }];
  const h = harness(['sampling', 'm1', 'noThinking', 'temperature'], { snapshot });
  await menu(h);
  assert.deepEqual(h.dialog.calls.map(call => call.options.title), [
    'Opciones de llama.cpp', 'Muestreo por modelo', 'Modelo 1', 'Modelo 1 · Sin razonamiento',
    'Temperatura', 'Modelo 1 · Sin razonamiento', 'Modelo 1', 'Muestreo por modelo', 'Opciones de llama.cpp',
  ]);
  assert.deepEqual(h.updates, []);
});

test('Autocompletar busca por el nombre del modelo y guarda los dos perfiles solo tras confirmar', async () => {
  const snapshot = baseSnapshot();
  snapshot.effective.sampling = { 'qwen4-35b-a3b-mtp': { thinking: { temperature: 0.93 } } };
  snapshot.samplingModels = [{ id: 'qwen4-35b-a3b-mtp', name: 'Qwen4', hasNone: true, defaults: {} }];
  const h = harness(['sampling', 'qwen4-35b-a3b-mtp', 'autocomplete', 'apply'], { snapshot });
  h.rpc.getSamplingRecommendations = async input => {
    assert.deepEqual(input, { model: 'qwen4-35b-a3b-mtp' });
    assert.deepEqual(h.updates, []);
    return {
      candidates: [{ repo: 'Qwen/Qwen4-35B-A3B', url: 'https://huggingface.co/Qwen/Qwen4-35B-A3B' }],
      sources: ['https://huggingface.co/Qwen/Qwen4-35B-A3B'],
      method: 'card',
      profiles: { thinking: { temperature: 1, top_p: 0.95 }, noThinking: { temperature: 0.7 } },
    };
  };
  await menu(h);
  const summary = h.dialog.calls[3];
  assert.equal(summary.kind, 'alert');
  assert.match(summary.options.message, /Ficha oficial de Hugging Face · 1 fuente/);
  assert.match(summary.options.message, /- Qwen\/Qwen4-35B-A3B/);
  assert.match(summary.options.message, /Parámetro\s+Con razonamiento\s+Sin razonamiento/);
  assert.match(summary.options.message, /Temperatura\s+1 \*/);
  assert.match(summary.options.message, /0\.7/);
  assert.match(summary.options.message, /Se añadirán 2 campos\. \* = ya configurado\./);
  assert.equal(h.dialog.calls[4].options.title, 'Aplicar recomendaciones');
  assert.deepEqual(h.dialog.calls[4].options.options.map(option => option.value), ['apply', 'replace', 'source', 'cancel']);
  assert.deepEqual(h.updates, [{
    operation: 'patch', path: 'sampling.import', key: 'qwen4-35b-a3b-mtp',
    value: { thinking: { top_p: 0.95 }, noThinking: { temperature: 0.7 } },
  }]);
});

test('Autocompletar permite reemplazar valores ya configurados', async () => {
  const snapshot = baseSnapshot();
  snapshot.effective.sampling = {
    'gemma4-e4b': {
      thinking: { temperature: 1, top_p: 0.95, top_k: 64 },
      noThinking: { temperature: 1, top_p: 0.95, top_k: 64 },
    },
  };
  snapshot.samplingModels = [{ id: 'gemma4-e4b', name: 'Gemma 4 E4B', hasNone: true, defaults: {} }];
  const h = harness(['sampling', 'gemma4-e4b', 'autocomplete', 'replace'], { snapshot });
  h.rpc.getSamplingRecommendations = async () => ({
    candidates: [{ repo: 'google/gemma-4-E4B', url: 'https://huggingface.co/google/gemma-4-E4B' }],
    sources: ['https://huggingface.co/google/gemma-4-E4B'],
    method: 'card',
    profiles: { thinking: { temperature: 1, top_p: 0.95, top_k: 64 }, noThinking: { temperature: 1, top_p: 0.95, top_k: 64 } },
  });
  await menu(h);
  const summary = h.dialog.calls.find(call => call.kind === 'alert').options.message;
  assert.match(summary, /Temperatura\s+1\b/);
  assert.match(summary, /Todos los valores recomendados ya están configurados\./);
  assert.doesNotMatch(summary, /No hay valores claros/);
  assert.deepEqual(h.dialog.calls.find(call => call.options?.title === 'Aplicar recomendaciones').options.options.map(option => option.value), ['replace', 'source', 'cancel']);
  assert.deepEqual(h.updates, [{
    operation: 'patch', path: 'sampling.replace', key: 'gemma4-e4b',
    value: {
      thinking: { temperature: 1, top_p: 0.95, top_k: 64 },
      noThinking: { temperature: 1, top_p: 0.95, top_k: 64 },
    },
  }]);
});

test('Autocompletar permite cambiar de ficha antes de aplicar', async () => {
  const snapshot = baseSnapshot();
  snapshot.samplingModels = [{ id: 'm1', name: 'Modelo 1', hasNone: true, defaults: {} }];
  const h = harness(['sampling', 'm1', 'autocomplete', 'source', 'acme/Bar', 'apply'], { snapshot });
  const calls = [];
  h.rpc.getSamplingRecommendations = async input => {
    calls.push(input);
    return {
      candidates: [{ repo: input.source ?? 'acme/Foo', url: `https://huggingface.co/${input.source ?? 'acme/Foo'}` }],
      sources: [`https://huggingface.co/${input.source ?? 'acme/Foo'}`],
      method: 'card',
      profiles: { thinking: { temperature: input.source ? 0.9 : 1 } },
    };
  };
  await menu(h);
  assert.deepEqual(calls, [{ model: 'm1' }, { model: 'm1', source: 'acme/Bar' }]);
  assert.match(h.dialog.calls.filter(call => call.kind === 'alert').at(-1).options.message, /acme\/Bar/);
  assert.deepEqual(h.updates, [{
    operation: 'patch', path: 'sampling.import', key: 'm1', value: { thinking: { temperature: 0.9 } },
  }]);
});

test('Autocompletar pide un repositorio solo si la búsqueda no aporta valores', async () => {
  const snapshot = baseSnapshot();
  snapshot.samplingModels = [{ id: 'm1', name: 'Modelo 1', hasNone: true, defaults: {} }];
  const h = harness(['sampling', 'm1', 'autocomplete', 'acme/Foo', 'apply'], { snapshot });
  let attempts = 0;
  h.rpc.getSamplingRecommendations = async ({ source }) => {
    attempts++;
    if (!source) return { candidates: [], sources: [], method: 'card', profiles: {} };
    assert.equal(source, 'acme/Foo');
    return {
      candidates: [{ repo: 'acme/Foo', url: 'https://huggingface.co/acme/Foo' }],
      sources: ['https://huggingface.co/acme/Foo'],
      method: 'assistant',
      profiles: { noThinking: { temperature: 0.6 } },
    };
  };
  await menu(h);
  assert.match(h.dialog.calls.find(call => call.kind === 'alert').options.message, /No se encontr/);
  assert.equal(attempts, 2);
  assert.deepEqual(h.updates, [{
    operation: 'patch', path: 'sampling.import', key: 'm1',
    value: { noThinking: { temperature: 0.6 } },
  }]);
});

test('Esc vuelve a la lista en los submenús de niveles por modelo y presupuestos', async () => {
  const levels = harness(['reasoning.models', 'm1']);
  await menu(levels);
  assert.deepEqual(levels.dialog.calls.map(call => call.options.title), [
    'Opciones de llama.cpp', 'Niveles por modelo', 'Niveles de Modelo 1', 'Niveles por modelo', 'Opciones de llama.cpp',
  ]);
  assert.deepEqual(levels.updates, []);

  const snapshot = baseSnapshot();
  snapshot.effective.reasoning.levels = ['high'];
  const budgets = harness(['reasoning.budgets', 'high'], { snapshot });
  await menu(budgets);
  assert.deepEqual(budgets.dialog.calls.map(call => call.options.title), [
    'Opciones de llama.cpp', 'Presupuestos por nivel', 'Tokens para high', 'Presupuestos por nivel', 'Opciones de llama.cpp',
  ]);
  assert.deepEqual(budgets.updates, []);
});

test('toggleLevel añade y quita sin duplicar', () => {
  assert.deepEqual(toggleLevel(['low'], 'high'), ['low', 'high']);
  assert.deepEqual(toggleLevel(['low', 'high'], 'low'), ['high']);
  assert.deepEqual(toggleLevel(['low'], 'low'), []);
});

test('parseBudget distingue vacío, válido e inválido', () => {
  assert.equal(parseBudget(''), null);
  assert.equal(parseBudget('  '), null);
  assert.equal(parseBudget('4096'), 4096);
  assert.equal(parseBudget('0'), undefined);
  assert.equal(parseBudget('abc'), undefined);
  assert.equal(parseBudget('1.5'), undefined);
});

test('editar maxOutputTokens envía el cambio', async () => {
  const harnessed = harness(['maxOutputTokens', '4096', undefined]);
  await menu(harnessed);
  assert.equal(harnessed.updates.length, 1);
  assert.deepEqual(harnessed.updates[0], { operation: 'patch', path: 'maxOutputTokens', value: 4096 });
  assert.equal(harnessed.toasts.at(-1).variant, 'success');
});

test('un número inválido no envía un parche', async () => {
  const harnessed = harness(['maxOutputTokens', 'abc', undefined]);
  await menu(harnessed);
  assert.equal(harnessed.updates.length, 0);
  assert.equal(harnessed.dialog.calls.filter(call => call.kind === 'alert').length, 1);
});

test('Restablecer envía la operación reset', async () => {
  const harnessed = harness(['reset', undefined]);
  await menu(harnessed);
  assert.deepEqual(harnessed.resets, [{ operation: 'reset' }]);
  assert.equal(harnessed.toasts[0].message, 'Opciones restablecidas');
});

test('servidor caído muestra error y no lanza', async () => {
  const harnessed = harness([], { rejectGet: true });
  await assert.doesNotReject(menu(harnessed));
  assert.equal(harnessed.toasts.length, 1);
  assert.equal(harnessed.toasts[0].variant, 'error');
});

test('limpiar los niveles envía un array vacío explícito', async () => {
  const snapshot = baseSnapshot();
  snapshot.effective.reasoning.levels = ['low'];
  const harnessed = harness(['reasoning.levels', 'level:low', '__done', undefined], { snapshot });
  await menu(harnessed);
  assert.equal(harnessed.updates.length, 1);
  assert.deepEqual(harnessed.updates[0].value, []);
});

test('editar un booleano aplica el cambio', async () => {
  const harnessed = harness(['reasoning.enabled', 'off', undefined]);
  await menu(harnessed);
  assert.equal(harnessed.updates.length, 1);
  assert.equal(harnessed.updates[0].value, false);
});

test('abrir los niveles de un modelo sin cambios no crea overrides', async () => {
  const harnessed = harness(['reasoning.models', 'm1', '__done', undefined]);
  await menu(harnessed);
  assert.equal(harnessed.updates.length, 0);
});

test('cambiar los niveles de un modelo los guarda', async () => {
  const harnessed = harness(['reasoning.models', 'm1', '__add', 'high', '__done', undefined]);
  await menu(harnessed);
  assert.equal(harnessed.updates.length, 1);
  assert.deepEqual(harnessed.updates[0], {
    operation: 'patch', path: 'reasoning.models', key: 'm1', value: ['high'],
  });
});

test('un prompt vacío cancela sin alertar', async () => {
  const harnessed = harness(['maxOutputTokens', '', undefined]);
  await menu(harnessed);
  assert.equal(harnessed.updates.length, 0);
  assert.equal(harnessed.dialog.calls.filter(call => call.kind === 'alert').length, 0);
});

test('limpiar un modelo restaura el valor de opencode.json', async () => {
  const snapshot = baseSnapshot();
  snapshot.config.reasoning.models = { m1: ['high'] };
  snapshot.effective.reasoning.models = { m1: ['low'] };
  const harnessed = harness(['reasoning.models', 'm1', 'level:low', '__done', undefined], { snapshot });
  await menu(harnessed);
  assert.equal(harnessed.updates.length, 1);
  assert.deepEqual(harnessed.updates[0], {
    operation: 'patch', path: 'reasoning.models', key: 'm1', value: null,
  });
});

test('sin listado de modelos ofrece los de la config', async () => {
  const snapshot = baseSnapshot();
  snapshot.config.reasoning.models = { legacy: ['high'] };
  const harnessed = harness(['reasoning.models', 'legacy', '__done', undefined], { snapshot });
  await openOptionsMenu({
    rpc: harnessed.rpc,
    dialog: harnessed.dialog,
    toast: { show: options => harnessed.toasts.push(options) },
    models: async () => { throw new Error('sin modelos'); },
  });
  const select = harnessed.dialog.calls.find(call => call.kind === 'select' && call.options.title === 'Niveles por modelo');
  assert.ok(select);
  assert.deepEqual(select.options.options.map(option => option.value), ['legacy']);
});

test('reintenta mientras el plugin termina de cargar', async () => {
  const harnessed = harness(['maxOutputTokens', '4096', undefined]);
  let calls = 0;
  const respond = harnessed.rpc.getOptions;
  harnessed.rpc.getOptions = async () => {
    calls++;
    if (calls < 3) throw new Error('rpc.unavailable: RPC is unavailable: opencode-llamacpp-v2');
    return respond();
  };
  await menu(harnessed);
  assert.equal(calls, 3);
  assert.equal(harnessed.toasts[0].message, 'Cargando el plugin…');
  assert.equal(harnessed.updates.length, 1);
});

test('un error que no es de carga no se reintenta', async () => {
  const harnessed = harness([], { rejectGet: true });
  let calls = 0;
  const respond = harnessed.rpc.getOptions;
  harnessed.rpc.getOptions = async () => {
    calls++;
    return respond();
  };
  await menu(harnessed);
  assert.equal(calls, 1);
  assert.equal(harnessed.toasts[0].variant, 'error');
});

test('avisa mientras aplica', async () => {
  const harnessed = harness(['maxOutputTokens', '4096', undefined]);
  await menu(harnessed);
  assert.equal(harnessed.toasts[0].message, 'Aplicando opciones…');
  assert.equal(harnessed.toasts[1].variant, 'success');
});

test('editar presupuestos guarda los tokens', async () => {
  const snapshot = baseSnapshot();
  snapshot.effective.reasoning.budgets = { high: 4096 };
  const harnessed = harness(['reasoning.budgets', 'high', '2048', undefined], { snapshot });
  await menu(harnessed);
  assert.equal(harnessed.dialog.calls[1].options.options[0].description, '4096 tokens · configurado');
  assert.equal(harnessed.dialog.calls[2].options.value, '4096');
  assert.equal(harnessed.updates.length, 1);
  assert.deepEqual(harnessed.updates[0], {
    operation: 'patch', path: 'reasoning.budgets', key: 'high', value: 2048,
  });
});

test('avisa cuando el guardado queda pendiente de aplicar al catálogo', async () => {
  const harnessed = harness(['maxOutputTokens', '1024', undefined], { application: 'pending' });
  await menu(harnessed);
  assert.equal(harnessed.toasts.at(-1).variant, 'warning');
  assert.match(harnessed.toasts.at(-1).message, /guardadas.*pendiente/i);
});

test('el editor muestra los presupuestos efectivos y precarga solo los valores únicos', async () => {
  const harnessed = harness(['reasoning.budgets', 'medium', undefined, 'low', '512', undefined]);
  await openOptionsMenu({
    rpc: harnessed.rpc,
    dialog: harnessed.dialog,
    models: async () => [
      { id: 'm1', variants: [{ id: 'low', budget: 512 }, { id: 'medium', budget: 2048 }, { id: 'max' }] },
      { id: 'm2', variants: [{ id: 'medium' }, { id: 'high' }] },
    ],
  });
  const select = harnessed.dialog.calls[1];
  assert.deepEqual(select.options.options, [
    { title: 'low', value: 'low', description: '512 tokens · por defecto' },
    { title: 'medium', value: 'medium', description: 'Según el modelo: 2048 tokens / sin presupuesto del plugin' },
    { title: 'max', value: 'max', description: 'Sin presupuesto del plugin' },
    { title: 'high', value: 'high', description: 'Sin presupuesto del plugin' },
  ]);
  assert.deepEqual(harnessed.dialog.calls.filter(call => call.kind === 'prompt').map(call => call.options.value), ['', '512']);
  assert.deepEqual(harnessed.updates, []);
});

test('si falla el catálogo, los presupuestos aún ofrecen los niveles locales', async () => {
  const snapshot = baseSnapshot();
  snapshot.effective.reasoning.levels = ['medium'];
  const harnessed = harness(['reasoning.budgets', undefined, undefined], { snapshot });
  await openOptionsMenu({
    rpc: harnessed.rpc,
    dialog: harnessed.dialog,
    models: async () => { throw new Error('Catálogo no disponible'); },
  });
  assert.deepEqual(harnessed.dialog.calls[1].options.options.map(option => option.value), ['medium']);
});
