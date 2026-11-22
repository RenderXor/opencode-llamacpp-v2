import { Plugin } from '@opencode/plugin/tui';
import { LlamacppRouter } from './rpc.js';

const VARIANTS = new Set(['info', 'success', 'warning', 'error']);

export default Plugin.define({
  id: 'opencode-llamacpp-v2.tui',
  setup(context) {
    const currentDirectory = context.location?.directory ?? context.data?.location?.default?.().directory;
    let unsubscribe = () => {};
    let stopServerEvents = () => {};
    let closed = false;

    const onToast = event => {
      if (currentDirectory && event?.location?.directory && event.location.directory !== currentDirectory) return;
      const data = event?.data;
      if (!data || typeof data.message !== 'string') return;
      context.ui.toast.show({
        title: typeof data.title === 'string' ? data.title : 'llama.cpp',
        message: data.message,
        variant: VARIANTS.has(data.variant) ? data.variant : 'info',
        ...(typeof data.duration === 'number' && Number.isFinite(data.duration) ? { duration: data.duration } : {}),
      });
    };

    const subscribe = () => {
      if (closed) return;
      try {
        const router = context.client.rpc(LlamacppRouter);
        const off = router.events.on('toast', onToast);
        unsubscribe = typeof off === 'function' ? off : () => {};
      } catch (error) {
        console.warn(`[opencode-llamacpp-v2] No se pudo suscribir a los avisos de la TUI: ${error instanceof Error ? error.message : String(error)}`);
      }
    };

    // context.client changes when the OpenCode server restarts.
    const reconnect = () => {
      if (closed) return;
      try { unsubscribe(); } catch { /* The previous subscription may already be closed. */ }
      unsubscribe = () => {};
      subscribe();
    };

    subscribe();

    try {
      if (typeof context.data?.on === 'function') {
        stopServerEvents = context.data.on('server.connected', reconnect);
      } else if (typeof context.data?.listen === 'function') {
        stopServerEvents = context.data.listen(({ details }) => {
          if (details?.type === 'server.connected') reconnect();
        });
      }
    } catch (error) {
      console.warn(`[opencode-llamacpp-v2] No se pudo observar la reconexión del servidor: ${error instanceof Error ? error.message : String(error)}`);
    }

    return () => {
      closed = true;
      try { stopServerEvents(); } catch { /* Optional listener. */ }
      try { unsubscribe(); } catch { /* Already unsubscribed. */ }
    };
  },
});
