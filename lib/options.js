import { createHash } from 'node:crypto';
import { DEFAULT_CONTEXT } from './router.js';
import { normalizeLevels } from './reasoning.js';
import { SAMPLING_FIELDS, SAMPLING_MODES, mergeSamplingProfiles, newSamplingValues, samplingOverrides, samplingProfiles, validSamplingValue } from './sampling.js';
import { isLanguage, MessageError } from './i18n.js';

export const DEFAULT_OUTPUT = 32000;
export const MIN_REFRESH_SECONDS = 30;
export const MAX_REFRESH_SECONDS = 86400;
export const OPTIONS_VERSION = 1;

function defaultReasoning() {
  return { enabled: true, cache: true, levels: [], models: {}, budgets: {} };
}

/** @param {Record<string, unknown>} value */
function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** @param {unknown} value */
function reasoningOptions(value) {
  if (value === false) return { ...defaultReasoning(), enabled: false };
  if (!isRecord(value)) return defaultReasoning();

  const models = {};
  if (isRecord(value.models)) {
    for (const [id, levels] of Object.entries(value.models)) {
      if (!id || id === '__proto__' || !levels) continue;
      const normalized = normalizeLevels(levels);
      if (normalized.length) models[id] = normalized;
    }
  }

  const budgets = {};
  if (isRecord(value.budgets)) {
    for (const [level, budget] of Object.entries(value.budgets)) {
      if (!level || level === '__proto__' || typeof budget !== 'number') continue;
      if (!Number.isSafeInteger(budget) || budget <= 0) continue;
      budgets[level] = budget;
    }
  }

  return {
    enabled: value.enabled !== false,
    cache: value.cache !== false,
    levels: normalizeLevels(value.levels),
    models,
    budgets,
  };
}

/**
 * Resuelve las opciones del plugin aplicando los valores por defecto.
 * Las opciones declaradas en opencode.jsonc tienen prioridad.
 *
 * @param {Record<string, unknown>|undefined} options
 */
export function pluginOptions(options) {
  const opts = options ?? {};
  const outputTokens = Number.isSafeInteger(opts.maxOutputTokens) && opts.maxOutputTokens > 0
    ? opts.maxOutputTokens
    : DEFAULT_OUTPUT;
  const fallbackContext = Number.isSafeInteger(opts.fallbackContext) && opts.fallbackContext >= 0
    ? opts.fallbackContext
    : DEFAULT_CONTEXT;
  const intervalSeconds = Number.isSafeInteger(opts.refreshIntervalSeconds)
    && (opts.refreshIntervalSeconds === 0
      || (opts.refreshIntervalSeconds >= MIN_REFRESH_SECONDS
        && opts.refreshIntervalSeconds <= MAX_REFRESH_SECONDS))
    ? opts.refreshIntervalSeconds
    : 0;
  return {
    outputTokens,
    fallbackContext,
    interval: intervalSeconds * 1000,
    intervalSeconds,
    reasoning: reasoningOptions(opts.reasoning),
    compaction: { reasoning: opts.compaction?.reasoning !== false },
    strataEnabled: opts.strataEnabled !== false,
    language: isLanguage(opts.language) ? opts.language : 'auto',
    sampling: samplingProfiles(opts.sampling),
  };
}

/** @param {unknown} value */
function isPositiveInt(value) {
  return Number.isSafeInteger(value) && value > 0;
}

/** @param {string[]} left @param {string[]} right */
function sameLevels(left, right) {
  return left.length === right.length && left.every((level, index) => level === right[index]);
}

/** @param {Record<string, unknown>} left @param {Record<string, unknown>} right */
function sameMap(left, right) {
  const serialize = value => JSON.stringify(Object.keys(value).sort().map(key => [key, value[key]]));
  return serialize(left) === serialize(right);
}

/**
 * Combina las opciones de opencode.json con un parche de overrides.
 * Los mapas de reasoning se sustituyen completos.
 * @param {Record<string, unknown>|undefined} base
 * @param {Record<string, unknown>|undefined} patch
 */
