import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pluginOptions, DEFAULT_OUTPUT, MAX_REFRESH_SECONDS, MIN_REFRESH_SECONDS, OPTIONS_VERSION,
  mergeOptions, editableOptions, overridesFrom, sanitizeOverrides, encodeOverrides, decodeOverrides, optionsKey,
  locationKey, sanitizeEditable, patchEditable,
} from '../lib/options.js';
import { DEFAULT_CONTEXT } from '../lib/router.js';

const reasoning = {
  enabled: true,
  cache: true,
  levels: [],
  models: {},
  budgets: {},
};

const defaults = {
  outputTokens: DEFAULT_OUTPUT,
  fallbackContext: DEFAULT_CONTEXT,
  interval: 0,
  intervalSeconds: 0,
  reasoning,
  compaction: { reasoning: true },
  strataEnabled: true,
  language: 'auto',
  sampling: {},
};

test('sampling.replace sobrescribe los campos recomendados y conserva el resto', () => {
  const config = { sampling: { m: { thinking: { temperature: 1, top_k: 20 } } } };
  const base = editableOptions(pluginOptions(config));
  const current = editableOptions(pluginOptions(config));
  patchEditable(current, base, { path: 'sampling.replace', key: 'm', value: { thinking: { temperature: 0.5 } } });
  assert.deepEqual(current.sampling, { m: { thinking: { temperature: 0.5, top_k: 20 } } });
  assert.throws(() => patchEditable(current, base, { path: 'sampling.replace', key: 'm', value: {} }), /Invalid option change/);
});

test('aplica los valores por defecto si no hay opciones', () => {
  assert.deepEqual(pluginOptions(undefined), defaults);
  assert.deepEqual(pluginOptions({}), defaults);
});

test('el muestreo guarda solo los cambios y hereda la configuración actual campo a campo', () => {
  const config = { sampling: { qwen: { thinking: { temperature: 1 }, noThinking: { top_p: 0.8, min_p: 0.1 } } } };
  const base = editableOptions(pluginOptions(config));
  const edited = editableOptions(pluginOptions(config));
  edited.sampling.qwen.thinking.temperature = 0.7;
  delete edited.sampling.qwen.noThinking.min_p;
  const saved = decodeOverrides(encodeOverrides(overridesFrom(base, edited)));
  assert.deepEqual(saved, { sampling: { qwen: { thinking: { temperature: 0.7 }, noThinking: { min_p: null } } } });
  const revised = { sampling: {
    qwen: { thinking: { temperature: 1, top_k: 20 }, noThinking: { top_p: 0.6, min_p: 0.15 } },
    other: { thinking: { temperature: 1.1 } },
  } };
  assert.deepEqual(pluginOptions(mergeOptions(revised, saved)).sampling, {
    qwen: { thinking: { temperature: 0.7, top_k: 20 }, noThinking: { top_p: 0.6 } },
    other: { thinking: { temperature: 1.1 } },
  });
});

test('las opciones declaradas sobrescriben los valores por defecto', () => {
  assert.deepEqual(pluginOptions({ maxOutputTokens: 65536 }), {
    ...defaults,
    outputTokens: 65536,
  });
  assert.deepEqual(pluginOptions({ fallbackContext: 32768 }), {
    ...defaults,
    fallbackContext: 32768,
  });
  assert.deepEqual(pluginOptions({ maxOutputTokens: 65536, fallbackContext: 32768 }), {
    ...defaults,
    outputTokens: 65536,
    fallbackContext: 32768,
  });
});

test('fallbackContext 0 desactiva el fallback', () => {
  assert.equal(pluginOptions({ fallbackContext: 0 }).fallbackContext, 0);
});

test('los valores inválidos vuelven a los valores por defecto', () => {
  assert.deepEqual(pluginOptions({
    maxOutputTokens: 0,
    fallbackContext: -1,
    refreshIntervalSeconds: 29,
    compaction: { reasoning: 'false' },
    strataEnabled: 'false',
    language: 'fr',
  }), defaults);
  assert.deepEqual(pluginOptions({
    maxOutputTokens: '65536',
    fallbackContext: '32768',
  }), defaults);
});

