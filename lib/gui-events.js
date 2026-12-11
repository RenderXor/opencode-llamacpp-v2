/**
 * Suscripciones a los eventos del router RPC para la GUI de Desktop.
 * Cada registro va en su propio try: si uno falla, el otro sigue y el
 * error se avisa en vez de tragarse en silencio. `resubscribe` mueve las
 * suscripciones al cliente nuevo cuando el servidor de fondo reinicia
 * (el host entrega un cliente nuevo y el capturado en `setup` queda
 * muerto), igual que la reconexión de la TUI en tui.js.
 */

/**
 * @param {() => any} getRouter
 * @param {{ onToast?: (event:any)=>void, onLanguage?: (event:any)=>void, onProgress?: (event:any)=>void, warn?: (error:unknown)=>void }} handlers
 */
export function createRouterEventBus(getRouter, handlers) {
  let offs = [];
  let closed = false;

  const unsubscribe = () => {
    for (const off of offs) {
      try { off(); } catch { /* La suscripción anterior puede estar ya cerrada. */ }
    }
    offs = [];
  };

  const subscribe = () => {
    unsubscribe();
    let router;
    try {
      router = getRouter();
    } catch (error) {
      handlers.warn?.(error);
      return;
    }
    for (const [event, handler] of [['toast', handlers.onToast], ['language', handlers.onLanguage], ['progress', handlers.onProgress]]) {
      if (typeof handler !== 'function') continue;
      try {
        const off = router.events.on(event, handler);
        if (typeof off === 'function') offs.push(off);
      } catch (error) {
        handlers.warn?.(error);
      }
    }
  };

  return {
    subscribe,
    resubscribe: () => {
      if (!closed) subscribe();
    },
    unsubscribe: () => {
      closed = true;
      unsubscribe();
    },
  };
}
