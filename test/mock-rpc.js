// Only for offline contract tests. Never imported by the actual plugin.
export const LlamacppRouter = {
  id: 'local.llamacpp-router',
  methods: {},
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
  },
};
