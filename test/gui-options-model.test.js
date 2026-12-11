import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  budgetLevels,
  budgetPatch,
  effectiveValue,
  importPlan,
  isValidLevel,
  levelsPatch,
  modelLevelIds,
  numberPatch,
  optionDescription,
  samplingFieldPatch,
} from '../lib/gui-options-model.js';
import { OPTION_PAGES, readOptionsSnapshot } from '../lib/options-menu.js';
import { translator } from '../lib/i18n.js';

function snapshot({ effective = {}, config = {} } = {}) {
  const reasoning = () => ({ enabled: true, cache: true, levels: [], models: {}, budgets: {} });
  return {
    effective: { reasoning: reasoning(), ...effective },
    config: { reasoning: reasoning(), ...config },
    overrides: {},
    defaults: { reasoning: reasoning() },
  };
}

test('effectiveValue aplica los mismos defaults que el menú de la TUI', () => {
  const bare = snapshot();
  assert.equal(effectiveValue(bare, 'compaction.reasoning'), true);
  assert.equal(effectiveValue(bare, 'language'), 'auto');
  const full = snapshot({ effective: { compaction: { reasoning: false }, language: 'es', maxOutputTokens: 8192 } });
  assert.equal(effectiveValue(full, 'compaction.reasoning'), false);
  assert.equal(effectiveValue(full, 'language'), 'es');
  assert.equal(effectiveValue(full, 'maxOutputTokens'), 8192);
});

test('OPTION_PAGES y readOptionsSnapshot reexportados conservan la estructura', () => {
  assert.deepEqual(OPTION_PAGES.main.items.map(item => item.key), [
    'compaction.reasoning', 'sampling', 'language', 'advanced', 'reset',
  ]);
  assert.ok(OPTION_PAGES.advanced.items.some(item => item.key === 'reasoning.budgets'));
  assert.equal(typeof readOptionsSnapshot, 'function');
});

test('numberPatch valida entero, rango y la regla propia del campo', () => {
  const refresh = OPTION_PAGES.advanced.items.find(item => item.key === 'refreshIntervalSeconds');
  const output = OPTION_PAGES.advanced.items.find(item => item.key === 'maxOutputTokens');
  assert.deepEqual(numberPatch(refresh, '0'), { value: 0 });
  assert.deepEqual(numberPatch(refresh, '30'), { value: 30 });
  assert.deepEqual(numberPatch(refresh, '15'), { error: true });
  assert.deepEqual(numberPatch(output, '1'), { value: 1 });
  assert.deepEqual(numberPatch(output, '1048577'), { error: true });
  assert.deepEqual(numberPatch(output, '3.5'), { error: true });
  assert.deepEqual(numberPatch(output, 'abc'), { error: true });
  assert.deepEqual(numberPatch(output, ''), { error: true });
});

test('samplingFieldPatch admite coma decimal, limpiar y detecta sin cambios', () => {
  assert.deepEqual(samplingFieldPatch('0,5', 'temperature', undefined, 0.7), { value: 0.5 });
  assert.deepEqual(samplingFieldPatch('', 'temperature', 0.5, 0.7), { value: null });
  assert.deepEqual(samplingFieldPatch('', 'temperature', undefined, 0.7), { noop: true });
  assert.deepEqual(samplingFieldPatch('0.7', 'temperature', undefined, 0.7), { noop: true });
  assert.deepEqual(samplingFieldPatch('0.5', 'temperature', 0.5, 0.7), { noop: true });
  assert.deepEqual(samplingFieldPatch('2', 'top_p', undefined, undefined), { error: true });
  assert.deepEqual(samplingFieldPatch('abc', 'temperature', 0.5, 0.7), { error: true });
});

test('budgetPatch guarda, limpia solo con configurado y detecta sin cambios', () => {
  assert.deepEqual(budgetPatch('4096', 2048, 2048), { value: 4096 });
  assert.deepEqual(budgetPatch('', 4096, 4096), { value: null });
  assert.deepEqual(budgetPatch('', undefined, undefined), { noop: true });
  assert.deepEqual(budgetPatch('abc', 2048, 2048), { error: true });
  assert.deepEqual(budgetPatch('2048', 2048, 2048), { noop: true });
});

