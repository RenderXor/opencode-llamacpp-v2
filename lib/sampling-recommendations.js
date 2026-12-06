import { validSamplingValue } from './sampling.js';

const HUB = 'https://huggingface.co';
const MAX_CARD_BYTES = 256 * 1024;
const REPO = /^(?:https:\/\/huggingface\.co\/)?([a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*)(?:\/)?(?:#[^\s]*)?$/i;

function parseCard(markdown) {
  const modes = { thinking: new Map(), noThinking: new Map() };
  let fence;
  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.trim().replace(/^(?:>\s*)+/, '');
    const delimiter = /^(`{3,}|~{3,})/.exec(line)?.[1];
    if (delimiter) {
      if (!fence) fence = delimiter;
      else if (delimiter[0] === fence[0] && delimiter.length >= fence.length) fence = undefined;
      continue;
    }
    if (fence) continue;
    const match = /^(?:[-+]\s+)?(non[- ]thinking|thinking)(?:\s+mode)?\s*:\s*(.+)$/i.exec(line.replaceAll('*', ''));
    if (!match) continue;
    const fields = modes[match[1].toLowerCase() === 'thinking' ? 'thinking' : 'noThinking'];
    for (const [, key, rawValue] of match[2].matchAll(/\b([a-z_]+)\s*=\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)(?![\w.+-])/gi)) {
      const name = key.toLowerCase();
      const field = name === 'repetition_penalty' ? 'repeat_penalty' : name;
      const value = Number(rawValue);
      if (!validSamplingValue(field, value)) continue;
      // Repeated examples are fine; conflicting values are not a recommendation.
      fields.set(field, fields.has(field) && fields.get(field) !== value ? undefined : value);
    }
  }
  return Object.fromEntries(Object.entries(modes).flatMap(([mode, fields]) => {
    const values = [...fields].filter(([, value]) => value !== undefined);
    return values.length ? [[mode, Object.fromEntries(values)]] : [];
  }));
}

export async function fetchSamplingRecommendations(input, request = fetch, signal) {
  const repo = typeof input === 'string' ? REPO.exec(input.trim())?.[1] : undefined;
  if (!repo || repo.length > 200) throw new Error('Introduce un repositorio público de Hugging Face (autor/modelo o su enlace).');
  const source = `${HUB}/${repo}`;
  const timeout = AbortSignal.timeout(10000);
  const response = await request(`${source}/raw/main/README.md`, {
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error(`No se pudo leer la ficha de Hugging Face (HTTP ${response.status}).`);
  }
  const decoder = new TextDecoder();
  let markdown = '';
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_CARD_BYTES) throw new Error('La ficha de Hugging Face supera el tamaño admitido.');
    markdown += decoder.decode(chunk, { stream: true });
  }
  return { source, profiles: parseCard(markdown + decoder.decode()) };
}
