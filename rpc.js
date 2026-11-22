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
  },
});
