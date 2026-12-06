import { validSamplingValue } from './sampling.js';

const HUB = 'https://huggingface.co';
const MAX_CARD_BYTES = 256 * 1024;
const REPO = /^(?:https:\/\/huggingface\.co\/)?([a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*)(?:\/)?(?:#[^\s]*)?$/i;
const FIELDS = 'temperature|top[-_ ]?p|top[-_ ]?k|min[-_ ]?p|presence[-_ ]?penalty|frequency[-_ ]?penalty|(?:repeat|repetition)[-_ ]?penalty';
const NUMBERS = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/gi;
const ROOT = new Set(['gguf', 'mtp', 'it', 'instruct', 'chat', 'base', 'hf']);

export function modelQueries(modelId) {
  const normalized = String(modelId).trim().toLowerCase().replace(/[^a-z0-9._/-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!normalized) return [];
  const queries = [normalized];
  let current = normalized;
  for (;;) {
    const next = current.replace(/(?:-(?:mtp|gguf|q\d[^/]*|iq\d[^/]*|fp\d+[^/]*|bf16|f16))$/i, '');
    if (next === current || !next) break;
    current = next;
    queries.push(current);
  }
  const plain = current.replace(/-(?:uncensored|heretic|abliterated)/g, '').replace(/(?:uncensored|heretic|abliterated)/g, '');
  if (plain !== current && plain) queries.push(plain);
  return [...new Set(queries)].slice(0, 4);
}

function tokensOf(value) {
  return new Set(String(value).toLowerCase().split(/[-._/]/).filter(token => token.length > 1 && !ROOT.has(token)));
}

function scoreRepo(repo, local) {
  const tokens = tokensOf(repo);
  const overlap = [...tokens].filter(token => local.has(token)).length;
  // Prefer names that add the fewest unrelated components: official cards beat
  // long community fine-tune names that merely repeat the same family tokens.
  return overlap * 10 - (tokens.size - overlap);
}

function normalizeField(name) {
  const field = name.toLowerCase().replace(/[-_ ]/g, '_');
  return field === 'repetition_penalty' ? 'repeat_penalty' : field;
}

function modeOf(segment) {
  if (/\bnon[-_ ]?thinking\b/i.test(segment) || /thinking\s+off\b/i.test(segment)) return 'noThinking';
  if (/\b(?:thinking|reasoning)\s+(?:mode|on)\b/i.test(segment) || /thinking\s+on\b/i.test(segment)) return 'thinking';
  return undefined;
}

function fieldPairs(segment) {
  const pairs = [];
  const pattern = new RegExp(`\\b(${FIELDS})(?:\\s*[=:]\\s*|\\s+)(${NUMBERS.source})`, 'gi');
  for (const match of segment.matchAll(pattern)) {
    const before = segment.slice(Math.max(0, match.index - 16), match.index);
    // Audio, image and video streams have their own sampling controls.
    if (/(?:audio|video|image|visual|speech)[ _-]?$/i.test(before)) continue;
    const field = normalizeField(match[1]);
    const value = Number(match[2]);
    if (validSamplingValue(field, value)) pairs.push([field, value]);
  }
  return pairs;
}

/**
 * Splits a model card into mode-labelled recommendations and shared evidence.
 * Numbers are only recommendations when tied to a known parameter name.
 */
export function parseCard(markdown) {
  const modes = { thinking: new Map(), noThinking: new Map() };
  const evidence = { shared: [], thinking: [], noThinking: [] };
  let fence;
  for (const raw of String(markdown).split(/\r?\n/)) {
    const line = raw.trim().replace(/^(?:>\s*)+/, '').replace(/[`*]/g, '');
    const delimiter = /^(`{3,}|~{3,})/.exec(line)?.[1];
    if (delimiter) {
      if (!fence) fence = delimiter;
      else if (delimiter[0] === fence[0] && delimiter.length >= fence.length) fence = undefined;
      continue;
    }
    if (fence) continue;
    for (const segment of line.split(/;\s*/)) {
      const pairs = fieldPairs(segment);
      const mode = modeOf(segment);
      if (mode) evidence[mode].push(segment);
      else if (pairs.length) evidence.shared.push(segment);
      if (!mode) continue;
      for (const [field, value] of pairs) {
        const fields = modes[mode];
        fields.set(field, fields.has(field) && fields.get(field) !== value ? undefined : value);
      }
    }
  }
  const profiles = Object.fromEntries(Object.entries(modes).flatMap(([mode, fields]) => {
    const values = [...fields].filter(([, value]) => value !== undefined);
    return values.length ? [[mode, Object.fromEntries(values)]] : [];
  }));
  // A single recommended set with no mode split applies to both modes, but only
  // when the card explicitly frames it as the recommended sampling configuration.
  if (!Object.keys(profiles).length && /recommend|sampling (?:parameters|configuration)/i.test(String(markdown))) {
    const shared = Object.fromEntries(evidence.shared.flatMap(fieldPairs));
    if (Object.keys(shared).length) {
      profiles.thinking = { ...shared };
      profiles.noThinking = { ...shared };
    }
  }
  return { profiles, evidence };
}

function mergeProfiles(target, source, blocked) {
  for (const [mode, fields] of Object.entries(source ?? {})) {
    for (const [field, value] of Object.entries(fields)) {
      const key = `${mode}.${field}`;
      if (blocked.has(key)) continue;
      if (target[mode]?.[field] !== undefined && target[mode][field] !== value) {
        // First source wins: candidates are ordered most authoritative first.
        blocked.add(key);
        continue;
      }
      target[mode] = { ...(target[mode] ?? {}), [field]: value };
    }
    if (target[mode] && !Object.keys(target[mode]).length) delete target[mode];
  }
  return target;
}

function fieldNumbers(lines) {
  const values = new Map();
  for (const line of lines) {
    for (const [field, value] of fieldPairs(String(line))) {
      if (!values.has(field)) values.set(field, new Set());
      values.get(field).add(value);
    }
  }
  return values;
}

/** Keeps only assistant values documented for the same field in that mode's evidence. */
export function verifiedProfiles(candidate, evidence) {
  const shared = evidence?.shared ?? [];
  const result = {};
  for (const mode of ['thinking', 'noThinking']) {
    const allowed = fieldNumbers([...shared, ...(evidence?.[mode] ?? [])]);
    for (const [field, value] of Object.entries(candidate?.[mode] ?? {})) {
      if (!validSamplingValue(field, value) || !allowed.get(field)?.has(value)) continue;
      result[mode] ??= {};
      result[mode][field] = value;
    }
  }
  return result;
}

export function assistantPrompt(modelId, evidence) {
  const section = (label, lines) => `[${label}]\n${lines.length ? lines.map(line => `- ${line}`).join('\n') : '- (no data)'}`;
  return [
    `Extract official sampling parameters for the local model "${modelId}".`,
    'Use only the evidence below. Do not invent values, do not copy examples from unrelated models, and omit any mode or field that is not documented.',
    'Reply with JSON only, shaped as {"thinking":{"temperature":0,"top_p":0},"noThinking":{"temperature":0}}.',
    'Allowed fields: temperature, top_p, top_k, min_p, presence_penalty, frequency_penalty, repeat_penalty.',
    section('Thinking mode', evidence?.thinking ?? []),
    section('Non-thinking mode', evidence?.noThinking ?? []),
    section('Shared or unspecified sampling guidance', evidence?.shared ?? []),
  ].join('\n');
}

export function parseAssistantJson(text) {
  const source = String(text ?? '');
  const start = source.indexOf('{');
  const end = source.lastIndexOf('}');
  if (start < 0 || end <= start) return {};
  try {
    const value = JSON.parse(source.slice(start, end + 1));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

async function readLimited(response) {
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return undefined;
  }
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    if (bytes > MAX_CARD_BYTES) throw new Error('La ficha de Hugging Face supera el tamaño admitido.');
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

function requestOptions(signal) {
  return { redirect: 'error', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000) };
}

async function searchRepos(query, request, signal) {
  const url = new URL(`${HUB}/api/models`);
  url.search = new URLSearchParams({ search: query, sort: 'downloads', direction: '-1', limit: '8', full: 'true' });
  const response = await request(url, requestOptions(signal));
  const body = await readLimited(response);
  if (!body) return [];
  const list = JSON.parse(body);
  if (!Array.isArray(list)) return [];
  return list.flatMap(item => {
    if (!item || typeof item.id !== 'string' || !item.id.includes('/')) return [];
    const bases = (item.tags ?? [])
      .filter(tag => typeof tag === 'string' && tag.startsWith('base_model:'))
      .map(tag => tag.slice('base_model:'.length).replace(/^quantized:/, ''))
      .filter(repo => REPO.exec(repo));
    return [{ repo: item.id, bases }];
  });
}

async function resolveCandidates(model, aliases, source, request, signal) {
  const direct = typeof source === 'string' ? REPO.exec(source.trim())?.[1] : undefined;
  if (source !== undefined && !direct) {
    throw new Error('Introduce un repositorio público de Hugging Face (autor/modelo o su enlace).');
  }
  if (direct) return [{ repo: direct, tier: 'direct' }];

  const local = new Set([model, ...(Array.isArray(aliases) ? aliases : [])].flatMap(value => [...tokensOf(value)]));
  const found = new Map();
  const seeds = [model, ...(Array.isArray(aliases) ? aliases : [])].filter(value => typeof value === 'string' && value.trim());
  for (const query of [...new Set(seeds.flatMap(value => modelQueries(value)))].slice(0, 6)) {
    for (const entry of await searchRepos(query, request, signal)) {
      const existing = found.get(entry.repo) ?? { repo: entry.repo, bases: [], score: 0 };
      existing.bases = [...new Set([...existing.bases, ...entry.bases])];
      if (!existing.score) existing.score = scoreRepo(entry.repo, local);
      found.set(entry.repo, existing);
    }
    if (found.size >= 4) break;
  }
  const ranked = [...found.values()].sort((left, right) => right.score - left.score);
  // The closest model's own card wins; the foundation card is the fallback for
  // fine-tunes that do not document sampling, and packaging repos come last.
  const specific = [...new Set(ranked.slice(0, 3).flatMap(entry => entry.bases))]
    .map(repo => ({ repo, tier: 'specific' }));
  const foundations = [];
  for (const repo of new Set(ranked.flatMap(entry => entry.bases))) {
    foundations.push({ repo: await foundationOf(repo, request, signal), tier: 'foundation' });
  }
  const rankedCandidates = ranked.map(entry => ({ repo: entry.repo, tier: 'direct' }));
  const candidates = [...specific, ...foundations, ...rankedCandidates];
  const seen = new Set();
  return candidates.filter(candidate => {
    if (seen.has(candidate.repo)) return false;
    seen.add(candidate.repo);
    return true;
  }).slice(0, 8);
}

async function foundationOf(repo, request, signal, seen = new Set()) {
  if (seen.has(repo) || seen.size >= 3) return repo;
  seen.add(repo);
  let body;
  try {
    body = await readLimited(await request(`${HUB}/api/models/${repo}`, requestOptions(signal)));
  } catch { /* Keep the declared base when its metadata is unavailable. */ }
  if (!body) return repo;
  let data;
  try { data = JSON.parse(body); } catch { return repo; }
  const parents = (data?.tags ?? []).filter(tag => typeof tag === 'string' && tag.startsWith('base_model:') && !tag.startsWith('base_model:quantized:'))
    .map(tag => tag.slice('base_model:'.length).replace(/^(?:finetune|adapter|merge):/, ''))
    .filter(parent => parent !== repo && REPO.exec(parent));
  return parents.length ? foundationOf(parents[0], request, signal, seen) : repo;
}

export async function fetchSamplingRecommendations({ model, aliases, source, request = fetch, signal, assistant } = {}) {
  if (typeof model !== 'string' || !model.trim()) throw new Error('Falta el modelo que se quiere analizar.');
  const candidates = await resolveCandidates(model.trim(), aliases, source, request, signal);
  const evidence = { shared: [], thinking: [], noThinking: [] };
  const profiles = {};
  const blocked = new Set();
  const readCards = async list => {
    for (const candidate of list) {
      let markdown;
      try {
        markdown = await readLimited(await request(`${HUB}/${candidate.repo}/raw/main/README.md`, requestOptions(signal)));
      } catch { /* A card is optional: try the remaining candidates. */ }
      if (!markdown) continue;
      const parsed = parseCard(markdown);
      for (const key of ['shared', 'thinking', 'noThinking']) {
        evidence[key] = [...new Set([...evidence[key], ...parsed.evidence[key]])];
      }
      mergeProfiles(profiles, parsed.profiles, blocked);
      candidate.parsed = true;
    }
  };
  for (const tier of ['specific', 'foundation', 'direct']) {
    if (Object.keys(profiles).length) break;
    const list = candidates.filter(candidate => candidate.tier === tier && !candidate.parsed);
    await readCards(tier === 'direct' ? list.slice(0, 1) : list);
  }
  const resolved = candidates.filter(candidate => candidate.parsed).map(({ repo }) => ({
    repo, url: `${HUB}/${repo}`,
  }));
  const result = {
    candidates: resolved,
    sources: resolved.map(({ url }) => url),
    profiles,
    method: 'card',
  };
  const missing = !profiles.thinking?.temperature || !profiles.noThinking?.temperature;
  if (!assistant?.ask || !missing) return result;

  let answer;
  try {
    answer = await assistant.ask(assistantPrompt(model.trim(), evidence));
  } catch {
    return result;
  }
  const extracted = verifiedProfiles(parseAssistantJson(answer), evidence);
  const before = JSON.stringify(profiles);
  const hadCardProfiles = Object.keys(profiles).length > 0;
  mergeProfiles(profiles, extracted, blocked);
  if (JSON.stringify(profiles) !== before) {
    result.method = hadCardProfiles ? 'mixed' : 'assistant';
    result.assistant = assistant.model;
  }
  return result;
}