test('refreshIntervalSeconds se convierte de segundos a milisegundos', () => {
  assert.equal(pluginOptions({ refreshIntervalSeconds: 30 }).interval, 30000);
  assert.equal(pluginOptions({ refreshIntervalSeconds: 60 }).interval, 60000);
});

test('rechaza intervalos de refresco por encima del máximo', () => {
  assert.equal(pluginOptions({ refreshIntervalSeconds: MAX_REFRESH_SECONDS }).interval, MAX_REFRESH_SECONDS * 1000);
  assert.equal(pluginOptions({ refreshIntervalSeconds: MAX_REFRESH_SECONDS + 1 }).interval, 0);
  assert.equal(pluginOptions({ refreshIntervalSeconds: Number.MAX_SAFE_INTEGER }).interval, 0);
});

test('reasoning se resuelve con valores por defecto', () => {
  assert.deepEqual(pluginOptions({ reasoning: {} }).reasoning, reasoning);
  assert.deepEqual(pluginOptions({ reasoning: 'nope' }).reasoning, reasoning);
});

test('reasoning acepta niveles globales, por modelo y presupuestos', () => {
  assert.deepEqual(pluginOptions({
    reasoning: {
      enabled: false,
      cache: false,
      levels: ['low', 'high'],
      models: { inkling: ['max'] },
      budgets: { high: 4096 },
    },
  }).reasoning, {
    enabled: false,
    cache: false,
    levels: ['low', 'high'],
    models: { inkling: ['max'] },
    budgets: { high: 4096 },
  });
});

test('reasoning:false desactiva el descubrimiento', () => {
  assert.equal(pluginOptions({ reasoning: false }).reasoning.enabled, false);
});

test('las opciones de reasoning no comparten contenedores entre llamadas', () => {
  const first = pluginOptions({}).reasoning;
  first.models.custom = ['high'];
  first.budgets.high = 1024;
  first.levels.push('low');

  assert.deepEqual(pluginOptions({}).reasoning, reasoning);
  assert.deepEqual(pluginOptions({ reasoning: false }).reasoning, {
    ...reasoning,
    enabled: false,
  });
});

test('reasoning descarta niveles y presupuestos inválidos', () => {
  assert.deepEqual(pluginOptions({
    reasoning: {
      levels: ['low', 'bad level', 'low', 3],
      models: { good: ['high', 'bad/level'], bad: 'high' },
      budgets: { high: 4096, low: -1, medium: '2048', max: 0 },
    },
  }).reasoning, {
    enabled: true,
    cache: true,
    levels: ['low'],
    models: { good: ['high'] },
    budgets: { high: 4096 },
  });
});

test('pluginOptions expone intervalSeconds', () => {
  assert.equal(pluginOptions({ refreshIntervalSeconds: 60 }).interval, 60000);
  assert.equal(pluginOptions({ refreshIntervalSeconds: 60 }).intervalSeconds, 60);
  assert.equal(pluginOptions({ refreshIntervalSeconds: MIN_REFRESH_SECONDS }).intervalSeconds, 30);
  assert.equal(pluginOptions({ refreshIntervalSeconds: 5 }).intervalSeconds, 0);
  assert.equal(pluginOptions({ refreshIntervalSeconds: 90000 }).intervalSeconds, 0);
});

test('mergeOptions respeta reasoning=false como base', () => {
  const merged = mergeOptions({ reasoning: false }, { reasoning: { enabled: true } });
  assert.equal(pluginOptions(merged).reasoning.enabled, true);
  assert.equal(pluginOptions(merged).reasoning.cache, true);
  assert.equal(mergeOptions({ maxOutputTokens: 1 }, { reasoning: 'nope' }).maxOutputTokens, 1);
});

