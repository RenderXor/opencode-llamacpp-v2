import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  overallProgress,
  progressPercent,
  formatThinBar,
  parseProgressEvent,
} from '../lib/progress.js';
import { createSSEParser, readSSE } from '../lib/sse.js';

test('formatThinBar dibuja la parte llena y la vacía', () => {
  assert.deepEqual(formatThinBar(0, 10), { filled: '', empty: '▬'.repeat(10) });
  assert.deepEqual(formatThinBar(0.5, 10), { filled: '▬'.repeat(5), empty: '▬'.repeat(5) });
  assert.deepEqual(formatThinBar(1, 10), { filled: '▬'.repeat(10), empty: '' });
  assert.deepEqual(formatThinBar(2, 10), { filled: '▬'.repeat(10), empty: '' });
  assert.deepEqual(formatThinBar(-1, 10), { filled: '', empty: '▬'.repeat(10) });
});

test('progressPercent redondea y acota', () => {
  assert.equal(progressPercent(0), 0);
  assert.equal(progressPercent(0.426), 43);
  assert.equal(progressPercent(1), 100);
  assert.equal(progressPercent(2), 100);
});

test('overallProgress reparte el progreso entre etapas', () => {
  assert.equal(overallProgress(['text_model', 'mmproj_model'], 'text_model', 0.5), 0.25);
  assert.equal(overallProgress(['text_model', 'mmproj_model'], 'mmproj_model', 0.5), 0.75);
  assert.equal(overallProgress([], '', 0.5), 0.5);
  assert.equal(overallProgress(['text_model'], 'unknown', 0.5), 0.5);
});

test('parseProgressEvent normaliza la carga de un modelo', () => {
  assert.deepEqual(parseProgressEvent({
    model: 'qwen',
    event: 'status_change',
    data: {
      status: 'loading',
      progress: {
        stages: ['text_model', 'mmproj_model'],
        current: 'text_model',
        value: 0.5,
      },
    },
  }), {
    model: 'qwen',
    event: 'status_change',
    status: 'loading',
    phase: 'load',
    value: 0.25,
    stageValue: 0.5,
    current: 'text_model',
    stages: ['text_model', 'mmproj_model'],
  });
});

test('parseProgressEvent acepta una carga sin etapas', () => {
  assert.deepEqual(parseProgressEvent({
    model: 'qwen',
    event: 'status_change',
    data: { status: 'loading', progress: { value: 0.5 } },
  }), {
    model: 'qwen',
    event: 'status_change',
    status: 'loading',
    phase: 'load',
    value: 0.5,
    stageValue: 0.5,
    current: '',
    stages: [],
  });
});

test('parseProgressEvent agrega la descarga por fichero', () => {
  assert.deepEqual(parseProgressEvent({
    model: 'qwen',
    event: 'download_progress',
    data: {
      progress: {
        'https://a/model.gguf': { done: 25, total: 100 },
        'https://b/mmproj.gguf': { done: 25, total: 100 },
      },
    },
  }), {
    model: 'qwen',
    event: 'download_progress',
    status: 'downloading',
    phase: 'download',
    value: 0.25,
    done: 50,
    total: 200,
  });
});

test('parseProgressEvent distingue descarga completada, fallida y pausada', () => {
  const model = 'qwen';
  assert.deepEqual(parseProgressEvent({ model, event: 'download_finished', data: {} }), {
    model, event: 'download_finished', status: 'downloaded', phase: 'download', value: 1,
  });
  assert.deepEqual(parseProgressEvent({ model, event: 'download_failed', data: {} }), {
    model, event: 'download_failed', status: 'failed', phase: 'download',
  });
  assert.deepEqual(parseProgressEvent({ model, event: 'download_failed', data: { stopped: true } }), {
    model, event: 'download_failed', status: 'incomplete', phase: 'download',
  });
});

test('parseProgressEvent distingue loaded, sleeping, failed y unloaded', () => {
  const base = { model: 'qwen', event: 'status_change' };
  assert.deepEqual(parseProgressEvent({ ...base, data: { status: 'loaded' } }), {
    model: 'qwen', event: 'status_change', status: 'loaded', phase: 'load', value: 1,
  });
  assert.deepEqual(parseProgressEvent({ ...base, data: { status: 'sleeping' } }), {
    model: 'qwen', event: 'status_change', status: 'sleeping', phase: 'load', value: 1,
  });
  assert.deepEqual(parseProgressEvent({ ...base, data: { status: 'unloaded', exit_code: 2 } }), {
    model: 'qwen', event: 'status_change', status: 'failed', phase: 'load', value: 0, error: 'exit code 2',
  });
  assert.deepEqual(parseProgressEvent({ ...base, data: { status: 'unloaded' } }), {
    model: 'qwen', event: 'status_change', status: 'unloaded', phase: 'load', value: 0,
  });
});

test('parseProgressEvent distingue un model_status sin progreso', () => {
  assert.deepEqual(parseProgressEvent({
    model: 'qwen',
    event: 'model_status',
    data: { status: 'loading' },
  }), {
    model: 'qwen', event: 'model_status', status: 'loading', phase: 'load',
  });
});

test('parseProgressEvent avisa de models_reload e ignora el resto', () => {
  assert.deepEqual(parseProgressEvent({ model: '*', event: 'models_reload' }), {
    model: '*', event: 'models_reload', status: 'reload',
  });
  assert.equal(parseProgressEvent({ model: 'qwen', event: 'model_memory', data: {} }), null);
  assert.equal(parseProgressEvent(null), null);
  assert.equal(parseProgressEvent({ model: 3, event: 'status_change' }), null);
});

test('createSSEParser tolera fragmentos, CRLF y comentarios', () => {
  const events = [];
  const parser = createSSEParser(event => events.push(event));
  parser.push('data: {"a":1}\n\n');
  parser.push(': ping\r\n\r\ndata: {"b"');
  parser.push(':2}\r\n\r\n');
  parser.push('data: {"c":3}');
  parser.flush();
  assert.deepEqual(events, [{ a: 1 }, { b: 2 }, { c: 3 }]);
});

test('createSSEParser conserva dos líneas data cuando el transporte corta un CRLF', () => {
  const wire = ': ping\r\n\r\ndata: {"a":\r\ndata: 1}\r\n\r\ndata: INVALID\r\n\r\ndata: {"b":2}\r\n\r\n';
  for (let split = 0; split <= wire.length; split++) {
    const events = [];
    const parser = createSSEParser(event => events.push(event));
    parser.push(wire.slice(0, split));
    parser.push('');
    parser.push(wire.slice(split));
    parser.flush();
    assert.deepEqual(events, [{ a: 1 }, { b: 2 }], `corte ${split}`);
  }
});

test('readSSE consume un ReadableStream completo', async () => {
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"a":1}\n\ndata: {"b":2}\n\n'));
      controller.close();
    },
  });
  const events = [];
  await readSSE(stream, event => events.push(event), new AbortController().signal);
  assert.deepEqual(events, [{ a: 1 }, { b: 2 }]);
});
