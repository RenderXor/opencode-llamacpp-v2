/**
 * Pure helpers for llama.cpp router discovery. No dependencies on OpenCode.
 * An explicit or effective context always wins. When none is configured, the
 * GGUF `context_length` is the best available default; `fallbackContext` is
 * only for servers that do not report it.
 */

import { variantsFor, compactionReasoning, flagValue, isResident, toPositiveInt as positiveInt } from './reasoning.js';
import { MessageError, resolveLocale, translator } from './i18n.js';

export { flagValue };

export const DEFAULT_CONTEXT = 131072;

/** @param {string} input */
export function normalizeBaseURL(input) {
  const url = new URL(String(input).trim());
  if (!['http:', 'https:'].includes(url.protocol)) throw new MessageError('invalidServerProtocol');
  if (url.username || url.password || url.search || url.hash) {
    throw new MessageError('invalidServerUrl');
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

export function detectServerKind(health, props) {
  if (health?.service === 'strata' || /^strata(?:\s|$)/i.test(props?.build_info ?? '')) return 'strata';
  if (props?.role === 'router' || typeof props?.models_autoload === 'boolean' || positiveInt(props?.max_instances)) return 'llamacpp';
  return undefined;
}

export function serverHealthURL(baseURL) {
  const url = new URL(baseURL);
  url.pathname = url.pathname.replace(/\/v1\/?$/, '') + '/health';
  return url.toString();
}

export function serverModelsURL(baseURL, kind, options = {}) {
  return kind === 'strata' ? `${baseURL.replace(/\/+$/, '')}/models` : routerModelsURL(baseURL, options);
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
      throw new MessageError('invalidRouterRole', { role: props.role });
    }
    return;
  }
  if (props.autoload !== undefined || props.maxInstances !== undefined) return;
  throw new MessageError('unknownRouterRole');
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
    ['--no-kv-unified', '-no-kvu'],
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
  // `--ctx-size 0` or an absent flag uses the trained context as the total KV size.
  const trained = positiveInt(model?.context_length);
  if (trained) return { context: trained, source: 'trained-context', perSlot: false };
  return { context: null, source: 'unknown', perSlot: false };
}

const MODALITIES = ['text', 'image', 'audio', 'video', 'pdf', 'decisions'];

/** @param {unknown} input @param {string[]} fallback */
function modalities(input, fallback) {
  if (!Array.isArray(input)) return fallback;
  const allowed = new Set(MODALITIES);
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
  return MODALITIES.filter(name => set.has(name));
}

/**
 * @param {Record<string,any>} model
 * @param {{outputTokens?:number, fallbackContext?:number, reasoning?:Record<string,any>, caps?:Record<string,any>, props?:Record<string,any>}} options
 */
function modelHint(model) {
  const preset = typeof model?.status?.preset === 'string' ? model.status.preset : '';
  const path = flagValue(model?.status?.args, ['--model', '-m']) ?? /^\s*model\s*=\s*(.+)$/m.exec(preset)?.[1];
  if (typeof path !== 'string') return undefined;
  const file = path.split(/[\\/]/).pop() ?? '';
  const name = file.replace(/\.gguf$/i, '')
    .replace(/[-_.](?:UD[-_]?)?(?:Q\d[\w.-]*|IQ\d[\w.-]*|F16|BF16|MXFP4)$/i, '');
  return name || undefined;
}

