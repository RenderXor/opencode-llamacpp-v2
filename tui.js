import { Plugin } from '@opencode/plugin/tui';
import { jsx } from '@opentui/solid/jsx-runtime';
import { LlamacppRouter } from './rpc.js';
import { openOptionsMenu } from './lib/options-menu.js';
import { formatThinBar, progressPercent } from './lib/progress.js';
import { clientLocales, formatError, isLanguage, isMessageKey, resolveLocale, translator } from './lib/i18n.js';

const VARIANTS = new Set(['info', 'success', 'warning', 'error']);
const BAR_WIDTH = 12;
const GREEN = '#179a20';
const VISIBLE = new Set(['loading', 'downloading', 'loaded', 'downloaded', 'failed']);
const HIDE_DELAY = new Map([['loaded', 2000], ['downloaded', 2000], ['failed', 3000], ['unloaded', 3000], ['incomplete', 3000]]);

export default Plugin.define({
  id: 'opencode-llamacpp-v2.tui',
  setup(context) {
    const currentDirectory = context.location?.directory ?? context.data?.location?.default?.().directory;
    const candidates = clientLocales();
    const configuredLanguage = context.options?.language;
    const initialProgress = { model: '', status: 'idle', value: null, current: '', phase: '', language: configuredLanguage };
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
    let languageRevision = 0;
    /** @type {import('./lib/i18n.js').Translate} */
    const t = (key, values) => translator(resolveLocale(progress.language ?? configuredLanguage, ...candidates))(key, values);
    const setLanguage = value => {
      if (!isLanguage(value) || closed) return;
      languageRevision++;
      setProgress(draft => { draft.language = value; });
    };

    const matchesLocation = event => !currentDirectory || !event?.location?.directory
      || event.location.directory === currentDirectory;

    const onToast = event => {
      if (!matchesLocation(event)) return;
      const data = event?.data;
      if (!data || typeof data.message !== 'string') return;
      context.ui.toast.show({
        title: typeof data.title === 'string' ? data.title : 'llama.cpp',
        message: isMessageKey(data.key) ? t(data.key, data.values) : data.message,
        variant: VARIANTS.has(data.variant) ? data.variant : 'info',
        ...(typeof data.duration === 'number' && Number.isFinite(data.duration) ? { duration: data.duration } : {}),
      });
    };

    const onProgress = event => {
      if (!matchesLocation(event)) return;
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
        const key = progress.phase === 'download' ? 'downloadFailed' : 'loadFailed';
        return jsx('text', { fg: context.theme?.text?.base, children: t(key, { model: short }) });
      }
      const value = Number.isFinite(progress.value) ? progress.value : progress.status === 'loaded' ? 1 : undefined;
      if (value === undefined) {
        const key = progress.status === 'downloading' || progress.phase === 'download' ? 'modelDownloading' : 'modelLoading';
        return jsx('text', { fg: context.theme?.text?.base, children: t(key, { model: short }) });
      }
      const bar = formatThinBar(value, BAR_WIDTH);
      const percent = progressPercent(value);
      const stage = progress.status === 'loading' && progress.current ? ` ${progress.current}` : '';
      const base = context.theme?.text?.base;
      const parts = [`${short}${stage} `];
      if (bar.filled) parts.push(jsx('span', { style: { fg: GREEN }, children: bar.filled }));
      if (bar.empty) parts.push(jsx('span', { style: { fg: base }, children: bar.empty }));
      parts.push(` ${percent}%`);
      return jsx('text', { fg: base, children: parts });
    };

    try {
      if (typeof context.ui?.slot === 'function') {
        disposeSlot = context.ui.slot({ append: 'prompt.footer.status', render: renderProgress });
      }
    } catch (error) {
      console.warn(`[opencode-llamacpp-v2] ${t('progressRegistrationFailed', { detail: formatError(t, error) })}`);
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
              thinkingOff: variant.body?.chat_template_kwargs?.enable_thinking === false,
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
          clientLocales: candidates,
          language: progress.language ?? configuredLanguage,
          onLanguageChange: setLanguage,
        });
      } catch (error) {
        context.ui.toast?.show?.({
          title: 'llama.cpp',
          message: t('openOptionsError', { detail: formatError(t, error) }),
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
            title: t('optionsTitle'),
            description: t('optionsDescription'),
            group: 'llama.cpp',
            palette: true,
            slash: { name: 'llamacpp-options' },
            run: () => openOptions(),
          }],
        }));
      }
    } catch (error) {
      console.warn(`[opencode-llamacpp-v2] ${t('commandRegistrationFailed', { detail: formatError(t, error) })}`);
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
        const offLanguage = router.events.on('language', event => {
          if (matchesLocation(event)) setLanguage(event.data?.value);
        });
        if (typeof offLanguage === 'function') offs.push(offLanguage);
        unsubscribe = () => {
          for (const off of offs) {
            try { off(); } catch { /* The previous subscription may already be closed. */ }
          }
        };
        const revision = ++languageRevision;
        void router.getOptions({}).then(snapshot => {
          if (revision === languageRevision) setLanguage(snapshot.effective?.language);
        }).catch(() => { /* The menu also reads settings after the server activates. */ });
      } catch (error) {
        console.warn(`[opencode-llamacpp-v2] ${t('eventSubscriptionFailed', { detail: formatError(t, error) })}`);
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
      console.warn(`[opencode-llamacpp-v2] ${t('reconnectSubscriptionFailed', { detail: formatError(t, error) })}`);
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