export function mergeOptions(base, patch) {
  const source = isRecord(base) ? base : {};
  const changes = isRecord(patch) ? patch : {};
  const merged = { ...source };
  for (const [key, value] of Object.entries(changes)) {
    if (key === 'sampling') merged.sampling = mergeSamplingProfiles(source.sampling, value);
    else if (key !== 'reasoning') merged[key] = value;
  }
  const patchReasoning = changes.reasoning === false
    ? { enabled: false }
    : (isRecord(changes.reasoning) ? changes.reasoning : undefined);
  if (patchReasoning) {
    const baseReasoning = source.reasoning === false
      ? { enabled: false }
      : (isRecord(source.reasoning) ? source.reasoning : {});
    merged.reasoning = { ...baseReasoning, ...patchReasoning };
  }
  return merged;
}

/**
 * Forma canónica editable que viaja por RPC y se guarda en disco.
 * @param {ReturnType<typeof pluginOptions>} options
 */
export function editableOptions(options) {
  return {
    maxOutputTokens: options.outputTokens,
    fallbackContext: options.fallbackContext,
    refreshIntervalSeconds: options.intervalSeconds,
    reasoning: {
      enabled: options.reasoning.enabled,
      cache: options.reasoning.cache,
      levels: [...options.reasoning.levels],
      models: Object.fromEntries(
        Object.entries(options.reasoning.models).map(([id, levels]) => [id, [...levels]]),
      ),
      budgets: { ...options.reasoning.budgets },
    },
    compaction: { ...options.compaction },
    strataEnabled: options.strataEnabled,
    language: options.language,
    sampling: samplingProfiles(options.sampling),
  };
}

/**
 * Descarta escalares editables inválidos en lugar de normalizarlos a 0.
 * @param {Record<string, unknown>} value
 * @param {ReturnType<typeof editableOptions>} base
 */
export function sanitizeEditable(value, base) {
  const source = isRecord(value) ? value : {};
  return {
    maxOutputTokens: isPositiveInt(source.maxOutputTokens) ? source.maxOutputTokens : base.maxOutputTokens,
    fallbackContext: Number.isSafeInteger(source.fallbackContext) && source.fallbackContext >= 0
      ? source.fallbackContext
      : base.fallbackContext,
    refreshIntervalSeconds: Number.isSafeInteger(source.refreshIntervalSeconds)
      && (source.refreshIntervalSeconds === 0
        || (source.refreshIntervalSeconds >= MIN_REFRESH_SECONDS
          && source.refreshIntervalSeconds <= MAX_REFRESH_SECONDS))
      ? source.refreshIntervalSeconds
      : base.refreshIntervalSeconds,
    reasoning: isRecord(source.reasoning) ? source.reasoning : base.reasoning,
    compaction: typeof source.compaction?.reasoning === 'boolean' ? source.compaction : base.compaction,
    strataEnabled: typeof source.strataEnabled === 'boolean' ? source.strataEnabled : base.strataEnabled,
    language: isLanguage(source.language) ? source.language : base.language,
    sampling: isRecord(source.sampling) ? source.sampling : base.sampling,
  };
}

