# /llamacpp-options Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Añadir `/llamacpp-options`, un comando de TUI que muestra y modifica todos los parámetros del plugin y los aplica en caliente, con overrides persistentes por proyecto.

**Architecture:** El TUI habla por RPC con el plugin de servidor, que es el único que lee y escribe `ctx.storage`. `opencode.json` sigue siendo la base; el storage guarda solo el diff. Al guardar, el servidor reinicia el timer y relanza `refresh()` para recalcular variantes y límites.

**Tech Stack:** JavaScript ESM, Node test runner, `@opencode/plugin` 2.3.2 (keymap, dialog, RPC, storage), OpenTUI sin JSX en el menú.

**Spec:** `docs/superpowers/specs/2026-11-29-llamacpp-options-design.md`

## Global Constraints

- Sin dependencias nuevas.
- Nada de escribir `opencode.json`.
- Los valores siempre pasan por `pluginOptions` (normaliza y acota).
- Textos de UI en español de España.
- Los tests existentes deben seguir pasando.
- No publicar en npm ni hacer push.

## Review Focus

- `refreshIntervalSeconds` entre 1 y 29, o mayor que 86400: se ignora y no se arranca timer; nunca lanza.
- Overrides guardados corruptos o de otra versión: se descartan y manda `opencode.json`.
- Servidor caído al abrir el comando: toast de error, sin promesa rechazada sin capturar.
- Limpiar niveles, modelos o presupuestos: es un override explícito vacío, no una vuelta silenciosa a la config.
- Dos `updateOptions` concurrentes: el estado final corresponde a la última llamada y el catálogo se recalcula con ellas.

---

### Task 1: Modelo de opciones editable y persistencia

**Files:**
- Modify: `lib/options.js`
- Test: `test/options.test.js`

**Interfaces:**
- Produces:
  - `MIN_REFRESH_SECONDS = 30`, `OPTIONS_VERSION = 1`
  - `pluginOptions(raw)` añade `intervalSeconds` (número) junto a `interval` (ms)
  - `mergeOptions(base, patch) -> object`
  - `editableOptions(options) -> { maxOutputTokens, fallbackContext, refreshIntervalSeconds, reasoning: { enabled, cache, levels, models, budgets } }`
  - `overridesFrom(base, effective) -> Partial<Editable>`
  - `sanitizeOverrides(value) -> Partial<Editable>`
  - `encodeOverrides(patch) -> { version: 1, values: Partial<Editable> }`
  - `decodeOverrides(stored) -> Partial<Editable>`
  - `optionsKey(directory) -> string` (`options-v1:<16 hex>`)

- [ ] **Step 1: Escribir los tests que fallan**

En `test/options.test.js` añadir, importando las funciones nuevas:

```js
test('pluginOptions expone intervalSeconds', () => {
  assert.equal(pluginOptions({ refreshIntervalSeconds: 60 }).interval, 60000);
  assert.equal(pluginOptions({ refreshIntervalSeconds: 60 }).intervalSeconds, 60);
});

test('mergeOptions respeta reasoning=false como base', () => {
  const merged = mergeOptions({ reasoning: false }, { reasoning: { enabled: true } });
  assert.equal(pluginOptions(merged).reasoning.enabled, true);
  assert.equal(pluginOptions(merged).reasoning.cache, true);
});

test('overridesFrom guarda solo el diff', () => {
  const base = editableOptions(pluginOptions({ maxOutputTokens: 1000, reasoning: { levels: ['low'] } }));
  assert.deepEqual(overridesFrom(base, base), {});
  const next = { ...base, maxOutputTokens: 2000, reasoning: { ...base.reasoning, models: { m1: ['high'] } } };
  assert.deepEqual(overridesFrom(base, next), { maxOutputTokens: 2000, reasoning: { models: { m1: ['high'] } } });
  const cleared = { ...base, reasoning: { ...base.reasoning, models: {} } };
  assert.deepEqual(overridesFrom(base, cleared), { reasoning: { models: {} } });
});

test('sanitizeOverrides descarta basura y conserva limpiezas explícitas', () => {
  assert.deepEqual(sanitizeOverrides(null), {});
  assert.deepEqual(sanitizeOverrides({ reasoning: { levels: [], models: {}, budgets: {} }, refreshIntervalSeconds: 5 }), {
    reasoning: { levels: [], models: {}, budgets: {} },
  });
});

test('decodeOverrides ignora versiones distintas', () => {
  assert.deepEqual(decodeOverrides({ version: 2, values: { maxOutputTokens: 1 } }), {});
  assert.deepEqual(decodeOverrides(encodeOverrides({ maxOutputTokens: 1 })), { maxOutputTokens: 1 });
});

test('optionsKey normaliza separadores y es estable', () => {
  assert.equal(optionsKey('C:\\repo\\'), optionsKey('C:/repo'));
  assert.equal(optionsKey(undefined), optionsKey(''));
  assert.notEqual(optionsKey('C:/a'), optionsKey('C:/b'));
});
```

