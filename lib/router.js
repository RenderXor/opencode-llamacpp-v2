/**
 * Pure helpers for llama.cpp router discovery. No dependencies on OpenCode.
 * The returned context is a configured context, never inferred from the GGUF's training length.
 */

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

/**
 * @param {Record<string,any>} model
 * @returns {{context: number|null, source: string, reason?: string}}
 */
export function configuredContext(model) {
  const args = model?.status?.args;
  const preset = model?.status?.preset;
  const ctxArg = flagValue(args, ['--ctx-size', '-c', '-ctx']);
  const context = positiveInt(ctxArg ?? iniValue(preset, 'ctx-size'));

  // Effective contexts are authoritative only for currently loaded instances.
  if (model?.status?.value === 'loaded') {
    const effective = positiveInt(model?.memory?.effective?.n_ctx) ?? positiveInt(model?.meta?.n_ctx);
    if (effective) return { context: effective, source: 'loaded-effective' };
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
 * @param {{outputTokens?:number, fallbackContext?:number}} options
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
  const contextValue = context.context ?? fallbackContext;
  if (!contextValue) return { error: `${model.id}: ${context.reason ?? 'contexto desconocido'}` };
  const input = modalities(model.architecture?.input_modalities, ['text']);
  const output = modalities(model.architecture?.output_modalities, ['text']);
  // The generic chat route cannot serve decision-only or audio-only models.
  if (!output.includes('text')) return { error: `${model.id}: no es un modelo de salida de texto` };
  const requestedOutput = positiveInt(options.outputTokens) ?? 32000;
  const nPredict = positiveInt(flagValue(model.status?.args, ['--n-predict', '-n']) ?? iniValue(model.status?.preset, 'n-predict'));
  const outputLimit = Math.min(contextValue, requestedOutput, nPredict ?? Number.MAX_SAFE_INTEGER);
  const name = (typeof model.name === 'string' && model.name.trim()) ? model.name.trim() : model.id;
  const reasoningFormat = flagValue(model.status?.args, ['--reasoning-format']) ?? iniValue(model.status?.preset, 'reasoning-format');
  return {
    id: model.id,
    name,
    context: contextValue,
    contextSource: context.context ? context.source : 'fallback',
    output: outputLimit,
    // llama.cpp supports tool calling for chat models through --jinja.
    capabilities: { tools: true, input, output, temperature: true },
    // No speculative reasoning flags/variants. Add compatibility only when explicitly set.
    compatibility: ['deepseek', 'deepseek-legacy'].includes(reasoningFormat) ? { reasoningField: 'reasoning_content' } : undefined,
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
