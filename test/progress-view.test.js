import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INITIAL_PROGRESS, nextProgress, progressCaption, progressLabel, progressTone } from '../lib/progress-view.js';
import { translator } from '../lib/i18n.js';

const t = translator('en');

test('loading con valor y etapa compone modelo, etapa, barra y porcentaje', () => {
  const result = nextProgress(INITIAL_PROGRESS, {
    model: 'qwen3.5-9b-mtp', status: 'loading', phase: 'load', value: 0.45, current: 'mmproj_model',
  });
  assert.equal(result.hideDelay, null);
  assert.equal(progressLabel(result.state, t), 'qwen3.5-9b-mtp mmproj_model █████░░░░░ 45%');
  assert.equal(progressTone(result.state), undefined);
});

test('la etapa text_model no se muestra, como en la TUI', () => {
  const result = nextProgress(INITIAL_PROGRESS, {
    model: 'm', status: 'loading', phase: 'load', value: 0.5, current: 'text_model',
  });
  assert.equal(progressLabel(result.state, t), 'm █████░░░░░ 50%');
});

test('loaded sin valor vale 1 y se oculta a los 2000 ms', () => {
  const result = nextProgress(INITIAL_PROGRESS, { model: 'm', status: 'loaded' });
  assert.equal(result.hideDelay, 2000);
  assert.equal(progressLabel(result.state, t), 'm ██████████ 100%');
});

test('sin valor se muestra cargando o descargando según la fase', () => {
  const loading = nextProgress(INITIAL_PROGRESS, { model: 'm', status: 'loading', phase: 'load' });
  assert.equal(progressLabel(loading.state, t), 'm loading…');
  const downloading = nextProgress(INITIAL_PROGRESS, { model: 'm', status: 'downloading', phase: 'download' });
  assert.equal(progressLabel(downloading.state, t), 'm downloading…');
});

test('fallo de carga y de descarga usan su mensaje y tono danger', () => {
  const load = nextProgress(INITIAL_PROGRESS, { model: 'm', status: 'failed', phase: 'load' });
  assert.equal(progressLabel(load.state, t), 'm: failed to load');
  assert.equal(progressTone(load.state), 'danger');
  assert.equal(load.hideDelay, 3000);
  const download = nextProgress(INITIAL_PROGRESS, { model: 'm', status: 'failed', phase: 'download' });
  assert.equal(progressLabel(download.state, t), 'm: failed to download');
});

test('reload y eventos sin modelo se ignoran', () => {
  assert.equal(nextProgress(INITIAL_PROGRESS, { model: 'm', status: 'reload' }), null);
  assert.equal(nextProgress(INITIAL_PROGRESS, { status: 'loading' }), null);
  assert.equal(nextProgress(INITIAL_PROGRESS, null), null);
});

test('el terminal de descarga ajeno no pisa un progreso activo', () => {
  const active = nextProgress(INITIAL_PROGRESS, { model: 'a', status: 'downloading', phase: 'download', value: 0.2 }).state;
  assert.equal(nextProgress(active, { model: 'b', status: 'downloaded', phase: 'download', value: 1 }), null);
  const done = nextProgress(active, { model: 'a', status: 'downloaded', phase: 'download', value: 1 });
  assert.equal(done.hideDelay, 2000);
  assert.equal(progressLabel(done.state, t), 'a ██████████ 100%');
});

test('el nombre del modelo se recorta a 22 caracteres en la etiqueta', () => {
  const result = nextProgress(INITIAL_PROGRESS, {
    model: 'abcdefghijklmnopqrstuvwxyz0123', status: 'loading', phase: 'load', value: 0,
  });
  assert.equal(progressLabel(result.state, t), 'abcdefghijklmnopqrstu… ░░░░░░░░░░ 0%');
});

test('progressCaption recorta el modelo a 14 para que la cápsula no trunque el porcentaje', () => {
  const loading = nextProgress(INITIAL_PROGRESS, {
    model: 'abcdefghijklmnopqrstuvwxyz0123', status: 'loading', phase: 'load', value: 0.2, current: 'mmproj_model',
  });
  assert.equal(progressCaption(loading.state, t), 'abcdefghijklm… 20%');
  const failed = nextProgress(INITIAL_PROGRESS, { model: 'abcdefghijklmnopqrstuvwxyz0123', status: 'failed', phase: 'load' });
  assert.equal(progressCaption(failed.state, t), 'abcdefghijklm…: failed to load');
  const downloading = nextProgress(INITIAL_PROGRESS, { model: 'm', status: 'downloading', phase: 'download' });
  assert.equal(progressCaption(downloading.state, t), 'm downloading…');
  assert.equal(progressCaption(INITIAL_PROGRESS, t), null);
});

test('idle no produce etiqueta', () => {
  assert.equal(progressLabel(INITIAL_PROGRESS, t), null);
  assert.equal(progressTone(INITIAL_PROGRESS), undefined);
});
