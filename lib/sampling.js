// Names and limits for the parameters sent in llama.cpp's request body.
export const SAMPLING_FIELDS = {
  temperature: value => value >= 0,
  top_p: value => value >= 0 && value <= 1,
  top_k: value => Number.isSafeInteger(value) && value >= 0,
  min_p: value => value >= 0 && value <= 1,
  presence_penalty: value => value >= -2 && value <= 2,
  frequency_penalty: value => value >= -2 && value <= 2,
  repeat_penalty: value => value > 0,
};

export const SAMPLING_MODES = { thinking: 'Con razonamiento', noThinking: 'Sin razonamiento' };

export function validSamplingValue(field, value) {
  return Object.hasOwn(SAMPLING_FIELDS, field) && Number.isFinite(value) && SAMPLING_FIELDS[field](value);
}

export function samplingValues(input) {
  return Object.fromEntries(Object.entries(input ?? {}).filter(([field, value]) => validSamplingValue(field, value)));
}

export function newSamplingValues(recommended, effective, overrides) {
  return Object.fromEntries(Object.keys(SAMPLING_MODES).flatMap(mode => {
    const existing = { ...effective?.[mode], ...overrides?.[mode] };
    const fields = Object.entries(samplingValues(recommended?.[mode])).filter(([field]) => !Object.hasOwn(existing, field));
    return fields.length ? [[mode, Object.fromEntries(fields)]] : [];
  }));
}

export function samplingProfiles(input, allowClearing = false) {
  return Object.fromEntries(Object.entries(input ?? {}).flatMap(([id, model]) => {
    if (!id.trim() || id === '__proto__') return [];
    const profiles = Object.fromEntries(Object.keys(SAMPLING_MODES).flatMap(mode => {
      const values = Object.fromEntries(Object.entries(model?.[mode] ?? {}).filter(([field, value]) =>
        validSamplingValue(field, value) || (allowClearing && value === null && Object.hasOwn(SAMPLING_FIELDS, field))));
      return Object.keys(values).length ? [[mode, values]] : [];
    }));
    return Object.keys(profiles).length ? [[id, profiles]] : [];
  }));
}

export function mergeSamplingProfiles(base, edits) {
  const merged = samplingProfiles(base);
  for (const [id, model] of Object.entries(samplingProfiles(edits, true))) {
    if (!Object.hasOwn(merged, id)) merged[id] = {};
    for (const [mode, values] of Object.entries(model)) {
      merged[id][mode] = samplingValues({ ...merged[id][mode], ...values });
      if (!Object.keys(merged[id][mode]).length) delete merged[id][mode];
    }
    if (!Object.keys(merged[id]).length) delete merged[id];
  }
  return merged;
}

export function samplingOverrides(base = {}, effective = {}) {
  const ids = new Set([...Object.keys(base), ...Object.keys(effective)]);
  const edits = Object.fromEntries([...ids].map(id => [id, Object.fromEntries(
    Object.keys(SAMPLING_MODES).map(mode => {
      const before = base[id]?.[mode];
      const after = effective[id]?.[mode];
      const fields = Object.keys(SAMPLING_FIELDS).filter(field => before?.[field] !== after?.[field]);
      return [mode, Object.fromEntries(fields.map(field => [field, after?.[field] ?? null]))];
    }),
  )]));
  return samplingProfiles(edits, true);
}
