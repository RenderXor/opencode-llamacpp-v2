import { Plugin } from '@opencode/plugin/tui';
import { jsx } from '@opentui/solid/jsx-runtime';
import { LlamacppRouter } from './rpc.js';
import { openOptionsMenu } from './lib/options-menu.js';
import { formatProgressBar, progressPercent } from './lib/progress.js';

const VARIANTS = new Set(['info', 'success', 'warning', 'error']);
const BAR_WIDTH = 10;
const VISIBLE = new Set(['loading', 'downloading', 'loaded', 'downloaded', 'failed']);
const HIDE_DELAY = new Map([['loaded', 2000], ['downloaded', 2000], ['failed', 3000], ['unloaded', 3000], ['incomplete', 3000]]);

export default Plugin.define({
  id: 'opencode-llamacpp-v2.tui',
  setup(context) {
    const currentDirectory = context.location?.directory ?? context.data?.location?.default?.().directory;
    const initialProgress = { model: '', status: 'idle', value: null, current: '', phase: '' };
    let progress;
    let setProgress;
    if (typeof context.storage?.memory === 'function') {
      [progress, setProgress] = context.storage.memory('llamacpp-progress', { initial: initialProgress });
    } else {
      progress = { ...initialProgress };
      setProgress = mutation => mutation(progress);
    }

    let unsubscribe = () => {};
    let disposeSlot = () => {};
    let stopServerEvents = () => {};
    let hideTimer;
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

    const onProgress = event => {
      if (currentDirectory && event?.location?.directory && event.location.directory !== currentDirectory) return;
      const data = event?.data;
      if (!data || typeof data.model !== 'string' || data.status === 'reload') return;
      const terminalDownload = data.phase === 'download' && HIDE_DELAY.has(data.status);
      const activeProgress = progress.status === 'loading' || progress.status === 'downloading';
      if (terminalDownload && activeProgress && (progress.model !== data.model || progress.phase !== 'download')) return;
      const value = typeof data.value === 'number' && Number.isFinite(data.value) ? data.value : undefined;
      setProgress(draft => {
        draft.model = data.model;
        draft.status = data.status;
        draft.value = value ?? (data.status === 'loaded' ? 1 : null);
        draft.current = typeof data.current === 'string' && data.current !== 'text_model' ? data.current : '';
        draft.phase = typeof data.phase === 'string' ? data.phase : '';
      });
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = undefined;
      }
      const delay = HIDE_DELAY.get(data.status);
      if (delay) {
        hideTimer = setTimeout(() => {
          hideTimer = undefined;
          setProgress(draft => { draft.status = 'idle'; draft.value = null; });
        }, delay);
      }
    };

    const renderProgress = () => {
      if (!progress || !VISIBLE.has(progress.status)) return null;
      const model = typeof progress.model === 'string' && progress.model ? progress.model : 'llama.cpp';
      const short = model.length > 22 ? `${model.slice(0, 21)}…` : model;
      if (progress.status === 'failed') {
        const action = progress.phase === 'download' ? 'descargar' : 'cargar';
        return jsx('text', { fg: context.theme?.text?.base, children: `${short}: error al ${action}` });
      }
      const value = Number.isFinite(progress.value) ? progress.value : progress.status === 'loaded' ? 1 : undefined;
      if (value === undefined) {
        const verb = progress.status === 'downloading' || progress.phase === 'download' ? 'descargando…' : 'cargando…';
        return jsx('text', { fg: context.theme?.text?.base, children: `${short} ${verb}` });
      }
      const bar = formatProgressBar(value, BAR_WIDTH);
      const percent = progressPercent(value);
      const stage = progress.status === 'loading' && progress.current ? ` ${progress.current}` : '';
      return jsx('text', { fg: context.theme?.text?.base, children: `${short}${stage} ${bar} ${percent}%` });
    };

    try {
      if (typeof context.ui?.slot === 'function') {
        disposeSlot = context.ui.slot({ append: 'prompt.footer.status', render: renderProgress });
      }
    } catch (error) {
      console.warn(`[opencode-llamacpp-v2] No se pudo registrar la barra de progreso: ${error instanceof Error ? error.message : String(error)}`);
    }

    const listModels = async () => {
      try {
        const location = context.location ?? context.data?.location?.default?.();
        const collection = context.data?.location?.model;
        if (!collection) return [];
        await collection.sync(location);
        return (collection.list(location) ?? [])
          .filter(model => model.providerID === 'llama.cpp')
          .map(model => ({
            id: model.id,
            name: model.name ?? model.id,
            variants: (model.variants ?? []).map(variant => ({
              id: variant.id,
              budget: variant.body?.reasoning_budget_tokens,
            })),
          }));
      } catch {
        return [];
      }
    };

    const openOptions = async () => {
      try {
        await openOptionsMenu({
          rpc: context.client.rpc(LlamacppRouter),
          dialog: context.ui.dialog,
          toast: context.ui.toast,
          models: listModels,
        });
      } catch (error) {
        context.ui.toast?.show?.({
          title: 'llama.cpp',
          message: `No se pudieron abrir las opciones: ${error instanceof Error ? error.message : String(error)}`,
          variant: 'error',
          duration: 5000,
        });
      }
    };

    try {
      if (typeof context.keymap?.layer === 'function' && context.ui?.dialog) {
        context.keymap.layer(() => ({
          mode: 'global',
          priority: 10,
          commands: [{
            id: 'llamacpp.options',
            title: 'Opciones de llama.cpp',
            description: 'Ver y modificar los parámetros del plugin',
            group: 'llama.cpp',
            palette: true,
            slash: { name: 'llamacpp-options' },
            run: () => openOptions(),
          }],
        }));
      }
    } catch (error) {
      console.warn(`[opencode-llamacpp-v2] No se pudo registrar /llamacpp-options: ${error instanceof Error ? error.message : String(error)}`);
    }

    const subscribe = () => {
      if (closed) return;
      try {
        const router = context.client.rpc(LlamacppRouter);
        const offs = [];
        const offToast = router.events.on('toast', onToast);
        if (typeof offToast === 'function') offs.push(offToast);
        const offProgress = router.events.on('progress', onProgress);
        if (typeof offProgress === 'function') offs.push(offProgress);
        unsubscribe = () => {
          for (const off of offs) {
            try { off(); } catch { /* The previous subscription may already be closed. */ }
          }
        };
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
      if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = undefined;
      }
      try { disposeSlot(); } catch { /* Optional slot. */ }
      try { stopServerEvents(); } catch { /* Optional listener. */ }
      try { unsubscribe(); } catch { /* Already unsubscribed. */ }
    };
  },
});
