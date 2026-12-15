// npm run build:gui && node --conditions=browser scripts/check-gui-options.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as solid from 'solid-js';
import * as web from 'solid-js/web';
import * as rpc from '@opencode/plugin/rpc';
import { editableOptions, patchEditable, pluginOptions } from '../lib/options.js';

// Ejecuta el panel compilado con Solid real y controles del host sin DOM.
const bundle = {};
const modules = {
  'solid-js': solid,
  'solid-js/web': { ...web, template: () => () => ({ firstChild: { nextSibling: {} } }), insert() {} },
  '@opencode/plugin/gui': { Plugin: { define: plugin => plugin }, SettingsPage: 'page' },
  '@opencode/plugin/rpc': rpc,
};
const source = readFileSync(new URL('../dist/gui-experimental.cjs', import.meta.url), 'utf8');
new Function('exports', 'require', source)(bundle, name => modules[name]);
const tick = () => new Promise(resolve => setImmediate(resolve));

async function panel(t, budgets = {}, section = 'Ajustes avanzados') {
  const config = editableOptions(pluginOptions({}));
  const effective = structuredClone(config);
  effective.reasoning.budgets = budgets;
  const models = ['a', 'b', 'sin-variantes'].map(id => ({ id, name: id, providerID: 'llama.cpp' }));
  const snapshot = () => structuredClone({
    config, defaults: config, effective, overrides: {}, samplingModels: models,
    detectedVariants: [
      { model: 'a', id: 'high', budget: 1024 },
      { model: 'b', id: 'high', budget: 2048 },
      { model: 'a', id: 'none', thinkingOff: true },
    ],
  });
  const listeners = {};
  const router = {
    events: { on(name, callback) { listeners[name] = callback; } },
    getOptions: async () => snapshot(),
    async applyOptions(request) {
      patchEditable(effective, config, request);
      return { snapshot: snapshot() };
    },
  };
  const controls = new Map();
  const ui = new Proxy({}, {
    get: (_, type) => props => {
      controls.set(props, type);
      solid.onCleanup(() => controls.delete(props));
      return props.children;
    },
  });
  const find = (type, match) => [...controls.keys()].find(p => controls.get(p) === type && match(p));
  const input = label => find('TextInput', p => p.label === label);
  const click = async label => {
    find('Button', p => p.children === label).onClick();
    await tick();
  };
  let page;
  solid.createRoot(dispose => {
    t.after(dispose);
    const cleanup = bundle.default.setup({
      ui, locale: { locale: () => 'es' }, servers: { list: () => [] }, sessions: { current: () => null },
      client: { rpc: () => router, model: { list: async () => models } },
      toast: { show: message => assert.notEqual(message.variant, 'error') },
      add(type, value) { if (type === 'page') page = value; },
    });
    t.after(cleanup);
    page.render();
  });
  await tick();
  if (section) await click(section);
  return { click, input, find, effective, models, listeners };
}

test('muestreo consulta el catálogo al entrar aunque se haya perdido el aviso', async t => {
  const { click, find, models } = await panel(t, {}, null);
  models.push({ id: 'nuevo', name: 'Nuevo' });
  await click('Muestreo por modelo');
  assert.ok(find('SettingsRow', p => p.title === 'Nuevo'));
});

test('llamacpp-refresh actualiza muestreo abierto desde un catálogo vacío', async t => {
  const { click, find, models, listeners } = await panel(t, {}, null);
  models.length = 0;
  await click('Muestreo por modelo');
  const notify = async key => {
    listeners.toast({ data: { key, message: 'Catálogo actualizado', values: { count: models.length } } });
    await tick();
  };
  await notify('catalogEmpty');
  assert.ok(!find('SettingsRow', p => p.title === 'a'));
  models.push({ id: 'nuevo', name: 'Nuevo' });
  await notify('catalogOneModel');
  assert.ok(find('SettingsRow', p => p.title === 'Nuevo'));
  models.length = 0;
  await notify('catalogEmpty');
  assert.ok(!find('SettingsRow', p => p.title === 'Nuevo'));
});

test('se puede unificar el límite en el primero de dos valores distintos', async t => {
  const { click, input, effective } = await panel(t);
  await click('Límites de tokens de razonamiento');
  const high = input('Tokens para high');
  assert.equal(high.value, '');
  high.onSubmit('1024');
  await tick();
  assert.equal(effective.reasoning.budgets.high, 1024);
});

test('un nivel sin razonamiento no admite edición', async t => {
  const { click, input } = await panel(t);
  await click('Límites de tokens de razonamiento');
  assert.ok(!input('Tokens para none'));
});

test('un límite inactivo guardado solo se puede quitar', async t => {
  const { click, input, effective } = await panel(t, { none: 512 });
  await click('Límites de tokens de razonamiento');
  await click('Quitar el límite guardado');
  assert.ok(!input('Tokens para none'));
  assert.ok(!Object.hasOwn(effective.reasoning.budgets, 'none'));
});

test('los modelos sin variantes admiten niveles de reserva', async t => {
  const { click, input, effective } = await panel(t);
  await click('Niveles de reserva');
  input('sin-variantes').onSubmit('low, high');
  await tick();
  assert.deepEqual(effective.reasoning.models['sin-variantes'], ['low', 'high']);
});

test('guardar otro campo conserva el borrador de salida', async t => {
  const { input, effective } = await panel(t);
  const output = 'Tokens de salida máximos';
  input(output).onInput('12345');
  input('Contexto de respaldo (tokens)').onSubmit('8192');
  await tick();
  assert.equal(effective.fallbackContext, 8192);
  assert.equal(input(output).value, '12345');
  assert.equal(effective.maxOutputTokens, 32000);
});

test('una respuesta de guardado respeta la edición posterior del mismo campo', async t => {
  const { input, effective } = await panel(t);
  const output = 'Tokens de salida máximos';
  input(output).onInput('12345');
  input(output).onSubmit('12345');
  input(output).onInput('23456');
  await tick();
  assert.equal(effective.maxOutputTokens, 12345);
  assert.equal(input(output).value, '23456');
});
