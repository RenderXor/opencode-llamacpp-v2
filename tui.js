import { Plugin } from '@opencode/plugin/tui';
import { LlamacppRouter } from './rpc.js';

const VARIANTS = new Set(['info', 'success', 'warning', 'error']);

export default Plugin.define({
  id: 'opencode-llamacpp-v2.tui',
  setup(context) {
    let unsubscribe = () => {};
    const currentDirectory = context.location?.directory ?? context.data?.location?.default?.().directory;

    try {
      const router = context.client.rpc(LlamacppRouter);
      unsubscribe = router.events.on('toast', event => {
        if (currentDirectory && event?.location?.directory && event.location.directory !== currentDirectory) return;
        const data = event?.data;
        if (!data || typeof data.message !== 'string') return;
        context.ui.toast.show({
          title: typeof data.title === 'string' ? data.title : 'llama.cpp',
          message: data.message,
          variant: VARIANTS.has(data.variant) ? data.variant : 'info',
          ...(typeof data.duration === 'number' && Number.isFinite(data.duration) ? { duration: data.duration } : {}),
        });
      });
    } catch (error) {
      console.warn(`[opencode-llamacpp-v2] No se pudo suscribir a los avisos de la TUI: ${error instanceof Error ? error.message : String(error)}`);
    }

    return () => { if (typeof unsubscribe === 'function') unsubscribe(); };
  },
});
