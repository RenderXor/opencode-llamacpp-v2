import { createHash } from 'node:crypto';
import { Plugin, Model, Provider, Integration } from '@opencode/plugin';
import { normalizeBaseURL, routerModelsURL, serverPropsURL, serverSSEURL, serverSlotsURL, parseServerProps, assertRouterRole, parseRouterCatalog } from './lib/router.js';
import { CACHE_KEY, CACHE_VERSION, cacheKey, cachedCaps, isResident, parseProps, presetFingerprint, propsURL, decodeCache, pruneCache } from './lib/reasoning.js';
import { parseProgressEvent, parsePrefillSlot, clamp01 } from './lib/progress.js';
import { readSSE } from './lib/sse.js';
import { pluginOptions } from './lib/options.js';
import { LlamacppRouter } from './rpc.js';

const PROVIDER_ID = 'llama.cpp';

function connectionKey(connection) {
  if (!connection) return null;
  return connection.type === 'credential' ? `credential:${connection.id}` : `env:${connection.name}`;
}

async function fetchProps(baseURL, apiKey, modelId) {
  const response = await fetch(propsURL(baseURL, modelId), {
    method: 'GET',
    redirect: 'error',
    headers: { Accept: 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return null;
  return parseProps(await response.json());
}

async function fetchServerProps(baseURL, apiKey) {
  const response = await fetch(serverPropsURL(baseURL), {
    method: 'GET',
    redirect: 'error',
    headers: { Accept: 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) return null;
  return parseServerProps(await response.json());
}

/**
 * Reads capabilities and per-slot context from resident instances only.
 * `autoload=false` prevents the router from loading a model just to inspect it.
 * This runs even when reasoning variants are disabled: tools and context are
 * model capabilities, not reasoning features.
 */
async function enrichCatalog(payload, baseURL, apiKey, cache) {
  const entries = { ...cache.entries };
  const models = Array.isArray(payload?.data) ? payload.data : [];
  const resident = models.filter(raw => isResident(raw) && typeof raw.id === 'string');
  const captured = [];
  const props = {};
  await Promise.all(resident.map(async raw => {
    try {
      const fresh = await fetchProps(baseURL, apiKey, raw.id);
      if (!fresh) return;
      props[raw.id] = { nCtx: fresh.nCtx, slots: fresh.slots, modalities: fresh.modalities };
      if (fresh.caps) {
        const key = cacheKey(baseURL, raw.id);
        const fingerprint = presetFingerprint(raw);
        const previous = entries[key];
        const unchanged = previous
          && previous.fingerprint === fingerprint
          && previous.supports === fresh.caps.supports
          && previous.tools === fresh.caps.tools
          && previous.build === fresh.caps.build
          && JSON.stringify(previous.levels) === JSON.stringify(fresh.caps.levels)
          && JSON.stringify(previous.rejected) === JSON.stringify(fresh.caps.rejected);
        entries[key] = {
          ...fresh.caps,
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

async function fetchCatalog(baseURL, apiKey, options, cache, { reload = false } = {}) {
  const signal = AbortSignal.timeout(15000);
  const response = await fetch(routerModelsURL(baseURL, { reload }), {
    method: 'GET',
    redirect: 'error',
    headers: { Accept: 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    signal,
  });
  if (!response.ok) {
    const hint = response.status === 404 ? '; el servidor no parece estar en modo router' : '';
    const error = new Error(`GET /models: HTTP ${response.status}${hint}`);
    error.status = response.status;
    throw error;
  }
  const payload = await response.json();
  const { caps, entries, captured, props } = await enrichCatalog(payload, baseURL, apiKey, cache);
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
    const options = pluginOptions(ctx.options);
    const state = {
      active: null,
      snapshot: null,
      signature: null,
      server: null,
      progressStream: null,
      progressDisabled: null,
      prefill: null,
      endpoint: null,
      cache: decodeCache(undefined),
      cacheSignature: '',
      captured: new Set(),
    };
    let closing = false;

    if (options.reasoning.cache && ctx.storage) {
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

    const providerReg = await ctx.provider.transform(editor => {
      if (!state.snapshot) return;
      // Isolated account-specific source: OpenCode hides it after a connection switch.
      editor.add(makeProvider(state.snapshot));
    });

    const rpc = await ctx.rpc.register(LlamacppRouter, {});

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
      if (!options.reasoning.cache || !ctx.storage) return;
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

    function stopPrefill(sessionID) {
      const current = state.prefill;
      if (!current) return;
      if (sessionID && current.sessionID !== sessionID) return;
      state.prefill = null;
      try { current.controller.abort(); } catch { /* Already closed. */ }
    }

    /**
     * Polls GET /slots?model=<id> once per second while a step is running.
     * `session.step.first-token` fires when the provider opens the stream, not
     * when the model emits its first token, so the poller stops only when
     * `/slots` reports generation or the step ends.
     */
    function startPrefill(sessionID, model) {
      const endpoint = state.endpoint;
      if (!endpoint || !model) return;
      stopPrefill();
      const controller = new AbortController();
      const poller = { sessionID, model, controller, seen: false };
      state.prefill = poller;
      void (async () => {
        const started = Date.now();
        try {
          while (!controller.signal.aborted && !closing) {
            try {
              const response = await fetch(serverSlotsURL(endpoint.baseURL, model), {
                method: 'GET',
                redirect: 'error',
                headers: {
                  Accept: 'application/json',
                  ...(endpoint.apiKey ? { Authorization: `Bearer ${endpoint.apiKey}` } : {}),
                },
                signal: controller.signal,
              });
              if (!response.ok) {
                if (poller.seen || Date.now() - started > 120000) break;
                await wait(1000, controller.signal);
                continue;
              }
              const prefill = parsePrefillSlot(await response.json());
              if (prefill) {
                if (prefill.active) {
                  poller.seen = true;
                  emitProgress({
                    model,
                    event: 'prefill',
                    status: 'prefill',
                    phase: 'prefill',
                    value: prefill.value,
                  });
                } else if (prefill.done) {
                  if (poller.seen) {
                    emitProgress({ model, event: 'prefill', status: 'prefill', phase: 'prefill', value: 1 });
                  }
                  break;
                }
              } else if (poller.seen) {
                emitProgress({ model, event: 'prefill', status: 'prefill', phase: 'prefill', value: 1 });
                break;
              }
              if (!poller.seen && Date.now() - started > 120000) break;
              if (Date.now() - started > 300000) break;
            } catch {
              break;
            }
            await wait(1000, controller.signal);
          }
        } finally {
          if (state.prefill?.controller === controller) state.prefill = null;
        }
      })();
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
                const event = parseProgressEvent(payload);
                if (!event) return;
                if (event.event === 'models_reload') {
                  void scheduleRefresh().catch(() => {});
                  return;
                }
                emitProgress(event);
                if (event.status === 'loaded') {
                  for (const [sessionID, modelId] of sessionModels) {
                    if (modelId === event.model) startPrefill(sessionID, event.model);
                  }
                }
                if (event.status === 'loaded' || event.status === 'unloaded' || event.status === 'sleeping' || event.status === 'failed') {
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

    async function refresh({ reload = false } = {}) {
      if (closing) return { status: 'closing' };
      const connection = await ctx.integration.connection.active(PROVIDER_ID);
      const identity = connectionKey(connection);
      if (identity !== state.active) {
        state.active = identity;
        state.snapshot = null;
        state.signature = null;
        state.server = null;
        state.progressDisabled = null;
        state.endpoint = null;
        stopProgressStream();
        stopPrefill();
        state.captured.clear();
        await ctx.provider.reload(); // Remove the previous account's catalog immediately.
      }
      if (!connection) {
        state.endpoint = null;
        stopProgressStream();
        stopPrefill();
        return { status: 'no-connection' };
      }

      const credential = await ctx.integration.connection.resolve(connection);
      if (credential?.type !== 'key') {
        state.endpoint = null;
        stopProgressStream();
        stopPrefill();
        throw new Error('La conexión debe usar una API key');
      }
      const meta = credential.metadata;
      const urlInput = typeof meta?.baseURL === 'string' ? meta.baseURL : undefined;
      if (!urlInput) {
        state.endpoint = null;
        stopProgressStream();
        stopPrefill();
        throw new Error('Esta conexión no tiene URL; reconéctala mediante /connect');
      }
      const baseURL = normalizeBaseURL(urlInput);

      // Router-level props: role validation, autoload and capacity. These
      // change only when the server restarts, so they are cached per connection.
      if (!state.server) {
        const server = await fetchServerProps(baseURL, credential.key);
        assertRouterRole(server);
        if (server) {
          state.server = server;
          if (server.autoload === false) {
            console.info('[opencode-llamacpp-v2] El router no carga modelos automáticamente (--no-models-autoload)');
          }
        }
      }

      ensureProgressStream(baseURL, credential.key, identity);
      state.endpoint = { identity, baseURL, apiKey: credential.key };

      let catalog;
      try {
        catalog = await fetchCatalog(baseURL, credential.key, options, state.cache, { reload });
      } catch (error) {
        if (error?.status === 404) state.server = null; // A restarted server may have a different role.
        if (error?.status === 401 || error?.status === 403) {
          state.endpoint = null;
          stopProgressStream();
          stopPrefill();
          try {
            await ctx.integration.connection.status({
              integrationID: PROVIDER_ID, connection,
              status: { status: 'needs_auth', message: 'API key rechazada por llama.cpp' },
            });
          } catch { /* Connection status is optional for the catalog. */ }
        }
        throw error;
      }
      const { models, skipped, cache, captured } = catalog;
      if (!models.length) throw new Error('No hay modelos de texto con contexto fijo verificable en /models');
      await persistCache(cache);

      // Prevent a slow response from overwriting a newly selected connection.
      const stillActive = await ctx.integration.connection.active(PROVIDER_ID);
      if (connectionKey(stillActive) !== identity || closing) return { status: 'stale' };
      state.captured = new Set(captured);

      const keyHash = createHash('sha256').update(credential.key).digest('hex');
      const signature = JSON.stringify({ identity, baseURL, keyHash, models });
      if (signature !== state.signature) {
        state.snapshot = { connection, baseURL, apiKey: credential.key, catalog: models };
        state.signature = signature;
        await ctx.provider.reload();
      }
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

    let queue = Promise.resolve();
    let pending = null;
    let pendingReload = false;
    function scheduleRefresh(reload = false) {
      if (reload) pendingReload = true;
      if (pending) return pending;
      const task = (async () => {
        let result;
        // A manual reload requested while a refresh is in flight runs after it,
        // so `?reload=1` is never lost.
        do {
          const doReload = pendingReload;
          pendingReload = false;
          result = await refresh({ reload: doReload });
        } while (pendingReload && !closing);
        return result;
      })();
      queue = task.catch(error => {
        console.warn(`[opencode-llamacpp-v2] Error de actualización: ${error instanceof Error ? error.message : String(error)}`);
      });
      pending = task.finally(() => { pending = null; });
      return pending;
    }

    const commandReg = await ctx.command.transform(editor => {
      editor.add({
        name: 'llamacpp-refresh',
        description: 'Actualizar modelos y contextos del servidor llama.cpp',
        execute: async () => {
          try {
            const result = await scheduleRefresh(true);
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
            const omitted = result.skipped ? `; ${result.skipped} omitidos` : '';
            await notify({
              title: 'llama.cpp',
              message: `Catálogo actualizado: ${result.models} modelos${omitted}`,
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
    // means the router has loaded the model, so /props can finally report its levels.
    const controller = new AbortController();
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
            'session.step.ended',
            'session.step.failed',
            'session.deleted',
          ],
          signal: controller.signal,
        })) {
          if (closing) break;
          const detail = event.data ?? event.properties;
          if (event.type === 'session.model.selected' || event.type === 'session.step.started') {
            const sessionID = detail?.sessionID;
            const model = detail?.model;
            const eventModelId = model?.providerID === PROVIDER_ID ? model.id : undefined;
            const modelId = eventModelId ?? (sessionID ? sessionModels.get(sessionID) : undefined);
            if (sessionID && modelId) {
              sessionModels.set(sessionID, modelId);
              if (event.type === 'session.step.started') {
                stopPrefill();
                startPrefill(sessionID, modelId);
              }
            } else if (sessionID) {
              sessionModels.delete(sessionID);
              stopPrefill(sessionID);
            }
            if (event.type === 'session.model.selected') {
              stopPrefill();
              if (model?.providerID === PROVIDER_ID) {
                await scheduleRefresh().catch(() => {});
              }
            }
            continue;
          }
          if (event.type === 'session.step.first-token') {
            const sessionID = detail?.sessionID;
            const modelId = sessionID ? sessionModels.get(sessionID) : undefined;
            if (modelId && !state.captured.has(modelId)) {
              await scheduleRefresh().catch(() => {});
            }
            continue;
          }
          if (event.type === 'session.step.ended' || event.type === 'session.step.failed') {
            const sessionID = detail?.sessionID;
            if (sessionID && state.prefill?.sessionID === sessionID) {
              // The step ended while still prefilling (cancel or error): hide the
              // bar instead of showing a fake 100%.
              if (state.prefill.seen) {
                emitProgress({
                  model: state.prefill.model,
                  event: 'prefill',
                  status: 'idle',
                  phase: 'prefill',
                });
              }
              stopPrefill(sessionID);
            }
            continue;
          }
          if (event.type === 'session.deleted') {
            if (detail?.sessionID) {
              sessionModels.delete(detail.sessionID);
              stopPrefill(detail.sessionID);
            }
            continue;
          }
          if (detail?.integrationID && detail.integrationID !== PROVIDER_ID) continue;
          await scheduleRefresh().catch(() => {});
        }
      } catch (error) {
        if (!controller.signal.aborted)
          console.warn(`[opencode-llamacpp-v2] Suscripción a eventos: ${String(error)}`);
      }
    })();

    const timer = options.interval
      ? setInterval(() => { void scheduleRefresh().catch(() => {}); }, options.interval)
      : undefined;
    await ctx.integration.reload();
    await scheduleRefresh().catch(() => {});
    return async () => {
      closing = true;
      stopProgressStream();
      stopPrefill();
      controller.abort();
      if (timer) clearInterval(timer);
      await Promise.allSettled([integrationReg.dispose(), providerReg.dispose(), commandReg.dispose(), rpc.dispose()]);
    };
  },
});
