/**
 * Modelo puro de las opciones para la página de ajustes de OpenCode
 * Desktop. Sin dependencias del host: replica la semántica de los
 * editores imperativos de lib/options-menu.js para que la página GUI
 * envíe exactamente los mismos parches por RPC que la TUI.
 */

import { newSamplingValues, samplingValues, validSamplingValue } from './sampling.js';
import { LEVEL, describeValue, isValidLevel, originOf, parseBudget } from './options-menu.js';

export { isValidLevel };

const SAMPLING_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

/**
 * Descripción de fila exactamente como en la lista del menú TUI:
 * «valor · origen · ayuda»; las páginas solo llevan su ayuda.
 * @param {{key:string,kind:string,help?:string}} param @param {any} snapshot @param {Function} t @param {Intl.DisplayNames} names
 */
export function optionDescription(param, snapshot, t, names) {
  if (param.kind === 'page' || param.kind === 'reset') return param.help ? t(param.help) : '';
  const detail = param.help ? t(param.help) : '';
  return [describeValue(param, snapshot, t, names), originOf(snapshot, param.key, t), detail]
    .filter(Boolean)
    .join(' · ');
}

/** @param {any} snapshot @param {string} path */
export function effectiveValue(snapshot, path) {
  const found = path.split('.').reduce((current, key) => current?.[key], snapshot?.effective);
  if (path === 'compaction.reasoning') return found ?? true;
  if (path === 'language') return found ?? 'auto';
  return found;
}

/** @param {{min?:number,max?:number,valid?:(value:number)=>boolean}} param @param {unknown} raw */
export function numberPatch(param, raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { error: true };
  const value = Number(text);
  const valid = Number.isSafeInteger(value)
    && value >= (param.min ?? Number.MIN_SAFE_INTEGER)
    && value <= (param.max ?? Number.MAX_SAFE_INTEGER)
    && (param.valid ? param.valid(value) : true);
  return valid ? { value } : { error: true };
}

/** @param {unknown} raw @param {string} field @param {number|undefined} previous @param {number|undefined} inherited */
export function samplingFieldPatch(raw, field, previous, inherited) {
  const text = String(raw ?? '').trim().replace(',', '.');
  const value = text === '' ? null : Number(text);
  if (value !== null && (!SAMPLING_NUMBER.test(text) || !validSamplingValue(field, value))) {
    return { error: true };
  }
  if (value === previous || (previous === undefined && (value === null || value === inherited))) {
    return { noop: true };
  }
  return { value };
}

/** @param {unknown} raw @param {number|undefined} current @param {number|undefined} configured */
export function budgetPatch(raw, current, configured) {
  const value = parseBudget(raw);
  if (value === undefined) return { error: true };
  if (value === current || (value === null && configured === undefined)) return { noop: true };
  return { value };
}

/** Añade un nivel sin toggle: duplicado o inválido devuelve `null` (sin cambios). @param {string[]} levels @param {unknown} level */
export function addLevel(levels, level) {
  if (!isValidLevel(level) || levels.includes(level)) return null;
  return [...levels, level];
}

/** @param {unknown} raw */
export function levelsPatch(raw) {
  const levels = [];
  for (const part of String(raw ?? '').split(',')) {
    const level = part.trim();
    if (!level) continue;
    if (!LEVEL.test(level)) return { error: true };
    if (!levels.includes(level)) levels.push(level);
  }
  return { value: levels };
}

/** @param {any} snapshot @param {string[]} detectedIds */
export function modelLevelIds(snapshot, detectedIds = []) {
  const ids = [
    ...Object.keys(snapshot?.effective?.reasoning?.models ?? {}),
    ...Object.keys(snapshot?.config?.reasoning?.models ?? {}),
    ...(snapshot?.samplingModels ?? []).map(model => model.id),
    ...(snapshot?.detectedVariants ?? []).map(variant => variant.model),
    ...detectedIds,
  ];
  return [...new Set(ids)];
}

/** @param {any} reasoning @param {{id:string}[]} detected flat variants detected in models */
export function budgetLevels(reasoning, detected = []) {
  return [...new Set([
    ...detected.map(variant => variant.id),
    ...(reasoning?.levels ?? []),
    ...Object.values(reasoning?.models ?? {}).flat(),
    ...Object.keys(reasoning?.budgets ?? {}),
  ])];
}

/** @param {{hasNone?:boolean}} model @param {any} recommendation @param {any} current @param {any} overrides */
export function importPlan(model, recommendation, current, overrides) {
  const modes = model.hasNone ? ['thinking', 'noThinking'] : ['thinking'];
  const recommended = Object.fromEntries(modes
    .map(mode => [mode, samplingValues(recommendation?.profiles?.[mode])])
    .filter(([, values]) => Object.keys(values).length));
  return { recommended, additions: newSamplingValues(recommended, current, overrides) };
}
