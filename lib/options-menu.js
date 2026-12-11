/**
 * Menú de opciones del plugin. Sin dependencias de OpenTUI: recibe los
 * diálogos, los toasts y el cliente RPC, y se puede probar con dobles.
 */

import { SAMPLING_FIELDS, SAMPLING_MODES, newSamplingValues, samplingValues, validSamplingValue } from './sampling.js';
import { LANGUAGES, formatError, resolveLocale, translator } from './i18n.js';

const RESET = 'reset';
const NO_CHANGE = Symbol('no-change');
export const LEVEL = /^[a-z0-9][a-z0-9_-]{0,31}$/i;

/** @typedef {import('./i18n.js').Translate} Translate */
/** @typedef {import('./i18n.js').MessageKey} MessageKey */
/** @typedef {{key: string, label: MessageKey, kind: string, help?: MessageKey, min?: number, max?: number, hint?: MessageKey, valid?: (value: number) => boolean}} MenuItem */
/** @satisfies {Record<string, {title: MessageKey, items: MenuItem[]}>} */
const PAGES = {
  main: {
    title: 'optionsTitle',
    items: [
      { key: 'compaction.reasoning', label: 'compactionReasoning', kind: 'boolean', help: 'compactionHelp' },
      { key: 'sampling', label: 'sampling', kind: 'sampling' },
      { key: 'language', label: 'language', kind: 'language' },
      { key: 'advanced', label: 'advanced', kind: 'page', help: 'advancedHelp' },
      { key: RESET, label: 'reset', kind: 'reset', help: 'resetDescription' },
    ],
  },
  advanced: {
    title: 'advanced',
    items: [
      { key: 'strataEnabled', label: 'strataCompatibility', kind: 'boolean', help: 'strataCompatibilityHelp' },
      { key: 'reasoning.enabled', label: 'reasoningEnabled', kind: 'boolean', help: 'reasoningEnabledHelp' },
      { key: 'reasoning.budgets', label: 'budgets', kind: 'budgets', help: 'budgetsHelp' },
      { key: 'fallback', label: 'fallbackLevels', kind: 'page', help: 'fallbackLevelsHelp' },
      { key: 'maxOutputTokens', label: 'maxOutputTokens', kind: 'number', min: 1, max: 1048576 },
      { key: 'fallbackContext', label: 'fallbackContext', kind: 'number', min: 0, max: 1048576, help: 'fallbackContextHelp' },
      {
        key: 'refreshIntervalSeconds',
        label: 'refreshIntervalSeconds',
        kind: 'number',
        min: 0,
        max: 86400,
        hint: 'refreshIntervalHint',
        help: 'refreshIntervalHelp',
        valid: value => value === 0 || (value >= 30 && value <= 86400),
      },
      { key: 'reasoning.cache', label: 'reasoningCache', kind: 'boolean', help: 'reasoningCacheHelp' },
    ],
  },
  fallback: {
    title: 'fallbackLevels',
    items: [
      { key: 'reasoning.levels', label: 'globalLevels', kind: 'levels', help: 'globalLevelsHelp' },
      { key: 'reasoning.models', label: 'modelLevels', kind: 'models', help: 'modelLevelsHelp' },
    ],
  },
};

/** Las páginas del menú también las consume la página de ajustes de Desktop. */
export const OPTION_PAGES = PAGES;

/** @param {unknown} value */
export function isValidLevel(value) {
  return typeof value === 'string' && LEVEL.test(value);
}

/** @param {string[]} levels @param {string} level */
export function toggleLevel(levels, level) {
  return levels.includes(level) ? levels.filter(item => item !== level) : [...levels, level];
}

