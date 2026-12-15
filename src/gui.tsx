import { createEffect, createSignal, For, onMount, Show } from 'solid-js';
import { Command, Plugin, SettingsPage, Slot } from '@opencode/plugin/gui';
import { LlamacppRouter } from '../rpc.js';
import { OPTION_PAGES, readOptionsSnapshot, toggleLevel } from '../lib/options-menu.js';
import { SAMPLING_FIELDS } from '../lib/sampling.js';
import { LANGUAGES, formatError, isLanguage, isMessageKey, resolveLocale, translator } from '../lib/i18n.js';
import { createRouterEventBus } from '../lib/gui-events.js';
import { displayValue, INITIAL_PROGRESS, nextProgress, progressLabel } from '../lib/progress-view.js';
import { progressPercent } from '../lib/progress.js';
import {
  addLevel,
  budgetLevels,
  budgetPatch,
  effectiveValue,
  importPlan,
  isValidLevel,
  levelsPatch,
  modelLevelIds,
  numberPatch,
  optionDescription,
  samplingFieldPatch,
} from '../lib/gui-options-model.js';

const PAGE_ID = 'llamacpp';
const CATALOG_NOTICES = new Set([
  'catalogUpdated', 'catalogOneModel', 'catalogEmpty', 'catalogWithSkipped', 'catalogOneWithSkipped',
]);

/** @param {string} key */
const rowId = key => key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').replace('.', '-').toLowerCase();

const SIMPLE_ENTRY_KEYS = [
  'compaction.reasoning',
  'language',
  'strataEnabled',
  'reasoning.enabled',
  'maxOutputTokens',
  'fallbackContext',
  'refreshIntervalSeconds',
  'reasoning.cache',
  'reset',
];

