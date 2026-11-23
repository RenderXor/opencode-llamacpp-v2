/**
 * Pure helpers for llama.cpp router progress events.
 * The router emits `status_change` events with `progress.value` in [0, 1]
 * for model loads and a per-file map for downloads.
 */

/** @param {unknown} value */
function numberValue(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/** @param {number} value */
export function clamp01(value) {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/**
 * @param {unknown[]} stages
 * @param {string} current
 * @param {number} value
 */
export function overallProgress(stages, current, value) {
  const list = Array.isArray(stages)
    ? stages.filter(stage => typeof stage === 'string' && stage)
    : [];
  const stageValue = clamp01(numberValue(value) ?? 0);
  const index = list.indexOf(current);
  if (index < 0 || list.length === 0) return stageValue;
  return clamp01((index + stageValue) / list.length);
}

/** @param {unknown} value */
export function progressPercent(value) {
  return Math.round(clamp01(numberValue(value) ?? 0) * 100);
}

/**
 * @param {unknown} value
 * @param {number} [width]
 */
export function formatProgressBar(value, width = 16) {
  const size = Number.isSafeInteger(width) && width > 0 ? width : 16;
  const filled = Math.round(clamp01(numberValue(value) ?? 0) * size);
  return '█'.repeat(filled) + '░'.repeat(size - filled);
}

/**
 * @param {unknown} progress
 * @returns {{done:number,total:number,value?:number}|null}
 */
export function aggregateDownload(progress) {
  if (!progress || typeof progress !== 'object' || Array.isArray(progress)) return null;
  let done = 0;
  let total = 0;
  let found = false;
  for (const item of Object.values(progress)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const itemDone = numberValue(item.done);
    const itemTotal = numberValue(item.total);
    if (itemDone === undefined || itemTotal === undefined) continue;
    done += itemDone;
    total += itemTotal;
    found = true;
  }
  if (!found) return null;
  return total > 0 ? { done, total, value: clamp01(done / total) } : { done, total };
}

/**
 * Normalizes one SSE payload from the router.
 * Returns null for events that do not affect the progress bar.
 * @param {unknown} payload
 */
export function parseProgressEvent(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const model = typeof payload.model === 'string' ? payload.model : undefined;
  if (!model) return null;
  const event = typeof payload.event === 'string' ? payload.event : undefined;
  if (!event) return null;
  const data = payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
    ? payload.data
    : {};

  if (event === 'models_reload') return { model, event, status: 'reload' };
  if (event === 'model_memory' || event === 'model_remove') return null;

  if (event === 'model_status') {
    const status = typeof data.status === 'string' ? data.status : undefined;
    if (!status) return null;
    return { model, event, status, phase: 'load' };
  }

  if (event === 'download_progress') {
    const download = aggregateDownload(data.progress);
    const result = { model, event, status: 'downloading', phase: 'download' };
    return download ? { ...result, ...download } : result;
  }

  if (event !== 'status_change') return null;
  const status = typeof data.status === 'string' ? data.status : undefined;
  if (!status) return null;

  if (status === 'downloading') {
    const download = aggregateDownload(data.progress);
    const result = { model, event, status, phase: 'download' };
    return download ? { ...result, ...download } : result;
  }

  if (status === 'loading') {
    const progress = data.progress && typeof data.progress === 'object' && !Array.isArray(data.progress)
      ? data.progress
      : undefined;
    const value = progress ? numberValue(progress.value) : undefined;
    if (value !== undefined) {
      const stages = Array.isArray(progress.stages)
        ? progress.stages.filter(stage => typeof stage === 'string' && stage)
        : [];
      const current = typeof progress.current === 'string' ? progress.current : '';
      return {
        model,
        event,
        status,
        phase: 'load',
        value: overallProgress(stages, current, value),
        stageValue: clamp01(value),
        current,
        stages,
      };
    }
    return { model, event, status, phase: 'load' };
  }

  if (status === 'loaded' || status === 'sleeping') {
    return { model, event, status, phase: 'load', value: 1 };
  }

  if (status === 'unloaded') {
    const exitCode = numberValue(data.exit_code);
    if (exitCode !== undefined && exitCode !== 0) {
      return { model, event, status: 'failed', phase: 'load', value: 0, error: `exit code ${exitCode}` };
    }
    return { model, event, status, phase: 'load', value: 0 };
  }

  if (status === 'incomplete') return { model, event, status, phase: 'download' };
  if (status === 'failed') {
    const error = typeof data.error === 'string' ? data.error : undefined;
    return { model, event, status, phase: 'load', value: 0, ...(error ? { error } : {}) };
  }
  return { model, event, status, phase: 'load' };
}

/**
 * Reads the active slot from a `/slots` response and returns the prefill state.
 * The endpoint may return one slot or an array. `n_prompt_tokens` can grow
 * during the first samples, so the percentage is capped defensively.
 * @param {unknown} payload
 */
export function parsePrefillSlot(payload) {
  const list = Array.isArray(payload) ? payload : payload ? [payload] : [];
  const slot = list.find(item => item && typeof item === 'object' && item.is_processing === true);
  if (!slot) return null;
  const next = Array.isArray(slot.next_token) ? slot.next_token[0] : slot.next_token;
  const decoded = numberValue(next?.n_decoded) ?? 0;
  if (decoded > 0) return { active: false, done: true, decoded };
  const total = numberValue(slot.n_prompt_tokens);
  if (total === undefined || total <= 0) return null;
  const cache = numberValue(slot.n_prompt_tokens_cache) ?? 0;
  const processed = (numberValue(slot.n_prompt_tokens_processed) ?? 0) + cache;
  return {
    active: true,
    value: clamp01(processed / Math.max(total, processed)),
    processed,
    total,
    cache,
    decoded,
    task: numberValue(slot.id_task),
  };
}