/** @param {unknown} value */
export function parseBudget(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

/** @param {any} value @param {string} path */
function getPath(value, path) {
  const found = path.split('.').reduce((current, key) => current?.[key], value);
  if (path === 'compaction.reasoning') return found ?? true;
  if (path === 'language') return found ?? 'auto';
  return found;
}

/** @param {any} snapshot @param {string} path @param {Translate} t */
export function originOf(snapshot, path, t) {
  const effective = JSON.stringify(getPath(snapshot.effective, path));
  const config = JSON.stringify(getPath(snapshot.config, path));
  if (effective !== config) return t('modified');
  const defaults = JSON.stringify(getPath(snapshot.defaults, path));
  return t(config !== defaults ? 'config' : 'default');
}

/** @param {{key:string,kind:string}} param @param {any} snapshot @param {Translate} t @param {Intl.DisplayNames} names */
export function describeValue(param, snapshot, t, names) {
  const value = getPath(snapshot.effective, param.key);
  switch (param.kind) {
    case 'boolean':
      return t(value ? 'enabled' : 'disabled');
    case 'language':
      return value === 'auto' ? t('automatic') : names.of(value);
    case 'levels':
      return value.length ? value.join(', ') : t('noLevels');
    case 'models': {
      const ids = Object.keys(value);
      return ids.length ? t(ids.length === 1 ? 'oneModel' : 'modelCount', { count: ids.length }) : t('noOverrides');
    }
    case 'budgets': {
      const ids = Object.keys(value);
      return ids.length ? t(ids.length === 1 ? 'oneLevel' : 'levelCount', { count: ids.length }) : t('noBudgets');
    }
    case 'sampling':
      return t(Object.keys(value ?? {}).length ? 'customSettings' : 'serverDefaults');
    default:
      return String(value);
  }
}

/** @param {unknown} error */
function reason(error) {
  return error instanceof Error ? error.message : String(error);
}

const RETRY_DELAYS = [250, 450, 800, 1400, 2400];

/** @param {unknown} error */
function retryable(error) {
  const type = error && typeof error === 'object' && 'type' in error ? error.type : '';
  const code = error && typeof error === 'object' && 'code' in error ? error.code : '';
  const text = `${type} ${code} ${reason(error)}`;
  return /unavailable|not found|no such|loading|econn|fetch failed|timed? ?out/i.test(text);
}

/** @param {number} ms */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * El plugin de servidor se activa de forma perezosa por location. La primera
 * llamada puede llegar mientras carga; se reintenta durante unos segundos.
 * @param {{getOptions:Function}} rpc
 * @param {(() => void)|undefined} onRetry
 */
async function readSnapshot(rpc, onRetry) {
  let lastError;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    try {
      return await rpc.getOptions({});
    } catch (error) {
      lastError = error;
      if (!retryable(error) || attempt === RETRY_DELAYS.length) break;
      if (attempt === 0) onRetry?.();
      await sleep(RETRY_DELAYS[attempt]);
    }
  }
  throw lastError;
}

export { readSnapshot as readOptionsSnapshot };

/**
 * Bucle principal del menú. Resuelve cuando el usuario cierra la lista.
 * @param {{
 *   rpc: { getOptions:Function, applyOptions:Function, getSamplingRecommendations?:Function },
 *   dialog: { select:Function, prompt:Function, alert:Function, confirm?:Function },
 *   toast?: { show:Function },
 *   models?: () => Promise<{id:string,name?:string,variants?:{id:string,budget?:number,thinkingOff?:boolean}[]}[]>,
 *   clientLocales?: unknown[],
 *   language?: unknown,
 *   onLanguageChange?: (language: unknown) => void,
 * }} deps
 */
