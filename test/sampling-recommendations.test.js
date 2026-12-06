import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchSamplingRecommendations } from '../lib/sampling-recommendations.js';

test('importa solo los perfiles explícitos y traduce la penalización de repetición', async () => {
  const markdown = `
> - **Thinking Mode:** \`temperature=1.0\`, \`top_p=0.95\`, \`repetition_penalty=1.0\`
> - **Non-thinking Mode:** \`temperature=0.7\`, \`top_p=0.80\`, \`presence_penalty=1.5\`, \`min_p=0.0\`
\`\`\`text
Thinking Mode: temperature=0.2
\`\`\`
Otros ejemplos: temperature=0.5
`;
  const result = await fetchSamplingRecommendations('https://huggingface.co/Qwen/Qwen4-35B-A3B#api-usage', async (url, options) => {
    assert.equal(url, 'https://huggingface.co/Qwen/Qwen4-35B-A3B/raw/main/README.md');
    assert.equal(options.redirect, 'error');
    return new Response(markdown);
  });
  assert.deepEqual(result, {
    source: 'https://huggingface.co/Qwen/Qwen4-35B-A3B',
    profiles: {
      thinking: { temperature: 1, top_p: 0.95, repeat_penalty: 1 },
      noThinking: { temperature: 0.7, top_p: 0.8, presence_penalty: 1.5, min_p: 0 },
    },
  });
});

test('omite valores ambiguos, no inventa el otro perfil y no consulta URLs ajenas', async () => {
  const result = await fetchSamplingRecommendations('Qwen/Qwen4-35B-A3B', async () =>
    new Response('Thinking Mode: temperature=1, top_k=20\nThinking Mode: temperature=0.8, top_p=2'));
  assert.deepEqual(result.profiles, { thinking: { top_k: 20 } });
  for (const source of ['http://huggingface.co/Qwen/Qwen4', 'https://huggingface.co.ejemplo.com/Qwen/Qwen4', 'https://huggingface.co/Qwen/../README.md']) {
    await assert.rejects(fetchSamplingRecommendations(source, async () => {
      assert.fail('No debe consultar una URL no válida');
    }), /repositorio/);
  }
});