Añadir a los tests de `pluginOptions` el caso de intervalo inválido:

```js
assert.equal(pluginOptions({ refreshIntervalSeconds: 5 }).intervalSeconds, 0);
assert.equal(pluginOptions({ refreshIntervalSeconds: 90000 }).intervalSeconds, 0);
```

- [ ] **Step 2: Ejecutar y ver que falla**

Run: `node --test test/options.test.js`
Expected: FAIL; imports sin exportar o `intervalSeconds` `undefined`.

- [ ] **Step 3: Implementar en `lib/options.js`**

Añadir `import { createHash } from 'node:crypto';`. Reutilizar `isRecord` y `normalizeLevels`. En `pluginOptions`, calcular `const intervalSeconds = ...` y devolver `interval: intervalSeconds * 1000, intervalSeconds`.

Implementar:

```js
export function mergeOptions(base, patch) { /* spread base+patch; reasoning: reasoningBase+patch.reasoning */ }
export function editableOptions(options) { /* mapea outputTokens->maxOutputTokens, intervalSeconds->refreshIntervalSeconds */ }
export function overridesFrom(base, effective) { /* compara escalares y subcampos; models/budgets con JSON de claves ordenadas */ }
export function sanitizeOverrides(value) { /* valida tipos, niveles con normalizeLevels, presupuestos enteros >0 */ }
export function encodeOverrides(patch) { return { version: OPTIONS_VERSION, values: patch }; }
export function decodeOverrides(stored) { /* version exacta -> sanitizeOverrides(values); si no, {} */ }
export function optionsKey(directory) { /* '?' -> ''; separadores a '/', sin barra final, sha256 16 hex */ }
```

Reglas fijas:
- `mergeOptions`: si `patch.reasoning` no es objeto, se ignora; si `base.reasoning === false`, la base de razonamiento es `{ enabled: false }`. Los mapas `models` y `budgets` se sustituyen completos.
- `overridesFrom`: incluye un subcampo de `reasoning` solo si difiere; incluye `reasoning` solo si tiene algún subcampo; los arrays comparan orden.
- `sanitizeOverrides`: acepta `levels: []`, `models: {}` y `budgets: {}` como limpiezas; descarta entradas inválidas.

- [ ] **Step 4: Ejecutar y ver que pasa**

Run: `node --test test/options.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/options.js test/options.test.js
git commit -m "feat: modelo editable y overrides de opciones"
```

---

### Task 2: Métodos RPC de opciones

**Files:**
- Modify: `rpc.js`
- Modify: `test/mock-rpc.js`
- Create: `test/mock-rpc-define.js`
- Create: `test/rpc-contract.test.js`

**Interfaces:**
- Consumes: nada de tareas anteriores.
- Produces: `LlamacppRouter.methods` con `getOptions`, `updateOptions` y `resetOptions`. `updateOptions` recibe `{ options: Editable }`.

- [ ] **Step 1: Escribir el test que falla**

`test/mock-rpc-define.js`:

```js
export const Rpc = { define: value => value };
```

`test/rpc-contract.test.js` (mismo patrón de reescritura de imports que `tui-contract.test.js`):

