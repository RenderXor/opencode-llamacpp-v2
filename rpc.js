import { Rpc } from '@opencode/plugin/rpc';

export const LlamacppRouter = Rpc.define({
  id: 'opencode-llamacpp-v2',
  methods: {},
  events: {
    toast: {
      schema: {
        type: 'object',
        properties: {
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
          phase: { type: 'string', enum: ['load', 'download', 'prefill'] },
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
