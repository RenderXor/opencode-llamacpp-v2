import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pluginOptions, DEFAULT_OUTPUT } from '../lib/options.js';
import { DEFAULT_CONTEXT } from '../lib/router.js';

const defaults = {
  outputTokens: DEFAULT_OUTPUT,
  fallbackContext: DEFAULT_CONTEXT,
  interval: 0,
};

test('aplica los valores por defecto si no hay opciones', () => {
  assert.deepEqual(pluginOptions(undefined), defaults);
  assert.deepEqual(pluginOptions({}), defaults);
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
    outputTokens: 65536,
    fallbackContext: 32768,
    interval: 0,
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
