import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  assistantPrompt, fetchSamplingRecommendations, modelQueries, parseCard,
  parseAssistantJson, verifiedProfiles,
} from '../lib/sampling-recommendations.js';

const official = `
> We recommend using the following sets of sampling parameters for generation:
> - Thinking Mode: \`temperature=1.0\`, \`top_p=0.95\`, \`top_k=20\`, \`repetition_penalty=1.0\`
> - Non-thinking Mode: \`temperature=0.7\`, \`top_p=0.80\`, \`presence_penalty=1.5\`
Otros ejemplos: temperature=0.5
`;

const prose = `
card's settings (thinking off: temperature 0.7, top-p 0.8, top-k 20, presence penalty 1.5;
thinking on: temperature 1.0, top-p 0.95, top-k 20, up to 8,192 tokens). Answers are graded.
`;

function fakeHub(routes) {
  return async (input, options = {}) => {
    const url = new URL(input, 'https://huggingface.co');
    const body = routes(url);
    if (body === undefined) return new Response('', { status: 404 });
    if (typeof body !== 'string') return new Response(JSON.stringify(body));
    return new Response(body);
  };
}

test('modelQueries prueba el identificador completo y variantes sin sufijos de despliegue', () => {
  const queries = modelQueries('qwen4uncensored-35b-a3b-mtp');
  assert.equal(queries[0], 'qwen4uncensored-35b-a3b-mtp');
  assert.ok(queries.includes('qwen4uncensored-35b-a3b'));
  assert.ok(queries.includes('qwen4-35b-a3b'));
  assert.ok(queries.length <= 4);
  assert.deepEqual(modelQueries('gemma4-12b'), ['gemma4-12b']);
});

test('parseCard entiende líneas por modo y prosa «thinking on/off»', () => {
  assert.deepEqual(parseCard(official).profiles, {
    thinking: { temperature: 1, top_p: 0.95, top_k: 20, repeat_penalty: 1 },
    noThinking: { temperature: 0.7, top_p: 0.8, presence_penalty: 1.5 },
  });
  assert.deepEqual(parseCard(prose).profiles, {
    thinking: { temperature: 1, top_p: 0.95, top_k: 20 },
    noThinking: { temperature: 0.7, top_p: 0.8, top_k: 20, presence_penalty: 1.5 },
  });
});

test('una única configuración recomendada se aplica a ambos modos y entiende «Instruct (or non-thinking)»', () => {
  const shared = `
### 1. Sampling Parameters
Use the following standardized sampling configuration across all use cases:
* \`temperature=1.0\`
* \`top_p=0.95\`
* \`top_k=64\`
`;
  assert.deepEqual(parseCard(shared).profiles, {
    thinking: { temperature: 1, top_p: 0.95, top_k: 64 },
    noThinking: { temperature: 1, top_p: 0.95, top_k: 64 },
  });
  const instruct = '> - Instruct (or non-thinking) mode: `temperature=0.7`, `top_p=0.80`';
  assert.deepEqual(parseCard(instruct).profiles, { noThinking: { temperature: 0.7, top_p: 0.8 } });
});

test('lee listas con el nombre del campo entre comillas invertidas', () => {
  const card = `
### Recommended Sampling Parameters
For the best quality, we recommend:
- \`temperature\`: 1.0
- \`top_p\`: 0.95
- \`top_k\`: 20
`;
  assert.deepEqual(parseCard(card).profiles, {
    thinking: { temperature: 1, top_p: 0.95, top_k: 20 },
    noThinking: { temperature: 1, top_p: 0.95, top_k: 20 },
  });
});

test('no confunde los parámetros de audio o vídeo con el muestreo de texto', () => {
  const line = 'Recommended sampling: greedy decoding (temperature 0) for text output. For speech output, audio temperature 0.4 and audio repetition penalty 1.2.';
  assert.deepEqual(parseCard(line).profiles, {
    thinking: { temperature: 0 },
    noThinking: { temperature: 0 },
  });
});

