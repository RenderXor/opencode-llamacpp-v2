/**
 * Estado y etiqueta de la barra de progreso para superficies de cliente
 * (Desktop). Replica la semántica de onProgress de tui.js: mismos guardas y
 * mismos retardos de ocultación. La etiqueta lleva solo el texto (modelo,
 * etapa o fallo); la barra gráfica y el porcentaje los compone la tira.
 */

export const INITIAL_PROGRESS = { model: '', status: 'idle', value: null, current: '', phase: '' };

/** Valor de presentación: el del evento, o 1 en los terminales loaded/downloaded. */
export function displayValue(state) {
  if (!state) return undefined;
  return Number.isFinite(state.value) ? state.value : state.status === 'loaded' || state.status === 'downloaded' ? 1 : undefined;
}

const VISIBLE = new Set(['loading', 'downloading', 'loaded', 'downloaded', 'failed']);
const HIDE_DELAY = new Map([['loaded', 2000], ['downloaded', 2000], ['failed', 3000], ['unloaded', 3000], ['incomplete', 3000]]);

/**
 * Aplica un evento `progress` del RPC al estado.
 * @param {{model:string,status:string,value:number|null,current:string,phase:string}} state
 * @param {any} data
 * @returns {{state: typeof INITIAL_PROGRESS, hideDelay: number|null}|null} null si el evento se ignora
 */
export function nextProgress(state, data) {
  if (!data || typeof data.model !== 'string' || data.status === 'reload') return null;
  const terminalDownload = data.phase === 'download' && HIDE_DELAY.has(data.status);
  const activeProgress = state.status === 'loading' || state.status === 'downloading';
  if (terminalDownload && activeProgress && (state.model !== data.model || state.phase !== 'download')) return null;
  const value = typeof data.value === 'number' && Number.isFinite(data.value) ? data.value : undefined;
  return {
    state: {
      model: data.model,
      status: data.status,
      value: value ?? (data.status === 'loaded' ? 1 : null),
      current: typeof data.current === 'string' && data.current !== 'text_model' ? data.current : '',
      phase: typeof data.phase === 'string' ? data.phase : '',
    },
    hideDelay: HIDE_DELAY.get(data.status) ?? null,
  };
}

/**
 * Texto de la tira, como el texto de renderProgress en la TUI.
 * @param {typeof INITIAL_PROGRESS} state
 * @param {import('./i18n.js').Translate} t
 */
export function progressLabel(state, t) {
  if (!state || !VISIBLE.has(state.status)) return null;
  const model = typeof state.model === 'string' && state.model ? state.model : 'llama.cpp';
  const short = shortModel(model, 22);
  if (state.status === 'failed') {
    return t(state.phase === 'download' ? 'downloadFailed' : 'loadFailed', { model: short });
  }
  const stage = state.status === 'loading' && state.current ? ` ${state.current}` : '';
  return `${short}${stage}`;
}

/** @param {string} model @param {number} max */
function shortModel(model, max) {
  return model.length > max ? `${model.slice(0, max - 1)}…` : model;
}