test('overridesFrom guarda solo el diff', () => {
  const base = editableOptions(pluginOptions({
    maxOutputTokens: 1000,
    reasoning: { levels: ['low'], models: { m1: ['high'] } },
  }));
  assert.deepEqual(overridesFrom(base, base), {});
  const next = { ...base, maxOutputTokens: 2000, reasoning: { ...base.reasoning, models: { m1: ['max'] } } };
  assert.deepEqual(overridesFrom(base, next), { maxOutputTokens: 2000, reasoning: { models: { m1: ['max'] } } });
  const cleared = { ...base, reasoning: { ...base.reasoning, models: {} } };
  assert.deepEqual(overridesFrom(base, cleared), { reasoning: { models: {} } });
});

test('sanitizeOverrides descarta basura y conserva limpiezas explícitas', () => {
  assert.deepEqual(sanitizeOverrides(null), {});
  assert.deepEqual(sanitizeOverrides({
    maxOutputTokens: 'x',
    fallbackContext: -1,
    refreshIntervalSeconds: 5,
    reasoning: 'nope',
  }), {});
  assert.deepEqual(sanitizeOverrides({
    reasoning: { levels: [], models: {}, budgets: {} },
    refreshIntervalSeconds: 5,
  }), {
    reasoning: { levels: [], models: {}, budgets: {} },
  });
});

test('decodeOverrides ignora versiones distintas', () => {
  assert.deepEqual(decodeOverrides({ version: OPTIONS_VERSION + 1, values: { maxOutputTokens: 1 } }), {});
  assert.deepEqual(decodeOverrides(null), {});
  assert.deepEqual(decodeOverrides(encodeOverrides({ maxOutputTokens: 1 })), { maxOutputTokens: 1 });
});

test('optionsKey normaliza separadores y es estable', () => {
  assert.equal(optionsKey('C:\\repo\\'), optionsKey('C:/repo'));
  assert.equal(optionsKey(undefined), optionsKey(''));
  assert.notEqual(optionsKey('C:/a'), optionsKey('C:/b'));
  // Las rutas de Windows no distinguen mayúsculas; las de POSIX sí.
  assert.equal(optionsKey('C:\\Users\\A\\Repo'), optionsKey('c:/users/a/repo'));
  assert.notEqual(optionsKey('/home/A/repo'), optionsKey('/home/a/repo'));
});

test('las opciones de razonamiento descartan claves __proto__', () => {
  const models = JSON.parse('{"__proto__":["low"],"ok":["high"]}');
  const budgets = JSON.parse('{"__proto__":5,"low":512}');
  assert.deepEqual(pluginOptions({ reasoning: { models, budgets } }).reasoning.models, { ok: ['high'] });
  assert.deepEqual(pluginOptions({ reasoning: { models, budgets } }).reasoning.budgets, { low: 512 });
  const stored = sanitizeOverrides({ reasoning: { models, budgets } });
  assert.deepEqual(stored.reasoning.models, { ok: ['high'] });
  assert.deepEqual(stored.reasoning.budgets, { low: 512 });
  assert.equal({}.low, undefined);
});

test('locationKey prefiere el proyecto canónico', () => {
  assert.equal(locationKey({ directory: 'C:/repo/sub', project: { canonical: 'C:/repo' } }), optionsKey('C:/repo'));
  assert.equal(locationKey({ directory: 'C:/repo' }), optionsKey('C:/repo'));
  assert.equal(locationKey(undefined), optionsKey(''));
});

test('sanitizeEditable ignora escalares inválidos', () => {
  const base = editableOptions(pluginOptions({
    maxOutputTokens: 1000,
    fallbackContext: 0,
    refreshIntervalSeconds: 60,
  }));
  const next = sanitizeEditable({
    ...base,
    maxOutputTokens: 0,
    fallbackContext: -1,
    refreshIntervalSeconds: 5,
  }, base);
  assert.equal(next.maxOutputTokens, 1000);
  assert.equal(next.fallbackContext, 0);
  assert.equal(next.refreshIntervalSeconds, 60);
  assert.deepEqual(next.reasoning, base.reasoning);

  const valid = sanitizeEditable({ ...base, maxOutputTokens: 2000, refreshIntervalSeconds: 0 }, base);
  assert.equal(valid.maxOutputTokens, 2000);
  assert.equal(valid.refreshIntervalSeconds, 0);
});