export async function openOptionsMenu({ rpc, dialog, toast, models, clientLocales = [], language, onLanguageChange }) {
  if (!rpc || !dialog || typeof dialog.select !== 'function') return;
  let locale = resolveLocale(language, ...clientLocales);
  let t = translator(locale);
  let snapshot;
  const localize = () => {
    const option = snapshot.effective.language ?? language;
    locale = resolveLocale(option, ...clientLocales);
    t = translator(locale);
    onLanguageChange?.(option);
  };
  try {
    snapshot = await readSnapshot(rpc, () => toast?.show({
      title: 'llama.cpp',
      message: t('pluginLoading'),
      variant: 'info',
      duration: 3000,
    }));
  } catch (error) {
    const hint = retryable(error)
      ? t('pluginLoadingHint')
      : '';
    toast?.show({
      title: 'llama.cpp',
      message: t('readOptionsError', { detail: formatError(t, error), hint }),
      variant: 'error',
      duration: 8000,
    });
    return;
  }
  if (!snapshot?.effective) return;
  localize();

  /** @type {keyof typeof PAGES} */
  let page = 'main';
  for (;;) {
    const { title, items } = PAGES[page];
    const names = new Intl.DisplayNames(locale, { type: 'language' });
    const choice = await dialog.select({
      title: t(title),
      options: items.map(param => {
        const detail = param.help ? t(param.help) : '';
        const description = param.kind === 'page' || param.kind === 'reset'
          ? detail
          : [describeValue(param, snapshot, t, names), originOf(snapshot, param.key, t), detail].filter(Boolean).join(' · ');
        return {
          title: t(param.label),
          value: param.key,
          description,
        };
      }),
    });
    if (choice === undefined) {
      if (page === 'main') return;
      page = page === 'fallback' ? 'advanced' : 'main';
      continue;
    }

    const param = items.find(item => item.key === choice);
    if (!param) continue;
    if (choice === 'advanced' || choice === 'fallback') {
      page = choice;
      continue;
    }

    try {
      const reset = choice === RESET;
      let request = { operation: 'reset' };
      if (reset) {
        const confirmed = await dialog.confirm?.({
          title: t('reset'),
          message: t('resetConfirm'),
          label: { confirm: t('resetAction'), cancel: t('cancel') },
        });
        if (confirmed !== true) continue;
      } else {
        const edit = await editParam(param, snapshot, dialog, models, rpc, t, names);
        if (edit === NO_CHANGE) continue;
        request = { operation: 'patch', path: param.key, ...edit };
        toast?.show({ title: 'llama.cpp', message: t('applyingOptions'), variant: 'info', duration: 1500 });
      }
      const result = await rpc.applyOptions(request);
      snapshot = result.snapshot;
      localize();
      const pending = result.application === 'pending';
      const message = pending
        ? t(reset ? 'optionsResetPending' : 'optionsSavedPending')
        : t(reset ? 'optionsReset' : 'optionsApplied');
      toast?.show({ title: 'llama.cpp', message, variant: pending ? 'warning' : 'success', duration: pending ? 5000 : 2500 });
    } catch (error) {
      toast?.show({
        title: 'llama.cpp',
        message: t('saveOptionsError', { detail: formatError(t, error) }),
        variant: 'error',
        duration: 6000,
      });
    }
  }
}

/** @param {MenuItem} param @param {any} snapshot @param {any} dialog @param {Function|undefined} models @param {any} rpc @param {Translate} t @param {Intl.DisplayNames} names */
async function editParam(param, snapshot, dialog, models, rpc, t, names) {
  if (param.kind === 'sampling') return editSampling(dialog, snapshot, rpc, t);

  const effective = snapshot.effective;
  const current = getPath(effective, param.key);
  const title = t(param.label);

  if (param.kind === 'language') {
    const value = await dialog.select({
      title, current,
      options: [
        { title: t('automatic'), value: 'auto' },
        ...LANGUAGES.map(value => ({ title: names.of(value), value })),
      ],
    });
    return value === undefined ? NO_CHANGE : { value };
  }

  if (param.kind === 'number') {
    const raw = await dialog.prompt({
      title,
      description: param.hint ? t(param.hint) : t('numberRange', { min: param.min, max: param.max }),
      value: String(current),
      placeholder: String(param.min),
    });
    if (raw === undefined || String(raw).trim() === '') return NO_CHANGE;
    const value = Number(String(raw).trim());
    const valid = Number.isSafeInteger(value)
      && value >= param.min
      && value <= param.max
      && (param.valid ? param.valid(value) : true);
    if (!valid) {
      await dialog.alert({ title, message: t('invalidValue', { value: raw }) });
      return NO_CHANGE;
    }
    return { value };
  }

  if (param.kind === 'boolean') {
    const option = await dialog.select({
      title,
      current: current ? 'on' : 'off',
      options: [{ title: t('enabled'), value: 'on' }, { title: t('disabled'), value: 'off' }],
    });
    if (option === undefined) return NO_CHANGE;
    return { value: option === 'on' };
  }

  if (param.kind === 'levels') {
    const result = await editLevels(dialog, title, current, t);
    return result === NO_CHANGE ? NO_CHANGE : { value: result.levels };
  }

  if (param.kind === 'models') {
    return editModelLevels(dialog, models, effective.reasoning, snapshot.config?.reasoning, t);
  }

  if (param.kind === 'budgets') {
    return editBudgets(dialog, effective.reasoning, models, t);
  }

  return NO_CHANGE;
}