export default Plugin.define({
  setup(ctx) {
    const [language, setLanguageSignal] = createSignal(ctx.options?.language);
    const [catalogRevision, setCatalogRevision] = createSignal(0);
    const setLanguage = value => {
      if (isLanguage(value)) setLanguageSignal(value);
    };
    const locale = () => resolveLocale(language(), ctx.locale.locale());
    const t = (key, values) => translator(locale())(key, values);
    const rpc = () => ctx.client.rpc(LlamacppRouter);

    const toastVariant = variant => (variant === 'success' || variant === 'error' ? variant : 'default');

    const syncLanguage = () => {
      void rpc().getOptions({}).then(snapshot => setLanguage(snapshot.effective?.language)).catch(() => {});
    };

    const [progress, setProgress] = createSignal({ ...INITIAL_PROGRESS });
    let hideTimer;
    const onProgress = event => {
      const result = nextProgress(progress(), event?.data);
      if (!result) return;
      setProgress(result.state);
      if (hideTimer) { clearTimeout(hideTimer); hideTimer = undefined; }
      if (result.hideDelay) {
        hideTimer = setTimeout(() => {
          hideTimer = undefined;
          setProgress(current => ({ ...current, status: 'idle', value: null }));
        }, result.hideDelay);
      }
    };

    const bus = createRouterEventBus(rpc, {
      onToast: event => {
        const data = event?.data;
        if (!data || typeof data.message !== 'string') return;
        if (CATALOG_NOTICES.has(data.key)) setCatalogRevision(value => value + 1);
        ctx.toast.show({
          title: typeof data.title === 'string' ? data.title : 'llama.cpp',
          description: isMessageKey(data.key) ? t(data.key, data.values) : data.message,
          variant: toastVariant(data.variant),
          ...(typeof data.duration === 'number' && Number.isFinite(data.duration) ? { duration: data.duration } : {}),
        });
      },
      onLanguage: event => setLanguage(event?.data?.value),
      onProgress,
      warn: error => console.warn(`[opencode-llamacpp-v2] ${t('eventDeliveryFailed', { detail: formatError(t, error) })}`),
    });
    bus.subscribe();
    syncLanguage();

    // El servidor de fondo puede reiniciar y entrega un cliente nuevo bajo
    // el mismo id. `ctx.servers` es reactivo: al cambiar la identidad del
    // cliente builtin se re-suscriben los eventos y se re-sincroniza el idioma.
    let lastClient;
    createEffect(() => {
      const builtin = ctx.servers.list()
        .map(id => ctx.servers.get(id))
        .find(server => server?.builtin);
      const client = builtin?.client;
      if (!client || client === lastClient) return;
      lastClient = client;
      bus.resubscribe();
      syncLanguage();
    });

    ctx.add(Command, () => ({
      id: 'options',
      title: t('optionsTitle'),
      description: t('optionsDescription'),
      keywords: 'llama.cpp sampling reasoning',
      group: 'llama.cpp',
      slash: { name: 'llamacpp-options' },
      run: () => ctx.layout.settings(PAGE_ID),
    }));

    const paramByKey = key => [...OPTION_PAGES.main.items, ...OPTION_PAGES.advanced.items].find(item => item.key === key);

    ctx.add(SettingsPage, {
      id: PAGE_ID,
      icon: 'server',
      get title() {
        return t('optionsTitle');
      },
      get entries() {
        return SIMPLE_ENTRY_KEYS.map(key => ({
          id: rowId(key),
          title: key === 'reset' ? t('reset') : t(paramByKey(key).label),
        }));
      },
      render: () => <LlamacppSettings ctx={ctx} t={t} locale={locale} setLanguage={setLanguage} catalogRevision={catalogRevision} />,
    });

    ctx.add(Slot, {
      at: 'window.bottom',
      render: () => (
        <>
          <style>{'@keyframes llamacpp-indeterminate { from { margin-left: -35%; } to { margin-left: 100%; } }'}</style>
          <Show when={progressLabel(progress(), t)}>
            {label => {
              const failed = () => progress().status === 'failed';
              // Clave reactiva: cambia en cada valor distinto (String evita el 0 falsy).
              const valueKey = () => {
                const value = displayValue(progress());
                return value === undefined ? undefined : String(value);
              };
              return (
                <div style="display:flex;align-items:center;gap:10px;padding:4px 14px;max-width:340px">
                  <Show when={failed()} fallback={<span style="white-space:nowrap;max-width:150px;overflow:hidden;text-overflow:ellipsis">{label()}</span>}>
                    <span style="white-space:nowrap;max-width:150px;overflow:hidden;text-overflow:ellipsis;color:#f87171">{label()}</span>
                  </Show>
                  <Show when={!failed()}>
                    <div style="flex:1;min-width:0;height:5px;border-radius:999px;background:rgba(127,127,127,0.25);overflow:hidden">
                      <Show
                        when={valueKey()}
                        keyed
                        fallback={<div style="height:100%;width:35%;border-radius:999px;background:#179a20;animation:llamacpp-indeterminate 1.4s ease-in-out infinite" />}
                      >
                        {key => (
                          <div
                            style={`height:100%;width:${progressPercent(Number(key))}%;border-radius:999px;background:#179a20;transition:width .2s ease`}
                          />
                        )}
                      </Show>
                    </div>
                    <Show when={valueKey()} keyed>
                      {key => <span style="white-space:nowrap">{progressPercent(Number(key))}%</span>}
                    </Show>
                  </Show>
                </div>
              );
            }}
          </Show>
        </>
      ),
    });

    return () => {
      if (hideTimer) clearTimeout(hideTimer);
      bus.unsubscribe();
    };
  },
});

/** @param {{ui:any, label:string, initial:() => string, placeholder?: string, draft: [() => string | undefined, (value:string) => void], submitLabel: string, onSubmit:(raw:string)=>void, hasClear?: () => boolean, onClear?: () => void, clearLabel?: string}} props */
function TextControl(props) {
  const ui = props.ui;
  const [draft, setText] = props.draft;
  const text = () => draft() ?? props.initial();
  return (
    <div style="display:flex;align-items:center;gap:8px;min-width:0">
      <div style="width:190px;flex:none">
        <ui.TextInput
          label={props.label}
          value={text()}
          placeholder={props.placeholder}
          onInput={setText}
          onSubmit={value => props.onSubmit(value)}
        />
      </div>
      <span style="flex:none">
        <ui.Button size="small" onClick={() => props.onSubmit(text())}>{props.submitLabel}</ui.Button>
      </span>
      <Show when={props.hasClear?.() === true}>
        <span style="flex:none">
          <ui.Button size="small" variant="ghost" onClick={() => props.onClear?.()}>{props.clearLabel}</ui.Button>
        </span>
      </Show>
    </div>
  );
}

