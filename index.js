import { createHash } from 'node:crypto';
import { Plugin, Model, Provider, Integration } from '@opencode/plugin';
import { normalizeBaseURL, serverModelsURL, serverHealthURL, detectServerKind, serverPropsURL, serverSSEURL, parseServerProps, assertRouterRole, parseRouterCatalog, parseStrataCatalog } from './lib/router.js';
import {
  CACHE_KEY, CACHE_VERSION, cacheKey, cachedCaps, isResident, parseProps, presetFingerprint, propsURL,
  decodeCache, pruneCache, samplingFingerprint, applyCompactionReasoning, compactionReasoning,
} from './lib/reasoning.js';
import { parseProgressEvent } from './lib/progress.js';
import { readSSE } from './lib/sse.js';
import {
  pluginOptions, mergeOptions, editableOptions, overridesFrom, sanitizeOverrides,
  encodeOverrides, decodeOverrides, locationKey, sanitizeEditable, patchEditable,
} from './lib/options.js';
import { LlamacppRouter } from './rpc.js';
import { fetchSamplingRecommendations } from './lib/sampling-recommendations.js';
import { formatError, MessageError, resolveLocale, translator } from './lib/i18n.js';

const PROVIDER_ID = 'llama.cpp';

function connectionKey(connection) {
  if (!connection) return null;
  return connection.type === 'credential' ? `credential:${connection.id}` : `env:${connection.name}`;
}

function needsAuth(status) {
  return status === 401 || status === 403;
}

