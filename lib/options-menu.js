/**
 * Menú de opciones del plugin. Sin dependencias de OpenTUI: recibe los
 * diálogos, los toasts y el cliente RPC, y se puede probar con dobles.
 */

import { SAMPLING_FIELDS, SAMPLING_MODES, newSamplingValues, samplingValues, validSamplingValue } from './sampling.js';

const RESET = 'reset';
const NO_CHANGE = Symbol('no-change');
const LEVEL = /^[a-z0-9][a-z0-9_-]{0,31}$/i;

const PARAMS = [
  { key: 'maxOutputTokens', title: 'Tokens de salida máximos', kind: 'number', min: 1, max: 1048576 },
  { key: 'fallbackContext', title: 'Contexto de reserva (tokens)', kind: 'number', min: 0, max: 1048576 },
  {
    key: 'refreshIntervalSeconds',
    title: 'Refresco automático (segundos)',
    kind: 'number',
    min: 0,
    max: 86400,
    hint: '0 para desactivar o entre 30 y 86400',
    valid: value => value === 0 || (value >= 30 && value <= 86400),
  },
  { key: 'reasoning.enabled', title: 'Niveles de razonamiento', kind: 'boolean' },
  { key: 'reasoning.cache', title: 'Caché de capacidades', kind: 'boolean' },
  { key: 'reasoning.levels', title: 'Niveles globales', kind: 'levels' },
  { key: 'reasoning.models', title: 'Niveles por modelo', kind: 'models' },
  { key: 'reasoning.budgets', title: 'Presupuestos por nivel', kind: 'budgets' },
  { key: 'sampling', title: 'Muestreo por modelo', kind: 'sampling' },
];

/** @param {string[]} levels @param {string} level */
export function toggleLevel(levels, level) {
  return levels.includes(level) ? levels.filter(item => item !== level) : [...levels, level];
}

/** @param {unknown} value */
export function parseBudget(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const number = Number(text);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

/** @param {Record<string, unknown>} value @param {string} path */
function getPath(value, path) {
  return path.split('.').reduce((current, key) => current?.[key], value);
}

/** @param {any} snapshot @param {string} path */
function originOf(snapshot, path) {
  const effective = JSON.stringify(getPath(snapshot.effective, path));
  const config = JSON.stringify(getPath(snapshot.config, path));
  if (effective !== config) return 'modificado';
  const defaults = JSON.stringify(getPath(snapshot.defaults, path));
  return config !== defaults ? 'config' : 'por defecto';
}

/** @param {{key:string,kind:string}} param @param {any} snapshot */
function describeValue(param, snapshot) {
  const value = getPath(snapshot.effective, param.key);
  switch (param.kind) {
    case 'boolean':
      return value ? 'activado' : 'desactivado';
    case 'levels':
      return value.length ? value.join(', ') : 'sin niveles';
    case 'models': {
      const ids = Object.keys(value);
      return ids.length ? `${ids.length} ${ids.length === 1 ? 'modelo' : 'modelos'}` : 'sin overrides';
    }
    case 'budgets': {
      const ids = Object.keys(value);
      return ids.length ? `${ids.length} ${ids.length === 1 ? 'nivel' : 'niveles'}` : 'sin presupuestos';
    }
    case 'sampling':
      return Object.keys(value ?? {}).length ? 'con ajustes personalizados' : 'valores del servidor';
    default:
      return String(value);
  }
}

/** @param {unknown} error */
function reason(error) {
  return error instanceof Error ? error.message : String(error);
}

const RETRY_DELAYS = [250, 450, 800, 1400, 2400];

/** @param {unknown} error */
function retryable(error) {
  const text = `${error?.type ?? ''} ${error?.code ?? ''} ${reason(error)}`;
  return /unavailable|not found|no such|loading|econn|fetch failed|timed? ?out/i.test(text);
}

/** @param {number} ms */
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * El plugin de servidor se activa de forma perezosa por location. La primera
 * llamada puede llegar mientras carga; se reintenta durante unos segundos.
 * @param {{getOptions:Function}} rpc
 * @param {(() => void)|undefined} onRetry
 */
async function readSnapshot(rpc, onRetry) {
  let lastError;
  for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
    try {
      return await rpc.getOptions({});
    } catch (error) {
      lastError = error;
      if (!retryable(error) || attempt === RETRY_DELAYS.length) break;
      if (attempt === 0) onRetry?.();
      await sleep(RETRY_DELAYS[attempt]);
    }
  }
  throw lastError;
}