/** @param {any} dialog @param {string} title @param {string[]} current @param {Translate} t */
async function editLevels(dialog, title, current, t) {
  let levels = [...current];
  for (;;) {
    /** @type {{title: string, value: string, description?: string, disabled?: boolean}[]} */
    const options = [
      ...levels.map(level => ({ title: `✓ ${level}`, value: `level:${level}`, description: t('remove') })),
      { title: t('addLevel'), value: '__add' },
      { title: t('done'), value: '__done' },
    ];
    if (!levels.length) options.unshift({ title: t('noLevels'), value: '__none', disabled: true });
    const choice = await dialog.select({ title, options });
    if (choice === undefined) return NO_CHANGE;
    if (choice === '__done') return { levels };
    if (choice === '__add') {
      const raw = await dialog.prompt({ title: t('newLevel'), placeholder: 'medium' });
      if (raw === undefined) continue;
      const level = String(raw).trim();
      if (!LEVEL.test(level)) {
        await dialog.alert({ title: t('invalidLevel'), message: t('levelCharacters') });
        continue;
      }
      levels = toggleLevel(levels, level);
      continue;
    }
    if (typeof choice === 'string' && choice.startsWith('level:')) {
      levels = toggleLevel(levels, choice.slice('level:'.length));
    }
  }
}

async function availableModels(models) {
  try {
    return (await models?.()) ?? [];
  } catch {
    return [];
  }
}

/** @param {any} dialog @param {Function|undefined} models @param {any} reasoning @param {any} configReasoning @param {Translate} t */
async function editModelLevels(dialog, models, reasoning, configReasoning, t) {
  const list = await availableModels(models);
  const names = new Map(list.map(model => [model.id, model.name ?? model.id]));
  const configModels = configReasoning?.models ?? {};
  const ids = [...new Set([
    ...Object.keys(reasoning.models),
    ...Object.keys(configModels),
    ...names.keys(),
  ])];
  if (!ids.length) {
    await dialog.alert({ title: t('modelLevels'), message: t('noModels') });
    return NO_CHANGE;
  }
  const options = ids.map(id => ({
    title: names.get(id) ?? id,
    value: id,
    description: Object.hasOwn(reasoning.models, id)
      ? t('modelLevelOverride', { levels: reasoning.models[id].join(', ') || t('none') })
      : t('inherited'),
  }));
  for (;;) {
    const choice = await dialog.select({ title: t('modelLevels'), options });
    if (choice === undefined) return NO_CHANGE;
    const ownLevels = Object.hasOwn(reasoning.models, choice) ? reasoning.models[choice] : undefined;
    const seed = ownLevels ?? reasoning.levels;
    const result = await editLevels(dialog, t('levelsFor', { model: names.get(choice) ?? choice }), seed, t);
    if (result === NO_CHANGE) continue;
    if (sameLevels(result.levels, seed)) return NO_CHANGE;
    return { key: choice, value: result.levels.length ? result.levels : null };
  }
}

/** @param {string[]} left @param {string[]} right */
function sameLevels(left, right) {
  return left.length === right.length && left.every((level, index) => level === right[index]);
}

