import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displayValue, INITIAL_PROGRESS, nextProgress, progressLabel } from '../lib/progress-view.js';
import { translator } from '../lib/i18n.js';

const t = translator('en');

test('loading con valor y etapa compone modelo y etapa sin barra ni porcentaje', () => {
  const result = nextProgress(INITIAL_PROGRESS, {
    model: 'qwen3.5-9b-mtp', status: 'loading', phase: 'load', value: 0.45, current: 'mmproj_model',
  });
  assert.equal(result.hideDelay, null);
  assert.equal(progressLabel(result.state, t), 'qwen3.5-9b-mtp mmproj_model');
});

test('la etapa text_model no se muestra, como en la TUI', () => {
  const result = nextProgress(INITIAL_PROGRESS, {
    model: 'm', status: 'loading', phase: 'load', value: 0.5, current: 'text_model',
  });
  assert.equal(progressLabel(result.state, t), 'm');
});

test('loaded sin valor vale 1 y se oculta a los 2000 ms', () => {
  const result = nextProgress(INITIAL_PROGRESS, { model: 'm', status: 'loaded' });
  assert.equal(result.hideDelay, 2000);
  assert.equal(result.state.value, 1);
  assert.equal(progressLabel(result.state, t), 'm');
});

test('sin valor la etiqueta es solo el modelo, la barra indeterminada lo comunica', () => {
  const loading = nextProgress(INITIAL_PROGRESS, { model: 'm', status: 'loading', phase: 'load' });
  assert.equal(progressLabel(loading.state, t), 'm');
  const downloading = nextProgress(INITIAL_PROGRESS, { model: 'm', status: 'downloading', phase: 'download' });
  assert.equal(progressLabel(downloading.state, t), 'm');
});

test('fallo de carga y de descarga usan su mensaje y su retardo', () => {
  const load = nextProgress(INITIAL_PROGRESS, { model: 'm', status: 'failed', phase: 'load' });
  assert.equal(progressLabel(load.state, t), 'm: failed to load');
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
  assert.equal(done.state.value, 1);
  assert.equal(progressLabel(done.state, t), 'a');
});

test('displayValue devuelve el valor del evento y 1 en los terminales', () => {
  assert.equal(displayValue({ ...INITIAL_PROGRESS, value: 0.45, status: 'loading' }), 0.45);
  assert.equal(displayValue({ ...INITIAL_PROGRESS, value: 0, status: 'loading' }), 0);
  assert.equal(displayValue({ ...INITIAL_PROGRESS, status: 'loaded' }), 1);
  assert.equal(displayValue({ ...INITIAL_PROGRESS, status: 'downloaded' }), 1);
  assert.equal(displayValue({ ...INITIAL_PROGRESS, status: 'loading' }), undefined);
  assert.equal(displayValue({ ...INITIAL_PROGRESS, status: 'failed', phase: 'load' }), undefined);
});

test('el nombre del modelo se recorta a 22 caracteres en la etiqueta', () => {
  const result = nextProgress(INITIAL_PROGRESS, {
    model: 'abcdefghijklmnopqrstuvwxyz0123', status: 'loading', phase: 'load', value: 0,
  });
  assert.equal(progressLabel(result.state, t), 'abcdefghijklmnopqrstu…');
});

test('idle no produce etiqueta', () => {
  assert.equal(progressLabel(INITIAL_PROGRESS, t), null);
});
