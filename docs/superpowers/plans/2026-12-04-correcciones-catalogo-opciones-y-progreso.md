# Plan de implementación: catálogo, opciones y progreso de llama.cpp

> **Para agentes implementadores:** usar `superpowers:subagent-driven-development` o `superpowers:executing-plans`. Completar cada tarea con su regresión antes de pasar a la siguiente.

**Objetivo:** corregir los ocho hallazgos de la revisión de la versión 1.3.1 y comprobarlos desde los puntos de entrada del plugin.

**Arquitectura:** un único coordinador de refresco por instancia recibe peticiones de credenciales, SSE, temporizador, comandos y opciones. La publicación del catálogo, el guardado de opciones y los avisos de la TUI indican qué operación se ha completado de verdad. El cálculo de límites y la lectura de progreso siguen en sus módulos actuales.

**Tecnología:** JavaScript ESM, `node --test`, OpenCode V2 con `@opencode/plugin` 2.3.2 y llama.cpp en modo router; `b12631` es la referencia de las regresiones de contexto y SSE.

**Especificación:** [Comportamiento esperado](#comportamiento-esperado) de este documento. Para las opciones, se parte del [diseño de `/llamacpp-options`](../specs/2026-11-29-llamacpp-options-design.md).

## Comportamiento esperado

| Si ocurre… | El plugin debe… | Tarea |
|---|---|---|
| Se cambia de cuenta mientras se consulta el catálogo anterior | Descartar la respuesta anterior y consultar la cuenta vigente sin esperar a otro evento. | 1 |
| Se solicita `/llamacpp-refresh` mientras hay otra consulta que falla | Enviar `reload=1` igualmente y responder al comando con su propio resultado. | 1 |
| `provider.reload()` falla | Dejar la publicación pendiente de reintento; una respuesta idéntica no debe saltárselo. | 2 |
| Un catálogo válido queda vacío o todos sus modelos se filtran | Retirar los modelos anteriores. Conservarlos solo ante un fallo de lectura o validación de la misma conexión. | 2 |
| Un modelo sin `ctx-size` fijo usa varios slots y KV no unificado | Calcular el contexto por slot y usarlo también como tope de salida. | 3 |
| Se guardan o restablecen opciones y el catálogo no se puede actualizar | Informar de que se han guardado y de que queda pendiente aplicarlas al catálogo. | 4 |
| Dos TUI editan campos distintos desde una misma vista anterior | Conservar ambos cambios. | 4 |
| Se editan presupuestos con variantes detectadas automáticamente | Ofrecer sus identificadores sin exigir niveles de reserva manuales. | 5 |
| Se corta `CRLF` entre fragmentos o finaliza una descarga | Conservar el evento válido y terminar el progreso de esa descarga, tanto con éxito como con error. | 6 |

### Decisiones de diseño

- **Refresco:** ampliar el coordinador que ya comparten todos los disparadores. Añadir reintentos a cada llamante dejaría sin resolver la ordenación de peticiones y duplicaría consultas.
- **Opciones:** mantener el guardado local aunque el router esté temporalmente caído, con un resultado explícito de aplicación pendiente. Revertir el guardado acoplaría una preferencia del proyecto a la disponibilidad del router. La siguiente actualización válida debe recoger los valores guardados; con el refresco periódico desactivado se puede forzar con `/llamacpp-refresh`.
- **Concurrencia:** enviar una sola edición por acción del menú y aplicarla sobre el estado vigente. Para dos escrituras sobre la misma clave rige el orden de procesamiento. Un restablecimiento ocupa su propio turno en la misma cola.

## Restricciones

- Mantener OpenCode V2 con `@opencode/plugin` 2.3.2, los comandos actuales y el almacenamiento de opciones por proyecto. No añadir dependencias.
- Mantener la lectura de los overrides v1 y la compatibilidad de `getOptions`, `updateOptions` y `resetOptions`; incorporar el contrato de edición parcial como un método RPC adicional.
- Usar el host simulado y los tests unitarios del repositorio. Para las carreras, controlar el orden con promesas diferidas en lugar de pausas de duración fija.
- En cada tarea: añadir la regresión, ejecutar el comando indicado y comprobar el fallo esperado; implementar el cambio, repetir el comando y ejecutar `npm test`. Si se crean commits al ejecutar el plan, agrupar comportamiento, pruebas y documentación en la misma unidad.

## Casos límite que debe cubrir la revisión

1. Rotación de clave con el mismo ID durante una petición y cierre del plugin con trabajo pendiente → **tarea 1**.
2. Fallo de publicación seguido de un catálogo idéntico y respuesta inválida después de un inventario válido → **tarea 2**.
3. Modelo residente con contexto por slot y modelo no residente con KV unificado → **tarea 3**.
4. Dos ediciones distintas del mismo mapa, fallo de almacenamiento y recuperación posterior tras un `503` → **tarea 4**.
5. Catálogo de variantes no disponible y evento final de descarga de otro modelo → **tareas 5 y 6**.

## Tareas

### 1. Encolar el siguiente refresco y descartar respuestas obsoletas

**Archivos:** `index.js`, `test/host-contract.test.js`.

**Interfaz interna:** `scheduleRefresh({ reload = false } = {}) → Promise<resultado de refresh>`; el resultado pertenece a la tanda en la que se acepta la petición.

- [ ] Añadir tres regresiones: bloquear la consulta de A, cambiar a B con el temporizador desactivado y comprobar `publishedIds === ['b-model']` sin lanzar el comando; bloquear la consulta ordinaria, lanzar `/llamacpp-refresh`, devolver `503` a la primera y comprobar exactamente una petición posterior con `reload=1` y aviso de éxito; rotar una clave con el mismo ID y comprobar que la consulta obsoleta no vuelve a publicarla. En el caso de cierre, comprobar que no arranca una consulta pendiente ni se publica la respuesta tardía.
- [ ] Ejecutar `node --test test/host-contract.test.js`; esperar que fallen las nuevas aserciones de encolado o vigencia.
- [ ] Mantener una tanda en curso y, como máximo, una siguiente tanda que agregue las solicitudes recibidas mientras corre la primera. La siguiente conserva `reload=true` si alguna solicitud lo exige y se procesa incluso si falla la primera. Resolver o rechazar cada tanda por separado. Tras `credential.updated` o `credential.switched`, invalidar los resultados iniciados antes del evento, incluso si el ID no cambia. Comprobar vigencia y cierre antes de publicar o persistir resultados obsoletos; cancelar o resolver las esperas pendientes al cerrar.
- [ ] Repetir el test focalizado y `npm test`. Unidad sugerida: `fix: preservar los refrescos pendientes del router`.

### 2. Publicar catálogos vacíos y reintentar publicaciones fallidas

**Archivos:** `index.js`, `test/host-contract.test.js`, `README.md`.

**Interfaz:** `refresh({ reload })` devuelve `status: 'ok'` y `models: 0` para un catálogo válido sin modelos elegibles; una publicación fallida rechaza la tanda.

- [ ] Publicar un modelo y responder después con `{ data: [] }`; comprobar que desaparece y que el comando informa de cero modelos. Repetir con un catálogo válido cuyo único modelo se filtra. Probar también `503` y un cuerpo sin `data[]`: deben mantener el último catálogo válido de esa conexión. Simular que `provider.reload()` falla una vez y que el siguiente refresco devuelve exactamente el mismo catálogo nuevo: comprobar que se reintenta la publicación y el cambio acaba visible.
- [ ] Ejecutar `node --test test/host-contract.test.js`; esperar catálogo obsoleto o falta de reintento en las nuevas regresiones.
- [ ] Publicar cero modelos cuando la lectura y la validación han tenido éxito. Confirmar la firma solo tras `provider.reload()`; si falla, restaurar la fuente anterior únicamente si sigue perteneciendo a la misma conexión y dejar el cambio pendiente. Para cero modelos, distinguir en el aviso entre router vacío y modelos omitidos. Documentar la diferencia entre inventario vacío y fallo temporal en las dos secciones de idioma del README.
- [ ] Repetir el test focalizado y `npm test`. Unidad sugerida: `fix: confirmar el catálogo solo tras publicarlo`.

### 3. Calcular el contexto real por slot antes de la carga

**Archivos:** `lib/router.js`, `test/router.test.js`, `README.md`.

**Interfaz:** mantener `configuredContext(model, props)` y `mapModel(model, options)`; `contextSource: 'trained-context'` identifica la estimación desde el GGUF.

- [ ] Sustituir la expectativa actual que mantiene intacto `context_length` sin KV unificado. Con `context_length: 32768`, `--ctx-size 0`, `--parallel 4`, KV no unificado y `--fit off`, comprobar `context === 8192` y `output === 8192`; repetir sin `--ctx-size` y con el alias `-no-kvu` tras un `-kvu`. Comprobar `32768` con KV unificado o un slot, y `8192` en un residente con `/props` dando `nCtx: 8192, slots: 4`.
- [ ] Ejecutar `node --test test/router.test.js`; esperar `32768` en los casos que deben dar `8192`.
- [ ] Tratar `context_length` como tamaño base total cuando no existe una fuente efectiva o explícita de mayor prioridad; reutilizar el ajuste por slots de `mapModel`. Reconocer el alias negativo `-no-kvu` respetando el orden de flags. Mantener `/props` y `meta.n_ctx` como valores por slot; presentar el cálculo de modelos no residentes como una estimación en el README.
- [ ] Repetir el test focalizado y `npm test`. Unidad sugerida: `fix: ajustar el contexto entrenado por slots`.

### 4. Aplicar una edición por vez y distinguir guardado de publicación

**Archivos:** `rpc.js`, `index.js`, `lib/options-menu.js`, `test/rpc-contract.test.js`, `test/options-host.test.js`, `test/host-contract.test.js`, `test/options-menu.test.js`, `README.md`.

**Interfaz RPC nueva:** `applyOptions({ operation: 'patch', path, value, key? } | { operation: 'reset' }) → { snapshot, application: 'applied' | 'pending' }`. `snapshot` mantiene la forma de `getOptions`. `path` usa uno de los ocho nombres del menú; `key` es obligatorio para `reasoning.models` y `reasoning.budgets`. Para esos campos, `null` recupera los niveles configurados de ese modelo o quita el presupuesto de ese nivel, respectivamente.

- [ ] Añadir pruebas: dos clientes cambian `maxOutputTokens` a `1024` y `fallbackContext` a `16384` desde la misma vista y ambos cambios sobreviven; también sobreviven dos ediciones en claves distintas de `reasoning.budgets`. Simular `503`: `application === 'pending'`, se guarda `1024`, el catálogo conserva `2048` y la TUI muestra un aviso de aplicación pendiente. Después de un refresco correcto, comprobar que el catálogo publica `1024`. Probar `reset` con router caído, fallo de almacenamiento sin mutación efectiva, y petición con `path` o tipo de valor inválido sin escritura.
- [ ] Ejecutar `node --test test/rpc-contract.test.js test/options-host.test.js test/host-contract.test.js test/options-menu.test.js`; esperar que fallen las regresiones del método parcial o del resultado pendiente.
- [ ] Añadir `applyOptions` con esquema estricto y validar las combinaciones de `operation`, `path`, `key` y `value` antes de guardar. Para cada parche, leer las opciones vigentes dentro de `queueOptions`, modificar solo la ruta o clave recibida y reutilizar normalización y persistencia. Aplicar la nueva configuración en memoria tras completar el guardado. Para `applied`, esperar una tanda posterior al cambio que haya publicado el catálogo o confirmado que su firma es equivalente; devolver `pending` ante error, falta de conexión o cierre sin publicación. Mantener los métodos anteriores para clientes existentes y migrar el menú de edición y restablecimiento al nuevo método. Actualizar los avisos y el README.
- [ ] Repetir los tests focalizados y `npm test`. Unidad sugerida: `fix: aplicar opciones parciales e informar del estado del catálogo`.

### 5. Mostrar las variantes detectadas al editar presupuestos

**Archivos:** `tui.js`, `lib/options-menu.js`, `test/tui-contract.test.js`, `test/options-menu.test.js`.

**Interfaz interna:** la función `models()` que recibe `openOptionsMenu` aporta `{ id, name, variants?: string[] }[]`; convertir las variantes publicadas a identificadores en `tui.js`.

- [ ] Con opciones por defecto y un modelo que publica `['none', 'low', 'medium', 'high', 'max']`, comprobar que el selector de presupuestos ofrece `low`, `medium` y `high` y permite guardar `reasoning.budgets.low = 1024`. Si falla la consulta de modelos, comprobar que un nivel local como `medium` sigue disponible. Comprobar que no se ofrecen niveles duplicados.
- [ ] Ejecutar `node --test test/options-menu.test.js test/tui-contract.test.js`; esperar que falten las variantes detectadas.
- [ ] Combinar los IDs de las variantes publicadas con los niveles de reserva configurados y las claves de presupuestos ya guardados. Conservar el uso actual del listado de modelos para editar niveles por modelo y reutilizar `applyOptions` para guardar el presupuesto.
- [ ] Repetir los tests focalizados y `npm test`. Unidad sugerida: `fix: ofrecer variantes detectadas en el editor de presupuestos`.

### 6. Conservar eventos SSE fragmentados y finalizar el progreso

**Archivos:** `lib/sse.js`, `lib/progress.js`, `index.js`, `tui.js`, `test/progress.test.js`, `test/tui-contract.test.js`, `test/host-contract.test.js`.

**Interfaz:** mantener `createSSEParser(onEvent)`; normalizar `download_finished` como `{ model, event, status: 'downloaded', phase: 'download', value: 1 }` y `download_failed` como `{ model, event, status: 'failed', phase: 'download' }`. Si `data.stopped === true`, usar `status: 'incomplete'` para cerrar la descarga sin mostrar un error.

- [ ] Alimentar el mismo evento JSON con dos líneas `data:` en un bloque completo y cortándolo en cada frontera de caracteres, incluida `\r|\n`; debe emitirse exactamente una vez con el mismo contenido. Probar comentario SSE y varios bloques en un fragmento. Enviar los eventos reales `download_finished` y `download_failed` tras mostrar una descarga: comprobar que termina su estado `downloading`, que el fallo se muestra como descarga y que un evento final de otro modelo no borra el progreso activo. Comprobar que una pausa voluntaria (`stopped: true`) no muestra un error y que el servidor pide un refresco ordinario al terminar una descarga.
- [ ] Ejecutar `node --test test/progress.test.js test/tui-contract.test.js test/host-contract.test.js`; esperar fallos en fragmentación o finalización.
- [ ] Resolver el `\r` al final del fragmento al recibir el siguiente carácter o en `flush()`. Mantener el aislamiento de eventos malformados. Propagar los dos eventos terminales con fase `download`, solicitar el refresco y reutilizar los tiempos de cierre de la barra. Mantener intacto el comportamiento de fin de **carga** y la representación de descargas que siguen en curso.
- [ ] Repetir los tests focalizados y `npm test`. Unidad sugerida: `fix: conservar y cerrar eventos de progreso SSE`.

## Verificación de entrega

- [ ] Ejecutar `npm test` y `git diff --check`. Confirmar cero fallos, cero errores de whitespace y que cada fila de la tabla de comportamiento tiene una regresión.
- [ ] Con llama.cpp `b12631` o una build compatible, ejecutar `scripts/e2e-router.mjs` tal como indica el README y validar también una sesión real de OpenCode V2: `/connect`, cambio de cuenta durante una consulta, `/llamacpp-refresh`, `/llamacpp-options` con dos TUI en la misma ubicación y barra SSE. Probar en un router de pruebas el catálogo vacío y el contexto con cuatro slots sin KV unificado. Si no está disponible un entorno real, dejar constancia de qué escenarios solo se validaron con dobles.
