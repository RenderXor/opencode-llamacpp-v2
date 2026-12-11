import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientLocales, resolveLocale, translator } from '../lib/i18n.js';

test('locale detection prefers the override and normalizes regional client locales', () => {
  for (const locale of ['es-ES', 'es-MX', 'es_ES.UTF-8']) assert.equal(resolveLocale('auto', locale), 'es');
  for (const locale of ['en-US', 'en-GB']) assert.equal(resolveLocale('auto', locale), 'en');
  assert.equal(resolveLocale('es', 'en-GB'), 'es');
  assert.equal(resolveLocale('en', 'es-MX'), 'en');
  assert.equal(resolveLocale('auto', ...clientLocales({ LC_MESSAGES: 'es_ES.UTF-8' }, { language: 'en-US' }, 'en-US')), 'es');
  assert.equal(resolveLocale('auto', ...clientLocales({}, { languages: ['es-MX', 'en-US'] }, 'en-US')), 'es');
});

test('unsupported locales and missing dictionary entries fall back to English', () => {
  assert.equal(resolveLocale('auto', 'fr-FR', 'C'), 'en');
  assert.equal(resolveLocale(undefined), 'en');
  assert.equal(translator('es')('httpModels', { status: 404 }), 'GET /models: HTTP 404');
  assert.equal(translator('es')('invalidValue', { value: '$& abc' }), 'Valor no válido: $& abc');
  // A key missing from every dictionary degrades to the key itself instead of throwing.
  assert.equal(translator('es')('claveInexistente'), 'claveInexistente');
});