test('verifiedProfiles descarta valores sin respaldo en la evidencia de cada modo', () => {
  const evidence = parseCard(official).evidence;
  const profiles = verifiedProfiles({
    thinking: { temperature: 1, top_p: 0.5, min_p: 0 },
    noThinking: { temperature: 0.7, top_p: 0.8, presence_penalty: 2 },
  }, evidence);
  assert.deepEqual(profiles, {
    thinking: { temperature: 1 },
    noThinking: { temperature: 0.7, top_p: 0.8 },
  });
});

test('busca fichas por nombre, lee el modelo base y usa el asistente solo si falta un modo', async () => {
  const prompts = [];
  const result = await fetchSamplingRecommendations({
    model: 'acme-turbo-7b-mtp',
    request: fakeHub(url => {
      if (url.pathname === '/api/models') {
        if (url.searchParams.get('search') !== 'acme-turbo-7b-mtp') return undefined;
        return [{ id: 'acme/Acme-Turbo-7B-GGUF', tags: ['base_model:acme/Acme-Turbo-7B'] }];
      }
      if (url.pathname === '/acme/Acme-Turbo-7B/raw/main/README.md') return official;
      return undefined;
    }),
    assistant: {
      model: 'qwen4uncensored-35b-a3b-mtp',
      ask: async prompt => {
        prompts.push(prompt);
        return '{"thinking":{"temperature":1},"noThinking":{"temperature":0.7}}';
      },
    },
  });
  assert.deepEqual(result.profiles, {
    thinking: { temperature: 1, top_p: 0.95, top_k: 20, repeat_penalty: 1 },
    noThinking: { temperature: 0.7, top_p: 0.8, presence_penalty: 1.5 },
  });
  assert.equal(result.method, 'card');
  assert.deepEqual(prompts, []);
  assert.deepEqual(result.sources, ['https://huggingface.co/acme/Acme-Turbo-7B']);
});

test('si la ficha no declara modos, el asistente extrae solo números presentes y se marca su intervención', async () => {
  const prompts = [];
  const result = await fetchSamplingRecommendations({
    model: 'qwen4uncensored-35b-a3b-mtp',
    request: fakeHub(url => {
      if (url.pathname === '/api/models') {
        return [{ id: 'acme/Uncensored-GGUF', tags: ['base_model:acme/Uncensored'] }];
      }
      if (url.pathname === '/acme/Uncensored/raw/main/README.md') {
        return 'Use temperature 0.8 and top_p 0.9 for quick replies.';
      }
      return undefined;
    }),
    assistant: {
      model: 'gemma4-12b',
      ask: async prompt => {
        prompts.push(prompt);
        return '```json\n{"thinking":{"temperature":0.8,"top_p":0.5},"noThinking":{"temperature":0.8,"top_p":0.9}}\n```';
      },
    },
  });
  assert.deepEqual(result.profiles, {
    thinking: { temperature: 0.8 },
    noThinking: { temperature: 0.8, top_p: 0.9 },
  });
  assert.equal(result.method, 'assistant');
  assert.equal(result.assistant, 'gemma4-12b');
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /temperature 0\.8/);
  assert.match(prompts[0], /non-thinking/i);
});

test('una URL directa evita la búsqueda y una búsqueda sin resultados no inventa perfiles', async () => {
  const direct = await fetchSamplingRecommendations({
    model: 'x',
    source: 'https://huggingface.co/acme/Foo',
    request: fakeHub(url => url.pathname === '/acme/Foo/raw/main/README.md' ? official : undefined),
  });
  assert.equal(direct.candidates[0].repo, 'acme/Foo');
  assert.ok(Object.keys(direct.profiles).length === 2);

  const empty = await fetchSamplingRecommendations({
    model: 'desconocido',
    request: fakeHub(url => url.pathname === '/api/models' ? [] : undefined),
  });
  assert.deepEqual(empty.profiles, {});
  assert.deepEqual(empty.sources, []);

  await assert.rejects(fetchSamplingRecommendations({
    model: 'x', source: 'http://huggingface.co/acme/Foo', request: fakeHub(() => ''),
  }), /Hugging Face/);
});