```js
test('RPC de opciones con esquemas estrictos', async () => {
  // reescribir "@opencode/plugin/rpc" -> "./test/mock-rpc-define.js", importar y:
  assert.deepEqual(Object.keys(router.methods).sort(), ['getOptions', 'resetOptions', 'updateOptions']);
  assert.equal(router.methods.getOptions.input.additionalProperties, false);
  assert.deepEqual(router.methods.getOptions.output.required, ['config', 'overrides', 'effective', 'defaults']);
  assert.equal(router.methods.updateOptions.input.properties.options.additionalProperties, false);
  assert.deepEqual(router.methods.updateOptions.input.required, ['options']);
  assert.equal(router.methods.updateOptions.output.properties.effective.additionalProperties, false);
});
```

- [ ] **Step 2: Ejecutar y ver que falla**

Run: `node --test test/rpc-contract.test.js`
Expected: FAIL por `methods` vacío.

- [ ] **Step 3: Implementar los esquemas y métodos**

En `rpc.js`, definir constantes de esquema: `EMPTY`, `LEVELS`, `MODELS`, `BUDGETS`, `EDITABLE_PROPERTIES`, `EDITABLE_FULL`, `EDITABLE_PARTIAL` y `SNAPSHOT`. Propiedades: `maxOutputTokens`, `fallbackContext`, `refreshIntervalSeconds` (number), `reasoning` (object con `enabled`, `cache`, `levels`, `models`, `budgets`, `additionalProperties: false`). `SNAPSHOT` exige `config`, `overrides`, `effective`, `defaults`; `config/effective/defaults` usan `EDITABLE_FULL` y `overrides` usa `EDITABLE_PARTIAL`.

Añadir a `methods`:

```js
getOptions: { input: EMPTY, output: SNAPSHOT },
updateOptions: { input: { type: 'object', properties: { options: EDITABLE_FULL }, required: ['options'], additionalProperties: false }, output: SNAPSHOT },
resetOptions: { input: EMPTY, output: SNAPSHOT },
```

Reflejar los tres nombres en `test/mock-rpc.js` (`methods: { getOptions: {}, updateOptions: {}, resetOptions: {} }`) para que el mock siga siendo representativo.

- [ ] **Step 4: Ejecutar y ver que pasa**

Run: `node --test test/rpc-contract.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add rpc.js test/mock-rpc.js test/mock-rpc-define.js test/rpc-contract.test.js
git commit -m "feat: metodos RPC de opciones"
```

---

### Task 3: Aplicación en el servidor

**Files:**
- Modify: `index.js:138-160`, `index.js:186-208`, `index.js:355`, `index.js:505-520`
- Test: `test/host-contract.test.js`

**Interfaces:**
- Consumes: `pluginOptions`, `mergeOptions`, `editableOptions`, `overridesFrom`, `encodeOverrides`, `decodeOverrides`, `optionsKey` de `lib/options.js`; nombres de métodos de Task 2.
- Produces: handlers RPC `getOptions`, `updateOptions`, `resetOptions`; `state.options` y `state.overrides`.

- [ ] **Step 1: Ampliar el test que falla**

En `test/host-contract.test.js`:
- `rpc.register` guarda `handlers` en vez de exigir `deepEqual(handlers, {})`.
- El mock de `storage` añade `remove: async key => storage.data.delete(key)`.
- Tras las comprobaciones del comando, y **antes** del bloque que inyecta HTTP 500, añadir:

