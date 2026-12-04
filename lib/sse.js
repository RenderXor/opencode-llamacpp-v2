/**
 * Minimal Server-Sent Events parser for the llama.cpp router.
 * The router sends `data: <json>\n\n` blocks; chunks can arrive fragmented.
 */

/** @param {(payload: unknown) => void} onEvent */
export function createSSEParser(onEvent) {
  let buffer = '';
  let pendingCR = false;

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
      let text = String(chunk);
      if (!text) return;
      if (pendingCR) text = '\r' + text;
      pendingCR = text.endsWith('\r');
      if (pendingCR) text = text.slice(0, -1);
      buffer += text.replace(/\r\n?/g, '\n');
      let index;
      while ((index = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        emit(block);
      }
    },
    flush() {
      const block = pendingCR ? buffer + '\n' : buffer;
      buffer = '';
      pendingCR = false;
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
