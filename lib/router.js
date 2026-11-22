/**
 * Pure helpers for llama.cpp router discovery. No dependencies on OpenCode.
 * The returned context is a configured context, never inferred from the GGUF's training length.
 */

import { variantsFor } from './reasoning.js';

export const DEFAULT_CONTEXT = 131072;

/** @param {string} input */
export function normalizeBaseURL(input) {
  const url = new URL(String(input).trim());
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('La URL debe usar http o https');
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('La URL no debe incluir usuario, contraseña, parámetros ni fragmento');
  }
  const cleanPath = url.pathname.replace(/\/+$/, '');
  url.pathname = cleanPath.endsWith('/v1') ? cleanPath : cleanPath + '/v1';
  return url.toString().replace(/\/+$/, '');
}

/** @param {string} baseURL */
export function routerModelsURL(baseURL) {
  const url = new URL(baseURL);
  // Strip only the final version suffix; preserve a reverse-proxy path prefix.
  url.pathname = url.pathname.replace(/\/v1\/?$/, '') + '/models';
  return url.toString();
}

/** @param {unknown[]} tokens @param {string[]} keys */
export function flagValue(tokens, keys) {
  if (!Array.isArray(tokens)) return undefined;
  let value;
  for (let i = 0; i < tokens.length; i++) {
    const s = tokens[i];
    if (typeof s !== 'string') continue;
    for (const key of keys) {
      if (s === key && typeof tokens[i + 1] === 'string') value = tokens[i + 1];
      if (s.startsWith(`${key}=`)) value = s.slice(key.length + 1);
    }
  }
  return value;
}