```js
assert.deepEqual(Object.keys(handlers).sort(), ['getOptions', 'resetOptions', 'updateOptions']);
const key = optionsKey(undefined);
const initial = await handlers.getOptions({});
assert.equal(initial.effective.maxOutputTokens, 65536);
assert.deepEqual(initial.overrides, {});
assert.equal(initial.defaults.maxOutputTokens, 32000);

const before = provider.reloads;
const updated = await handlers.updateOptions({
  options: { ...initial.effective, maxOutputTokens: 4096, reasoning: { ...initial.effective.reasoning, enabled: false } },
});
assert.equal(updated.effective.maxOutputTokens, 4096);
assert.deepEqual(updated.overrides, { maxOutputTokens: 4096, reasoning: { enabled: false } });
assert.deepEqual(storage.data.get(key), { version: 1, values: { maxOutputTokens: 4096, reasoning: { enabled: false } } });
assert.ok(provider.reloads > before);
assert.equal(provider.last.models[0].limit.output, 4096);
assert.deepEqual(provider.last.models[0].variants, []);

const reset = await handlers.resetOptions({});
assert.equal(reset.effective.maxOutputTokens, 65536);
assert.equal(storage.data.has(key), false);
assert.equal(provider.last.models[0].limit.output, 65536);
assert.ok(provider.last.models[0].variants.length > 0);

const [first, second] = await Promise.all([
  handlers.updateOptions({ options: { ...reset.effective, maxOutputTokens: 2048 } }),
  handlers.updateOptions({ options: { ...reset.effective, maxOutputTokens: 1024 } }),
]);
assert.equal((await handlers.getOptions({})).effective.maxOutputTokens, 1024);
```

Importar `optionsKey` desde `../lib/options.js` al principio del test.

- [ ] **Step 2: Ejecutar y ver que falla**

Run: `node --test test/host-contract.test.js`
Expected: FAIL; `handlers` vacío.

- [ ] **Step 3: Implementar**

En `setup(ctx)`:
- `const configOptions = ctx.options ?? {};`
- `const configEditable = editableOptions(pluginOptions(configOptions));`
- `const storageKey = optionsKey(ctx.location?.directory);`
- Leer `overrides` con `decodeOverrides(await ctx.storage.get(storageKey))` (solo si hay `ctx.storage`; capturar error con `console.warn`).
- Crear `state` con `overrides` y `options: pluginOptions(mergeOptions(configOptions, overrides))`.
- La lectura de caché usa `state.options.reasoning.cache`.
- Sustituir los usos de `options` por `state.options` en `persistCache`, `refresh` y el timer.

Añadir helpers dentro de `setup`:

```js
function optionsSnapshot() { /* config, overrides saneados, effective, defaults */ }
async function applyOptions(next) { /* diff, persistir, state.options, timer, refrescar */ }
function configureTimer() { /* clearInterval + setInterval desde state.options.interval */ }
async function refreshWithOptions() { /* await pending; await scheduleRefresh(false) con try/catch */ }
```

Reglas:
- `applyOptions` calcula `overridesFrom(configEditable, editableOptions(pluginOptions(next)))`, guarda `encodeOverrides(patch)` con `ctx.storage.set` y aplica `pluginOptions(mergeOptions(configOptions, patch))`.
- `refreshWithOptions` nunca propaga el error del refresco: lo registra y sigue.
- `resetOptions` borra la clave (`ctx.storage?.remove`) y vuelve a `pluginOptions(configOptions)`.
- Registrar los handlers en la misma llamada `ctx.rpc.register(LlamacppRouter, {...})`.
- `configureTimer()` se llama al final del setup en lugar del bloque `if (options.interval)`; el cleanup limpia `refreshTimer`.
- Si no hay `ctx.storage`, los cambios viven solo en memoria (mismo flujo, sin persistir).

- [ ] **Step 4: Ejecutar todos los tests**

Run: `npm test`
Expected: PASS, incluidos los tests existentes.

- [ ] **Step 5: Commit**

```bash
git add index.js test/host-contract.test.js
git commit -m "feat: aplicar opciones en caliente desde RPC"
```

---

### Task 4: Menú de opciones (sin OpenTUI)

**Files:**
- Create: `lib/options-menu.js`
- Test: `test/options-menu.test.js`

**Interfaces:**
- Consumes: cliente RPC con `getOptions`, `updateOptions`, `resetOptions`; `dialog` con `select/prompt/alert`; `toast` con `show`; `models(): Promise<{id,name}[]>`.
- Produces:
  - `openOptionsMenu({ rpc, dialog, toast, models }) -> Promise<void>`
  - `toggleLevel(levels, level) -> string[]`
  - `parseBudget(value) -> number | null | undefined` (`'' -> null`, entero >0 -> número, resto -> `undefined`)

- [ ] **Step 1: Escribir los tests que fallan**