/**
 * Bucle principal del menú. Resuelve cuando el usuario cierra la lista.
 * @param {{
 *   rpc: { getOptions:Function, applyOptions:Function, getSamplingRecommendations?:Function },
 *   dialog: { select:Function, prompt:Function, alert:Function },
 *   toast?: { show:Function },
 *   models?: () => Promise<{id:string,name?:string,variants?:{id:string,budget?:number}[]}[]>,
 * }} deps
 */
export async function openOptionsMenu({ rpc, dialog, toast, models }) {
  if (!rpc || !dialog || typeof dialog.select !== 'function') return;
  let snapshot;
  try {
    snapshot = await readSnapshot(rpc, () => toast?.show({
      title: 'llama.cpp',
      message: 'Cargando el plugin…',
      variant: 'info',
      duration: 3000,
    }));
  } catch (error) {
    const hint = retryable(error)
      ? ' El plugin aún se está cargando; espera unos segundos o ejecuta /llamacpp-refresh.'
      : '';
    toast?.show({
      title: 'llama.cpp',
      message: `No se pudieron leer las opciones: ${reason(error)}.${hint}`,
      variant: 'error',
      duration: 8000,
    });
    return;
  }
  if (!snapshot?.effective) return;

  for (;;) {
    const choice = await dialog.select({
      title: 'Opciones de llama.cpp',
      options: [
        ...PARAMS.map(param => ({
          title: param.title,
          value: param.key,
          description: `${describeValue(param, snapshot)} · ${originOf(snapshot, param.key)}`,
        })),
        {
          title: 'Restablecer valores de opencode.json',
          value: RESET,
          description: 'Borra los cambios guardados de este proyecto',
        },
      ],
    });
    if (choice === undefined) return;

    try {
      const reset = choice === RESET;
      let request = { operation: 'reset' };
      if (!reset) {
        const param = PARAMS.find(item => item.key === choice);
        if (!param) continue;
        const edit = await editParam(param, snapshot, dialog, models, rpc);
        if (edit === NO_CHANGE) continue;
        request = { operation: 'patch', path: param.key, ...edit };
        toast?.show({ title: 'llama.cpp', message: 'Aplicando opciones…', variant: 'info', duration: 1500 });
      }
      const result = await rpc.applyOptions(request);
      snapshot = result.snapshot;
      const pending = result.application === 'pending';
      const message = pending
        ? `${reset ? 'Opciones restablecidas' : 'Opciones guardadas'}; pendiente de actualizar el catálogo`
        : reset ? 'Opciones restablecidas' : 'Opciones aplicadas';
      toast?.show({ title: 'llama.cpp', message, variant: pending ? 'warning' : 'success', duration: pending ? 5000 : 2500 });
    } catch (error) {
      toast?.show({
        title: 'llama.cpp',
        message: `No se pudieron guardar: ${reason(error)}`,
        variant: 'error',
        duration: 6000,
      });
    }
  }
}