/** @param {any} dialog @param {any} reasoning @param {Function|undefined} models @param {Translate} t */
async function editBudgets(dialog, reasoning, models, t) {
  const list = await availableModels(models);
  const detected = new Map();
  for (const variant of list.flatMap(model => model.variants ?? [])) {
    if (!detected.has(variant.id)) detected.set(variant.id, []);
    detected.get(variant.id).push(variant);
  }
  const levels = [...new Set([
    ...detected.keys(),
    ...reasoning.levels,
    ...Object.values(reasoning.models).flat(),
    ...Object.keys(reasoning.budgets),
  ])];
  if (!levels.length) {
    await dialog.alert({
      title: t('budgets'),
      message: t('noDetectedVariants'),
    });
    return NO_CHANGE;
  }
  const budgets = new Map();
  const options = levels.map(level => {
    const configured = Object.hasOwn(reasoning.budgets, level) ? reasoning.budgets[level] : undefined;
    const detectedVariants = detected.get(level) ?? [];
    const applicable = detectedVariants.filter(variant => !variant.thinkingOff);
    const excluded = detectedVariants.length - applicable.length;
    const notApplicable = excluded > 0 && !applicable.length;
    const values = [...new Set(applicable.map(({ budget }) => Number.isSafeInteger(budget) && budget > 0 ? budget : undefined))];
    const current = configured ?? (values.length === 1 ? values[0] : undefined);
    budgets.set(level, { configured, current, notApplicable });

    if (notApplicable) {
      return {
        title: level, value: level, disabled: configured === undefined,
        description: configured === undefined ? t('budgetNotApplicable') : t('budgetInactiveOverride', { count: configured }),
      };
    }

    let description = applicable.length ? t('inheritedBudget') : t('budgetUndetected');
    if (configured !== undefined) {
      description = `${t('tokens', { count: configured })} · ${t('configured')}`;
      if (!applicable.length) description += ` · ${t('budgetUndetected')}`;
    } else if (current !== undefined) description = `${t('tokens', { count: current })} · ${t('default')}`;
    else if (values.length > 1) {
      const labels = values.map(value => value === undefined ? t('inheritedBudgetInline') : t('tokens', { count: value }));
      description = t('budgetPerModel', { budgets: labels.join(' / ') });
    }
    if (applicable.length) description += ` · ${t(applicable.length === 1 ? 'oneModel' : 'modelCount', { count: applicable.length })}`;
    if (excluded) description += ` · ${t(excluded === 1 ? 'budgetExcludedOne' : 'budgetExcluded', { count: excluded })}`;
    return { title: level, value: level, description };
  });
  for (;;) {
    const choice = await dialog.select({ title: t('budgets'), options });
    const selected = budgets.get(choice);
    if (!selected) return NO_CHANGE;
    if (selected.notApplicable) {
      if (selected.configured === undefined) continue;
      const action = await dialog.select({
        title: t('tokensFor', { level: choice }),
        options: [
          { title: t('clearSavedBudget'), value: 'clear', description: t('budgetNotApplicable') },
          { title: t('cancel'), value: 'cancel' },
        ],
      });
      if (action === 'clear') return { key: choice, value: null };
      continue;
    }
    const raw = await dialog.prompt({
      title: t('tokensFor', { level: choice }),
      description: t('clearBudget'),
      value: String(selected.current ?? ''),
      placeholder: '4096',
    });
    if (raw === undefined) continue;
    const value = parseBudget(raw);
    if (value === undefined) {
      await dialog.alert({ title: t('invalidBudget'), message: t('invalidValue', { value: raw }) });
      return NO_CHANGE;
    }
    if (value === selected.current || (value === null && selected.configured === undefined)) continue;
    return { key: choice, value };
  }
}

/** @param {Translate} t */
async function editSampling(dialog, snapshot, rpc, t) {
  const models = snapshot.samplingModels ?? [];
  if (!models.length) {
    await dialog.alert({ title: t('sampling'), message: t('noCatalogModels') });
    return NO_CHANGE;
  }
  const options = models.map(({ id, name }) => ({ title: name, value: id, description: id }));
  for (;;) {
    const id = await dialog.select({ title: t('sampling'), options });
    const model = models.find(model => model.id === id);
    if (!model) return NO_CHANGE;
    const result = await editModelSampling(dialog, model, snapshot, rpc, t);
    if (result !== NO_CHANGE) return result;
  }
}

