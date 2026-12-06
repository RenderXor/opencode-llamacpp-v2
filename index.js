import { createHash } from 'node:crypto';
import { Plugin, Model, Provider, Integration } from '@opencode/plugin';
import { normalizeBaseURL, routerModelsURL, serverPropsURL, serverSSEURL, parseServerProps, assertRouterRole, parseRouterCatalog } from './lib/router.js';
import { CACHE_KEY, CACHE_VERSION, cacheKey, cachedCaps, isResident, parseProps, presetFingerprint, propsURL, decodeCache, pruneCache, samplingFingerprint } from './lib/reasoning.js';
import { parseProgressEvent } from './lib/progress.js';
import { readSSE } from './lib/sse.js';
import {
  pluginOptions, mergeOptions, editableOptions, overridesFrom, sanitizeOverrides,
  encodeOverrides, decodeOverrides, locationKey, sanitizeEditable, patchEditable,
} from './lib/options.js';
import { LlamacppRouter } from './rpc.js';
import { fetchSamplingRecommendations } from './lib/sampling-recommendations.js';

const PROVIDER_ID = 'llama.cpp';

function connectionKey(connection) {
  if (!connection) return null;
  return connection.type === 'credential' ? `credential:${connection.id}` : `env:${connection.name}`;
}

async function fetchJSON(url, apiKey, signal) {
  const response = await fetch(url, {
    method: 'GET',
    redirect: 'error',
    headers: { Accept: 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (!response.ok) return null;
  return response.json();
}

async function fetchProps(baseURL, apiKey, modelId, signal) {
  const payload = await fetchJSON(propsURL(baseURL, modelId), apiKey, signal);
  return payload ? parseProps(payload) : null;
}

async function fetchServerProps(baseURL, apiKey, signal) {
  const payload = await fetchJSON(serverPropsURL(baseURL), apiKey, signal);
  return payload ? parseServerProps(payload) : null;
}

/**
 * Reads capabilities and per-slot context from resident instances only.
 * `autoload=false` prevents the router from loading a model just to inspect it.
 * This runs even when reasoning variants are disabled: tools and context are
 * model capabilities, not reasoning features.
 */
async function enrichCatalog(payload, baseURL, apiKey, cache, signal) {
  const entries = { ...cache.entries };
  const models = Array.isArray(payload?.data) ? payload.data : [];
  const resident = models.filter(raw => isResident(raw) && typeof raw.id === 'string');
  const captured = [];
  const props = {};
  await Promise.all(resident.map(async raw => {
    try {
      const fresh = await fetchProps(baseURL, apiKey, raw.id, signal);
      if (!fresh) return;
      props[raw.id] = { nCtx: fresh.nCtx, slots: fresh.slots, modalities: fresh.modalities, sampling: fresh.sampling };
      if (fresh.caps) {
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
  const caps = {};
  for (const raw of models) {
    if (typeof raw?.id !== 'string') continue;
    const entry = cachedCaps(raw, baseURL, entries);
    if (entry) caps[raw.id] = entry;
  }
  return { caps, entries, captured, props };
}

async function fetchCatalog(baseURL, apiKey, options, cache, { reload, signal }) {
  const response = await fetch(routerModelsURL(baseURL, { reload }), {
    method: 'GET',
    redirect: 'error',
    headers: { Accept: 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (!response.ok) {
    const hint = response.status === 404 ? '; el servidor no parece estar en modo router' : '';
    const error = new Error(`GET /models: HTTP ${response.status}${hint}`);
    error.status = response.status;
    throw error;
  }
  const payload = await response.json();
  signal.throwIfAborted();
  const { caps, entries, captured, props } = await enrichCatalog(payload, baseURL, apiKey, cache, signal);
  const catalog = parseRouterCatalog(payload, { ...options, caps, props });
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
        console.warn(`[opencode-llamacpp-v2] No se pudieron leer las opciones guardadas: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const state = {
      active: null,
      snapshot: null,
      signature: null,
      server: null,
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

    if (state.options.reasoning.cache && ctx.storage) {
      try {
        state.cache = decodeCache(await ctx.storage.get(CACHE_KEY));
        state.cacheSignature = JSON.stringify(state.cache);
      } catch (error) {
        console.warn(`[opencode-llamacpp-v2] No se pudo leer la caché de razonamiento: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    const integrationReg = await ctx.integration.transform(editor => {
      editor.update(PROVIDER_ID, item => { item.name = 'llama.cpp'; });
      editor.method.update({
        integrationID: PROVIDER_ID,
        method: {
          type: 'key',
          label: 'Conectar servidor llama.cpp',
          form: [{
            key: 'baseURL',
            type: 'string',
            title: 'URL del servidor (con /v1 o sin él)',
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
      if (snapshot) editor.add(makeProvider(snapshot));
    });

    const samplingReg = await ctx.session?.hook('http.request', async event => {
      if (closing || event.kind !== 'primary' || event.model.providerID !== PROVIDER_ID) return;
      const { id, variant } = event.model;
      const sampling = state.options.sampling;
      if (!Object.hasOwn(sampling, id)) return;
      const profile = sampling[id][variant === 'none' ? 'noThinking' : 'thinking'];
      const snapshot = state.snapshot;
      if (!profile || !snapshot || event.request.method !== 'POST'
        || !snapshot.catalog.some(model => model.id === id)) return;
      const target = new URL(event.request.url);
      if (target.origin + target.pathname !== `${snapshot.baseURL}/chat/completions`) return;

      const body = await event.request.clone().json().catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body) || body.model !== id) return;
      const headers = new Headers(event.request.headers);
      headers.delete('content-length');
      event.request = new Request(event.request, { headers, body: JSON.stringify({ ...body, ...profile }) });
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
        if (closing) throw new Error('El plugin de llama.cpp se está cerrando');
        return work();
      });
      applyChain = next.catch(() => {});
      return next;
    }

    async function saveOptions(editable) {
      const next = sanitizeEditable(editable, { ...configEditable, sampling: state.options.sampling });
      const patch = overridesFrom(configEditable, editableOptions(pluginOptions(next)));
      if (ctx.storage) await ctx.storage.set(storageKey, encodeOverrides(patch));
      state.overrides = patch;
      state.options = pluginOptions(mergeOptions(configOptions, patch));
      configureTimer();
      return refreshWithOptions();
    }

    async function clearOptions() {
      if (ctx.storage && typeof ctx.storage.remove === 'function') {
        await ctx.storage.remove(storageKey);
      }
      state.overrides = {};
      state.options = pluginOptions(configOptions);
      configureTimer();
      return refreshWithOptions();
    }

    let lastSelection = null;

    async function askLocal(snapshot, model, prompt) {
      const caps = state.cache.entries[cacheKey(snapshot.baseURL, model.id)];
      const response = await fetch(`${snapshot.baseURL}/chat/completions?autoload=false`, {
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
          ...(caps?.thinking ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        }),
        signal: AbortSignal.any([lifecycle.signal, AbortSignal.timeout(60000)]),
      });
      if (!response.ok) throw new Error(`El modelo cargado respondi? HTTP ${response.status}`);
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
        throw new Error('No hay un modelo en uso para analizar la ficha');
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
        return { model: selected.id, ask: prompt => askSelected(selected, prompt) };
      }
      const resident = (snapshot?.catalog ?? []).filter(model => model.resident && model.id !== exclude);
      const model = resident.find(model => model.variants.some(variant => variant.id === 'none')) ?? resident[0];
      if (!snapshot || !model) return undefined;
      return { model: model.id, ask: prompt => askLocal(snapshot, model, prompt) };
    }

    const rpc = await ctx.rpc.register(LlamacppRouter, {
      getOptions: async () => optionsSnapshot(),
      getSamplingRecommendations: async ({ model, source }) => {
        const aliases = state.snapshot?.catalog.filter(item => item.id === model && item.searchName).map(item => item.searchName);
        return fetchSamplingRecommendations({
          model, source, aliases, request: fetch, signal: lifecycle.signal, assistant: await samplingAssistant(model),
        });
      },
      updateOptions: async input => {
        const next = input?.options;
        if (!next || typeof next !== 'object') return optionsSnapshot();
        return queueOptions(async () => (await saveOptions(next)).snapshot);
      },
      resetOptions: () => queueOptions(async () => (await clearOptions()).snapshot),
      applyOptions: async input => {
        if (input?.operation === 'reset' && Object.keys(input).length === 1) {
          return queueOptions(clearOptions);
        }
        if (input?.operation !== 'patch') throw new Error('Operación de opciones no válida');
        return queueOptions(() => {
          if (input.path === 'sampling.import' && !state.snapshot?.catalog.some(model =>
            model.id === input.key && model.variants.some(variant => variant.id === 'none'))) {
            throw new Error('El modelo ya no ofrece un perfil sin razonamiento.');
          }
          return saveOptions(patchEditable(editableOptions(state.options), configEditable, input, state.overrides));
        });
      },
    });

    async function notify(payload) {
      try {
        await rpc.events.emit('toast', payload);
      } catch (error) {
        console.warn(`[opencode-llamacpp-v2] No se pudo mostrar el aviso de la TUI: ${error instanceof Error ? error.message : String(error)}`);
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
        console.warn(`[opencode-llamacpp-v2] No se pudo guardar la caché de razonamiento: ${error instanceof Error ? error.message : String(error)}`);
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
          console.warn(`[opencode-llamacpp-v2] No se pudo emitir el progreso: ${error instanceof Error ? error.message : String(error)}`);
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
                console.warn('[opencode-llamacpp-v2] El router no expone /models/sse; la barra de progreso queda desactivada');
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
        if (!interruption()) {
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
            console.warn(`[opencode-llamacpp-v2] No se pudo restaurar el catálogo anterior: ${error instanceof Error ? error.message : String(error)}`);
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
        throw new Error('La conexión debe usar una API key');
      }
      const meta = credential.metadata;
      const urlInput = typeof meta?.baseURL === 'string' ? meta.baseURL : undefined;
      if (!urlInput) {
        stopProgressStream();
        throw new Error('Esta conexión no tiene URL; reconéctala mediante /connect');
      }
      const baseURL = normalizeBaseURL(urlInput);

      // Router-level props: role validation, autoload and capacity. These
      // change only when the server restarts, so they are cached per connection.
      if (!state.server) {
        const server = await fetchServerProps(baseURL, credential.key, lifecycle.signal);
        interrupted = interruption();
        if (interrupted) return { status: interrupted };
        assertRouterRole(server);
        if (server) {
          state.server = server;
          if (server.autoload === false) {
            console.info('[opencode-llamacpp-v2] El router no carga modelos automáticamente (--no-models-autoload)');
          }
        }
      }

      ensureProgressStream(baseURL, credential.key, identity);

      let catalog;
      try {
        catalog = await fetchCatalog(baseURL, credential.key, state.options, state.cache, { reload, signal: lifecycle.signal });
      } catch (error) {
        interrupted = interruption();
        if (interrupted) return { status: interrupted };
        if (error?.status === 404) state.server = null; // A restarted server may have a different role.
        if (error?.status === 401 || error?.status === 403) {
          stopProgressStream();
          try {
            await ctx.integration.connection.status({
              integrationID: PROVIDER_ID, connection,
              status: { status: 'needs_auth', message: 'API key rechazada por llama.cpp' },
            });
          } catch { /* Connection status is optional for the catalog. */ }
        }
        throw error;
      }
      // Prevent a slow response from overwriting a newly selected connection.
      const stillActive = await ctx.integration.connection.active(PROVIDER_ID);
      interrupted = interruption();
      if (interrupted) return { status: interrupted };
      if (connectionKey(stillActive) !== identity) return { status: 'stale' };
      const { models, skipped, cache, captured } = catalog;

      const keyHash = createHash('sha256').update(credential.key).digest('hex');
      const signature = JSON.stringify({ identity, baseURL, keyHash, models });
      if (signature !== state.signature) {
        await publishCatalog({ connection, baseURL, apiKey: credential.key, catalog: models }, signature, revision, interruption);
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
      const capacity = state.server?.maxInstances ? `; máx ${state.server.maxInstances} simultáneos` : '';
      console.info(`[opencode-llamacpp-v2] ${models.length} modelos registrados; ${skipped.length} omitidos${capacity}`);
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
          console.warn(`[opencode-llamacpp-v2] Error de actualización: ${error instanceof Error ? error.message : String(error)}`);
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
        description: 'Actualizar modelos y contextos del servidor llama.cpp',
        execute: async () => {
          try {
            const result = await scheduleRefresh({ reload: true });
            if (result?.status === 'no-connection') {
              await notify({
                title: 'llama.cpp',
                message: 'No hay una conexión activa; usa /connect → llama.cpp',
                variant: 'warning',
                duration: 5000,
              });
              return;
            }
            if (result?.status !== 'ok') return;
            const detail = result.skipped ? `; ${result.skipped} omitidos` : result.models === 0 ? '; inventario vacío' : '';
            await notify({
              title: 'llama.cpp',
              message: `Catálogo actualizado: ${result.models} modelos${detail}`,
              variant: result.skipped ? 'warning' : 'success',
              duration: 4000,
            });
          } catch (error) {
            await notify({
              title: 'llama.cpp',
              message: `Error al actualizar: ${error instanceof Error ? error.message : String(error)}`,
              variant: 'error',
              duration: 6000,
            });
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
          console.warn(`[opencode-llamacpp-v2] Suscripción a eventos: ${String(error)}`);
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
      await Promise.allSettled([integrationReg.dispose(), providerReg.dispose(), commandReg.dispose(), rpc.dispose(), samplingReg?.dispose()]);
    };
  },
});