test('levelsPatch trocea, deduplica y valida cada nivel', () => {
  assert.deepEqual(levelsPatch('low, medium,,high'), { value: ['low', 'medium', 'high'] });
  assert.deepEqual(levelsPatch('low,low, high'), { value: ['low', 'high'] });
  assert.deepEqual(levelsPatch(''), { value: [] });
  assert.deepEqual(levelsPatch('bad level!'), { error: true });
  assert.equal(isValidLevel('medium'), true);
  assert.equal(isValidLevel('bad level'), false);
  assert.equal(isValidLevel(''), false);
});

test('modelLevelIds une efectivos, configurados y detectados en orden', () => {
  const snap = snapshot({
    effective: { reasoning: { enabled: true, cache: true, levels: [], models: { 'm-b': ['x'] }, budgets: {} } },
    config: { reasoning: { enabled: true, cache: true, levels: [], models: { 'm-a': ['y'] }, budgets: {} } },
  });
  assert.deepEqual(modelLevelIds(snap, ['m-c', 'm-a']), ['m-b', 'm-a', 'm-c']);
});

test('budgetLevels une detectados, globales, de modelo y configurados en orden', () => {
  const reasoning = {
    levels: ['global'],
    models: { m1: ['ml'] },
    budgets: { cfg: 100 },
  };
  const detected = [{ id: 'det', budget: 10 }, { id: 'global', budget: 20 }];
  assert.deepEqual(budgetLevels(reasoning, detected), ['det', 'global', 'ml', 'cfg']);
});

test('importPlan filtra por modo y calcula solo los campos nuevos', () => {
  const model = { id: 'm', hasNone: true };
  const recommendation = {
    profiles: {
      thinking: { temperature: 0.6, top_p: 2 },
      noThinking: { temperature: 0.7 },
    },
  };
  const current = { thinking: { temperature: 0.1 } };
  const overrides = { thinking: { top_p: 0.9 } };
  const plan = importPlan(model, recommendation, current, overrides);
  assert.deepEqual(plan.recommended, {
    thinking: { temperature: 0.6 },
    noThinking: { temperature: 0.7 },
  });
  assert.deepEqual(plan.additions, { noThinking: { temperature: 0.7 } });

  const sinNone = importPlan({ id: 'm', hasNone: false }, recommendation, {}, {});
  assert.deepEqual(Object.keys(sinNone.recommended), ['thinking']);
});

test('optionDescription reproduce el «valor · origen · ayuda» del menú de la TUI', () => {
  const base = () => ({
    maxOutputTokens: 32000,
    fallbackContext: 0,
    refreshIntervalSeconds: 0,
    strataEnabled: true,
    reasoning: { enabled: true, cache: true, levels: [], models: {}, budgets: {} },
  });
  const full = ({ effective = {}, config = {}, defaults = {} } = {}) => ({
    effective: { ...base(), ...effective },
    config: { ...base(), ...config },
    defaults: { ...base(), ...defaults },
    overrides: {},
  });
  const t = translator('en');
  const names = new Intl.DisplayNames('en', { type: 'language' });
  const param = key => OPTION_PAGES.advanced.items.find(item => item.key === key);

  assert.equal(
    optionDescription(param('strataEnabled'), full(), t, names),
    'Enabled · default · Show models served by Strata',
  );
  assert.equal(
    optionDescription(param('strataEnabled'), full({ effective: { strataEnabled: false } }), t, names),
    'Disabled · modified · Show models served by Strata',
  );
  assert.equal(
    optionDescription(param('strataEnabled'), full({ defaults: { strataEnabled: false } }), t, names),
    'Enabled · config · Show models served by Strata',
  );
  assert.equal(optionDescription(param('maxOutputTokens'), full(), t, names), '32000 · default');
  assert.equal(
    optionDescription(param('reasoning.budgets'), full(), t, names),
    'No budgets · default · A saved limit applies across models with that variant',
  );
  assert.equal(
    optionDescription(param('fallback'), full(), t, names),
    'Used when no variants are detected and reasoning is not known to be unsupported',
  );
  assert.equal(
    optionDescription(param('refreshIntervalSeconds'), full(), t, names),
    '0 · default · 0 disables polling; event-triggered updates still work',
  );
});