/** @param {any} param @param {any} snapshot @param {any} dialog @param {Function|undefined} models @param {any} rpc */
async function editParam(param, snapshot, dialog, models, rpc) {
  if (param.kind === 'sampling') return editSampling(dialog, snapshot, rpc);

  const effective = snapshot.effective;
  const current = getPath(effective, param.key);

  if (param.kind === 'number') {
    const raw = await dialog.prompt({
      title: param.title,
      description: param.hint ?? `Entre ${param.min} y ${param.max}`,
      value: String(current),
      placeholder: String(param.min),
    });
    if (raw === undefined || String(raw).trim() === '') return NO_CHANGE;
    const value = Number(String(raw).trim());
    const valid = Number.isSafeInteger(value)
      && value >= param.min
      && value <= param.max
      && (param.valid ? param.valid(value) : true);
    if (!valid) {
      await dialog.alert({ title: param.title, message: `Valor no válido: ${raw}` });
      return NO_CHANGE;
    }
    return { value };
  }

  if (param.kind === 'boolean') {
    const option = await dialog.select({
      title: param.title,
      current: current ? 'on' : 'off',
      options: [{ title: 'Activado', value: 'on' }, { title: 'Desactivado', value: 'off' }],
    });
    if (option === undefined) return NO_CHANGE;
    return { value: option === 'on' };
  }

  if (param.kind === 'levels') {
    const result = await editLevels(dialog, param.title, current);
    return result === NO_CHANGE ? NO_CHANGE : { value: result.levels };
  }

  if (param.kind === 'models') {
    return editModelLevels(dialog, models, effective.reasoning, snapshot.config?.reasoning);
  }

  if (param.kind === 'budgets') {
    return editBudgets(dialog, effective.reasoning, models);
  }

  return NO_CHANGE;
}

/** @param {any} dialog @param {string} title @param {string[]} current */
async function editLevels(dialog, title, current) {
  let levels = [...current];
  for (;;) {
    const options = [
      ...levels.map(level => ({ title: `✓ ${level}`, value: `level:${level}`, description: 'Quitar' })),
      { title: 'Añadir nivel…', value: '__add' },
      { title: 'Listo', value: '__done' },
    ];
    if (!levels.length) options.unshift({ title: 'No hay niveles', value: '__none', disabled: true });
    const choice = await dialog.select({ title, options });
    if (choice === undefined) return NO_CHANGE;
    if (choice === '__done') return { levels };
    if (choice === '__add') {
      const raw = await dialog.prompt({ title: 'Nuevo nivel', placeholder: 'medium' });
      if (raw === undefined) continue;
      const level = String(raw).trim();
      if (!LEVEL.test(level)) {
        await dialog.alert({ title: 'Nivel no válido', message: 'Usa letras, números, guion o guion bajo.' });
        continue;
      }
      levels = toggleLevel(levels, level);
      continue;
    }
    if (typeof choice === 'string' && choice.startsWith('level:')) {
      levels = toggleLevel(levels, choice.slice('level:'.length));
    }
  }
}

async function availableModels(models) {
  try {
    return (await models?.()) ?? [];
  } catch {
    return [];
  }
}

/** @param {any} dialog @param {Function|undefined} models @param {any} reasoning @param {any} configReasoning */
async function editModelLevels(dialog, models, reasoning, configReasoning) {
  const list = await availableModels(models);
  const names = new Map(list.map(model => [model.id, model.name ?? model.id]));
  const configModels = configReasoning?.models ?? {};
  const ids = [...new Set([
    ...Object.keys(reasoning.models),
    ...Object.keys(configModels),
    ...names.keys(),
  ])];
  if (!ids.length) {
    await dialog.alert({ title: 'Niveles por modelo', message: 'No hay modelos disponibles.' });
    return NO_CHANGE;
  }
  const options = ids.map(id => ({
    title: names.get(id) ?? id,
    value: id,
    description: Object.hasOwn(reasoning.models, id)
      ? `override: ${reasoning.models[id].join(', ') || 'ninguno'}`
      : 'heredado',
  }));
  for (;;) {
    const choice = await dialog.select({ title: 'Niveles por modelo', options });
    if (choice === undefined) return NO_CHANGE;
    const ownLevels = Object.hasOwn(reasoning.models, choice) ? reasoning.models[choice] : undefined;
    const seed = ownLevels ?? reasoning.levels;
    const result = await editLevels(dialog, `Niveles de ${names.get(choice) ?? choice}`, seed);
    if (result === NO_CHANGE) continue;
    if (sameLevels(result.levels, seed)) return NO_CHANGE;
    return { key: choice, value: result.levels.length ? result.levels : null };
  }
}

