import { createHash } from 'node:crypto';
import { Plugin, Model, Provider, Integration } from '@opencode/plugin';
import { normalizeBaseURL, routerModelsURL, parseRouterCatalog } from './lib/router.js';
import { pluginOptions } from './lib/options.js';
import { LlamacppRouter } from './rpc.js';

const PROVIDER_ID = 'llamacpp-router';
const INTEGRATION_ID = 'llama.cpp';

function connectionKey(connection) {
  if (!connection) return null;
  return connection.type === 'credential' ? `credential:${connection.id}` : `env:${connection.name}`;
}

async function fetchCatalog(baseURL, apiKey, options) {
  const signal = AbortSignal.timeout(15000);
  const response = await fetch(routerModelsURL(baseURL), {
    method: 'GET',
    redirect: 'error',
    headers: { Accept: 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
    signal,
  });
  if (!response.ok) {
    const error = new Error(`GET /models: HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return parseRouterCatalog(await response.json(), options);
}

function makeProvider(snapshot) {
  const id = Provider.ID.make(PROVIDER_ID);
  const models = snapshot.catalog.map(spec => {
    const item = { ...Model.Info.default(id, Model.ID.make(spec.id)) };
    item.name = spec.name;
    item.limit = { context: spec.context, output: spec.output };
    item.capabilities = { ...spec.capabilities };
    item.variants = [];
    if (spec.compatibility) item.compatibility = spec.compatibility;
    return item;
  });
  return {
    info: {
      ...Provider.Info.empty(id),
      integrationID: Integration.ID.make(INTEGRATION_ID),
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
    const state = { active: null, snapshot: null, signature: null };
    let closing = false;

    const integrationReg = await ctx.integration.transform(editor => {
      editor.update(INTEGRATION_ID, item => { item.name = 'llama.cpp'; });
      editor.method.update({
        integrationID: INTEGRATION_ID,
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

    async function refresh() {
      if (closing) return { status: 'closing' };
      const connection = await ctx.integration.connection.active(INTEGRATION_ID);
      const identity = connectionKey(connection);
      if (identity !== state.active) {
        state.active = identity;
        state.snapshot = null;
        state.signature = null;
        await ctx.provider.reload(); // Remove the previous account's catalog immediately.
      }
      if (!connection) return { status: 'no-connection' };

      const credential = await ctx.integration.connection.resolve(connection);
      if (credential?.type !== 'key') throw new Error('La conexión debe usar una API key');
      const meta = credential.metadata;
      const urlInput = typeof meta?.baseURL === 'string' ? meta.baseURL : undefined;
      if (!urlInput) throw new Error('Esta conexión no tiene URL; reconéctala mediante /connect');
      const baseURL = normalizeBaseURL(urlInput);
      let catalog;
      try {
        catalog = await fetchCatalog(baseURL, credential.key, options);
      } catch (error) {
        if (error?.status === 401 || error?.status === 403) {
          try {
            await ctx.integration.connection.status({
              integrationID: INTEGRATION_ID, connection,
              status: { status: 'needs_auth', message: 'API key rechazada por llama.cpp' },
            });
          } catch { /* Connection status is optional for the catalog. */ }
        }
        throw error;
      }
      const { models, skipped } = catalog;
      if (!models.length) throw new Error('No hay modelos de texto con contexto fijo verificable en /models');

      // Prevent a slow response from overwriting a newly selected connection.
      const stillActive = await ctx.integration.connection.active(INTEGRATION_ID);
      if (connectionKey(stillActive) !== identity || closing) return { status: 'stale' };

      const keyHash = createHash('sha256').update(credential.key).digest('hex');
      const signature = JSON.stringify({ identity, baseURL, keyHash, models });
      if (signature !== state.signature) {
        state.snapshot = { connection, baseURL, apiKey: credential.key, catalog: models };
        state.signature = signature;
        await ctx.provider.reload();
      }
      try {
        await ctx.integration.connection.status({
          integrationID: INTEGRATION_ID, connection, status: undefined,
        });
      } catch { /* Not fatal for catalog updates. */ }
      console.info(`[opencode-llamacpp-v2] ${models.length} modelos registrados; ${skipped.length} omitidos`);
      for (const message of skipped) console.warn(`[opencode-llamacpp-v2] ${message}`);
      return { status: 'ok', models: models.length, skipped: skipped.length };
    }

    let queue = Promise.resolve();
    function scheduleRefresh() {
      const task = queue.then(refresh);
      queue = task.catch(error => {
        console.warn(`[opencode-llamacpp-v2] Error de actualización: ${error instanceof Error ? error.message : String(error)}`);
      });
      return task;
    }

    const commandReg = await ctx.command.transform(editor => {
      editor.add({
        name: 'llamacpp-refresh',
        description: 'Actualizar modelos y contextos del servidor llama.cpp',
        execute: async () => {
          try {
            const result = await scheduleRefresh();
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

    // Observe credentials created by /connect, and account selection changes.
    const controller = new AbortController();
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: ['credential.updated', 'credential.switched'], signal: controller.signal,
        })) {
          if (closing) break;
          const detail = event.properties ?? event.data;
          if (detail?.integrationID && detail.integrationID !== INTEGRATION_ID) continue;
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
      controller.abort();
      if (timer) clearInterval(timer);
      await Promise.allSettled([integrationReg.dispose(), providerReg.dispose(), commandReg.dispose(), rpc.dispose()]);
    };
  },
});
