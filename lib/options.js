import { DEFAULT_CONTEXT } from './router.js';
import { normalizeLevels } from './reasoning.js';

export const DEFAULT_OUTPUT = 32000;
export const MAX_REFRESH_SECONDS = 86400;

const REASONING_DEFAULTS = {
  enabled: true,
  cache: true,
  levels: [],
  models: {},
  budgets: {},
};

/** @param {Record<string, unknown>} value */
function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** @param {unknown} value */
function reasoningOptions(value) {
  if (value === false) return { ...REASONING_DEFAULTS, enabled: false };
  if (!isRecord(value)) return { ...REASONING_DEFAULTS };

  const models = {};
  if (isRecord(value.models)) {
    for (const [id, levels] of Object.entries(value.models)) {
      if (!id || !levels) continue;
      const normalized = normalizeLevels(levels);
      if (normalized.length) models[id] = normalized;
    }
  }

  const budgets = {};
  if (isRecord(value.budgets)) {
    for (const [level, budget] of Object.entries(value.budgets)) {
      if (!level || typeof budget !== 'number') continue;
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
 * @returns {{outputTokens:number, fallbackContext:number, interval:number, reasoning:ReturnType<typeof reasoningOptions>}}
 */
export function pluginOptions(options) {
  const opts = options ?? {};
  const outputTokens = Number.isSafeInteger(opts.maxOutputTokens) && opts.maxOutputTokens > 0
    ? opts.maxOutputTokens
    : DEFAULT_OUTPUT;
  const fallbackContext = Number.isSafeInteger(opts.fallbackContext) && opts.fallbackContext >= 0
    ? opts.fallbackContext
    : DEFAULT_CONTEXT;
  const interval = Number.isSafeInteger(opts.refreshIntervalSeconds)
    && opts.refreshIntervalSeconds >= 30
    && opts.refreshIntervalSeconds <= MAX_REFRESH_SECONDS
    ? opts.refreshIntervalSeconds * 1000
    : 0;
  return { outputTokens, fallbackContext, interval, reasoning: reasoningOptions(opts.reasoning) };
}