/** @param {Translate} t */
async function editModelSampling(dialog, model, snapshot, rpc, t) {
  const profiles = snapshot.effective.sampling?.[model.id];
  const unknown = !model.hasNone && !model.resident && !Object.keys(model.defaults ?? {}).length;
  if (unknown) {
    await dialog.alert({
      title: t('unloadedModel'),
      message: t('unloadedModelHelp'),
    });
  }
  /** @type {{title: string, value: string, description?: string}[]} */
  const options = [{ title: t('thinking'), value: 'thinking', description: t('mainProfileHelp') }];
  if (model.hasNone) {
    options.push({ title: t('noThinking'), value: 'noThinking', description: t('noThinkingHelp') });
  }
  if (typeof rpc.getSamplingRecommendations === 'function') {
    options.push({ title: t('autocomplete'), value: 'autocomplete' });
  }
  for (;;) {
    const mode = await dialog.select({ title: model.name, options });
    if (mode === 'autocomplete') {
      const result = await importSampling(dialog, model, profiles, snapshot.overrides?.sampling?.[model.id], rpc, t);
      if (result !== NO_CHANGE) return result;
      continue;
    }
    if (!Object.hasOwn(SAMPLING_MODES, mode) || (mode === 'noThinking' && !model.hasNone)) return NO_CHANGE;
    const result = await editSamplingFields(dialog, model, mode, profiles?.[mode], t);
    if (result !== NO_CHANGE) return result;
  }
}