/** @param {string[]} left @param {string[]} right */
function sameLevels(left, right) {
  return left.length === right.length && left.every((level, index) => level === right[index]);
}

/** @param {any} dialog @param {any} reasoning @param {Function|undefined} models */
async function editBudgets(dialog, reasoning, models) {
  const list = await availableModels(models);
  const detected = new Map();
  for (const { id, budget } of list.flatMap(model => model.variants ?? [])) {
    if (!detected.has(id)) detected.set(id, new Set());
    detected.get(id).add(Number.isSafeInteger(budget) && budget > 0 ? budget : undefined);
  }
  const levels = [...new Set([
    ...detected.keys(),
    ...reasoning.levels,
    ...Object.values(reasoning.models).flat(),
    ...Object.keys(reasoning.budgets),
  ])];
  if (!levels.length) {
    await dialog.alert({
      title: 'Presupuestos por nivel',
      message: 'No hay variantes detectadas ni niveles configurados.',
    });
    return NO_CHANGE;
  }
  const budgets = new Map();
  const options = levels.map(level => {
    const configured = Object.hasOwn(reasoning.budgets, level) ? reasoning.budgets[level] : undefined;
    const values = [...(detected.get(level) ?? [])];
    const current = configured ?? (values.length === 1 ? values[0] : undefined);
    budgets.set(level, { configured, current });

    let description = 'Sin presupuesto del plugin';
    if (configured !== undefined) description = `${configured} tokens · configurado`;
    else if (current !== undefined) description = `${current} tokens · por defecto`;
    else if (values.length > 1) {
      const labels = values.map(value => value === undefined ? 'sin presupuesto del plugin' : `${value} tokens`);
      description = `Según el modelo: ${labels.join(' / ')}`;
    }
    return { title: level, value: level, description };
  });
  for (;;) {
    const choice = await dialog.select({ title: 'Presupuestos por nivel', options });
    const selected = budgets.get(choice);
    if (!selected) return NO_CHANGE;
    const raw = await dialog.prompt({
      title: `Tokens para ${choice}`,
      description: 'Deja el campo vacío para quitar el presupuesto configurado.',
      value: String(selected.current ?? ''),
      placeholder: '4096',
    });
    if (raw === undefined) continue;
    const value = parseBudget(raw);
    if (value === undefined) {
      await dialog.alert({ title: 'Presupuesto no válido', message: `Valor no válido: ${raw}` });
      return NO_CHANGE;
    }
    if (value === selected.current || (value === null && selected.configured === undefined)) continue;
    return { key: choice, value };
  }
}

async function editSampling(dialog, snapshot, rpc) {
  const models = snapshot.samplingModels ?? [];
  if (!models.length) {
    await dialog.alert({ title: 'Muestreo por modelo', message: 'No hay modelos disponibles en el catálogo.' });
    return NO_CHANGE;
  }
  const options = models.map(({ id, name }) => ({ title: name, value: id, description: id }));
  for (;;) {
    const id = await dialog.select({ title: 'Muestreo por modelo', options });
    const model = models.find(model => model.id === id);
    if (!model) return NO_CHANGE;
    const result = await editModelSampling(dialog, model, snapshot, rpc);
    if (result !== NO_CHANGE) return result;
  }
}

