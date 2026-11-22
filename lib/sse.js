/**
 * Minimal Server-Sent Events parser for the llama.cpp router.
 * The router sends `data: <json>\n\n` blocks; chunks can arrive fragmented.
 */

/** @param {(payload: unknown) => void} onEvent */
export function createSSEParser(onEvent) {
  if (typeof onEvent !== 'function') throw new TypeError('onEvent debe ser una función');
  let buffer = '';

  /** @param {string} block */
  const emit = block => {
    const data = [];
    for (const line of block.split('\n')) {
      if (line.startsWith(':') || !line.startsWith('data:')) continue;
      data.push(line.slice(5).replace(/^ /, ''));
    }
    if (!data.length) return;
    try {
      onEvent(JSON.parse(data.join('\n')));
    } catch { /* A malformed event must not kill the stream. */ }
  };

  return {
    /** @param {unknown} chunk */
    push(chunk) {
      buffer += String(chunk).replace(/\r\n?/g, '\n');
      let index;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        emit(block);
      }
    },
    flush() {
      if (!buffer.trim()) {
        buffer = '';
        return;
      }
      const block = buffer;
      buffer = '';
      emit(block);
    },
  };
}

/**
 * Reads a web ReadableStream until it closes or the signal aborts.
 * @param {ReadableStream<Uint8Array>} body
 * @param {(payload: unknown) => void} onEvent
 * @param {AbortSignal} [signal]
 */
export async function readSSE(body, onEvent, signal) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = createSSEParser(onEvent);
  try {
    while (!signal?.aborted) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
    parser.flush();
  } finally {
    try { await reader.cancel(); } catch { /* The stream may already be closed. */ }
  }
}
