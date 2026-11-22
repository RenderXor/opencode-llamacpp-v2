#!/usr/bin/env node
/**
 * Manual E2E check against a real llama.cpp router.
 *
 * Usage:
 *   node scripts/e2e-router.mjs
 *   node scripts/e2e-router.mjs --reload
 *   node scripts/e2e-router.mjs --chat qwen3.5-4b-mtp
 *
 * Environment:
 *   LLAMA_URL      Router URL, with or without /v1 (default http://127.0.0.1:8080)
 *   LLAMA_API_KEY  Optional API key configured with --api-key
 *
 * The script uses the same pure helpers as the plugin, so it validates the
 * real payloads and the mapping without loading OpenCode.
 */

import {
  normalizeBaseURL,
  routerModelsURL,
  serverPropsURL,
  parseServerProps,
  assertRouterRole,
  parseRouterCatalog,
} from '../lib/router.js';
import { parseProps, propsURL } from '../lib/reasoning.js';

const baseURL = normalizeBaseURL(process.env.LLAMA_URL || 'http://127.0.0.1:8080');
const apiKey = process.env.LLAMA_API_KEY || '';
const args = process.argv.slice(2);
const reload = args.includes('--reload');
const chatIndex = args.indexOf('--chat');
const chatModel = chatIndex >= 0 ? args[chatIndex + 1] : undefined;

if (chatIndex >= 0 && !chatModel) {
  console.error('Falta el modelo después de --chat');
  process.exit(2);
}

const headers = {
  Accept: 'application/json',
  ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
};

async function request(url, init = {}, timeout = 15000) {
  return fetch(url, {
    ...init,
    headers: { ...headers, ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
    signal: AbortSignal.timeout(timeout),
  });
}

async function getJSON(url, timeout) {
  const response = await request(url, {}, timeout);
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`GET ${url}: HTTP ${response.status}${body ? ` ${body.slice(0, 200)}` : ''}`);
  }
  return response.json();
}

function printModel(model) {
  const variants = model.variants.map(variant => variant.id).join(',') || '-';
  console.log(
    `${model.id.padEnd(34)} ctx=${String(model.context).padStart(7)} ` +
    `src=${model.contextSource.padEnd(15)} tools=${model.capabilities.tools ? 'yes' : 'no '} ` +
    `in=${model.capabilities.input.join('+')} variants=${variants}`,
  );
}

async function discover() {
  const server = parseServerProps(await getJSON(serverPropsURL(baseURL)));
  assertRouterRole(server);
  console.log('Server:', server);

  const payload = await getJSON(routerModelsURL(baseURL, { reload }), 120000);
  if (!Array.isArray(payload.data)) throw new Error('/models no devolvió data[]');

  const resident = payload.data.filter(model =>
    model?.status?.value === 'loaded' || model?.status?.value === 'sleeping');
  const caps = {};
  const props = {};
  for (const model of resident) {
    if (typeof model.id !== 'string') continue;
    const parsed = parseProps(await getJSON(propsURL(baseURL, model.id)));
    if (!parsed) continue;
    props[model.id] = { nCtx: parsed.nCtx, slots: parsed.slots, modalities: parsed.modalities };
    if (parsed.caps) caps[model.id] = parsed.caps;
    console.log(
      `Resident ${model.id}: n_ctx=${parsed.nCtx ?? '-'} slots=${parsed.slots ?? '-'} ` +
      `tools=${parsed.caps?.tools ?? 'unknown'} thinking=${parsed.caps?.thinking ?? 'unknown'} ` +
      `levels=${parsed.caps?.levels?.join(',') || '-'}`,
    );
  }

  const catalog = parseRouterCatalog(payload, {
    fallbackContext: 131072,
    outputTokens: 32000,
    reasoning: { enabled: true, levels: [], models: {}, budgets: {} },
    caps,
    props,
  });

  console.log(`\nCatalog: ${catalog.models.length} models, ${catalog.skipped.length} skipped`);
  for (const model of catalog.models) printModel(model);
  for (const message of catalog.skipped) console.warn(`Skipped: ${message}`);
  if (!catalog.models.length) throw new Error('El catálogo quedó vacío');
  return catalog;
}

async function chat(modelID) {
  const url = `${baseURL}/chat/completions`;
  const body = {
    model: modelID,
    messages: [{
      role: 'user',
      content: 'Use the get_weather tool to get the current weather in Madrid. You must call the tool.',
    }],
    tools: [{
      type: 'function',
      function: {
        name: 'get_weather',
        description: 'Get the current weather for a city',
        parameters: {
          type: 'object',
          properties: { city: { type: 'string', description: 'City name' } },
          required: ['city'],
        },
      },
    }],
    max_tokens: 256,
    temperature: 0,
    stream: false,
    chat_template_kwargs: { enable_thinking: false },
  };

  console.log(`\nChat: POST ${url} model=${modelID}`);
  const started = Date.now();
  const response = await request(url, { method: 'POST', body: JSON.stringify(body) }, 300000);
  const text = await response.text();
  if (!response.ok) throw new Error(`POST /chat/completions: HTTP ${response.status} ${text.slice(0, 500)}`);

  const payload = JSON.parse(text);
  const choice = payload.choices?.[0];
  const message = choice?.message ?? {};
  console.log(`Chat: ${Date.now() - started} ms, finish_reason=${choice?.finish_reason ?? 'unknown'}`);
  console.log(`Usage: ${JSON.stringify(payload.usage ?? {})}`);

  const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  if (calls.length) {
    for (const call of calls) {
      console.log(`Tool call: ${call.function?.name}(${call.function?.arguments})`);
    }
    console.log('TOOL CALL OK');
    return;
  }

  console.error('NO TOOL CALL');
  console.error(`Content: ${String(message.content ?? '').slice(0, 500)}`);
  if (message.reasoning_content) {
    console.error(`Reasoning: ${String(message.reasoning_content).slice(0, 300)}`);
  }
  process.exitCode = 1;
}

try {
  const catalog = await discover();
  if (chatModel) {
    if (!catalog.models.some(model => model.id === chatModel)) {
      throw new Error(`El modelo ${chatModel} no está en el catálogo`);
    }
    await chat(chatModel);
  }
} catch (error) {
  console.error(`E2E falló: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