async function editModelSampling(dialog, model, snapshot, rpc) {
  const profiles = snapshot.effective.sampling?.[model.id];
  const unknown = !model.hasNone && !model.resident && !Object.keys(model.defaults ?? {}).length;
  if (unknown) {
    await dialog.alert({
      title: 'Modelo sin cargar',
      message: 'Este modelo no se ha cargado todavía. Carga el modelo una vez para detectar si admite «Sin razonamiento» y leer sus valores del servidor. Mientras tanto puedes configurar ambos perfiles o usar Autocompletar.',
    });
  }
  const options = [{ title: SAMPLING_MODES.thinking, value: 'thinking' }];
  if (model.hasNone || unknown) {
    options.push({
      title: SAMPLING_MODES.noThinking,
      value: 'noThinking',
      ...(unknown ? { description: 'Requiere cargar el modelo una vez para comprobar que admite «none»' } : {}),
    });
  }
  if (typeof rpc.getSamplingRecommendations === 'function') {
    options.push({ title: 'Autocompletar desde Hugging Face', value: 'autocomplete' });
  }
  for (;;) {
    const mode = await dialog.select({ title: model.name, options });
    if (mode === 'autocomplete') {
      const result = await importSampling(dialog, model, profiles, snapshot.overrides?.sampling?.[model.id], rpc);
      if (result !== NO_CHANGE) return result;
      continue;
    }
    if (!Object.hasOwn(SAMPLING_MODES, mode)) return NO_CHANGE;
    const result = await editSamplingFields(dialog, model, mode, profiles?.[mode]);
    if (result !== NO_CHANGE) return result;
  }
}

