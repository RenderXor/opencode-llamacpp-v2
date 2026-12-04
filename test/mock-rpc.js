// Only for offline contract tests. Never imported by the actual plugin.
export const LlamacppRouter = {
  id: 'opencode-llamacpp-v2',
  methods: { getOptions: {}, updateOptions: {}, resetOptions: {}, applyOptions: {} },
  events: {
    toast: {
      schema: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          message: { type: 'string' },
          variant: { type: 'string' },
          duration: { type: 'number' },
        },
        required: ['message'],
      },
    },
    progress: {
      schema: {
        type: 'object',
        properties: {
          model: { type: 'string' },
          event: { type: 'string' },
          status: { type: 'string' },
          phase: { type: 'string' },
          value: { type: 'number' },
          stageValue: { type: 'number' },
          current: { type: 'string' },
          stages: { type: 'array' },
          done: { type: 'number' },
          total: { type: 'number' },
          error: { type: 'string' },
        },
        required: ['model', 'status'],
      },
    },
  },
};
