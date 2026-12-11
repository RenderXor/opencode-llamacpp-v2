/**
 * Pure helpers for llama.cpp reasoning capabilities and OpenCode variants.
 * No dependencies on OpenCode.
 */

import { createHash } from 'node:crypto';
import { SAMPLING_FIELDS, samplingValues } from './sampling.js';

export const CACHE_VERSION = 1;
export const CACHE_KEY = 'reasoning-cache-v1';

// Variant IDs become part of `provider/model#variant`, so keep them URL-safe.
const LEVEL = /^[a-z0-9][a-z0-9_-]{0,31}$/i;

/** @param {unknown} value */
export function normalizeLevels(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const result = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const level = item.trim();
    if (!LEVEL.test(level) || seen.has(level)) continue;
    seen.add(level);
    result.push(level);
  }
  return result;
}

/**
 * A loaded or sleeping instance still answers /props and knows its chat template.
 * An unloaded model has no resident instance to ask.
 * @param {Record<string, any>} model
 */
export function isResident(model) {
  return model?.status?.value === 'loaded' || model?.status?.value === 'sleeping';
}

/** @param {unknown} value */
export function toPositiveInt(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/**
 * Reads the reasoning capabilities returned by `GET /props`.
 * Returns null when llama.cpp did not provide them.
 * @param {unknown} payload
 */
export function parseCaps(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const caps = payload.chat_template_caps;
  if (!caps || typeof caps !== 'object' || Array.isArray(caps)) return null;
  const template = typeof payload.chat_template === 'string' ? payload.chat_template : '';
  // Keep the existing variant heuristic. Compaction needs evidence of a
  // template control, rather than a mention in documentation or a comment.
  const controls = template.replace(/{#[\s\S]*?#}/g, '');
  const thinkingToggle = /{%[-+]?\s*(?:if|elif|set)\b[^%]*\benable_thinking\b/.test(controls);
  // Some templates use an explicit `thinking` kwarg in preference to
  // `enable_thinking` (e.g. the DeepSeek V4 template).
  const thinkingAlias = /{%[-+]?\s*if\s+not\s+thinking\s+is\s+defined\s*[-+]?%}\s*(?:{%[-+]?\s*if\s+enable_thinking\s+is\s+defined\s*[-+]?%}\s*)?{%[-+]?\s*set\s+thinking\s*=\s*enable_thinking\b/.test(controls);
  // The R1-style generation prompt opens <think>, and the parser recognizes
  // </think> as its end. llama.cpp can force that end with a zero budget.
  const thinkingBlock = /<｜Assistant｜><think>/.test(controls) && controls.includes('</think>');
  // Harmony prints the effort as an instruction; "none" is not a switch.
  const effortHint = /["']Reasoning: ["']\s*\+\s*reasoning_effort\b/.test(controls)
    && controls.includes('<|channel|>analysis<|message|>');
  return {
    supports: caps.supports_reasoning_effort === true,
    levels: normalizeLevels(caps.reasoning_effort_levels),
    rejected: normalizeLevels(caps.reasoning_effort_rejected),
    // Thinking can be toggled independently of the available effort levels.
    // Mentions inside Jinja comments (stripped into `controls`) do not count.
    thinking: /\benable_thinking\b/.test(controls),
    ...(template ? { templateControls: {
      thinkingToggle, thinkingBlock, effortHint, ...(thinkingAlias ? { thinkingAlias } : {}),
    } } : {}),
    // `supports_tools=false` or `supports_tool_calls=false` means the template
    // cannot render tool calls; both default to true in llama.cpp.
    tools: caps.supports_tools !== false && caps.supports_tool_calls !== false,
    build: typeof payload.build_info === 'string' ? payload.build_info : undefined,
  };
}

/**
 * Reads the per-model properties returned by `GET /props?model=<id>`.
 * `default_generation_settings.n_ctx` is the context per slot, and
 * `total_slots` is the number of parallel slots. Both are authoritative
 * for a resident instance and avoid parsing `status.args`.
 * @param {unknown} payload
 */
export function parseProps(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const caps = parseCaps(payload);
  const nCtx = toPositiveInt(payload.default_generation_settings?.n_ctx)
    ?? toPositiveInt(payload.meta?.n_ctx);
  const slots = toPositiveInt(payload.total_slots);
  const modalities = parseModalityFlags(payload.modalities);
  const build = typeof payload.build_info === 'string' ? payload.build_info : undefined;
  const generation = payload.default_generation_settings;
  const sampling = samplingValues(generation?.params ?? generation);
  const hasSampling = Object.keys(sampling).length > 0;
  if (!caps && !nCtx && !slots && !modalities && !build && !hasSampling) return null;
  return { caps, nCtx, slots, modalities, build, ...(hasSampling ? { sampling } : {}) };
}

/** @param {unknown} value */
function parseModalityFlags(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const flags = {};
  if (typeof value.vision === 'boolean') flags.image = value.vision;
  if (typeof value.audio === 'boolean') flags.audio = value.audio;
  if (typeof value.video === 'boolean') flags.video = value.video;
  return Object.keys(flags).length ? flags : undefined;
}

/**
 * Builds OpenCode variants for one model.
 * Discovered capabilities always win. The configured levels are only a fallback
 * for models whose capabilities are unknown.
 * @param {string} modelId
 * @param {{supports?:boolean, levels?:string[], rejected?:string[]}|null|undefined} caps
 * @param {Record<string, any>|undefined} reasoning
 */
// Same token budgets as llama.cpp's WebUI for templates without effort levels.
export const DEFAULT_THINKING_BUDGETS = { low: 512, medium: 2048, high: 8192 };

function withBudgets(variants, reasoning, defaults = {}) {
  const configured = reasoning?.budgets && typeof reasoning.budgets === 'object'
    ? reasoning.budgets
    : {};
  const budgets = { ...defaults, ...configured };
  return variants.map(variant => {
    const budget = Number(budgets[variant.id]);
    if (!Number.isSafeInteger(budget) || budget <= 0) return variant;
    return { ...variant, body: { ...(variant.body ?? {}), reasoning_budget_tokens: budget } };
  });
}

export function variantsFor(modelId, caps, reasoning = {}) {
  if (reasoning?.enabled === false) return [];

  const thinkingOff = caps?.thinking === true
    ? { id: 'none', body: { chat_template_kwargs: { enable_thinking: false } } }
    : undefined;

  let levels;
  if (caps && typeof caps === 'object') {
    const rejected = new Set(normalizeLevels(caps.rejected));
    levels = normalizeLevels(caps.levels).filter(level => !rejected.has(level));
    // No effort levels: mirror the WebUI by turning thinking on and capping it
    // with token budgets. `max` leaves the server budget untouched.
    if (!levels.length && thinkingOff) {
      return [thinkingOff, ...withBudgets([
        { id: 'low', body: { chat_template_kwargs: { enable_thinking: true } } },
        { id: 'medium', body: { chat_template_kwargs: { enable_thinking: true } } },
        { id: 'high', body: { chat_template_kwargs: { enable_thinking: true } } },
        { id: 'max', body: { chat_template_kwargs: { enable_thinking: true } } },
      ], reasoning, DEFAULT_THINKING_BUDGETS)];
    }
    // A loaded model answered: do not guess levels it explicitly lacks.
    // The same applies when every advertised level was rejected: the model
    // answered, so configured fallback levels must not override that answer.
    if (!levels.length && caps.supports !== undefined) return [];
  }
  if (!levels?.length) {
    const perModel = Array.isArray(reasoning?.models?.[modelId])
      ? reasoning.models[modelId]
      : reasoning?.levels;
    levels = normalizeLevels(perModel);
  }
  if (!levels.length) return [];

  const effortLevels = thinkingOff ? levels.filter(level => level !== thinkingOff.id) : levels;
  const variants = withBudgets(effortLevels.map(level => ({
    id: level,
    settings: { reasoningEffort: level },
  })), reasoning);
  if (thinkingOff) variants.unshift(thinkingOff);
  return variants;
}

const EFFORT_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/** Undefined means undiscovered; null means that no verified control applies. */
export function compactionReasoning(modelId, caps, supportsBudget) {
  if (!caps?.templateControls) return undefined;
  const { thinkingToggle, thinkingBlock, effortHint, thinkingAlias } = caps.templateControls;
  const efforts = variantsFor(modelId, { ...caps, thinking: false })
    .map(variant => variant.settings?.reasoningEffort).filter(Boolean);
  const off = effortHint ? undefined : efforts.find(effort => effort === 'none' || effort === 'off');
  // For a verified toggle, top-level "none" also clears any server-side
  // effort default. llama.cpp only forwards it to templates that advertise it.
  if (off || thinkingToggle) return { effort: off ?? 'none', disableThinking: true, thinkingAlias };
  if (thinkingBlock && supportsBudget) return { zeroBudget: true };
  const fallback = efforts.filter(effort => effort !== 'none' && effort !== 'off'
    && (!effortHint || ['low', 'medium', 'high'].includes(effort)));
  const lowest = EFFORT_ORDER.find(effort => fallback.includes(effort)) ?? fallback[0];
  return lowest ? { effort: lowest } : null;
}

/** Edit only reasoning fields; llama.cpp applies top-level effort after template defaults. */
export function applyCompactionReasoning(body, control) {
  const kwargs = body.chat_template_kwargs;
  if (kwargs !== undefined && (!kwargs || typeof kwargs !== 'object' || Array.isArray(kwargs))) return undefined;
  if (control.zeroBudget) {
    delete body.thinking_budget_tokens; // Alias; llama.cpp prefers reasoning_budget_tokens.
    body.reasoning_budget_tokens = 0;
    body.reasoning_budget_message = '';
    return body;
  }
  body.reasoning_effort = control.effort;
  if (kwargs) delete kwargs.reasoning_effort;
  if (control.disableThinking) {
    body.chat_template_kwargs = { ...kwargs, enable_thinking: false };
    if (control.thinkingAlias) body.chat_template_kwargs.thinking = false;
  }
  return body;
}

/** @param {string[]} tokens @param {string[]} keys */
export function flagValue(tokens, keys) {
  if (!Array.isArray(tokens)) return undefined;
  let value;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (typeof token !== 'string') continue;
    for (const key of keys) {
      if (token === key && typeof tokens[i + 1] === 'string') value = tokens[i + 1];
      if (token.startsWith(`${key}=`)) value = token.slice(key.length + 1);
    }
  }
  return value;
}

// Preset keys that can change the rendered chat template or its reasoning mode.
const TEMPLATE_KEYS = new Set([
  'model',
  'chat-template',
  'chat-template-file',
  'chat-template-kwargs',
  'jinja',
  'reasoning',
  'reasoning-format',
  'reasoning-effort',
  'reasoning-budget',
  'reasoning-budget-message',
  'reasoning-preserve',
  'no-jinja',
  'no-reasoning-preserve',
]);

/** @param {string} preset */
function presetIdentity(preset) {
  const values = [];
  for (const line of preset.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z0-9_.-]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match) continue;
    const key = match[1].toLowerCase();
    if (TEMPLATE_KEYS.has(key)) values.push(`${key}=${match[2]}`);
  }
  // Unknown presets keep the whole document: better a cache miss than a false hit.
  return values.length ? values.sort().join('\n') : preset;
}

/**
 * Identity of everything that can change the chat template. The router args
 * include volatile values such as `--port`, so the preset is preferred.
 * @param {Record<string, any>} model
 */
export function presetFingerprint(model) {
  const preset = typeof model?.status?.preset === 'string' ? model.status.preset : '';
  const args = Array.isArray(model?.status?.args) ? model.status.args : [];
  const source = preset ? presetIdentity(preset) : JSON.stringify({
    model: flagValue(args, ['--model', '-m']),
    template: flagValue(args, ['--chat-template-file', '--chat-template']),
    kwargs: flagValue(args, ['--chat-template-kwargs']),
    jinja: args.includes('--jinja') ? 'on' : args.includes('--no-jinja') ? 'off' : undefined,
    reasoning: flagValue(args, ['--reasoning', '-rea']),
    format: flagValue(args, ['--reasoning-format']),
    effort: flagValue(args, ['--reasoning-effort']),
    preserve: args.includes('--reasoning-preserve') ? 'on' : args.includes('--no-reasoning-preserve') ? 'off' : undefined,
  });
  return createHash('sha256')
    .update(`${model?.id ?? ''}\n${source}`)
    .digest('hex')
    .slice(0, 16);
}

// Keep this independent of the template fingerprint: sampler changes do not
// invalidate the cached reasoning variants of an unloaded model.
export function samplingFingerprint(model) {
  const { preset, args } = model.status ?? {};
  const values = Object.keys(SAMPLING_FIELDS).map(field => flagValue(
    args, field === 'temperature' ? ['--temp', '--temperature'] : [`--${field.replaceAll('_', '-')}`],
  ));
  return createHash('sha256').update(JSON.stringify([preset, values])).digest('hex').slice(0, 16);
}

/** @param {string} baseURL @param {string} modelId */
export function cacheKey(baseURL, modelId) {
  return `${baseURL}|${modelId}`;
}

/**
 * Returns the cached capabilities for a model only when they belong to the
 * same connection and the chat template identity did not change.
 * @param {Record<string, any>} model @param {string} baseURL @param {Record<string, any>} entries
 */
export function cachedCaps(model, baseURL, entries) {
  if (typeof model?.id !== 'string') return undefined;
  const entry = entries?.[cacheKey(baseURL, model.id)];
  if (!entry || entry.fingerprint !== presetFingerprint(model)) return undefined;
  if (entry.sampling && entry.samplingFingerprint !== samplingFingerprint(model)) {
    return { ...entry, sampling: undefined };
  }
  return entry;
}

/** @param {string} baseURL @param {string} modelId @param {{autoload?:boolean}} [options] */
export function propsURL(baseURL, modelId, { autoload = false } = {}) {
  const url = new URL(baseURL);
  url.pathname = url.pathname.replace(/\/v1\/?$/, '') + '/props';
  url.search = '';
  url.hash = '';
  const query = `model=${encodeURIComponent(modelId)}${autoload ? '' : '&autoload=false'}`;
  return `${url.origin}${url.pathname}?${query}`;
}

/**
 * Keeps the most recently captured entries so the persistent cache stays bounded.
 * @param {Record<string, any>} entries @param {number} max
 */
export function pruneCache(entries, max = 200) {
  const all = Object.entries(entries ?? {});
  if (all.length <= max) return entries ?? {};
  all.sort((a, b) => (Number(b[1]?.capturedAt) || 0) - (Number(a[1]?.capturedAt) || 0));
  return Object.fromEntries(all.slice(0, max));
}

/** @param {unknown} value */
export function decodeCache(value) {
  const empty = { version: CACHE_VERSION, entries: {} };
  if (!value || typeof value !== 'object' || value.version !== CACHE_VERSION) return empty;
  if (!value.entries || typeof value.entries !== 'object' || Array.isArray(value.entries)) return empty;
  const entries = {};
  for (const [key, raw] of Object.entries(value.entries)) {
    if (!raw || typeof raw !== 'object') continue;
    if (typeof raw.fingerprint !== 'string' || !raw.fingerprint) continue;
    const capturedAt = Number(raw.capturedAt);
    if (!Number.isFinite(capturedAt)) continue;
    const sampling = samplingValues(raw.sampling);
    entries[key] = {
      fingerprint: raw.fingerprint,
      supports: raw.supports === true,
      levels: normalizeLevels(raw.levels),
      rejected: normalizeLevels(raw.rejected),
      thinking: raw.thinking === true,
      ...(raw.templateControls && typeof raw.templateControls === 'object' ? {
        templateControls: {
          thinkingToggle: raw.templateControls.thinkingToggle === true,
          thinkingBlock: raw.templateControls.thinkingBlock === true,
          effortHint: raw.templateControls.effortHint === true,
          ...(raw.templateControls.thinkingAlias === true ? { thinkingAlias: true } : {}),
        },
      } : {}),
      tools: raw.tools !== false,
      ...(typeof raw.build === 'string' ? { build: raw.build } : {}),
      ...(Object.keys(sampling).length ? { sampling } : {}),
      ...(typeof raw.samplingFingerprint === 'string' ? { samplingFingerprint: raw.samplingFingerprint } : {}),
      capturedAt,
    };
  }
  return { version: CACHE_VERSION, entries: pruneCache(entries) };
}