En `test/options-menu.test.js`:

```js
test('toggleLevel añade y quita sin duplicar', () => {
  assert.deepEqual(toggleLevel(['low'], 'high'), ['low', 'high']);
  assert.deepEqual(toggleLevel(['low', 'high'], 'low'), ['high']);
});

test('parseBudget distingue vacío, válido e inválido', () => {
  assert.equal(parseBudget(''), null);
  assert.equal(parseBudget('4096'), 4096);
  assert.equal(parseBudget('0'), undefined);
  assert.equal(parseBudget('abc'), undefined);
});

test('editar maxOutputTokens envía el cambio', async () => {
  // rpc.updateOptions devuelve el snapshot con el valor nuevo y registra la llamada
  // dialog.select responde 'maxOutputTokens' y luego undefined; dialog.prompt responde '4096'
  assert.equal(updates[0].options.maxOutputTokens, 4096);
  assert.equal(toasts[0].variant, 'success');
});

test('un número inválido no llama a updateOptions', async () => {
  // dialog.prompt responde 'abc' en la primera edición
  assert.equal(alerts.length, 1);
  assert.equal(updates.length, 0);
});

test('Restablecer llama a resetOptions', async () => {
  // dialog.select responde 'reset' y luego undefined
  assert.equal(resets, 1);
});

test('limpiar los niveles envía un array vacío explícito', async () => {
  // dialog.select abre 'reasoning.levels', luego el toggle del único nivel, luego 'Listo', luego undefined
  assert.deepEqual(updates[0].options.reasoning.levels, []);
});

test('servidor caído muestra error y no lanza', async () => {
  // rpc.getOptions rechaza
  await assert.doesNotReject(openOptionsMenu(deps));
  assert.equal(toasts[0].variant, 'error');
});
```

- [ ] **Step 2: Ejecutar y ver que falla**

Run: `node --test test/options-menu.test.js`
Expected: FAIL; módulo inexistente.

- [ ] **Step 3: Implementar el menú**

Estructura fija:
- Lista `PARAMS` con las ocho entradas y su tipo (`number`, `boolean`, `levels`, `models`, `budgets`) más `reset`.
- Bucle principal: `dialog.select({ title: 'Opciones de llama.cpp', current, options })`; `undefined` cierra.
- `description` de cada entrada: `<valor> · <origen>`; origen comparando `effective` con `config` y con `defaults` (`modificado`, `config`, `por defecto`).
- Números: `prompt` con el valor actual; validar entero y rango (`maxOutputTokens` 1–1048576, `fallbackContext` 0–1048576, `refreshIntervalSeconds` 0 o 30–86400); si no, `dialog.alert` y seguir.
- Booleanos: `select` con `on`/`off`.
- Niveles: bucle de `select` con toggles, «Añadir nivel…» (`prompt`, regex `^[a-z0-9][a-z0-9_-]{0,31}$`) y «Listo».
- Modelos: `models()` (si falla, usar las claves del mapa y de la config); elegir modelo y editar sus niveles; devolver `changed` para no crear overrides vacíos sin querer.
- Presupuestos: niveles = unión de niveles globales, de los mapas por modelo y de las claves actuales; `prompt` de tokens; vacío borra la entrada.
- Cada cambio construye una copia de `snapshot.effective`, llama a `rpc.updateOptions({ options: next })`, guarda el snapshot devuelto y muestra toast `success`. Error: toast `error`, sin romper el bucle.
- `reset`: `rpc.resetOptions({})`, actualizar snapshot, toast.

Sin imports de `@opentui/*`, `solid-js` ni `@opencode/plugin`.

- [ ] **Step 4: Ejecutar y ver que pasa**

Run: `node --test test/options-menu.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add lib/options-menu.js test/options-menu.test.js
git commit -m "feat: menu de opciones del plugin"
```

---

### Task 5: Comando `/llamacpp-options` en la TUI

**Files:**
- Modify: `tui.js`
- Test: `test/tui-contract.test.js`

**Interfaces:**
- Consumes: `openOptionsMenu` de Task 4; `LlamacppRouter`.
- Produces: comando `llamacpp.options` (`slash.name = 'llamacpp-options'`, `palette: true`).

