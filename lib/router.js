/**
 * Pure helpers for llama.cpp router discovery. No dependencies on OpenCode.
 * An explicit or effective context always wins. When none is configured, the
 * GGUF `context_length` is the best available default; `fallbackContext` is
 * only for servers that do not report it.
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

/** @param {string} baseURL @param {{reload?:boolean}} [options] */
export function routerModelsURL(baseURL, options = {}) {
  const url = new URL(baseURL);
  // Strip only the final version suffix; preserve a reverse-proxy path prefix.
  url.pathname = url.pathname.replace(/\/v1\/?$/, '') + '/models';
  if (options.reload) url.searchParams.set('reload', '1');
  return url.toString();
}

/** @param {string} baseURL */
export function serverPropsURL(baseURL) {
  const url = new URL(baseURL);
  url.pathname = url.pathname.replace(/\/v1\/?$/, '') + '/props';
  url.search = '';
  url.hash = '';
  return url.toString();
}

/** @param {string} baseURL */
export function serverSSEURL(baseURL) {
  const url = new URL(baseURL);
  url.pathname = url.pathname.replace(/\/v1\/?$/, '') + '/models/sse';
  url.search = '';
  url.hash = '';
  return url.toString();
}

/** @param {string} baseURL @param {string} modelId */
export function serverSlotsURL(baseURL, modelId) {
  const url = new URL(baseURL);
  url.pathname = url.pathname.replace(/\/v1\/?$/, '') + '/slots';
  url.search = '';
  url.hash = '';
  url.searchParams.set('model', modelId);
  return url.toString();
}

/**
 * Router-level `/props` (without `model`): role, autoload and max instances.
 * Older builds may omit some fields, so they are optional.
 * @param {unknown} payload
 */
export function parseServerProps(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const role = typeof payload.role === 'string' ? payload.role : undefined;
  const autoload = typeof payload.models_autoload === 'boolean' ? payload.models_autoload : undefined;
  const maxInstances = positiveInt(payload.max_instances);
  const build = typeof payload.build_info === 'string' ? payload.build_info : undefined;
  if (!role && autoload === undefined && !maxInstances && !build) return null;
  return { role, autoload, maxInstances, build };
}

/**
 * A router reports `role: "router"`, or at least the router-only fields
 * `models_autoload`/`max_instances` on older builds. A single-model server
 * reports none of them and exposes a one-model `/models`, which this plugin
 * cannot use as a catalog.
 * @param {{role?:string, autoload?:boolean, maxInstances?:number}|null|undefined} props
 */
export function assertRouterRole(props) {
  if (!props) return;
  if (props.role) {
    if (props.role !== 'router') {
      throw new Error(`El servidor llama.cpp no está en modo router (role="${props.role}")`);
    }
    return;
  }
  if (props.autoload !== undefined || props.maxInstances !== undefined) return;
  throw new Error('El servidor llama.cpp no está en modo router: /props no incluye role, models_autoload ni max_instances');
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

/** @param {Record<string,any>} model @param {{slots?:number}}|undefined props */
function parallelSlots(model, props) {
  const fromProps = positiveInt(props?.slots);
  if (fromProps) return fromProps;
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
 * @param {{nCtx?:number}}|undefined props
 * @returns {{context: number|null, source: string, perSlot: boolean, reason?: string}}
 */
export function configuredContext(model, props) {
  const state = model?.status?.value;
  // Resident instances report an authoritative context in /props. Its
  // `n_ctx` already describes one slot and must not be divided again.
  if (state === 'loaded' || state === 'sleeping') {
    const propsContext = positiveInt(props?.nCtx);
    if (propsContext) return { context: propsContext, source: 'loaded-props', perSlot: true };
    const memoryContext = positiveInt(model?.memory?.effective?.n_ctx);
    if (memoryContext) return { context: memoryContext, source: 'loaded-effective', perSlot: false };
    const metaContext = positiveInt(model?.meta?.n_ctx);
    if (metaContext) return { context: metaContext, source: 'loaded-meta', perSlot: true };
  }
  const args = model?.status?.args;
  const preset = model?.status?.preset;
  const ctxArg = flagValue(args, ['--ctx-size', '-c', '-ctx']);
  const context = positiveInt(ctxArg ?? iniValue(preset, 'ctx-size'));
  // --fit only adjusts arguments that were left unset; an explicit context is fixed.
  if (context) return { context, source: 'fixed-preset', perSlot: false };
  // With `--models-memory-margin`, the router measures the context that `--fit`
  // would pick. It is a total KV size, so it is divided by slots when needed.
  const memoryMax = positiveInt(model?.memory?.max?.n_ctx);
  if (memoryMax) return { context: memoryMax, source: 'memory-max', perSlot: false };
  // `--ctx-size 0` or an absent flag means "use the model's trained context".
  // `context_length` is per sequence, so it must not be divided by slots.
  const trained = positiveInt(model?.context_length);
  if (trained) return { context: trained, source: 'trained-context', perSlot: true };
  return { context: null, source: 'unknown', perSlot: false, reason: 'No hay --ctx-size válido' };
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
 * @param {{modalities?:Record<string,boolean>}}|undefined props
 */
function inputModalities(model, props) {
  const base = modalities(model.architecture?.input_modalities, ['text']);
  if (!props?.modalities) return base;
  const set = new Set(base);
  for (const name of ['image', 'audio', 'video']) {
    const value = props.modalities[name];
    if (value === true) set.add(name);
    else if (value === false) set.delete(name);
  }
  set.add('text');
  return ['text', 'image', 'audio', 'video', 'pdf', 'decisions'].filter(name => set.has(name));
}

/**
 * @param {Record<string,any>} model
 * @param {{outputTokens?:number, fallbackContext?:number, reasoning?:Record<string,any>, caps?:Record<string,any>, props?:Record<string,any>}} options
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
  const props = options.props?.[model.id];
  const fallbackContext = Number.isSafeInteger(options.fallbackContext) && options.fallbackContext >= 0
    ? options.fallbackContext : DEFAULT_CONTEXT;
  const context = configuredContext(model, props);
  let contextValue = context.context ?? fallbackContext;
  if (!contextValue) return { error: `${model.id}: ${context.reason ?? 'contexto desconocido'}` };

  // --parallel divides the total KV cache unless the slots share a unified buffer.
  // Contexts already expressed per slot (meta.n_ctx, /props n_ctx, context_length)
  // must not be divided again.
  const slots = parallelSlots(model, props);
  const unified = kvUnified(model);
  if (slots > 1 && unified !== true && !context.perSlot) {
    contextValue = Math.max(1, Math.floor(contextValue / slots));
  }

  const input = inputModalities(model, props);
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
    // llama.cpp can only render tool calls when the Jinja template supports them.
    capabilities: { tools: options.caps?.[model.id]?.tools !== false, input, output, temperature: true },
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
  // A router describes every model with a `status` object, even when unloaded.
  // A single-model server returns a plain OpenAI catalog without it.
  if (payload.data.length && payload.data.every(raw =>
    !raw || typeof raw !== 'object' || !raw.status || typeof raw.status !== 'object')) {
    throw new Error('El servidor no parece estar en modo router: /models no incluye status por modelo');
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
