/**
 * Menú de opciones del plugin. Sin dependencias de OpenTUI: recibe los
 * diálogos, los toasts y el cliente RPC, y se puede probar con dobles.
 */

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

/** @param {Record<string, unknown>} value @param {string} path @param {unknown} next */
function setPath(value, path, next) {
  const keys = path.split('.');
  const last = keys.pop();
  let target = value;
  for (const key of keys) target = target[key];
  target[last] = next;
}

/** @param {any} effective */
function cloneEditable(effective) {
  return {
    ...effective,
    reasoning: {
      ...effective.reasoning,
      levels: [...effective.reasoning.levels],
      models: Object.fromEntries(
        Object.entries(effective.reasoning.models).map(([id, levels]) => [id, [...levels]]),
      ),
      budgets: { ...effective.reasoning.budgets },
    },
  };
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
 *   rpc: { getOptions:Function, updateOptions:Function, resetOptions:Function },
 *   dialog: { select:Function, prompt:Function, alert:Function },
 *   toast?: { show:Function },
 *   models?: () => Promise<{id:string,name?:string}[]>,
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
      if (choice === RESET) {
        snapshot = await rpc.resetOptions({});
        toast?.show({ title: 'llama.cpp', message: 'Opciones restablecidas', variant: 'success', duration: 3000 });
        continue;
      }
      const param = PARAMS.find(item => item.key === choice);
      if (!param) continue;
      const next = await editParam(param, snapshot, dialog, models);
      if (next === NO_CHANGE) continue;
      toast?.show({ title: 'llama.cpp', message: 'Aplicando opciones…', variant: 'info', duration: 1500 });
      snapshot = await rpc.updateOptions({ options: next });
      toast?.show({ title: 'llama.cpp', message: 'Opciones aplicadas', variant: 'success', duration: 2500 });
    } catch (error) {
      toast?.show({
        title: 'llama.cpp',
        message: `No se pudieron aplicar: ${reason(error)}`,
        variant: 'error',
        duration: 6000,
      });
    }
  }
}

/** @param {any} param @param {any} snapshot @param {any} dialog @param {Function|undefined} models */
async function editParam(param, snapshot, dialog, models) {
  const next = cloneEditable(snapshot.effective);
  const current = getPath(next, param.key);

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
    setPath(next, param.key, value);
    return next;
  }

  if (param.kind === 'boolean') {
    const option = await dialog.select({
      title: param.title,
      current: current ? 'on' : 'off',
      options: [{ title: 'Activado', value: 'on' }, { title: 'Desactivado', value: 'off' }],
    });
    if (option === undefined) return NO_CHANGE;
    setPath(next, param.key, option === 'on');
    return next;
  }

  if (param.kind === 'levels') {
    const result = await editLevels(dialog, param.title, next.reasoning.levels);
    if (result === NO_CHANGE) return NO_CHANGE;
    next.reasoning.levels = result.levels;
    return next;
  }

  if (param.kind === 'models') {
    const result = await editModelLevels(dialog, models, next.reasoning, snapshot.config?.reasoning);
    if (result === NO_CHANGE) return NO_CHANGE;
    next.reasoning.models = result.models;
    return next;
  }

  if (param.kind === 'budgets') {
    const result = await editBudgets(dialog, next.reasoning);
    if (result === NO_CHANGE) return NO_CHANGE;
    next.reasoning.budgets = result.budgets;
    return next;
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

/** @param {any} dialog @param {Function|undefined} models @param {any} reasoning @param {any} configReasoning */
async function editModelLevels(dialog, models, reasoning, configReasoning) {
  let list = [];
  try {
    list = (await models?.()) ?? [];
  } catch {
    list = [];
  }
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
  const choice = await dialog.select({
    title: 'Niveles por modelo',
    options: ids.map(id => ({
      title: names.get(id) ?? id,
      value: id,
      description: reasoning.models[id]
        ? `override: ${reasoning.models[id].join(', ') || 'ninguno'}`
        : 'heredado',
    })),
  });
  if (choice === undefined) return NO_CHANGE;
  const seed = reasoning.models[choice] ?? reasoning.levels;
  const result = await editLevels(dialog, `Niveles de ${names.get(choice) ?? choice}`, seed);
  if (result === NO_CHANGE) return NO_CHANGE;
  const nextModels = { ...reasoning.models };
  if (!result.levels.length) {
    const fallback = configModels[choice];
    if (fallback?.length) nextModels[choice] = [...fallback];
    else delete nextModels[choice];
  } else if (sameLevels(result.levels, reasoning.levels)) {
    delete nextModels[choice];
  } else {
    nextModels[choice] = result.levels;
  }
  if (sameModels(nextModels, reasoning.models)) return NO_CHANGE;
  return { models: nextModels };
}

/** @param {string[]} left @param {string[]} right */
function sameLevels(left, right) {
  return left.length === right.length && left.every((level, index) => level === right[index]);
}

/** @param {Record<string, string[]>} left @param {Record<string, string[]>} right */
function sameModels(left, right) {
  const serialize = value => JSON.stringify(Object.keys(value).sort().map(key => [key, value[key]]));
  return serialize(left) === serialize(right);
}

/** @param {any} dialog @param {any} reasoning */
async function editBudgets(dialog, reasoning) {
  const levels = [...new Set([
    ...reasoning.levels,
    ...Object.values(reasoning.models).flat(),
    ...Object.keys(reasoning.budgets),
  ])];
  if (!levels.length) {
    await dialog.alert({
      title: 'Presupuestos por nivel',
      message: 'Define niveles globales o por modelo primero.',
    });
    return NO_CHANGE;
  }
  const choice = await dialog.select({
    title: 'Presupuestos por nivel',
    options: levels.map(level => ({
      title: level,
      value: level,
      description: reasoning.budgets[level] ? `${reasoning.budgets[level]} tokens` : 'por defecto',
    })),
  });
  if (choice === undefined) return NO_CHANGE;
  const raw = await dialog.prompt({
    title: `Tokens para ${choice}`,
    description: 'Vacío para quitar el presupuesto',
    value: reasoning.budgets[choice] ? String(reasoning.budgets[choice]) : '',
    placeholder: '4096',
  });
  if (raw === undefined) return NO_CHANGE;
  const value = parseBudget(raw);
  if (value === undefined) {
    await dialog.alert({ title: 'Presupuesto no válido', message: `Valor no válido: ${raw}` });
    return NO_CHANGE;
  }
  const budgets = { ...reasoning.budgets };
  if (value === null) delete budgets[choice];
  else budgets[choice] = value;
  return { budgets };
}