/** Applies one validated edit to an editable copy of the current options. */
export function patchEditable(current, config, { path, key, value }, overrides = {}) {
  const invalid = () => new MessageError('invalidOption');
  const mapField = ['reasoning.models', 'reasoning.budgets', 'sampling', 'sampling.import', 'sampling.replace'].includes(path);
  if (mapField ? typeof key !== 'string' || !key.trim() || key === '__proto__' : key !== undefined) {
    throw invalid();
  }
  switch (path) {
    case 'sampling.import': {
      if (!isRecord(value)) throw invalid();
      const additions = newSamplingValues(value, current.sampling[key], overrides.sampling?.[key]);
      current.sampling = mergeSamplingProfiles(current.sampling, { [key]: additions });
      break;
    }
    case 'sampling.replace': {
      if (!isRecord(value)) throw invalid();
      const profiles = newSamplingValues(value, {}, {});
      if (!Object.keys(profiles).length) throw invalid();
      current.sampling = mergeSamplingProfiles(current.sampling, { [key]: profiles });
      break;
    }
    case 'sampling': {
      if (!isRecord(value) || Object.keys(value).length !== 3) throw invalid();
      const { mode, field, value: number } = value;
      if (typeof mode !== 'string' || !Object.hasOwn(SAMPLING_MODES, mode)
        || typeof field !== 'string' || !Object.hasOwn(SAMPLING_FIELDS, field)
        || (number !== null && !validSamplingValue(field, number))) throw invalid();
      const model = Object.hasOwn(current.sampling, key) ? current.sampling[key] : {};
      const profile = model[mode] ?? {};
      if (number === null) delete profile[field];
      else profile[field] = number;
      if (Object.keys(profile).length) model[mode] = profile;
      else delete model[mode];
      if (Object.keys(model).length) current.sampling[key] = model;
      else delete current.sampling[key];
      break;
    }
    case 'maxOutputTokens':
    case 'fallbackContext':
    case 'refreshIntervalSeconds':
      if (sanitizeEditable({ [path]: value }, current)[path] !== value) throw invalid();
      current[path] = value;
      break;
    case 'reasoning.enabled':
    case 'reasoning.cache':
      if (typeof value !== 'boolean') throw invalid();
      current.reasoning[path === 'reasoning.enabled' ? 'enabled' : 'cache'] = value;
      break;
    case 'strataEnabled':
      if (typeof value !== 'boolean') throw invalid();
      current.strataEnabled = value;
      break;
    case 'compaction.reasoning':
      if (typeof value !== 'boolean') throw invalid();
      current.compaction.reasoning = value;
      break;
    case 'language':
      if (!isLanguage(value)) throw invalid();
      current.language = value;
      break;
    case 'reasoning.levels':
    case 'reasoning.models': {
      const levels = normalizeLevels(value);
      if (mapField && value === null) {
        if (Object.hasOwn(config.reasoning.models, key)) current.reasoning.models[key] = config.reasoning.models[key];
        else delete current.reasoning.models[key];
      } else {
        if (!Array.isArray(value) || levels.length !== value.length || (mapField && !levels.length)) throw invalid();
        if (mapField) current.reasoning.models[key] = levels;
        else current.reasoning.levels = levels;
      }
      break;
    }
    case 'reasoning.budgets':
      if (normalizeLevels([key])[0] !== key || (value !== null && !isPositiveInt(value))) throw invalid();
      if (value === null) delete current.reasoning.budgets[key];
      else current.reasoning.budgets[key] = value;
      break;
    default:
      throw invalid();
  }
  return current;
}

/**
 * Diff mínimo contra la configuración. Solo se guarda lo que cambia.
 * @param {ReturnType<typeof editableOptions>} base
 * @param {ReturnType<typeof editableOptions>} effective
 */
export function overridesFrom(base, effective) {
  const overrides = {};
  const sampling = samplingOverrides(base.sampling, effective.sampling);
  if (Object.keys(sampling).length) overrides.sampling = sampling;
  if (effective.maxOutputTokens !== base.maxOutputTokens) overrides.maxOutputTokens = effective.maxOutputTokens;
  if (effective.fallbackContext !== base.fallbackContext) overrides.fallbackContext = effective.fallbackContext;
  if (effective.refreshIntervalSeconds !== base.refreshIntervalSeconds) {
    overrides.refreshIntervalSeconds = effective.refreshIntervalSeconds;
  }
  const reasoning = {};
  if (effective.reasoning.enabled !== base.reasoning.enabled) reasoning.enabled = effective.reasoning.enabled;
  if (effective.reasoning.cache !== base.reasoning.cache) reasoning.cache = effective.reasoning.cache;
  if (!sameLevels(effective.reasoning.levels, base.reasoning.levels)) {
    reasoning.levels = [...effective.reasoning.levels];
  }
  if (!sameMap(effective.reasoning.models, base.reasoning.models)) {
    reasoning.models = Object.fromEntries(
      Object.entries(effective.reasoning.models).map(([id, levels]) => [id, [...levels]]),
    );
  }
  if (!sameMap(effective.reasoning.budgets, base.reasoning.budgets)) {
    reasoning.budgets = { ...effective.reasoning.budgets };
  }
  if (Object.keys(reasoning).length) overrides.reasoning = reasoning;
  if (effective.compaction.reasoning !== base.compaction.reasoning) overrides.compaction = { ...effective.compaction };
  if (effective.strataEnabled !== base.strataEnabled) overrides.strataEnabled = effective.strataEnabled;
  if (effective.language !== base.language) overrides.language = effective.language;
  return overrides;
}

