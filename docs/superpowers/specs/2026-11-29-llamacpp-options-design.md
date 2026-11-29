# /llamacpp-options: diseño

**Fecha:** 2026-11-29
**Estado:** aprobado

## Intención

Añadir un comando de TUI, `/llamacpp-options`, que muestre y permita modificar
todos los parámetros que acepta el plugin y aplique los cambios sin reiniciar
OpenCode.

## Objetivos

- Ver los ocho parámetros con su valor efectivo y su origen: `config`,
  `modificado` o `por defecto`.
- Editar escalares, booleanos, niveles globales, niveles por modelo y
  presupuestos por nivel.
- Aplicar en caliente: catálogo, límites de tokens y timer de refresco.
- Persistir los cambios por proyecto, con `opencode.json` como base.
- Restablecer los valores de `opencode.json`.

## No objetivos

- Escribir `opencode.json` desde el plugin.
- Editar credenciales, URL o API key desde este comando.
- Publicar en npm.

## Restricciones

- `@opencode/plugin` 2.3.2: `context.keymap.layer` con `slash`, 
  `context.ui.dialog`, RPC con métodos y `ctx.storage`.
- No existe API para escribir la configuración de OpenCode.
- Los valores deben pasar por `pluginOptions`, que ya normaliza y acota.
- Mínimo código y sin dependencias nuevas.

## Enfoque elegido

**Overrides por proyecto en el storage del servidor.**

- `opencode.json` sigue siendo la base.
- El TUI habla con el servidor por RPC; el servidor es el único que lee y
  escribe `ctx.storage`.
- Se guarda solo el diff contra la configuración, para no tapar valores que el
  proyecto defina después.
- Clave de storage derivada del directorio del proyecto
  (`options-v1:<sha256 corto>`).

Alternativas descartadas: escribir `opencode.jsonc` (frágil con comentarios y
varios archivos, recarga el plugin) y guardar solo en memoria (se pierde al
reiniciar).

## Diseño

### Datos

`lib/options.js` añade una forma editable canónica:

```js
{
  maxOutputTokens,
  fallbackContext,
  refreshIntervalSeconds,
  reasoning: { enabled, cache, levels, models, budgets }
}
```

Funciones nuevas: `mergeOptions`, `editableOptions`, `overridesFrom`,
`sanitizeOverrides`, `encodeOverrides`, `decodeOverrides` y `optionsKey`.
`pluginOptions` añade `intervalSeconds` junto al `interval` en milisegundos.

### RPC

`rpc.js` publica tres métodos, con esquemas JSON estrictos:

- `getOptions`: `{}` → `{ config, overrides, effective, defaults }`.
- `updateOptions`: `{ options: <forma editable completa> }` → mismo snapshot.
- `resetOptions`: `{}` → mismo snapshot.

### Servidor

`index.js` sustituye `const options` por `state.options`, carga los overrides al
arrancar, configura el timer desde el estado y aplica cada cambio:

1. Normaliza la forma editable con `pluginOptions`.
2. Calcula el diff contra la configuración y lo persiste.
3. Reinicia el timer.
4. Espera cualquier refresco en curso y relanza `refresh()` para recalcular
   variantes y límites; `ctx.provider.reload()` se dispara solo si cambia la
   firma del catálogo.

### TUI

`tui.js` registra un comando de keymap con `slash: { name: "llamacpp-options" }`
y `palette: true`. El flujo vive en `lib/options-menu.js`, sin imports de
OpenTUI, para poder probarlo con dobles:

- Lista principal con los ocho parámetros, su valor y su origen.
- Números con `dialog.prompt` validado; booleanos con `dialog.select`.
- Niveles con un selector de toggles y «añadir nivel».
- Modelos: elegir modelo y editar sus niveles.
- Presupuestos: elegir nivel y editar sus tokens.
- «Restablecer» llama a `resetOptions`.

## Avisos

- Si el servidor no responde, toast de error; nunca una promesa sin capturar.
- Tras desactivar razonamiento, una sesión abierta puede necesitar reseleccionar
  modelo o variant.
- Los mapas `models` y `budgets` se sustituyen completos: un mapa vacío es un
  override explícito que limpia el valor de la configuración.