export function mapModel(model, options = {}) {
  const t = translator(resolveLocale(options.language));
  if (!model || typeof model.id !== 'string' || !model.id.trim() || model.id.includes('#')) {
    return { error: t('invalidModelId') };
  }
  const state = model?.status?.value;
  if (state === 'downloading' || state === 'incomplete') {
    return { error: t('modelNotDownloaded', { model: model.id }) };
  }
  if (model?.status?.failed === true) {
    return { error: t('previousLoadFailed', { model: model.id }) };
  }
  const props = options.props?.[model.id];
  const fallbackContext = Number.isSafeInteger(options.fallbackContext) && options.fallbackContext >= 0
    ? options.fallbackContext : DEFAULT_CONTEXT;
  const context = configuredContext(model, props);
  let contextValue = context.context ?? fallbackContext;
  if (!contextValue) return { error: t('missingModelContext', { model: model.id }) };

  // --parallel divides the total KV cache unless the slots share a unified buffer.
  // Contexts already expressed per slot (meta.n_ctx, /props n_ctx) are not divided.
  const slots = parallelSlots(model, props);
  const unified = kvUnified(model);
  if (slots > 1 && unified !== true && !context.perSlot) {
    contextValue = Math.max(1, Math.floor(contextValue / slots));
  }

  const input = inputModalities(model, props);
  const output = modalities(model.architecture?.output_modalities, ['text']);
  // The generic chat route cannot serve decision-only or audio-only models.
  if (!output.includes('text')) return { error: t('notTextOutput', { model: model.id }) };
  const requestedOutput = positiveInt(options.outputTokens) ?? 32000;
  const nPredict = positiveInt(flagValue(model.status?.args, ['--n-predict', '-n']) ?? iniValue(model.status?.preset, 'n-predict'));
  const outputLimit = Math.min(contextValue, requestedOutput, nPredict ?? Number.MAX_SAFE_INTEGER);
  const name = (typeof model.name === 'string' && model.name.trim()) ? model.name.trim() : model.id;
  const reasoningFormat = (flagValue(model.status?.args, ['--reasoning-format'])
    ?? iniValue(model.status?.preset, 'reasoning-format')
    ?? 'auto').toLowerCase();
  const exposesReasoning = ['auto', 'deepseek', 'deepseek-legacy'].includes(reasoningFormat);
  return {
    id: model.id,
    name,
    context: contextValue,
    contextSource: context.context ? context.source : 'fallback',
    output: outputLimit,
    // llama.cpp can only render tool calls when the Jinja template supports them.
    capabilities: { tools: options.caps?.[model.id]?.tools !== false, input, output, temperature: true },
    // auto, deepseek and deepseek-legacy expose reasoning in reasoning_content.
    compatibility: exposesReasoning
      ? { reasoningField: 'reasoning_content' }
      : undefined,
    variants: variantsFor(model.id, options.caps?.[model.id], options.reasoning),
    compactionReasoning: compactionReasoning(model.id, options.caps?.[model.id], exposesReasoning),
    samplingDefaults: props ? props.sampling : options.caps?.[model.id]?.sampling,
    resident: isResident(model),
    searchName: modelHint(model),
  };
}

/**
 * @param {unknown} payload
 * @param {{outputTokens?:number, fallbackContext?:number}} options
 */
export function parseRouterCatalog(payload, options = {}) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.data)) {
    throw new MessageError('invalidCatalog');
  }
  // A router describes every model with a `status` object, even when unloaded.
  // A single-model server returns a plain OpenAI catalog without it.
  if (payload.data.length && payload.data.every(raw =>
    !raw || typeof raw !== 'object' || !raw.status || typeof raw.status !== 'object')) {
    throw new MessageError('invalidRouterCatalog');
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

export function parseStrataCatalog(payload, options = {}) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.data)) {
    throw new MessageError('invalidCatalog');
  }
  const models = [];
  const skipped = [];
  for (const raw of payload.data) {
    if (raw?.status?.value === 'unloaded' && options.autoload !== true) continue;
    const id = raw?.id;
    const props = options.props?.[id];
    const caps = options.caps?.[id];
    const context = positiveInt(props?.nCtx) ?? positiveInt(raw?.limit?.context)
      ?? positiveInt(raw?.meta?.n_ctx) ?? positiveInt(raw?.context_length)
      ?? positiveInt(raw?.max_model_len) ?? positiveInt(raw?.max_context_length);
    const normalized = { ...raw, status: { value: 'loaded' }, meta: { n_ctx: context } };
    const mapped = mapModel(normalized, { ...options, props: {}, caps: {} });
    if (mapped.error) { skipped.push(mapped.error); continue; }
    if (!mapped.name.endsWith(' (strata)')) mapped.name += ' (strata)';
    mapped.contextSource = context ? 'strata' : 'fallback';
    const limit = positiveInt(raw?.limit?.output) ?? positiveInt(raw?.meta?.llamaswap?.max_output_tokens);
    mapped.output = Math.min(mapped.context, positiveInt(options.outputTokens) ?? 32000, limit ?? Number.MAX_SAFE_INTEGER);
    mapped.capabilities.input = inputModalities(raw, props);
    mapped.capabilities.tools = caps?.tools === true;
    mapped.thinking = caps?.thinking === true;
    mapped.resident = isResident(raw);
    mapped.samplingDefaults = props?.sampling ?? caps?.sampling;
    const verifiedQwen = (options.strataModel?.id === id && options.strataModel?.family === 'qwen4')
      || /^qwen4-35b-a3b-gsq-rco-iq3_xxs$/i.test(id);
    if (verifiedQwen && caps?.thinking && options.reasoning?.enabled !== false) {
      mapped.variants = ['none','low','medium','high'].map(level => ({
        id: level,
        settings: { reasoningEffort: level },
        ...(positiveInt(options.reasoning?.budgets?.[level])
          ? { body: { reasoning_budget_tokens: options.reasoning.budgets[level] } } : {}),
      }));
      mapped.compactionReasoning = { effort: 'none' };
    } else {
      mapped.variants = caps?.supports ? variantsFor(id, { ...caps, thinking: false }, options.reasoning) : [];
      mapped.compactionReasoning = compactionReasoning(id, caps, true);
    }
    models.push(mapped);
  }
  models.sort((a,b)=>a.id.localeCompare(b.id));
  return { models, skipped };
}
