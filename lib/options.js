import { DEFAULT_CONTEXT } from './router.js';

export const DEFAULT_OUTPUT = 32000;
export const MAX_REFRESH_SECONDS = 86400;

/**
 * Resuelve las opciones del plugin aplicando los valores por defecto.
 * Las opciones declaradas en opencode.jsonc tienen prioridad.
 *
 * @param {Record<string, unknown>|undefined} options
 * @returns {{outputTokens:number, fallbackContext:number, interval:number}}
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
  return { outputTokens, fallbackContext, interval };
}