test('resuelve cadenas de base_model hasta el modelo fundacional', async () => {
  const readmes = [];
  const result = await fetchSamplingRecommendations({
    model: 'quant',
    request: fakeHub(url => {
      if (url.pathname === '/api/models') {
        return [{ id: 'acme/Quant-GGUF', tags: ['base_model:acme/FineTune', 'base_model:quantized:acme/FineTune'] }];
      }
      if (url.pathname === '/api/models/acme/FineTune') {
        return { tags: ['base_model:acme/Base', 'base_model:finetune:acme/Base'] };
      }
      if (url.pathname === '/api/models/acme/Base') return { tags: [] };
      if (url.pathname.endsWith('/raw/main/README.md')) {
        readmes.push(url.pathname);
        if (url.pathname === '/acme/Base/raw/main/README.md') return official;
      }
      return undefined;
    }),
  });
  assert.deepEqual(result.sources, ['https://huggingface.co/acme/Base']);
  assert.deepEqual(readmes, ['/acme/FineTune/raw/main/README.md', '/acme/Base/raw/main/README.md']);
  assert.equal(result.profiles.thinking.temperature, 1);
});

test('usa el nombre del archivo local como alias de búsqueda', async () => {
  const seen = [];
  const result = await fetchSamplingRecommendations({
    model: 'tiel-coder-1.5-35b-a3b-mtp',
    aliases: ['Tiel-Coder-35B-A3B-MTP'],
    request: fakeHub(url => {
      if (url.pathname === '/api/models') {
        const query = url.searchParams.get('search');
        seen.push(query);
        if (query !== 'tiel-coder-35b-a3b-mtp') return [];
        return [{ id: 'acme/Tiel-GGUF', tags: ['base_model:acme/Tiel'] }];
      }
      if (url.pathname === '/acme/Tiel/raw/main/README.md') return official;
      return undefined;
    }),
  });
  assert.ok(seen.includes('tiel-coder-35b-a3b-mtp'));
  assert.equal(result.profiles.thinking.temperature, 1);
  assert.deepEqual(result.sources, ['https://huggingface.co/acme/Tiel']);
});

test('no mezcla repositorios comunitarios si la ficha principal no ofrece valores', async () => {
  const readmes = [];
  const result = await fetchSamplingRecommendations({
    model: 'first',
    request: fakeHub(url => {
      if (url.pathname === '/api/models') {
        return [
          { id: 'acme/First-GGUF', tags: [] },
          { id: 'acme/Second-GGUF', tags: [] },
        ];
      }
      if (url.pathname.endsWith('/raw/main/README.md')) readmes.push(url.pathname);
      if (url.pathname === '/acme/First-GGUF/raw/main/README.md') return 'No official sampling guidance.';
      if (url.pathname === '/acme/Second-GGUF/raw/main/README.md') return official;
      return undefined;
    }),
  });
  assert.deepEqual(result.profiles, {});
  assert.deepEqual(readmes, ['/acme/First-GGUF/raw/main/README.md']);
});

test('el prompt del asistente ordena los modos y exige JSON sin conjeturas', () => {
  const prompt = assistantPrompt('acme/model', parseCard(prose).evidence);
  assert.match(prompt, /acme\/model/);
  assert.match(prompt, /Thinking/);
  assert.match(prompt, /Non-thinking/);
  assert.match(prompt, /JSON/i);
  assert.match(prompt, /do not invent/i);
  assert.deepEqual(parseAssistantJson('{"thinking":{"temperature":1}}'), { thinking: { temperature: 1 } });
  assert.deepEqual(parseAssistantJson('texto sin json'), {});
});