async function importSampling(dialog, model, current, overrides, rpc) {
  let recommendation;
  try {
    recommendation = await rpc.getSamplingRecommendations({ model: model.id });
  } catch (error) {
    await dialog.alert({ title: 'No se pudo buscar la ficha', message: reason(error) });
    return NO_CHANGE;
  }

  const recommendedModes = () => Object.fromEntries(Object.entries(recommendation.profiles ?? {})
    .map(([mode, values]) => [mode, samplingValues(values)])
    .filter(([, values]) => Object.keys(values).length));
  let recommended = recommendedModes();
  let additions = newSamplingValues(recommendation.profiles, current, overrides);

  for (;;) {
    if (!Object.keys(recommended).length) {
      const searched = recommendation.sources?.length
        ? `Se revisó:\n${recommendation.sources.map(source => `- ${source}`).join('\n')}`
        : 'No se encontró una ficha para este nombre.';
      await dialog.alert({
        title: 'Sin recomendaciones',
        message: `${searched}\nNo hay valores claros para completar los campos sin configurar.`,
      });
      const source = await dialog.prompt({
        title: 'Ficha de Hugging Face',
        description: 'Indica «autor/modelo» o el enlace a otra ficha.',
        value: '',
      });
      if (!source?.trim()) return NO_CHANGE;
      try {
        recommendation = await rpc.getSamplingRecommendations({ model: model.id, source: source.trim() });
      } catch (error) {
        await dialog.alert({ title: 'No se pudo leer la ficha', message: reason(error) });
        continue;
      }
      recommended = recommendedModes();
      additions = newSamplingValues(recommendation.profiles, current, overrides);
      continue;
    }

    const sources = recommendation.sources?.length ? recommendation.sources : ['Hugging Face'];
    const method = recommendation.method === 'assistant' ? `Extraído por ${recommendation.assistant ?? 'el modelo en uso'}`
      : recommendation.method === 'mixed' ? 'Ficha de Hugging Face + modelo en uso' : 'Ficha oficial de Hugging Face';
    const labels = {
      temperature: 'Temperatura',
      presence_penalty: 'Presencia',
      frequency_penalty: 'Frecuencia',
      repeat_penalty: 'Repetición',
    };
    const fields = Object.keys(SAMPLING_FIELDS).filter(field =>
      Object.values(recommended).some(values => Object.hasOwn(values, field)));
    const hasNew = Object.values(additions).some(values => Object.keys(values).length);
    const cell = (mode, field) => {
      const value = recommended[mode]?.[field];
      if (value === undefined) return '—';
      return `${Number(value.toPrecision(7))}${hasNew && additions[mode]?.[field] === undefined ? ' *' : ''}`;
    };
    const rows = [
      ['Parámetro', 'Con razonamiento', 'Sin razonamiento'],
      ...fields.map(field => [labels[field] ?? field, cell('thinking', field), cell('noThinking', field)]),
    ];
    const widths = [0, 1, 2].map(index => Math.max(...rows.map(row => row[index].length)));
    const table = rows.map(row => row.map((text, index) => text.padEnd(widths[index])).join('  ').trimEnd());
    const newFields = Object.values(additions).reduce((total, values) => total + Object.keys(values).length, 0);
    const totalFields = Object.values(recommended).reduce((total, values) => total + Object.keys(values).length, 0);
    const hasConfigured = newFields < totalFields;
    const footer = !newFields
      ? 'Todos los valores recomendados ya están configurados.'
      : `Se añadirán ${newFields} ${newFields === 1 ? 'campo' : 'campos'}.${hasConfigured ? ' * = ya configurado.' : ''}`;
    const repository = source => String(source).replace(/^https:\/\/huggingface\.co\//, '');
    await dialog.alert({
      title: 'Recomendaciones de muestreo',
      message: [
        `${method} · ${sources.length} ${sources.length === 1 ? 'fuente' : 'fuentes'}`,
        ...sources.map(source => `- ${repository(source)}`),
        '',
        ...table,
        '',
        footer,
      ].join('\n'),
    });
    const actions = [];
    if (Object.keys(additions).length) {
      actions.push({ title: 'Aplicar solo los campos nuevos', value: 'apply', description: 'Mantiene los campos ya configurados' });
    }
    actions.push(
      { title: 'Reemplazar con los valores recomendados', value: 'replace', description: 'Sobrescribe los campos ya configurados' },
      { title: 'Probar otra ficha de Hugging Face…', value: 'source' },
      { title: 'Cancelar', value: 'cancel' },
    );
    const choice = await dialog.select({ title: 'Aplicar recomendaciones', options: actions });
    if (choice === 'apply' && Object.keys(additions).length) {
      return { path: 'sampling.import', key: model.id, value: additions };
    }
    if (choice === 'replace') {
      return { path: 'sampling.replace', key: model.id, value: recommended };
    }
    if (choice !== 'source') return NO_CHANGE;

    const source = await dialog.prompt({
      title: 'Ficha de Hugging Face',
      description: 'Indica «autor/modelo» o el enlace a otra ficha.',
      value: recommendation.candidates?.[0]?.repo ?? '',
    });
    if (!source?.trim()) return NO_CHANGE;
    try {
      recommendation = await rpc.getSamplingRecommendations({ model: model.id, source: source.trim() });
    } catch (error) {
      await dialog.alert({ title: 'No se pudo leer la ficha', message: reason(error) });
      continue;
    }
    recommended = recommendedModes();
    additions = newSamplingValues(recommendation.profiles, current, overrides);
  }
}

async function editSamplingFields(dialog, model, mode, saved) {
  // llama.cpp exposes float32 defaults, which can include insignificant decimals.
  const defaults = Object.fromEntries(Object.entries(model.defaults).map(([field, value]) => [
    field, Number(value.toPrecision(7)),
  ]));
  const title = model.hasNone ? `${model.name} · ${SAMPLING_MODES[mode]}` : model.name;
  const options = Object.keys(SAMPLING_FIELDS).map(field => ({
    title: field === 'temperature' ? 'Temperatura' : field,
    value: field,
    description: saved?.[field] !== undefined ? `${saved[field]} · modificado`
      : defaults[field] !== undefined ? `${defaults[field]} · servidor` : 'Valor del servidor no disponible',
  }));
  for (;;) {
    const field = await dialog.select({ title, options });
    if (!Object.hasOwn(SAMPLING_FIELDS, field)) return NO_CHANGE;
    const inherited = defaults[field];
    const previous = saved?.[field];
    const raw = await dialog.prompt({
      title: field === 'temperature' ? 'Temperatura' : field,
      description: 'Deja el campo vacío para usar el valor del servidor.',
      value: String(previous ?? inherited ?? ''),
    });
    if (raw === undefined) continue;
    const text = raw.trim().replace(',', '.');
    const value = text === '' ? null : Number(text);
    if (value !== null && (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) || !validSamplingValue(field, value))) {
      await dialog.alert({ title: 'Parámetro no válido', message: `Valor no válido para ${field}: ${raw}` });
      continue;
    }
    if (value === previous || (previous === undefined && (value === null || value === inherited))) continue;
    return { key: model.id, value: { mode, field, value } };
  }
}
