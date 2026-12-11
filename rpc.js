import { Rpc } from '@opencode/plugin/rpc';
import { SAMPLING_FIELDS, SAMPLING_MODES } from './lib/sampling.js';
import { LANGUAGES, translator } from './lib/i18n.js';

const EMPTY = { type: 'object', additionalProperties: false };
const LANGUAGE = { type: 'string', enum: ['auto', ...LANGUAGES] };
const MESSAGE_PROPERTIES = {
  key: { type: 'string' },
  values: { type: 'object', additionalProperties: { anyOf: [{ type: 'number' }, { type: 'string' }] } },
};
const MESSAGE_ERRORS = {
  plugin_error: { type: 'object', properties: MESSAGE_PROPERTIES, required: ['key', 'values'], additionalProperties: false },
};
const LEVELS = { type: 'array', items: { type: 'string' } };
const MODELS = { type: 'object', additionalProperties: LEVELS };
const BUDGETS = { type: 'object', additionalProperties: { type: 'number' } };
const samplingValuesSchema = value => ({
  type: 'object',
  properties: Object.fromEntries(Object.keys(SAMPLING_FIELDS).map(field => [field, value])),
  additionalProperties: false,
});
const samplingModelSchema = values => ({
  type: 'object',
  properties: Object.fromEntries(Object.keys(SAMPLING_MODES).map(mode => [mode, values])),
  additionalProperties: false,
});
const samplingSchema = values => ({
  type: 'object',
  additionalProperties: samplingModelSchema(values),
});
const SAMPLING_VALUES = samplingValuesSchema({ type: 'number' });
const SAMPLING = samplingSchema(SAMPLING_VALUES);
const SAMPLING_OVERRIDES = samplingSchema(samplingValuesSchema({ anyOf: [{ type: 'number' }, { type: 'null' }] }));
const REASONING = {
  type: 'object',
  properties: {
    enabled: { type: 'boolean' },
    cache: { type: 'boolean' },
    levels: LEVELS,
    models: MODELS,
    budgets: BUDGETS,
  },
  additionalProperties: false,
};
const EDITABLE_PROPERTIES = {
  maxOutputTokens: { type: 'number' },
  fallbackContext: { type: 'number' },
  refreshIntervalSeconds: { type: 'number' },
  reasoning: REASONING,
  strataEnabled: { type: 'boolean' },
  language: LANGUAGE,
  compaction: {
    type: 'object',
    properties: { reasoning: { type: 'boolean' } },
    additionalProperties: false,
  },
  sampling: SAMPLING,
};
const EDITABLE_FULL = {
  type: 'object',
  properties: EDITABLE_PROPERTIES,
  required: ['maxOutputTokens', 'fallbackContext', 'refreshIntervalSeconds', 'reasoning'],
  additionalProperties: false,
};
const EDITABLE_PARTIAL = {
  type: 'object',
  properties: { ...EDITABLE_PROPERTIES, sampling: SAMPLING_OVERRIDES },
  additionalProperties: false,
};
const OPTIONS_SNAPSHOT = {
  type: 'object',
  properties: {
    config: EDITABLE_FULL,
    overrides: EDITABLE_PARTIAL,
    effective: EDITABLE_FULL,
    defaults: EDITABLE_FULL,
    detectedVariants: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          model: { type: 'string' },
          id: { type: 'string' },
          budget: { type: 'number' },
          thinkingOff: { type: 'boolean' },
        },
        required: ['model', 'id'],
        additionalProperties: false,
      },
    },
    samplingModels: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          hasNone: { type: 'boolean' },
          resident: { type: 'boolean' },
          searchName: { type: 'string' },
          defaults: SAMPLING_VALUES,
        },
        required: ['id', 'name', 'hasNone', 'resident', 'defaults'],
        additionalProperties: false,
      },
    },
  },
  required: ['config', 'overrides', 'effective', 'defaults'],
  additionalProperties: false,
};
const OPTION_PATCH_KEYS = new Set(['operation', 'path', 'key', 'value']);
const OPTION_EDIT = {
  // OpenCode's JSON Schema decoder strips extra properties before the handler.
  '~standard': {
    version: 1,
    vendor: 'opencode-llamacpp-v2',
    validate(input) {
      if (input && typeof input === 'object' && !Array.isArray(input)) {
        const keys = Object.keys(input);
        if (input.operation === 'reset' && keys.length === 1 && keys[0] === 'operation') {
          return { value: input };
        }
        if (input.operation === 'patch' && typeof input.path === 'string'
          && Object.hasOwn(input, 'value') && keys.every(key => OPTION_PATCH_KEYS.has(key))) {
          return { value: input };
        }
      }
      return { issues: [{ message: translator('en')('invalidOperation') }] };
    },
  },
};

export const LlamacppRouter = Rpc.define({
  id: 'opencode-llamacpp-v2',
  methods: {
    getOptions: { input: EMPTY, output: OPTIONS_SNAPSHOT },
    getSamplingRecommendations: {
      errors: MESSAGE_ERRORS,
      input: {
        type: 'object',
        properties: { model: { type: 'string' }, source: { type: 'string' } },
        required: ['model'],
        additionalProperties: false,
      },
      output: {
        type: 'object',
        properties: {
          profiles: samplingModelSchema(SAMPLING_VALUES),
          candidates: {
            type: 'array',
            items: {
              type: 'object',
              properties: { repo: { type: 'string' }, url: { type: 'string' } },
              required: ['repo', 'url'],
              additionalProperties: false,
            },
          },
          sources: { type: 'array', items: { type: 'string' } },
          method: { type: 'string', enum: ['card', 'assistant', 'mixed'] },
          assistant: { type: 'string' },
        },
        required: ['profiles', 'candidates', 'sources', 'method'],
        additionalProperties: false,
      },
    },
    updateOptions: {
      errors: MESSAGE_ERRORS,
      input: {
        type: 'object',
        properties: { options: EDITABLE_FULL },
        required: ['options'],
        additionalProperties: false,
      },
      output: OPTIONS_SNAPSHOT,
    },
    resetOptions: { input: EMPTY, output: OPTIONS_SNAPSHOT, errors: MESSAGE_ERRORS },
    applyOptions: {
      errors: MESSAGE_ERRORS,
      input: OPTION_EDIT,
      output: {
        type: 'object',
        properties: {
          snapshot: OPTIONS_SNAPSHOT,
          application: { type: 'string', enum: ['applied', 'pending'] },
        },
        required: ['snapshot', 'application'],
        additionalProperties: false,
      },
    },
  },
  events: {
    language: {
      schema: {
        type: 'object', properties: { value: LANGUAGE }, required: ['value'], additionalProperties: false,
      },
    },
    toast: {
      schema: {
        type: 'object',
        properties: {
          ...MESSAGE_PROPERTIES,
          title: { type: 'string' },
          message: { type: 'string' },
          variant: { type: 'string', enum: ['info', 'success', 'warning', 'error'] },
          duration: { type: 'number' },
        },
        required: ['message'],
        additionalProperties: false,
      },
    },
    progress: {
      schema: {
        type: 'object',
        properties: {
          model: { type: 'string' },
          event: { type: 'string' },
          status: { type: 'string' },
          phase: { type: 'string', enum: ['load', 'download'] },
          value: { type: 'number' },
          stageValue: { type: 'number' },
          current: { type: 'string' },
          stages: { type: 'array', items: { type: 'string' } },
          done: { type: 'number' },
          total: { type: 'number' },
          error: { type: 'string' },
        },
        required: ['model', 'status'],
        additionalProperties: false,
      },
    },
  },
});
