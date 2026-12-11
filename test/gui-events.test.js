import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRouterEventBus } from '../lib/gui-events.js';
import { addLevel } from '../lib/gui-options-model.js';

function fakeRouter({ failOn = null } = {}) {
  const handlers = new Map();
  const offs = [];
  return {
    handlers,
    offs,
    events: {
      on: (event, handler) => {
        if (event === failOn) throw new Error(`sin ${event}`);
        handlers.set(event, handler);
        const off = () => offs.push(event);
        return off;
      },
    },
  };
}

test('el bus registra toast y language y la limpieza desuscribe todo', () => {
  const router = fakeRouter();
  const seen = [];
  const bus = createRouterEventBus(() => router, {
    onToast: event => seen.push(['toast', event]),
    onLanguage: event => seen.push(['language', event]),
  });
  bus.subscribe();
  assert.equal(typeof router.handlers.get('toast'), 'function');
  assert.equal(typeof router.handlers.get('language'), 'function');
  router.handlers.get('toast')({ data: { message: 'hola' } });
  assert.deepEqual(seen, [['toast', { data: { message: 'hola' } }]]);
  bus.unsubscribe();
  assert.deepEqual(router.offs.sort(), ['language', 'toast']);
});

test('si registrar toast falla, language se registra igualmente y se avisa', () => {
  const router = fakeRouter({ failOn: 'toast' });
  const warnings = [];
  const bus = createRouterEventBus(() => router, {
    onToast: () => {},
    onLanguage: () => {},
    warn: error => warnings.push(error.message),
  });
  bus.subscribe();
  assert.equal(router.handlers.has('toast'), false);
  assert.equal(typeof router.handlers.get('language'), 'function');
  assert.deepEqual(warnings, ['sin toast']);
});

test('resubscribe mueve las suscripciones al router nuevo tras reconectar', () => {
  const first = fakeRouter();
  const second = fakeRouter();
  let current = first;
  const bus = createRouterEventBus(() => current, {
    onToast: () => {},
    onLanguage: () => {},
  });
  bus.subscribe();
  current = second;
  bus.resubscribe();
  assert.deepEqual(first.offs.sort(), ['language', 'toast']);
  assert.equal(typeof second.handlers.get('toast'), 'function');
  assert.equal(typeof second.handlers.get('language'), 'function');
  bus.unsubscribe();
  bus.resubscribe();
  assert.equal(second.handlers.size, 2);
  assert.deepEqual(second.offs.sort(), ['language', 'toast']);
});

test('el bus registra también el handler progress si se pasa', () => {
  const router = fakeRouter();
  const seen = [];
  const bus = createRouterEventBus(() => router, {
    onToast: () => {},
    onLanguage: () => {},
    onProgress: event => seen.push(event),
  });
  bus.subscribe();
  assert.equal(typeof router.handlers.get('progress'), 'function');
  router.handlers.get('progress')({ data: { model: 'm', status: 'loading' } });
  assert.deepEqual(seen, [{ data: { model: 'm', status: 'loading' } }]);
  bus.unsubscribe();
  assert.ok(router.offs.includes('progress'));
});

test('addLevel añade solo niveles válidos y ausentes', () => {
  assert.deepEqual(addLevel(['low'], 'medium'), ['low', 'medium']);
  assert.equal(addLevel(['low', 'medium'], 'medium'), null);
  assert.equal(addLevel(['low'], 'bad level'), null);
  assert.equal(addLevel(['low'], ''), null);
});