/**
 * Descarta overrides corruptos o desconocidos. Un array o mapa vacío es una
 * limpieza explícita y se conserva.
 * @param {unknown} value
 */
export function sanitizeOverrides(value) {
  if (!isRecord(value)) return {};
  const overrides = {};
  if (isLanguage(value.language)) overrides.language = value.language;
  if (typeof value.compaction?.reasoning === 'boolean') overrides.compaction = { reasoning: value.compaction.reasoning };
  if (typeof value.strataEnabled === 'boolean') overrides.strataEnabled = value.strataEnabled;
  if (isRecord(value.sampling)) overrides.sampling = samplingProfiles(value.sampling, true);
  if (isPositiveInt(value.maxOutputTokens)) overrides.maxOutputTokens = value.maxOutputTokens;
  if (Number.isSafeInteger(value.fallbackContext) && value.fallbackContext >= 0) {
    overrides.fallbackContext = value.fallbackContext;
  }
  if (Number.isSafeInteger(value.refreshIntervalSeconds)
    && (value.refreshIntervalSeconds === 0
      || (value.refreshIntervalSeconds >= MIN_REFRESH_SECONDS
        && value.refreshIntervalSeconds <= MAX_REFRESH_SECONDS))) {
    overrides.refreshIntervalSeconds = value.refreshIntervalSeconds;
  }
  if (isRecord(value.reasoning)) {
    const reasoning = {};
    if (typeof value.reasoning.enabled === 'boolean') reasoning.enabled = value.reasoning.enabled;
    if (typeof value.reasoning.cache === 'boolean') reasoning.cache = value.reasoning.cache;
    if (Array.isArray(value.reasoning.levels)) reasoning.levels = normalizeLevels(value.reasoning.levels);
    if (isRecord(value.reasoning.models)) {
      const models = {};
      for (const [id, levels] of Object.entries(value.reasoning.models)) {
        if (!id || id === '__proto__') continue;
        const normalized = normalizeLevels(levels);
        if (normalized.length) models[id] = normalized;
      }
      reasoning.models = models;
    }
    if (isRecord(value.reasoning.budgets)) {
      const budgets = {};
      for (const [level, budget] of Object.entries(value.reasoning.budgets)) {
        if (level && level !== '__proto__' && isPositiveInt(budget)) budgets[level] = budget;
      }
      reasoning.budgets = budgets;
    }
    if (Object.keys(reasoning).length) overrides.reasoning = reasoning;
  }
  return overrides;
}

/** @param {Record<string, unknown>} patch */
export function encodeOverrides(patch) {
  return { version: OPTIONS_VERSION, values: sanitizeOverrides(patch) };
}

/** @param {unknown} stored */
export function decodeOverrides(stored) {
  if (!isRecord(stored) || stored.version !== OPTIONS_VERSION) return {};
  return sanitizeOverrides(stored.values);
}

/** @param {{directory?:string, project?:{canonical?:string}}|undefined} location */
export function locationKey(location) {
  return optionsKey(location?.project?.canonical ?? location?.directory);
}

/** @param {string|undefined} directory */
export function optionsKey(directory) {
  let normalized = (typeof directory === 'string' ? directory : '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '');
  // Windows paths are case-insensitive (`C:\Repo` ≡ `c:\repo`); POSIX paths are not.
  if (/^[a-zA-Z]:\//.test(normalized) || normalized.startsWith('//')) {
    normalized = normalized.toLowerCase();
  }
  return `options-v1:${createHash('sha256').update(normalized).digest('hex').slice(0, 16)}`;
}