- [ ] **Step 1: Ampliar el test que falla**

En `test/tui-contract.test.js`, añadir al `context`:
- `keymap: { layer: factory => { layers.push(factory()); } }`
- `ui.dialog: { select: async () => undefined, prompt: async () => undefined, alert: async () => {} }`
- en `client.rpc(...)`, métodos `getOptions`, `updateOptions` y `resetOptions` que cuenten llamadas y devuelvan un snapshot mínimo.

Assertions tras `setup`:

```js
assert.equal(layers.length, 1);
const command = layers[0].commands[0];
assert.equal(command.id, 'llamacpp.options');
assert.equal(command.palette, true);
assert.deepEqual(command.slash, { name: 'llamacpp-options' });
assert.equal(command.group, 'llama.cpp');
await command.run();
assert.equal(getOptionsCalls, 1);
```

Mantener el arranque sin `keymap` cubierto: el test actual ya arranca sin él.

- [ ] **Step 2: Ejecutar y ver que falla**

Run: `node --test test/tui-contract.test.js`
Expected: FAIL; `layers` vacío.

- [ ] **Step 3: Registrar el comando**

En `tui.js`, tras el slot:
- Helper `listModels()` que sincroniza y lista `context.data.location.model` filtrando `providerID === 'llama.cpp'`; si falla, devuelve `[]`.
- Helper `openOptions()` que resuelve el cliente RPC en el momento de la llamada (`context.client.rpc(LlamacppRouter)`) y llama a `openOptionsMenu({ rpc, dialog: context.ui.dialog, toast: context.ui.toast, models: listModels })`; cualquier error se convierte en toast `error`.
- Registrar con `context.keymap.layer(() => ({ mode: 'global', priority: 10, commands: [{ id: 'llamacpp.options', title: 'Opciones de llama.cpp', description: 'Ver y modificar los parámetros del plugin', group: 'llama.cpp', palette: true, slash: { name: 'llamacpp-options' }, run: () => openOptions() }] }))` dentro de un `try/catch` con `console.warn`, y solo si `typeof context.keymap?.layer === 'function'` y `context.ui?.dialog`.

- [ ] **Step 4: Ejecutar todos los tests**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add tui.js test/tui-contract.test.js
git commit -m "feat: comando /llamacpp-options en la TUI"
```

---

### Task 6: Documentación y versión

**Files:**
- Modify: `README.md`
- Modify: `PENDIENTES.md`
- Modify: `package.json` (version `1.3.0`)

**Interfaces:**
- Consumes: comportamiento de Tasks 1–5.
- Produces: documentación y versión.

- [ ] **Step 1: README en español**

Añadir a la lista de características y a la guía de uso:
- `/llamacpp-options` abre un menú con todos los parámetros.
- Precedencia: `opencode.json` → overrides guardados por proyecto; «Restablecer» vuelve a la config.
- Los cambios se aplican en caliente; las sesiones abiertas pueden necesitar reseleccionar modelo o variant.

- [ ] **Step 2: README en inglés**

Repetir el mismo contenido en la sección inglesa, con los mismos nombres de parámetros.

- [ ] **Step 3: PENDIENTES.md**

Mencionar el comando como implementado en la frase inicial (junto a la barra de progreso de 1.2.0). No añadirlo como pendiente.

- [ ] **Step 4: Versión**

Subir `package.json` a `1.3.0`. No publicar.

- [ ] **Step 5: Verificar y commitear**

Run: `npm test`
Expected: PASS.

```bash
git add README.md PENDIENTES.md package.json
git commit -m "docs: documentar /llamacpp-options"
```

---

## Verificación final

- [ ] `npm test` en verde.
- [ ] `/llamacpp-options` aparece en la paleta y en el autocompletado de `/`.
- [ ] Editar `maxOutputTokens`, cerrar y reabrir OpenCode: el valor sigue.
- [ ] «Restablecer» devuelve los valores de `opencode.json`.
- [ ] Con el servidor parado, el comando muestra un toast de error y no rompe la TUI.