function LlamacppSettings(props) {
  const { ctx, t, locale, setLanguage } = props;
  const [snapshot, setSnapshot] = createSignal(undefined);
  const [error, setError] = createSignal(undefined);
  const [detected, setDetected] = createSignal([]);
  const [view, setView] = createSignal('main');
  const [openModels, setOpenModels] = createSignal(new Set());
  const toggleModel = id => setOpenModels(previous => {
    const next = new Set(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  const rpc = () => ctx.client.rpc(LlamacppRouter);
  const ui = ctx.ui;

  // Los controles pueden volver a montarse al recibir el snapshot de otro campo.
  const drafts = new Map();
  const fieldId = (path, key?, value?) => JSON.stringify([path, key, value?.mode, value?.field]);
  const fieldDraft = (path, key?, value?) => {
    const id = fieldId(path, key, value);
    if (!drafts.has(id)) drafts.set(id, createSignal(undefined));
    return drafts.get(id);
  };

  const toastError = (key, err) => {
    ctx.toast.show({
      title: 'llama.cpp',
      description: t(key, { detail: formatError(t, err) }),
      variant: 'error',
      duration: 8000,
    });
  };

  const detectedFromSnapshot = snap => {
    const byModel = new Map();
    for (const entry of snap?.detectedVariants ?? []) {
      if (!byModel.has(entry.model)) {
        byModel.set(entry.model, { id: entry.model, name: entry.model, variants: [] });
      }
      byModel.get(entry.model).variants.push({
        id: entry.id,
        budget: entry.budget,
        thinkingOff: entry.thinkingOff === true,
      });
    }
    const names = new Map((snap?.samplingModels ?? []).map(model => [model.id, model.name]));
    return [...byModel.values()].map(model => ({ ...model, name: names.get(model.id) ?? model.name }));
  };

  const detectedModels = snap => {
    const fromSnapshot = detectedFromSnapshot(snap());
    return fromSnapshot.length ? fromSnapshot : detected();
  };

  const levelModelIds = snap => modelLevelIds(snap, detected().map(model => model.id));

  const listDetected = async () => {
    const mapModels = models => (Array.isArray(models) ? models : [])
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
    try {
      // Misma fuente cacheada que usa la TUI (data.location.model), vía el servidor builtin.
      const builtin = ctx.servers.list()
        .map(id => ctx.servers.get(id))
        .find(server => server?.builtin);
      const data = builtin?.data;
      if (data?.location?.model) {
        const ref = ctx.sessions.current()?.location ?? data.location.default?.();
        await data.location.model.sync(ref);
        const mapped = mapModels(data.location.model.list(ref));
        if (mapped.length) return mapped;
      }
    } catch { /* Seguir con las llamadas directas del cliente. */ }
    const directory = ctx.sessions.current()?.directory;
    const attempts = [{}, ...(directory ? [{ location: { directory } }] : [])];
    for (const input of attempts) {
      try {
        const res = await ctx.client.model.list(input);
        const mapped = mapModels(res?.data ?? res ?? []);
        if (mapped.length) return mapped;
      } catch { /* Probar el siguiente intento (con la ubicación de la sesión). */ }
    }
    return [];
  };

  let loadId = 0;
  const load = async () => {
    const id = ++loadId;
    setError(undefined);
    try {
      const next = await readOptionsSnapshot({ getOptions: input => rpc().getOptions(input) }, () => ctx.toast.show({
        title: 'llama.cpp',
        description: t('pluginLoading'),
        duration: 3000,
      }));
      if (id !== loadId) return;
      setSnapshot(next);
      setLanguage(next.effective?.language);
      const fromSnapshot = detectedFromSnapshot(next);
      const models = fromSnapshot.length ? fromSnapshot : await listDetected();
      if (id === loadId) setDetected(models);
    } catch (err) {
      if (id === loadId) setError(err);
    }
  };

  onMount(() => void load());

  createEffect(() => {
    if (view() !== 'sampling') return;
    props.catalogRevision();
    void load();
  });

  /** @param {any} request */
  const apply = async request => {
    try {
      if (request.operation !== 'reset') {
        ctx.toast.show({ title: 'llama.cpp', description: t('applyingOptions'), duration: 1500 });
      }
      const [draft, setDraft] = drafts.get(fieldId(request.path, request.key, request.value)) ?? [];
      const submitted = draft?.();
      const result = await rpc().applyOptions(request);
      ++loadId;
      if (request.operation === 'reset') {
        for (const [, clear] of drafts.values()) clear(undefined);
      } else if (draft && draft() === submitted) {
        setDraft(undefined);
      }
      setSnapshot(result.snapshot);
      setLanguage(result.snapshot.effective?.language);
      const pending = result.application === 'pending';
      const key = request.operation === 'reset'
        ? (pending ? 'optionsResetPending' : 'optionsReset')
        : (pending ? 'optionsSavedPending' : 'optionsApplied');
      ctx.toast.show({
        title: 'llama.cpp',
        description: t(key),
        variant: pending ? 'default' : 'success',
        duration: pending ? 5000 : 2500,
      });
    } catch (err) {
      toastError('saveOptionsError', err);
    }
  };

  const patch = (path, value, key) => {
    void apply(key === undefined
      ? { operation: 'patch', path, value }
      : { operation: 'patch', path, key, value });
  };

  const displayNames = () => new Intl.DisplayNames(locale(), { type: 'language' });

  const boolRow = (param, snap, detailed = false) => (
    <ui.SettingsRow
      id={rowId(param.key)}
      title={t(param.label)}
      description={detailed
        ? optionDescription(param, snap(), t, displayNames())
        : (param.help ? t(param.help) : undefined)}
    >
      <ui.Switch
        label={t(param.label)}
        hideLabel
        checked={effectiveValue(snap(), param.key) === true}
        onChange={value => patch(param.key, value)}
      />
    </ui.SettingsRow>
  );

  const numberRow = (param, snap) => (
    <ui.SettingsRow
      id={rowId(param.key)}
      title={t(param.label)}
      description={optionDescription(param, snap(), t, displayNames())}
    >
      <TextControl ui={ui}
        label={t(param.label)}
        draft={fieldDraft(param.key)}
        initial={() => String(effectiveValue(snap(), param.key) ?? '')}
        placeholder={String(param.min)}
        submitLabel={t('save')}
        onSubmit={raw => {
          const result = numberPatch(param, raw);
          if (result.error) {
            ctx.toast.show({ title: 'llama.cpp', description: t('invalidValue', { value: raw }), variant: 'error', duration: 6000 });
            return;
          }
          patch(param.key, result.value);
        }}
      />
    </ui.SettingsRow>
  );

  const languageRow = snap => (
    <ui.SettingsRow id={rowId('language')} title={t('language')}>
      <ui.Select
        label={t('language')}
        options={[
          { value: 'auto', label: t('automatic') },
          ...LANGUAGES.map(value => ({ value, label: new Intl.DisplayNames(locale(), { type: 'language' }).of(value) })),
        ]}
        value={effectiveValue(snap(), 'language')}
        onChange={value => patch('language', value)}
      />
    </ui.SettingsRow>
  );

  const fmtDefault = value => (typeof value === 'number' ? Number(value.toPrecision(7)) : value);

  const runImport = async model => {
    let recommendation;
    try {
      recommendation = await rpc().getSamplingRecommendations({ model: model.id });
    } catch (err) {
      ctx.toast.show({ title: 'llama.cpp', description: `${t('searchCardError')}: ${formatError(t, err)}`, variant: 'error', duration: 8000 });
      return;
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const current = snapshot();
      const profiles = current?.effective.sampling?.[model.id];
      const plan = importPlan(model, recommendation, profiles, current?.overrides?.sampling?.[model.id]);
      if (!Object.keys(plan.recommended).length) {
        const searched = recommendation.sources?.length
          ? t('searchedCards', { sources: recommendation.sources.map(source => `- ${source}`).join('\n') })
          : t('cardNotFound');
        await ctx.dialogs.alert({
          title: t('noRecommendations'),
          description: `${searched}\n${t('noClearValues')}`,
        });
        if (attempt === 1) return;
        const source = await ctx.dialogs.prompt({
          title: t('modelCard'),
          placeholder: recommendation.candidates?.[0]?.repo ?? '',
        });
        if (!source?.trim()) return;
        try {
          recommendation = await rpc().getSamplingRecommendations({ model: model.id, source: source.trim() });
        } catch (err) {
          ctx.toast.show({ title: 'llama.cpp', description: `${t('readCardError')}: ${formatError(t, err)}`, variant: 'error', duration: 8000 });
          return;
        }
        continue;
      }

      const modes = model.hasNone ? ['thinking', 'noThinking'] : ['thinking'];
      const sources = recommendation.sources?.length ? recommendation.sources : ['Hugging Face'];
      const method = recommendation.method === 'assistant'
        ? t('extractedBy', { model: recommendation.assistant ?? t('activeModel') })
        : t(recommendation.method === 'mixed' ? 'cardAndModel' : 'officialCard');
      const fields = Object.keys(SAMPLING_FIELDS).filter(field =>
        Object.values(plan.recommended).some(values => Object.hasOwn(values, field)));
      const hasNew = Object.values(plan.additions).some(values => Object.keys(values).length);
      const cell = (mode, field) => {
        const value = plan.recommended[mode]?.[field];
        if (value === undefined) return '—';
        return `${Number(value.toPrecision(7))}${hasNew && plan.additions[mode]?.[field] === undefined ? ' *' : ''}`;
      };
      const rows = [
        [t('parameter'), ...modes.map(mode => t(mode))],
        ...fields.map(field => [field === 'temperature' ? t('temperature') : field, ...modes.map(mode => cell(mode, field))]),
      ];
      const widths = rows[0].map((_, index) => Math.max(...rows.map(row => row[index].length)));
      const table = rows.map(row => row.map((text, index) => text.padEnd(widths[index])).join('  ').trimEnd());
      const newFields = Object.values(plan.additions).reduce((total, values) => total + Object.keys(values).length, 0);
      const totalFields = Object.values(plan.recommended).reduce((total, values) => total + Object.keys(values).length, 0);
      const footer = !newFields
        ? t('allFieldsConfigured')
        : t(newFields === 1 ? 'addOneField' : 'addFields', { count: newFields }) + (newFields < totalFields ? t('configuredMarker') : '');
      const repository = source => String(source).replace(/^https:\/\/huggingface\.co\//, '');
      await ctx.dialogs.alert({
        title: t('recommendations'),
        description: [
          `${method} · ${t(sources.length === 1 ? 'oneSource' : 'sourceCount', { count: sources.length })}`,
          ...sources.map(source => `- ${repository(source)}`),
          '',
          ...table,
          '',
          footer,
        ].join('\n'),
      });

      const options = [];
      if (Object.keys(plan.additions).length) {
        options.push({ title: t('onlyNewFields'), value: 'apply', description: t('keepConfigured') });
      }
      options.push(
        { title: t('replaceWithRecommendations'), value: 'replace', description: t('overwriteConfigured') },
        { title: t('tryAnotherCard'), value: 'source' },
        { title: t('cancel'), value: 'cancel' },
      );
      const choice = await ctx.dialogs.select({ title: t('applyRecommendations'), options });
      if (choice === 'apply' && Object.keys(plan.additions).length) {
        patch('sampling.import', plan.additions, model.id);
        return;
      }
      if (choice === 'replace') {
        patch('sampling.replace', plan.recommended, model.id);
        return;
      }
      if (choice !== 'source' || attempt === 1) return;
      const source = await ctx.dialogs.prompt({
        title: t('modelCard'),
        placeholder: recommendation.candidates?.[0]?.repo ?? '',
      });
      if (!source?.trim()) return;
      try {
        recommendation = await rpc().getSamplingRecommendations({ model: model.id, source: source.trim() });
      } catch (err) {
        ctx.toast.show({ title: 'llama.cpp', description: `${t('readCardError')}: ${formatError(t, err)}`, variant: 'error', duration: 8000 });
        return;
      }
    }
  };

  const samplingSections = snap => {
    const models = snap().samplingModels ?? [];
    const rows = [];
    if (!models.length) {
      rows.push(<ui.SettingsRow title={t('sampling')} description={t('noCatalogModels')} />);
    }
    for (const model of models) {
      const unknown = !model.hasNone && !model.resident && !Object.keys(model.defaults ?? {}).length;
      rows.push(
        <ui.SettingsRow
          title={model.name}
          description={unknown ? `${t('unloadedModel')}. ${t('unloadedModelHelp')}` : model.id}
        >
          <ui.Button size="small" variant="ghost" onClick={() => toggleModel(model.id)}>
            {openModels().has(model.id) ? t('collapse') : t('expand')}
          </ui.Button>
          <ui.Button size="small" onClick={() => void runImport(model)}>{t('autocomplete')}</ui.Button>
        </ui.SettingsRow>,
      );
      const inner = [];
      const modes = model.hasNone ? ['thinking', 'noThinking'] : ['thinking'];
      for (const mode of modes) {
        if (model.hasNone) {
          inner.push(
            <ui.SettingsRow
              title={t(mode === 'thinking' ? 'thinking' : 'noThinking')}
              description={t(mode === 'thinking' ? 'mainProfileHelp' : 'noThinkingHelp')}
            />,
          );
        }
        for (const field of Object.keys(SAMPLING_FIELDS)) {
          const saved = () => snap().effective.sampling?.[model.id]?.[mode]?.[field];
          const inherited = () => fmtDefault(model.defaults?.[field]);
          const label = field === 'temperature' ? t('temperature') : field;
          inner.push(
            <ui.SettingsRow
              title={label}
              description={saved() !== undefined
                ? `${saved()} · ${t('modified')}`
                : inherited() !== undefined ? `${inherited()} · ${t('server')}` : t('defaultUnavailable')}
            >
              <TextControl ui={ui}
                label={label}
                draft={fieldDraft('sampling', model.id, { mode, field })}
                initial={() => String(saved() ?? inherited() ?? '')}
                placeholder={inherited() !== undefined ? String(inherited()) : undefined}
                submitLabel={t('save')}
                clearLabel={t('clear')}
                hasClear={() => saved() !== undefined}
                onClear={() => patch('sampling', { mode, field, value: null }, model.id)}
                onSubmit={raw => {
                  const result = samplingFieldPatch(raw, field, saved(), typeof inherited() === 'number' ? inherited() : undefined);
                  if (result.error) {
                    ctx.toast.show({
                      title: t('invalidParameter'),
                      description: t('invalidFieldValue', { field: label, value: raw }),
                      variant: 'error',
                      duration: 6000,
                    });
                    return;
                  }
                  if (result.noop) return;
                  patch('sampling', { mode, field, value: result.value }, model.id);
                }}
              />
            </ui.SettingsRow>,
          );
        }
      }
      rows.push(<Show when={openModels().has(model.id)}>{inner}</Show>);
    }
    return <ui.SettingsSection title={t('sampling')}>{rows}</ui.SettingsSection>;
  };

  const levelsSections = snap => (
    <>
      <ui.SettingsSection title={t('globalLevels')} footer={t('globalLevelsHelp')}>
        <For each={snap().effective.reasoning.levels ?? []}>
          {level => (
            <ui.SettingsRow title={level}>
              <ui.Button
                size="small"
                variant="ghost"
                onClick={() => patch('reasoning.levels', toggleLevel(snap().effective.reasoning.levels, level))}
              >
                {t('remove')}
              </ui.Button>
            </ui.SettingsRow>
          )}
        </For>
        <ui.SettingsRow title={t('addLevel')}>
          <TextControl ui={ui}
            label={t('newLevel')}
            draft={fieldDraft('reasoning.levels')}
            initial={() => ''}
            placeholder="medium"
            submitLabel={t('addLevel')}
            onSubmit={raw => {
              const level = String(raw).trim();
              if (!isValidLevel(level)) {
                ctx.toast.show({ title: t('invalidLevel'), description: t('levelCharacters'), variant: 'error', duration: 6000 });
                return;
              }
              const next = addLevel(snap().effective.reasoning.levels, level);
              if (next) patch('reasoning.levels', next);
            }}
          />
        </ui.SettingsRow>
      </ui.SettingsSection>
      <ui.SettingsSection title={t('modelLevels')} footer={t('modelLevelsHelp')}>
      <Show when={levelModelIds(snap()).length === 0}>
        <ui.SettingsRow title={t('modelLevels')} description={t('noModels')} />
      </Show>
        <For each={levelModelIds(snap())}>
          {id => {
            const names = new Map(detectedModels(snap).map(model => [model.id, model.name]));
            const own = () => (Object.hasOwn(snap().effective.reasoning.models, id)
              ? snap().effective.reasoning.models[id]
              : undefined);
            return (
              <ui.SettingsRow
                title={names.get(id) ?? id}
                description={own() !== undefined
                  ? t('modelLevelOverride', { levels: own().join(', ') || t('none') })
                  : t('inherited')}
              >
                <TextControl ui={ui}
                  label={names.get(id) ?? id}
                  draft={fieldDraft('reasoning.models', id)}
                  initial={() => (own() ?? snap().effective.reasoning.levels ?? []).join(', ')}
                  placeholder={(snap().effective.reasoning.levels ?? []).join(', ')}
                  submitLabel={t('save')}
                  clearLabel={t('clear')}
                  hasClear={() => own() !== undefined}
                  onClear={() => patch('reasoning.models', null, id)}
                  onSubmit={raw => {
                    const result = levelsPatch(raw);
                    if (result.error) {
                      ctx.toast.show({ title: t('invalidLevel'), description: t('levelCharacters'), variant: 'error', duration: 6000 });
                      return;
                    }
                    const seed = own() ?? snap().effective.reasoning.levels;
                    if (result.value.length === seed.length && result.value.every((level, index) => level === seed[index])) return;
                    patch('reasoning.models', result.value.length ? result.value : null, id);
                  }}
                />
              </ui.SettingsRow>
            );
          }}
        </For>
      </ui.SettingsSection>
    </>
  );

  const budgetsSection = snap => {
    const levels = budgetLevels(
      snap().effective.reasoning,
      detectedModels(snap).flatMap(model => model.variants ?? []),
    );
    return (
      <ui.SettingsSection title={t('budgets')} footer={t('budgetsHelp')}>
        <Show when={levels.length === 0}>
          <ui.SettingsRow title={t('budgets')} description={t('noDetectedVariants')} />
        </Show>
        <For each={levels}>
        {level => {
          const info = () => {
            const reasoning = snap().effective.reasoning;
            const configured = Object.hasOwn(reasoning.budgets, level) ? reasoning.budgets[level] : undefined;
            const variants = detectedModels(snap).flatMap(model => model.variants ?? []).filter(variant => variant.id === level);
            const applicable = variants.filter(variant => !variant.thinkingOff);
            const excluded = variants.length - applicable.length;
            const values = [...new Set(applicable.map(({ budget }) => Number.isSafeInteger(budget) && budget > 0 ? budget : undefined))];
            const current = configured ?? (values.length === 1 ? values[0] : undefined);
            const notApplicable = excluded > 0 && !applicable.length;
            let description;
            if (notApplicable) {
              description = configured === undefined
                ? t('budgetNotApplicable')
                : t('budgetInactiveOverride', { count: configured });
            } else if (configured !== undefined) {
              description = `${t('tokens', { count: configured })} · ${t('configured')}`;
            } else if (current !== undefined) {
              description = `${t('tokens', { count: current })} · ${t('default')}`;
            } else if (values.length > 1) {
              description = t('budgetPerModel', { budgets: values.map(value => value === undefined ? t('inheritedBudgetInline') : t('tokens', { count: value })).join(' / ') });
            } else {
              description = applicable.length ? t('inheritedBudget') : t('budgetUndetected');
            }
            return { configured, current, description, notApplicable };
          };
          const clear = () => patch('reasoning.budgets', null, level);
          return (
            <ui.SettingsRow title={level} description={info().description}>
              <Show when={!info().notApplicable} fallback={
                <Show when={info().configured !== undefined}>
                  <ui.Button size="small" variant="ghost" onClick={clear}>{t('clearSavedBudget')}</ui.Button>
                </Show>
              }>
                <TextControl ui={ui}
                  label={t('tokensFor', { level })}
                  draft={fieldDraft('reasoning.budgets', level)}
                  initial={() => String(info().current ?? '')}
                  placeholder="4096"
                  submitLabel={t('save')}
                  clearLabel={t('clear')}
                  hasClear={() => info().configured !== undefined}
                  onClear={clear}
                  onSubmit={raw => {
                    const { current, configured } = info();
                    const result = budgetPatch(raw, current, configured);
                    if (result.error) {
                      ctx.toast.show({
                        title: t('invalidBudget'),
                        description: t('invalidValue', { value: raw }),
                        variant: 'error',
                        duration: 6000,
                      });
                      return;
                    }
                    if (!result.noop) patch('reasoning.budgets', result.value, level);
                  }}
                />
              </Show>
            </ui.SettingsRow>
          );
        }}
        </For>
      </ui.SettingsSection>
    );
  };

  const mainSimple = OPTION_PAGES.main.items.filter(item => item.kind === 'boolean');
  const advancedTopBools = OPTION_PAGES.advanced.items.filter(item =>
    item.kind === 'boolean' && item.key !== 'reasoning.cache');
  const advancedNumbers = OPTION_PAGES.advanced.items.filter(item => item.kind === 'number');
  const advancedCache = OPTION_PAGES.advanced.items.find(item => item.key === 'reasoning.cache');

  const refreshDetected = () => void listDetected().then(models => { if (models.length) setDetected(models); });

  const budgetsParam = OPTION_PAGES.advanced.items.find(item => item.key === 'reasoning.budgets');
  const fallbackParam = OPTION_PAGES.advanced.items.find(item => item.key === 'fallback');

  return (
    <ui.SettingsLayout title={t('optionsTitle')} description={t('optionsDescription')}>
      <Show
        when={!error()}
        fallback={
          <ui.SettingsSection title={t('readOptionsError', { detail: formatError(t, error()), hint: '' })}>
            <ui.SettingsRow title={t('optionsTitle')}>
              <ui.Button onClick={() => void load()}>{t('retry')}</ui.Button>
            </ui.SettingsRow>
          </ui.SettingsSection>
        }
      >
        <Show
          when={snapshot()}
          fallback={<ui.Loader />}
        >
          {snap => (
            <>
              <Show when={view() === 'main'}>
                <ui.SettingsSection>
                  <For each={mainSimple}>{param => boolRow(param, snap)}</For>
                </ui.SettingsSection>
                <ui.SettingsSection>
                  <ui.SettingsRow
                    title={t('sampling')}
                    description={Object.keys(snap().effective.sampling ?? {}).length ? t('customSettings') : t('serverDefaults')}
                  >
                    <ui.Button onClick={() => setView('sampling')}>{t('sampling')}</ui.Button>
                  </ui.SettingsRow>
                </ui.SettingsSection>
                <ui.SettingsSection>
                  {languageRow(snap)}
                  <ui.SettingsRow title={t('advanced')} description={t('advancedHelp')}>
                    <ui.Button
                      onClick={() => {
                        setView('advanced');
                        void listDetected().then(models => { if (models.length) setDetected(models); });
                      }}
                    >
                      {t('advanced')}
                    </ui.Button>
                  </ui.SettingsRow>
                </ui.SettingsSection>
                <ui.SettingsSection>
                  <ui.SettingsRow id={rowId('reset')} title={t('reset')} description={t('resetDescription')}>
                    <ui.Button
                      variant="danger"
                      onClick={async () => {
                        const confirmed = await ctx.dialogs.confirm({
                          title: t('reset'),
                          description: t('resetConfirm'),
                          confirm: t('resetAction'),
                          cancel: t('cancel'),
                          danger: true,
                        });
                        if (confirmed) void apply({ operation: 'reset' });
                      }}
                    >
                      {t('resetAction')}
                    </ui.Button>
                  </ui.SettingsRow>
                </ui.SettingsSection>
              </Show>
              <Show when={view() === 'sampling'}>
                <ui.SettingsSection>
                  <ui.SettingsRow title={t('sampling')}>
                    <ui.Button variant="ghost" onClick={() => setView('main')}>← {t('back')}</ui.Button>
                  </ui.SettingsRow>
                </ui.SettingsSection>
                {samplingSections(snap)}
              </Show>
              <Show when={view() === 'advanced'}>
                <ui.SettingsSection>
                  <ui.SettingsRow title={t('advanced')}>
                    <ui.Button variant="ghost" onClick={() => setView('main')}>← {t('back')}</ui.Button>
                  </ui.SettingsRow>
                  <For each={advancedTopBools}>{param => boolRow(param, snap, true)}</For>
                  <ui.SettingsRow title={t('budgets')} description={optionDescription(budgetsParam, snap(), t, displayNames())}>
                    <ui.Button onClick={() => { setView('budgets'); refreshDetected(); }}>{t('budgets')}</ui.Button>
                  </ui.SettingsRow>
                  <ui.SettingsRow title={t('fallbackLevels')} description={optionDescription(fallbackParam, snap(), t, displayNames())}>
                    <ui.Button onClick={() => { setView('levels'); refreshDetected(); }}>{t('fallbackLevels')}</ui.Button>
                  </ui.SettingsRow>
                  <For each={advancedNumbers}>{param => numberRow(param, snap)}</For>
                  {advancedCache && boolRow(advancedCache, snap, true)}
                </ui.SettingsSection>
              </Show>
              <Show when={view() === 'budgets'}>
                <ui.SettingsSection>
                  <ui.SettingsRow title={t('budgets')}>
                    <ui.Button variant="ghost" onClick={() => setView('advanced')}>← {t('back')}</ui.Button>
                  </ui.SettingsRow>
                </ui.SettingsSection>
                {budgetsSection(snap)}
              </Show>
              <Show when={view() === 'levels'}>
                <ui.SettingsSection>
                  <ui.SettingsRow title={t('fallbackLevels')}>
                    <ui.Button variant="ghost" onClick={() => setView('advanced')}>← {t('back')}</ui.Button>
                  </ui.SettingsRow>
                </ui.SettingsSection>
                {levelsSections(snap)}
              </Show>
            </>
          )}
        </Show>
      </Show>
    </ui.SettingsLayout>
  );
}