async function fetchJSON(url, apiKey, signal) {
  const response = await fetch(url, {
    method: 'GET',
    redirect: 'error',
    headers: { Accept: 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (needsAuth(response.status)) {
    const error = new MessageError('keyRejected');
    error.status = response.status;
    throw error;
  }
  if (!response.ok) return null;
  return response.json();
}

async function fetchProps(baseURL, apiKey, modelId, signal, kind = 'llamacpp') {
  // Strata has no router autoload semantics to suppress.
  const url = propsURL(baseURL, modelId, { autoload: kind === 'strata' });
  const payload = await fetchJSON(url, apiKey, signal);
  return payload ? parseProps(payload) : null;
}

/**
 * Reads capabilities and per-slot context from resident instances only.
 * `autoload=false` prevents the router from loading a model just to inspect it.
 * This runs even when reasoning variants are disabled: tools and context are
 * model capabilities, not reasoning features.
 */
async function enrichCatalog(payload, baseURL, apiKey, cache, signal, kind = 'llamacpp') {
  const entries = { ...cache.entries };
  const models = Array.isArray(payload?.data) ? payload.data : [];
  const resident = models.filter(raw => isResident(raw) && typeof raw.id === 'string');
  const captured = [];
  const props = {};
  const caps = {};
  await Promise.all(resident.map(async raw => {
    try {
      const fresh = await fetchProps(baseURL, apiKey, raw.id, signal, kind);
      if (!fresh) return;
      props[raw.id] = { nCtx: fresh.nCtx, slots: fresh.slots, modalities: fresh.modalities, sampling: fresh.sampling };
      if (kind === 'strata') {
        if (fresh.caps) caps[raw.id] = fresh.caps;
      } else if (fresh.caps) {
        const key = cacheKey(baseURL, raw.id);
        const fingerprint = presetFingerprint(raw);
        const samplingIdentity = fresh.sampling ? samplingFingerprint(raw) : undefined;
        const previous = entries[key];
        const unchanged = previous
          && previous.fingerprint === fingerprint
          && previous.supports === fresh.caps.supports
          && previous.thinking === fresh.caps.thinking
          && previous.tools === fresh.caps.tools
          && previous.build === fresh.caps.build
          && JSON.stringify(previous.templateControls) === JSON.stringify(fresh.caps.templateControls)
          && previous.samplingFingerprint === samplingIdentity
          && JSON.stringify(previous.sampling) === JSON.stringify(fresh.sampling)
          && JSON.stringify(previous.levels) === JSON.stringify(fresh.caps.levels)
          && JSON.stringify(previous.rejected) === JSON.stringify(fresh.caps.rejected);
        entries[key] = {
          ...fresh.caps,
          ...(fresh.sampling ? { sampling: fresh.sampling, samplingFingerprint: samplingIdentity } : {}),
          fingerprint,
          capturedAt: unchanged ? previous.capturedAt : Date.now(),
        };
      }
      captured.push(raw.id);
    } catch { /* Capability discovery is optional and must not break the catalog. */ }
  }));
  // Strata does not expose a preset fingerprint to tie old capabilities to the current model.
  if (kind === 'llamacpp') {
    for (const raw of models) {
      if (typeof raw?.id !== 'string') continue;
      const entry = cachedCaps(raw, baseURL, entries);
      if (entry) caps[raw.id] = entry;
    }
  }
  return { caps, entries, captured, props };
}

async function fetchCatalogPayload(url, apiKey, signal) {
  const response = await fetch(url, {
    method: 'GET',
    redirect: 'error',
    headers: { Accept: 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (!response.ok) {
    const error = new MessageError(response.status === 404 ? 'httpModelsNotFound' : 'httpModels', { status: response.status });
    error.status = response.status;
    throw error;
  }
  const payload = await response.json();
  signal.throwIfAborted();
  if (!Array.isArray(payload?.data)) throw new MessageError('invalidCatalog');
  return payload;
}

function assertCatalogKind(payload, kind, { requireEvidence = false } = {}) {
  const strata = payload.data.some(model => model?.owned_by === 'strata');
  const router = payload.data.some(model => model?.owned_by === 'llamacpp'
    || (model?.owned_by !== 'strata'
      && (Array.isArray(model?.status?.args) || typeof model?.status?.preset === 'string')));
  if (kind === 'llamacpp' ? strata : router) throw new MessageError('serverChangedDuringRefresh');
  if (requireEvidence && !router) throw new MessageError('unknownServerKind');
}

async function mapCatalog(payload, baseURL, apiKey, options, cache, { signal, kind, health, server }) {
  assertCatalogKind(payload, kind);
  const { caps, entries, captured, props } = await enrichCatalog(payload, baseURL, apiKey, cache, signal, kind);
  const catalog = kind === 'strata'
    ? parseStrataCatalog(payload, { ...options, caps, props, autoload: server?.autoload, strataModel: {id:health?.model, family:health?.family} })
    : parseRouterCatalog(payload, { ...options, caps, props });
  return { ...catalog, cache: { version: CACHE_VERSION, entries }, captured };
}

function makeProvider(snapshot) {
  const id = Provider.ID.make(PROVIDER_ID);
  const models = snapshot.catalog.map(spec => {
    const item = { ...Model.Info.default(id, Model.ID.make(spec.id)) };
    item.name = spec.name;
    item.limit = { context: spec.context, output: spec.output };
    item.capabilities = { ...spec.capabilities };
    item.variants = (spec.variants ?? []).map(variant => ({
      id: Model.VariantID.make(variant.id),
      ...(variant.settings ? { settings: variant.settings } : {}),
      ...(variant.headers ? { headers: variant.headers } : {}),
      ...(variant.body ? { body: variant.body } : {}),
    }));
    if (spec.compatibility) item.compatibility = spec.compatibility;
    return item;
  });
  return {
    info: {
      ...Provider.Info.empty(id),
      integrationID: Integration.ID.make(PROVIDER_ID),
      name: 'llama.cpp',
      activation: 'enabled',
      package: '@opencode/ai/providers/openai-compatible',
      // Only in process memory; /connect owns persistent credentials.
      settings: { baseURL: snapshot.baseURL, apiKey: snapshot.apiKey },
    },
    models,
    sourceConnection: snapshot.connection,
  };
}

export default Plugin.define({
  id: 'opencode-llamacpp-v2',
  async setup(ctx) {
    const configOptions = ctx.options ?? {};
    const configEditable = editableOptions(pluginOptions(configOptions));
    const storageKey = locationKey(ctx.location);
    let overrides = {};
    if (ctx.storage) {
      try {
        overrides = decodeOverrides(await ctx.storage.get(storageKey));
      } catch (error) {
        const t = translator(resolveLocale(configEditable.language));
        console.warn(`[opencode-llamacpp-v2] ${t('optionsReadFailed', { detail: formatError(t, error) })}`);
      }
    }
    const state = {
      active: null,
      snapshot: null,
      signature: null,
      server: null,
      serverKind: null,
      progressStream: null,
      progressDisabled: null,
      cache: decodeCache(undefined),
      cacheSignature: '',
      captured: new Set(),
      overrides,
      options: pluginOptions(mergeOptions(configOptions, overrides)),
    };
    let closing = false;
    const lifecycle = new AbortController();
    const serverLocale = () => resolveLocale(state.options.language);
    /** @type {import('./lib/i18n.js').Translate} */
    const t = (key, values) => translator(serverLocale())(key, values);

    if (state.options.reasoning.cache && ctx.storage) {
      try {
        state.cache = decodeCache(await ctx.storage.get(CACHE_KEY));
        state.cacheSignature = JSON.stringify(state.cache);
      } catch (error) {
        console.warn(`[opencode-llamacpp-v2] ${t('capabilityCacheReadFailed', { detail: formatError(t, error) })}`);
      }
    }

    const integrationReg = await ctx.integration.transform(editor => {
      editor.update(PROVIDER_ID, item => { item.name = 'llama.cpp'; });
      editor.method.update({
        integrationID: PROVIDER_ID,
        method: {
          type: 'key',
          label: t('connectLabel'),
          form: [{
            key: 'baseURL',
            type: 'string',
            title: t('serverUrl'),
            required: true,
            format: 'uri',
            placeholder: 'http://127.0.0.1:8080/v1',
          }],
        },
      });
    });

    let credentialRevision = 0;
    let candidate;
    const providerReg = await ctx.provider.transform(editor => {
      if (closing) return;
      const snapshot = candidate?.revision === credentialRevision ? candidate.snapshot : state.snapshot;
      // Isolated account-specific source: OpenCode hides it after a connection switch.
      if (snapshot && (snapshot.kind !== 'strata' || state.options.strataEnabled)) {
        editor.add(makeProvider(snapshot));
      }
    });

    const requestReg = await ctx.session?.hook('http.request', async event => {
      if (closing || event.model.providerID !== PROVIDER_ID) return;
      const compacting = event.kind === 'compaction' && !state.options.compaction.reasoning;
      if (!compacting && event.kind !== 'primary') return;
      const { id, variant } = event.model;
      const sampling = state.options.sampling;
      const profile = !compacting && Object.hasOwn(sampling, id)
        ? sampling[id][variant === 'none' ? 'noThinking' : 'thinking'] : undefined;
      if (!compacting && !profile) return;
      const snapshot = state.snapshot;
      if (!snapshot || event.request.method !== 'POST') return;
      const revision = credentialRevision;
      const model = snapshot.catalog.find(model => model.id === id);
      if (!model) return;
      const target = new URL(event.request.url);
      if (target.origin + target.pathname !== `${snapshot.baseURL}/chat/completions`) return;

      let body = await event.request.clone().json().catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body) || body.model !== id) return;
      if (compacting) {
        let control = model.compactionReasoning;
        if (control === undefined) {
          const signal = AbortSignal.any([lifecycle.signal, event.request.signal]);
          const props = await fetchProps(snapshot.baseURL, snapshot.apiKey, id, signal, snapshot.kind).catch(() => null);
          control = compactionReasoning(id, props?.caps, Boolean(model.compatibility));
        }
        if (!control || closing || state.options.compaction.reasoning || revision !== credentialRevision) return;
        body = applyCompactionReasoning(body, control);
        if (!body) return;
      } else {
        body = { ...body, ...profile };
      }
      const headers = new Headers(event.request.headers);
      headers.delete('content-length');
      event.request = new Request(event.request, { headers, body: JSON.stringify(body) });
    }, { providerID: PROVIDER_ID });

    function optionsSnapshot() {
      return {
        config: configEditable,
        overrides: sanitizeOverrides(state.overrides),
        effective: editableOptions(state.options),
        defaults: editableOptions(pluginOptions(undefined)),
        samplingModels: (state.snapshot?.catalog ?? []).map(model => ({
          id: model.id, name: model.name, hasNone: model.variants.some(variant => variant.id === 'none'),
          resident: model.resident === true,
          ...(typeof model.searchName === 'string' ? { searchName: model.searchName } : {}),
          defaults: model.samplingDefaults ?? {},
        })),
        detectedVariants: (state.snapshot?.catalog ?? []).flatMap(model =>
          (model.variants ?? []).map(variant => ({
            model: model.id,
            id: variant.id,
            ...(Number.isSafeInteger(variant.body?.reasoning_budget_tokens) && variant.body.reasoning_budget_tokens > 0
              ? { budget: variant.body.reasoning_budget_tokens }
              : {}),
            thinkingOff: variant.body?.chat_template_kwargs?.enable_thinking === false,
          }))),
      };
    }

    let refreshTimer;
    function configureTimer() {
      if (refreshTimer) {
        clearInterval(refreshTimer);
        refreshTimer = undefined;
      }
      if (!closing && state.options.interval) {
        refreshTimer = setInterval(() => { void scheduleRefresh().catch(() => {}); }, state.options.interval);
      }
    }

    async function refreshWithOptions() {
      const result = await scheduleRefresh().catch(() => undefined);
      return {
        snapshot: optionsSnapshot(),
        application: result?.status === 'ok' ? 'applied' : 'pending',
      };
    }

    let applyChain = Promise.resolve();
    function queueOptions(work) {
      const next = applyChain.then(() => {
        if (closing) throw new MessageError('closing');
        return work();
      });
      applyChain = next.catch(() => {});
      return next;
    }

    async function saveOptions(editable, refreshCatalog = true) {
      const next = sanitizeEditable(editable, {
        ...configEditable, sampling: state.options.sampling, compaction: state.options.compaction,
        language: state.options.language, strataEnabled: state.options.strataEnabled,
      });
      const patch = overridesFrom(configEditable, editableOptions(pluginOptions(next)));
      if (ctx.storage) await ctx.storage.set(storageKey, encodeOverrides(patch));
      return applySavedOptions(patch, refreshCatalog);
    }

    async function applySavedOptions(patch, refreshCatalog) {
      const previousLanguage = state.options.language;
      state.overrides = patch;
      state.options = pluginOptions(mergeOptions(configOptions, patch));
      if (!state.options.strataEnabled && state.snapshot?.kind === 'strata') {
        state.snapshot = null;
        state.signature = null;
        state.captured.clear();
        await ctx.provider.reload();
      }
      if (previousLanguage !== state.options.language) {
        await Promise.allSettled([
          rpc.events.emit('language', { value: state.options.language }),
          ctx.command.reload?.(),
          ctx.integration.reload(),
        ]);
      }
      if (refreshCatalog) configureTimer();
      return refreshCatalog ? refreshWithOptions() : { snapshot: optionsSnapshot(), application: 'applied' };
    }

    async function clearOptions() {
      if (ctx.storage && typeof ctx.storage.remove === 'function') {
        await ctx.storage.remove(storageKey);
      }
      const refreshCatalog = Object.keys(state.overrides).some(key => key !== 'compaction' && key !== 'language');
      return applySavedOptions({}, refreshCatalog);
    }

    let lastSelection = null;

    async function askLocal(snapshot, model, prompt) {
      const thinking = snapshot.kind === 'strata' ? model.thinking
        : state.cache.entries[cacheKey(snapshot.baseURL, model.id)]?.thinking;
      const response = await fetch(`${snapshot.baseURL}/chat/completions${snapshot.kind === 'strata' ? '' : '?autoload=false'}`, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', ...(snapshot.apiKey ? { Authorization: `Bearer ${snapshot.apiKey}` } : {}) },
        body: JSON.stringify({
          model: model.id,
          messages: [{ role: 'user', content: prompt }],
          temperature: 0,
          max_tokens: 400,
          stream: false,
          response_format: { type: 'json_object' },
          ...(thinking ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        }),
        signal: AbortSignal.any([lifecycle.signal, AbortSignal.timeout(60000)]),
      });
      if (!response.ok) throw new Error(`POST /chat/completions: HTTP ${response.status}`);
      const payload = await response.json();
      return payload?.choices?.[0]?.message?.content ?? '';
    }

    async function askSelected(selection, prompt) {
      const target = { providerID: selection.providerID, id: selection.id };
      if (selection.variant) target.variant = selection.variant;
      else if (ctx.model?.list) {
        try {
          const info = (await ctx.model.list()).find(model =>
            model.providerID === selection.providerID && model.id === selection.id);
          if (info?.variants?.some(variant => variant.id === 'none')) target.variant = 'none';
        } catch { /* Variant detection is optional. */ }
      }
      const generate = async model => {
        if (typeof ctx.experimental?.generate?.text === 'function') {
          const result = await ctx.experimental.generate.text({ model, prompt });
          return result?.text ?? '';
        }
        if (selection.sessionID && typeof ctx.session?.generate === 'function') {
          const result = await ctx.session.generate({ sessionID: selection.sessionID, prompt });
          return result?.text ?? '';
        }
        throw new MessageError('noAnalysisModel');
      };
      try {
        return await generate(target);
      } catch (error) {
        if (!target.variant) throw error;
        const { variant, ...plain } = target;
        return generate(plain);
      }
    }

    async function samplingAssistant(exclude) {
      const snapshot = state.snapshot;
      let selected = lastSelection && lastSelection.id !== exclude ? lastSelection : undefined;
      if (!selected && typeof ctx.model?.default === 'function') {
        try {
          const value = await ctx.model.default();
          if (value?.providerID && value.modelID) selected = { providerID: value.providerID, id: value.modelID };
        } catch { /* Use a resident llama.cpp model below. */ }
      }
      if (selected) {
        const local = selected.providerID === PROVIDER_ID
          ? snapshot?.catalog.find(model => model.id === selected.id && model.resident)
          : undefined;
        if (local) return { model: local.id, ask: prompt => askLocal(snapshot, local, prompt) };
        if (selected.providerID === PROVIDER_ID) return undefined;
        return { model: selected.id, ask: prompt => askSelected(selected, prompt) };
      }
      const resident = (snapshot?.catalog ?? []).filter(model => model.resident && model.id !== exclude);
      const model = resident.find(model => model.variants.some(variant => variant.id === 'none')) ?? resident[0];
      if (!snapshot || !model) return undefined;
      return { model: model.id, ask: prompt => askLocal(snapshot, model, prompt) };
    }

    async function withRpcErrors(context, work) {
      try {
        return await work();
      } catch (error) {
        if (error instanceof MessageError && context?.error) {
          throw context.error('plugin_error', formatError(t, error), error.data);
        }
        throw error;
      }
    }

    const rpc = await ctx.rpc.register(LlamacppRouter, {
      getOptions: async () => optionsSnapshot(),
      getSamplingRecommendations: ({ model, source }, context) => withRpcErrors(context, async () => {
        const aliases = state.snapshot?.catalog.filter(item => item.id === model && item.searchName).map(item => item.searchName);
        return fetchSamplingRecommendations({
          model, source, aliases, request: fetch, signal: lifecycle.signal, assistant: await samplingAssistant(model),
        });
      }),
      updateOptions: (input, context) => withRpcErrors(context, async () => {
        const next = input?.options;
        if (!next || typeof next !== 'object') return optionsSnapshot();
        return queueOptions(async () => (await saveOptions(next)).snapshot);
      }),
      resetOptions: (_, context) => withRpcErrors(context, () => queueOptions(async () => (await clearOptions()).snapshot)),
      applyOptions: (input, context) => withRpcErrors(context, async () => {
        if (input?.operation === 'reset' && Object.keys(input).length === 1) {
          return queueOptions(clearOptions);
        }
        if (input?.operation !== 'patch') throw new MessageError('invalidOperation');
        return queueOptions(() => {
          const edited = patchEditable(editableOptions(state.options), configEditable, input, state.overrides);
          return saveOptions(edited, input.path !== 'compaction.reasoning' && input.path !== 'language');
        });
      }),
    });

    /** @param {import('./lib/i18n.js').MessageKey} key @param {import('./lib/i18n.js').Values} values */
    async function notify(key, values, variant, duration) {
      try {
        await rpc.events.emit('toast', {
          title: 'llama.cpp', message: t(key, values), key, values, variant, duration,
        });
      } catch (error) {
        console.warn(`[opencode-llamacpp-v2] ${t('eventDeliveryFailed', { event: 'toast', detail: formatError(t, error) })}`);
      }
    }

    async function persistCache(cache) {
      const bounded = { version: cache.version, entries: pruneCache(cache.entries) };
      state.cache = bounded;
      if (!state.options.reasoning.cache || !ctx.storage) return;
      const serialized = JSON.stringify(bounded);
      if (serialized === state.cacheSignature) return;
      state.cacheSignature = serialized;
      try {
        await ctx.storage.set(CACHE_KEY, bounded);
      } catch (error) {
        console.warn(`[opencode-llamacpp-v2] ${t('capabilityCacheWriteFailed', { detail: formatError(t, error) })}`);
      }
    }

    function wait(ms, signal) {
      return new Promise(resolve => {
        if (signal.aborted) return resolve();
        const timer = setTimeout(resolve, ms);
        signal.addEventListener('abort', () => {
          clearTimeout(timer);
          resolve();
        }, { once: true });
      });
    }

    function stopProgressStream() {
      const stream = state.progressStream;
      if (!stream) return;
      state.progressStream = null;
      try { stream.controller.abort(); } catch { /* Already closed. */ }
    }

    let progressEmitError = false;

    function emitProgress(event) {
      rpc.events.emit('progress', event).then(
        () => { progressEmitError = false; },
        error => {
          if (progressEmitError) return;
          progressEmitError = true;
          console.warn(`[opencode-llamacpp-v2] ${t('eventDeliveryFailed', { event: 'progress', detail: formatError(t, error) })}`);
        },
      );
    }

    /**
     * Subscribes to the router's /models/sse while the connection is active.
     * The stream carries real loading progress (`progress.value` in [0, 1])
     * and download progress. It reconnects with backoff after a restart.
     */
    function ensureProgressStream(baseURL, apiKey, identity) {
      const streamKey = `${identity ?? ''}|${baseURL}`;
      if (state.progressDisabled === streamKey) return;
      const keyHash = createHash('sha256').update(apiKey).digest('hex');
      const current = state.progressStream;
      if (current && current.identity === identity && current.baseURL === baseURL && current.keyHash === keyHash) return;
      stopProgressStream();
      const controller = new AbortController();
      state.progressStream = { identity, baseURL, keyHash, controller };
      void (async () => {
        let delay = 1000;
        try {
          while (!controller.signal.aborted && !closing) {
            try {
              const response = await fetch(serverSSEURL(baseURL), {
                method: 'GET',
                redirect: 'error',
                headers: {
                  Accept: 'text/event-stream',
                  ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
                },
                signal: controller.signal,
              });
              if (!response.ok || !response.body) {
                const error = new Error(`GET /models/sse: HTTP ${response.status}`);
                error.status = response.status;
                throw error;
              }
              delay = 1000;
              await readSSE(response.body, payload => {
                if (controller.signal.aborted || closing) return;
                const event = parseProgressEvent(payload);
                if (!event) return;
                if (event.event === 'models_reload') {
                  void scheduleRefresh().catch(() => {});
                  return;
                }
                emitProgress(event);
                if (event.event === 'download_finished' || event.event === 'download_failed'
                  || ['loaded', 'unloaded', 'sleeping', 'failed'].includes(event.status)) {
                  void scheduleRefresh().catch(() => {});
                }
              }, controller.signal);
              if (!controller.signal.aborted) await wait(delay, controller.signal);
            } catch (error) {
              if (controller.signal.aborted || closing) break;
              if (error?.status === 404 || error?.status === 405) {
                state.progressDisabled = streamKey;
                console.warn(`[opencode-llamacpp-v2] ${t('routerProgressUnavailable')}`);
                break;
              }
              if (error?.status === 401 || error?.status === 403) break;
              await wait(delay, controller.signal);
              delay = Math.min(delay * 2, 30000);
            }
          }
        } finally {
          if (state.progressStream?.controller === controller) state.progressStream = null;
        }
      })();
    }

    async function publishCatalog(snapshot, signature, revision, interruption) {
      candidate = { snapshot, revision };
      try {
        await ctx.provider.reload();
        if (!interruption() && (snapshot.kind !== 'strata' || state.options.strataEnabled)) {
          state.snapshot = snapshot;
          state.signature = signature;
          return;
        }
      } finally {
        candidate = undefined;
        if (state.snapshot !== snapshot && !closing) {
          // A reload can have already exposed the candidate even if it rejects.
          try {
            await ctx.provider.reload();
          } catch (error) {
            state.signature = null;
            console.warn(`[opencode-llamacpp-v2] ${t('catalogRestoreFailed', { detail: formatError(t, error) })}`);
          }
        }
      }
    }

    async function refresh({ reload, revision }) {
      const interruption = () => closing ? 'closing' : revision !== credentialRevision ? 'stale' : undefined;
      let interrupted = interruption();
      if (interrupted) return { status: interrupted };
      const connection = await ctx.integration.connection.active(PROVIDER_ID);
      interrupted = interruption();
      if (interrupted) return { status: interrupted };
      const identity = connectionKey(connection);
      if (identity !== state.active) {
        state.snapshot = null;
        state.signature = null;
        state.server = null;
        state.serverKind = null;
        state.progressDisabled = null;
        stopProgressStream();
        state.captured.clear();
        await ctx.provider.reload(); // Remove the previous account's catalog immediately.
        state.active = identity;
      }
      if (!connection) {
        stopProgressStream();
        return { status: 'no-connection' };
      }

      const credential = await ctx.integration.connection.resolve(connection);
      interrupted = interruption();
      if (interrupted) return { status: interrupted };
      if (credential?.type !== 'key') {
        stopProgressStream();
        throw new MessageError('keyRequired');
      }
      const meta = credential.metadata;
      const urlInput = typeof meta?.baseURL === 'string' ? meta.baseURL : undefined;
      if (!urlInput) {
        stopProgressStream();
        throw new MessageError('connectMissingUrl');
      }
      const baseURL = normalizeBaseURL(urlInput);

      const signal = lifecycle.signal;
      const [healthProbe, propsProbe] = await Promise.allSettled([
        fetchJSON(serverHealthURL(baseURL), credential.key, signal),
        fetchJSON(serverPropsURL(baseURL), credential.key, signal),
      ]);
      interrupted = interruption();
      if (interrupted) return { status: interrupted };
      const health = healthProbe.value;
      const rawProps = propsProbe.value;
      const probeAuthError = [propsProbe.reason, healthProbe.reason].find(error => needsAuth(error?.status));
      const detected = detectServerKind(health, rawProps);
      const kind = detected ?? 'llamacpp';
      const server = parseServerProps(rawProps);
      let catalog;
      try {
        if (health?.service === 'strata' && rawProps?.role === 'router' && detectServerKind(null, rawProps) !== 'strata') {
          throw new MessageError('serverChangedDuringRefresh');
        }
        if (kind === 'llamacpp') assertRouterRole(server);
        let payload;
        if (!detected && state.serverKind === 'strata') {
          // Both engines can answer /models. Probe without asking either to reload.
          payload = await fetchCatalogPayload(serverModelsURL(baseURL, kind), credential.key, signal);
          assertCatalogKind(payload, kind, { requireEvidence: true });
        }
        const current = await ctx.integration.connection.active(PROVIDER_ID);
        interrupted = interruption();
        if (interrupted) return { status: interrupted };
        if (connectionKey(current) !== identity) return { status: 'stale' };
        state.serverKind = kind;
        if (state.snapshot && state.snapshot.kind !== kind) {
          stopProgressStream();
          state.progressDisabled = null;
          state.snapshot = null;
          state.signature = null;
          state.captured.clear();
          lastSelection = null;
          await ctx.provider.reload();
          interrupted = interruption();
          if (interrupted) return { status: interrupted };
        }
        state.server = server;
        if (kind === 'llamacpp') ensureProgressStream(baseURL, credential.key, identity);
        else stopProgressStream();
        if (kind === 'strata' && !state.options.strataEnabled) return { status: 'ok', models: 0, skipped: 0 };

        if (!payload || reload) {
          payload = await fetchCatalogPayload(serverModelsURL(baseURL, kind, { reload }), credential.key, signal);
        }
        catalog = await mapCatalog(payload, baseURL, credential.key, state.options, state.cache, { signal, kind, health, server });
      } catch (error) {
        interrupted = interruption();
        if (interrupted) return { status: interrupted };
        const failure = !detected && !needsAuth(error?.status) ? probeAuthError ?? error : error;
        if (needsAuth(failure?.status)) {
          stopProgressStream();
          try {
            await ctx.integration.connection.status({
              integrationID: PROVIDER_ID, connection,
              status: { status: 'needs_auth', message: t('keyRejected') },
            });
          } catch { /* Connection status is optional for the catalog. */ }
        }
        throw failure;
      }
      // Prevent a slow response from overwriting a newly selected connection.
      const stillActive = await ctx.integration.connection.active(PROVIDER_ID);
      interrupted = interruption();
      if (interrupted) return { status: interrupted };
      if (connectionKey(stillActive) !== identity) return { status: 'stale' };
      if (kind === 'strata' && !state.options.strataEnabled) return { status: 'ok', models: 0, skipped: 0 };
      const { models, skipped, cache, captured } = catalog;

      const keyHash = createHash('sha256').update(credential.key).digest('hex');
      const signature = JSON.stringify({ identity, baseURL, keyHash, kind, models });
      if (signature !== state.signature) {
        await publishCatalog({ connection, baseURL, apiKey: credential.key, kind, catalog: models }, signature, revision, interruption);
      }
      interrupted = interruption();
      if (interrupted) return { status: interrupted };
      state.captured = new Set(captured);
      await persistCache(cache);
      interrupted = interruption();
      if (interrupted) return { status: interrupted };
      try {
        await ctx.integration.connection.status({
          integrationID: PROVIDER_ID, connection, status: undefined,
        });
      } catch { /* Not fatal for catalog updates. */ }
      const capacity = state.server?.maxInstances ? t('routerCapacity', { count: state.server.maxInstances }) : '';
      console.info(`[opencode-llamacpp-v2] ${t('catalogRegistered', { count: models.length, skipped: skipped.length, capacity })}`);
      for (const message of skipped) console.warn(`[opencode-llamacpp-v2] ${message}`);
      return { status: 'ok', models: models.length, skipped: skipped.length };
    }

    let activeBatch;
    let queued;
    async function drainRefreshes() {
      while (queued) {
        const batch = activeBatch = queued;
        queued = undefined;
        try {
          batch.resolve(await refresh({ reload: batch.reload, revision: credentialRevision }));
        } catch (error) {
          console.warn(`[opencode-llamacpp-v2] ${t('refreshError', { detail: formatError(t, error) })}`);
          batch.reject(error);
        }
      }
      activeBatch = undefined;
    }

    function scheduleRefresh({ reload = false } = {}) {
      if (closing) return Promise.resolve({ status: 'closing' });
      if (!queued) queued = { ...Promise.withResolvers(), reload: false };
      queued.reload ||= reload;
      const { promise } = queued;
      if (!activeBatch) void drainRefreshes();
      return promise;
    }

    const commandReg = await ctx.command.transform(editor => {
      editor.add({
        name: 'llamacpp-refresh',
        description: t('refreshDescription'),
        execute: async () => {
          try {
            const result = await scheduleRefresh({ reload: true });
            if (result?.status === 'no-connection') {
              await notify('noConnection', {}, 'warning', 5000);
              return;
            }
            if (result?.status !== 'ok') return;
            const key = result.skipped
              ? (result.models === 1 ? 'catalogOneWithSkipped' : 'catalogWithSkipped')
              : result.models === 0 ? 'catalogEmpty' : result.models === 1 ? 'catalogOneModel' : 'catalogUpdated';
            await notify(key, { count: result.models, skipped: result.skipped }, result.skipped ? 'warning' : 'success', 4000);
          } catch (error) {
            if (error instanceof MessageError) await notify(error.data.key, error.data.values, 'error', 6000);
            else await notify('refreshError', { detail: formatError(t, error) }, 'error', 6000);
          }
        },
      });
    });

    // Observe credentials, account switches and llama.cpp steps. The first token
    // triggers one capability refresh per model so /props can report its levels.
    const sessionModels = new Map();
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: [
            'credential.updated',
            'credential.switched',
            'session.model.selected',
            'session.step.started',
            'session.step.first-token',
            'session.deleted',
          ],
          signal: lifecycle.signal,
        })) {
          if (closing) break;
          const detail = event.data;
          if (event.type === 'session.model.selected' || event.type === 'session.step.started') {
            const sessionID = detail?.sessionID;
            const model = detail?.model;
            if (sessionID && model?.providerID && typeof model.id === 'string') {
              lastSelection = {
                sessionID, providerID: model.providerID, id: model.id,
                ...(typeof model.variant === 'string' ? { variant: model.variant } : {}),
              };
            }
            if (sessionID && model?.providerID === PROVIDER_ID) sessionModels.set(sessionID, model.id);
            else if (sessionID) sessionModels.delete(sessionID);
            if (event.type === 'session.model.selected' && model?.providerID === PROVIDER_ID) {
              void scheduleRefresh().catch(() => {});
            }
            continue;
          }
          if (event.type === 'session.step.first-token') {
            const sessionID = detail?.sessionID;
            const modelId = sessionID ? sessionModels.get(sessionID) : undefined;
            if (modelId && !state.captured.has(modelId)) {
              // Never await the catalog refresh here: GET /models can block for
              // minutes while a model loads, and it would delay the step events.
              void scheduleRefresh().catch(() => {});
            }
            continue;
          }
          if (event.type === 'session.deleted') {
            if (detail?.sessionID) sessionModels.delete(detail.sessionID);
            if (detail?.sessionID && lastSelection?.sessionID === detail.sessionID) lastSelection = null;
            continue;
          }
          if (detail?.integrationID && detail.integrationID !== PROVIDER_ID) continue;
          credentialRevision++;
          void scheduleRefresh().catch(() => {});
        }
      } catch (error) {
        if (!lifecycle.signal.aborted)
          console.warn(`[opencode-llamacpp-v2] ${t('eventSubscriptionFailed', { detail: formatError(t, error) })}`);
      }
    })();

    configureTimer();
    await ctx.integration.reload();
    await scheduleRefresh().catch(() => {});
    return async () => {
      closing = true;
      activeBatch?.resolve({ status: 'closing' });
      queued?.resolve({ status: 'closing' });
      queued = undefined;
      stopProgressStream();
      lifecycle.abort();
      configureTimer();
      await Promise.allSettled([integrationReg.dispose(), providerReg.dispose(), commandReg.dispose(), rpc.dispose(), requestReg?.dispose()]);
    };
  },
});
