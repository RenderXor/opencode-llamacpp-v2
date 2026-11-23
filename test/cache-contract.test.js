import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { presetFingerprint } from '../lib/reasoning.js';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

test('un modelo no cargado reutiliza los niveles guardados en caché', async () => {
  const source = await readFile(join(root, 'index.js'), 'utf8');
  const altered = source
    .replace("from '@opencode/plugin'", "from './test/mock-opencode.js'")
    .replace("from './rpc.js'", "from './test/mock-rpc.js'");
  const tmp = join(root, `__mock_cache_${process.pid}.mjs`);
  const originalFetch = globalThis.fetch;
  let cleanup = null;
  let cleaned = false;
  await writeFile(tmp, altered);
  try {
    const mod = await import(pathToFileURL(tmp).href);
    const payload = { data: [{
      id: 'dormido',
      status: {
        value: 'unloaded',
        args: ['llama-server', '--ctx-size', '131072'],
        preset: '[dormido]\nmodel = dormido.gguf\nctx-size = 131072\n',
      },
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
      context_length: 1048576,
    }] };
    const cacheKey = 'http://127.0.0.1:8080/v1|dormido';
    const cache = { version: 1, entries: { [cacheKey]: {
      fingerprint: presetFingerprint(payload.data[0]),
      supports: true,
      levels: ['low', 'high'],
      rejected: [],
      capturedAt: 1,
    } } };
    const storage = {
      get: async key => key === 'reasoning-cache-v1' ? cache : undefined,
      set: async () => {},
    };
    let propsCalls = 0;
    let serverPropsCalls = 0;
    globalThis.fetch = async url => {
      if (url === 'http://127.0.0.1:8080/props') {
        serverPropsCalls++;
        return { ok: true, json: async () => ({ role: 'router', models_autoload: true }) };
      }
      if (url === 'http://127.0.0.1:8080/models/sse') {
        return { ok: true, body: new ReadableStream({ start(controller) { controller.close(); } }) };
      }
      if (url.includes('/props?model=')) {
        propsCalls++;
        return { ok: false, status: 400, json: async () => ({}) };
      }
      assert.equal(url, 'http://127.0.0.1:8080/models');
      return { ok: true, json: async () => payload };
    };
    const connection = { type: 'credential', id: 'cred-cache' };
    const credential = { type: 'key', key: 'cache-secret', metadata: { baseURL: 'http://127.0.0.1:8080/v1' } };
    let provider = null;
    const ctx = {
      options: {},
      storage,
      integration: {
        transform: async cb => {
          cb({
            get: () => undefined,
            update: () => {},
            method: { update: () => {} },
          });
          return { dispose: async () => {} };
        },
        reload: async () => {},
        connection: { active: async () => connection, resolve: async () => credential, status: async () => {} },
      },
      provider: {
        transform: async cb => {
          provider = cb;
          return { dispose: async () => {} };
        },
        reload: async () => {
          provider({ add: definition => { ctx.definition = definition; } });
        },
      },
      rpc: {
        register: async () => ({ events: { emit: async () => {} }, dispose: async () => {} }),
      },
      command: {
        transform: async cb => {
          cb({ add: () => {} });
          return { dispose: async () => {} };
        },
      },
      event: {
        subscribe: ({ signal }) => (async function* () {
          await new Promise(resolve => {
            if (signal.aborted) return resolve();
            signal.addEventListener('abort', resolve, { once: true });
          });
        })(),
      },
    };
    cleanup = await mod.default.setup(ctx);
    assert.deepEqual(ctx.definition.models[0].variants, [
      { id: 'low', settings: { reasoningEffort: 'low' } },
      { id: 'high', settings: { reasoningEffort: 'high' } },
    ]);
    assert.equal(propsCalls, 0, 'un modelo dormido no debe consultarse con /props');
    assert.equal(serverPropsCalls, 1, 'el rol del router se comprueba al arrancar');
    await cleanup();
    cleaned = true;
  } finally {
    if (!cleaned && cleanup) { try { await cleanup(); } catch { /* best effort */ } }
    globalThis.fetch = originalFetch;
    await unlink(tmp).catch(() => {});
  }
});
