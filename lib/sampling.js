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

export function samplingProfiles(input) {
  return Object.fromEntries(Object.entries(input ?? {}).flatMap(([id, model]) => {
    if (!id.trim() || id === '__proto__') return [];
    const profiles = Object.fromEntries(Object.keys(SAMPLING_MODES).flatMap(mode => {
      const values = samplingValues(model?.[mode]);
      return Object.keys(values).length ? [[mode, values]] : [];
    }));
    return Object.keys(profiles).length ? [[id, profiles]] : [];
  }));
}