/** @param {string} text @param {string} property */
function iniValue(text, property) {
  if (typeof text !== 'string') return undefined;
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`^\\s*${escaped}\\s*=\\s*(.+?)\\s*$`, 'gmi');
  let match, result;
  while ((match = re.exec(text))) {
    result = match[1].split(/[;#]/)[0].trim();
  }
  return result;
}

/** @param {unknown} val */
function positiveInt(val) {
  const n = Number(val);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/** @param {unknown[]} tokens @param {string[]} onKeys @param {string[]} offKeys */
function flagState(tokens, onKeys, offKeys) {
  if (!Array.isArray(tokens)) return undefined;
  let state;
  for (const token of tokens) {
    if (typeof token !== 'string') continue;
    if (onKeys.includes(token)) state = true;
    else if (offKeys.includes(token)) state = false;
  }
  return state;
}

/** @param {string|undefined} value */
function enabledValue(value) {
  if (typeof value !== 'string') return undefined;
  const normalized = value.trim().toLowerCase();
  if (['on', 'true', '1', 'yes', 'enabled'].includes(normalized)) return true;
  if (['off', 'false', '0', 'no', 'disabled'].includes(normalized)) return false;
  return undefined;
}

/** @param {Record<string,any>} model */
function parallelSlots(model) {
  const raw = flagValue(model?.status?.args, ['--parallel', '-np'])
    ?? iniValue(model?.status?.preset, 'parallel');
  const slots = positiveInt(raw);
  return slots && slots > 1 ? slots : 1;
}

/** @param {Record<string,any>} model */
function kvUnified(model) {
  const explicit = flagState(
    model?.status?.args,
    ['--kv-unified', '-kvu'],
    ['--no-kv-unified'],
  );
  if (explicit !== undefined) return explicit;
  return enabledValue(iniValue(model?.status?.preset, 'kv-unified'));
}

/**
 * @param {Record<string,any>} model
 * @returns {{context: number|null, source: string, reason?: string}}
 */
export function configuredContext(model) {
  const args = model?.status?.args;
  const preset = model?.status?.preset;
  const ctxArg = flagValue(args, ['--ctx-size', '-c', '-ctx']);
  const context = positiveInt(ctxArg ?? iniValue(preset, 'ctx-size'));

  // Effective contexts are authoritative for loaded or sleeping instances.
  if (model?.status?.value === 'loaded' || model?.status?.value === 'sleeping') {
    const memoryContext = positiveInt(model?.memory?.effective?.n_ctx);
    if (memoryContext) return { context: memoryContext, source: 'loaded-effective' };
    const metaContext = positiveInt(model?.meta?.n_ctx);
    if (metaContext) return { context: metaContext, source: 'loaded-meta' };
  }
  // --fit only adjusts arguments that were left unset; an explicit context is fixed.
  if (context) return { context, source: 'fixed-preset' };
  return { context: null, source: 'unknown', reason: 'No hay --ctx-size válido' };
}

/** @param {unknown} input @param {string[]} fallback */
function modalities(input, fallback) {
  if (!Array.isArray(input)) return fallback;
  const allowed = new Set(['text', 'image', 'audio', 'video', 'pdf', 'decisions']);
  const result = [...new Set(input.filter(x=>typeof x==='string').map(x=>x.trim().toLowerCase()).filter(x=>allowed.has(x)))];
  return result.length ? result : fallback;
}

/**
 * @param {Record<string,any>} model
 * @param {{outputTokens?:number, fallbackContext?:number, reasoning?:Record<string,any>, caps?:Record<string,any>}} options
 */
export function mapModel(model, options = {}) {
  if (!model || typeof model.id !== 'string' || !model.id.trim() || model.id.includes('#')) {
    return { error: 'Identificador de modelo inválido' };
  }
  const state = model?.status?.value;
  if (state === 'downloading' || state === 'incomplete') {
    return { error: `${model.id}: modelo no descargado` };
  }
  if (model?.status?.failed === true) {
    return { error: `${model.id}: la última carga falló` };
  }
  const fallbackContext = Number.isSafeInteger(options.fallbackContext) && options.fallbackContext >= 0
    ? options.fallbackContext : DEFAULT_CONTEXT;
  const context = configuredContext(model);
  let contextValue = context.context ?? fallbackContext;
  if (!contextValue) return { error: `${model.id}: ${context.reason ?? 'contexto desconocido'}` };

  // --parallel divides the total KV cache unless the slots share a unified buffer.
  // meta.n_ctx already describes the slot context and must not be divided again.
  const slots = parallelSlots(model);
  const unified = kvUnified(model);
  if (slots > 1 && unified !== true && context.source !== 'loaded-meta') {
    contextValue = Math.max(1, Math.floor(contextValue / slots));
  }

  const input = modalities(model.architecture?.input_modalities, ['text']);
  const output = modalities(model.architecture?.output_modalities, ['text']);
  // The generic chat route cannot serve decision-only or audio-only models.
  if (!output.includes('text')) return { error: `${model.id}: no es un modelo de salida de texto` };
  const requestedOutput = positiveInt(options.outputTokens) ?? 32000;
  const nPredict = positiveInt(flagValue(model.status?.args, ['--n-predict', '-n']) ?? iniValue(model.status?.preset, 'n-predict'));
  const outputLimit = Math.min(contextValue, requestedOutput, nPredict ?? Number.MAX_SAFE_INTEGER);
  const name = (typeof model.name === 'string' && model.name.trim()) ? model.name.trim() : model.id;
  const reasoningFormat = (flagValue(model.status?.args, ['--reasoning-format'])
    ?? iniValue(model.status?.preset, 'reasoning-format')
    ?? 'auto').toLowerCase();
  return {
    id: model.id,
    name,
    context: contextValue,
    contextSource: context.context ? context.source : 'fallback',
    output: outputLimit,
    // llama.cpp supports tool calling for chat models through --jinja.
    capabilities: { tools: true, input, output, temperature: true },
    // auto, deepseek and deepseek-legacy expose reasoning in reasoning_content.
    compatibility: ['auto', 'deepseek', 'deepseek-legacy'].includes(reasoningFormat)
      ? { reasoningField: 'reasoning_content' }
      : undefined,
    variants: variantsFor(model.id, options.caps?.[model.id], options.reasoning),
  };
}

/**
 * @param {unknown} payload
 * @param {{outputTokens?:number, fallbackContext?:number}} options
 */
export function parseRouterCatalog(payload, options = {}) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.data)) {
    throw new Error('El servidor no devolvió un objeto JSON con data[]');
  }
  const models = [];
  const skipped = [];
  for (const raw of payload.data) {
    const model = mapModel(raw, options);
    if (model.error) skipped.push(model.error);
    else models.push(model);
  }
  models.sort((a,b)=>a.id.localeCompare(b.id));
  return { models, skipped };
}