/** @param {Translate} t */
async function importSampling(dialog, model, current, overrides, rpc, t) {
  let recommendation;
  try {
    recommendation = await rpc.getSamplingRecommendations({ model: model.id });
  } catch (error) {
    await dialog.alert({ title: t('searchCardError'), message: formatError(t, error) });
    return NO_CHANGE;
  }

  /** @type {('thinking' | 'noThinking')[]} */
  const modes = model.hasNone ? ['thinking', 'noThinking'] : ['thinking'];
  const recommendedModes = () => Object.fromEntries(modes
    .map(mode => [mode, samplingValues(recommendation.profiles?.[mode])])
    .filter(([, values]) => Object.keys(values).length));
  let recommended = recommendedModes();
  let additions = newSamplingValues(recommended, current, overrides);

  for (;;) {
    if (!Object.keys(recommended).length) {
      const searched = recommendation.sources?.length
        ? t('searchedCards', { sources: recommendation.sources.map(source => `- ${source}`).join('\n') })
        : t('cardNotFound');
      await dialog.alert({
        title: t('noRecommendations'),
        message: `${searched}\n${t('noClearValues')}`,
      });
      const source = await dialog.prompt({
        title: t('modelCard'),
        description: t('modelCardHint'),
        value: '',
      });
      if (!source?.trim()) return NO_CHANGE;
      try {
        recommendation = await rpc.getSamplingRecommendations({ model: model.id, source: source.trim() });
      } catch (error) {
        await dialog.alert({ title: t('readCardError'), message: formatError(t, error) });
        continue;
      }
      recommended = recommendedModes();
      additions = newSamplingValues(recommended, current, overrides);
      continue;
    }

    const sources = recommendation.sources?.length ? recommendation.sources : ['Hugging Face'];
    const method = recommendation.method === 'assistant'
      ? t('extractedBy', { model: recommendation.assistant ?? t('activeModel') })
      : t(recommendation.method === 'mixed' ? 'cardAndModel' : 'officialCard');
    const fields = Object.keys(SAMPLING_FIELDS).filter(field =>
      Object.values(recommended).some(values => Object.hasOwn(values, field)));
    const hasNew = Object.values(additions).some(values => Object.keys(values).length);
    const cell = (mode, field) => {
      const value = recommended[mode]?.[field];
      if (value === undefined) return '—';
      return `${Number(value.toPrecision(7))}${hasNew && additions[mode]?.[field] === undefined ? ' *' : ''}`;
    };
    const rows = [
      [t('parameter'), ...modes.map(mode => t(mode))],
      ...fields.map(field => [field === 'temperature' ? t('temperature') : field, ...modes.map(mode => cell(mode, field))]),
    ];
    const widths = rows[0].map((_, index) => Math.max(...rows.map(row => row[index].length)));
    const table = rows.map(row => row.map((text, index) => text.padEnd(widths[index])).join('  ').trimEnd());
    const newFields = Object.values(additions).reduce((total, values) => total + Object.keys(values).length, 0);
    const totalFields = Object.values(recommended).reduce((total, values) => total + Object.keys(values).length, 0);
    const hasConfigured = newFields < totalFields;
    const footer = !newFields
      ? t('allFieldsConfigured')
      : t(newFields === 1 ? 'addOneField' : 'addFields', { count: newFields })
        + (hasConfigured ? t('configuredMarker') : '');
    const repository = source => String(source).replace(/^https:\/\/huggingface\.co\//, '');
    await dialog.alert({
      title: t('recommendations'),
      message: [
        `${method} · ${t(sources.length === 1 ? 'oneSource' : 'sourceCount', { count: sources.length })}`,
        ...sources.map(source => `- ${repository(source)}`),
        '',
        ...table,
        '',
        footer,
      ].join('\n'),
    });
    const actions = [];
    if (Object.keys(additions).length) {
      actions.push({ title: t('onlyNewFields'), value: 'apply', description: t('keepConfigured') });
    }
    actions.push(
      { title: t('replaceWithRecommendations'), value: 'replace', description: t('overwriteConfigured') },
      { title: t('tryAnotherCard'), value: 'source' },
      { title: t('cancel'), value: 'cancel' },
    );
    const choice = await dialog.select({ title: t('applyRecommendations'), options: actions });
    if (choice === 'apply' && Object.keys(additions).length) {
      return { path: 'sampling.import', key: model.id, value: additions };
    }
    if (choice === 'replace') {
      return { path: 'sampling.replace', key: model.id, value: recommended };
    }
    if (choice !== 'source') return NO_CHANGE;

    const source = await dialog.prompt({
      title: t('modelCard'),
      description: t('modelCardHint'),
      value: recommendation.candidates?.[0]?.repo ?? '',
    });
    if (!source?.trim()) return NO_CHANGE;
    try {
      recommendation = await rpc.getSamplingRecommendations({ model: model.id, source: source.trim() });
    } catch (error) {
      await dialog.alert({ title: t('readCardError'), message: formatError(t, error) });
      continue;
    }
    recommended = recommendedModes();
    additions = newSamplingValues(recommended, current, overrides);
  }
}

/** @param {Translate} t */
async function editSamplingFields(dialog, model, mode, saved, t) {
  // llama.cpp exposes float32 defaults, which can include insignificant decimals.
  const defaults = Object.fromEntries(Object.entries(model.defaults).map(([field, value]) => [
    field, Number(value.toPrecision(7)),
  ]));
  const title = model.hasNone ? `${model.name} · ${t(mode === 'thinking' ? 'thinking' : 'noThinking')}` : model.name;
  const options = Object.keys(SAMPLING_FIELDS).map(field => ({
    title: field === 'temperature' ? t('temperature') : field,
    value: field,
    description: saved?.[field] !== undefined ? `${saved[field]} · ${t('modified')}`
      : defaults[field] !== undefined ? `${defaults[field]} · ${t('server')}` : t('defaultUnavailable'),
  }));
  for (;;) {
    const field = await dialog.select({ title, options });
    if (!Object.hasOwn(SAMPLING_FIELDS, field)) return NO_CHANGE;
    const inherited = defaults[field];
    const previous = saved?.[field];
    const raw = await dialog.prompt({
      title: field === 'temperature' ? t('temperature') : field,
      description: t('useServerDefault'),
      value: String(previous ?? inherited ?? ''),
    });
    if (raw === undefined) continue;
    const text = raw.trim().replace(',', '.');
    const value = text === '' ? null : Number(text);
    if (value !== null && (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !validSamplingValue(field, value))) {
      await dialog.alert({ title: t('invalidParameter'), message: t('invalidFieldValue', { field, value: raw }) });
      continue;
    }
    if (value === previous || (previous === undefined && (value === null || value === inherited))) continue;
    return { key: model.id, value: { mode, field, value } };
  }
}
