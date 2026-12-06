# opencode-llamacpp-v2

**Español** | [English](#english)

Plugin para **OpenCode V2** que integra un servidor **llama.cpp en modo router** y publica sus modelos en el catálogo de OpenCode.

| Dato | Valor |
| --- | --- |
| Paquete npm | `@renderxor/opencode-llamacpp-v2` |
| Versión | `1.3.3` |
| Compatibilidad | OpenCode V2, API de plugins `2.3.2` |
| Licencia | MIT |

### Novedades en 1.3.3

- **Muestreo por modelo**: perfiles independientes con y sin razonamiento, con valores por campo, herencia del servidor y prelación de los valores guardados.
- **Autocompletar desde Hugging Face**: busca por identificador y nombre del GGUF, sigue el modelo base y muestra fuentes, valores y campos ya configurados antes de aplicar o reemplazar.
- **Modelos nunca cargados**: aviso para cargarlos una vez y opciones para configurar ambos perfiles o autocompletar mientras tanto.
- `/llamacpp-options` vuelve un nivel con `Esc` y los presupuestos muestran su valor efectivo y lo precargan.
- La barra de carga oculta la etapa interna `text_model`.

### Novedades en 1.3.2

- Los cambios de cuenta y las recargas manuales se procesan aunque ya haya un refresco en curso. Un inventario vacío válido retira los modelos anteriores del selector.
- Los modelos no cargados con varios slots anuncian un contexto estimado por slot cuando la caché KV no es unificada.
- `/llamacpp-options` conserva las ediciones simultáneas de opciones distintas, indica si queda pendiente actualizar el catálogo y ofrece las variantes detectadas al editar presupuestos.
- El progreso de descarga se cierra al terminar, fallar o pausarse la descarga, y el lector SSE conserva los eventos divididos entre fragmentos.

## Qué es

`opencode-llamacpp-v2` conecta OpenCode con un servidor llama.cpp que ejecuta varios modelos mediante el modo router de `llama-server`. El plugin descubre los modelos disponibles, obtiene su contexto y capacidades, y los publica como un proveedor compatible con la API de OpenAI.

El plugin no arranca ni gestiona llama.cpp. Se limita a leer el catálogo que expone el servidor y a traducirlo al modelo de datos de OpenCode V2.

## Características

- Añade la integración `llama.cpp` a `/connect`.
- Solicita la URL del servidor y la API key.
- Valida que el servidor esté en modo router y lee `models_autoload` y `max_instances` de `GET /props`.
- Descubre los modelos con `GET /models`, sin cargarlos.
- Obtiene el contexto configurado desde `--ctx-size`, `-c` o `-ctx`, o desde `status.preset`.
- Acepta contexto explícito aunque `--fit` esté activo.
- Usa `n_ctx` por slot y `total_slots` de `GET /props` para instancias residentes.
- Usa `memory.effective.n_ctx` o `meta.n_ctx` cuando `/props` no está disponible.
- Usa `memory.max.n_ctx` medido por el router cuando `--models-memory-margin` está activo.
- Usa `context_length` del GGUF cuando no hay contexto explícito ni efectivo.
- Aplica un contexto de fallback configurable solo cuando el servidor no declara contexto ni `context_length`.
- Traslada modalidades de entrada y salida, nombre y contexto al catálogo de OpenCode.
- Corrige las modalidades con `modalities` de `GET /props` para instancias residentes.
- Anuncia `capabilities.tools` según `supports_tools` y `supports_tool_calls` de la plantilla.
- Publica un límite de salida configurable, ajustado al contexto y a `--n-predict`.
- Descubre los niveles de razonamiento de las instancias cargadas o dormidas con `GET /props`.
- Publica esos niveles como `variants` de OpenCode para el selector de thinking effort.
- Cachea niveles y capacidades, incluido el soporte de herramientas, por conexión y modelo.
- Refresca el catálogo al seleccionar un modelo y al recibir el primer token de una respuesta.
- Actualiza el catálogo al arrancar, al conectar o cambiar de cuenta y con `/llamacpp-refresh`.
- Recarga las fuentes del router con `GET /models?reload=1` al ejecutar `/llamacpp-refresh`.
- Mantiene el último inventario válido de la misma conexión ante fallos temporales.
- Evita mezclar inventarios de conexiones distintas después de cambiar de cuenta.
- Muestra un aviso en la TUI al ejecutar `/llamacpp-refresh`.
- Ofrece `/llamacpp-options` para ver y modificar todas las opciones desde la TUI, con overrides por proyecto.
- Permite ajustar el muestreo por modelo y modo, y autocompletarlo desde fichas públicas de Hugging Face.
- Escucha `GET /models/sse` y muestra el progreso de carga o descarga en la TUI.

## Cómo funciona

```text
/connect
   │
   ▼
Integración llama.cpp
   │  URL + API key
   ▼
GET /models del router llama.cpp
   │
   ▼
Normalización de modelos, contexto y capacidades
   │
   ▼
Catálogo de OpenCode V2
```

El plugin registra:

- una integración de autenticación por API key;
- un proveedor compatible con `@opencode/ai/providers/openai-compatible`, con ID `llama.cpp`;
- los modelos descubiertos y sus límites;
- los variants de razonamiento descubiertos o cacheados;
- los comandos `/llamacpp-refresh` y `/llamacpp-options`;
- un contrato RPC para enviar avisos a la TUI y gestionar las opciones.

## Requisitos

- OpenCode V2 con la API de plugins `2.3.x`.
- Un servidor llama.cpp en modo router que exponga `GET /models`.
- Acceso de red desde OpenCode al servidor llama.cpp.
- Node.js y npm para la instalación manual.

El servidor llama.cpp puede arrancarse con `--models-dir`, `--models-preset` o ambos. Si se usa autenticación, debe configurarse `--api-key`.

## Instalación desde npm

La instalación recomendada es mediante el CLI de OpenCode.

### Windows

```powershell
opencode plugin add "@renderxor/opencode-llamacpp-v2@latest"
```

### Linux

```bash
opencode plugin add "@renderxor/opencode-llamacpp-v2@latest"
```

Después, añade el plugin en `opencode.jsonc`. **No es necesario declarar ninguna opción**: todas son opcionales y, si se omiten, se aplican los valores por defecto del código. La configuración mínima es solo el paquete:

```jsonc
{
  "plugins": ["@renderxor/opencode-llamacpp-v2@latest"]
}
```

Ejemplo con todas las opciones disponibles:

```jsonc
{
  "plugins": [
    {
      "package": "@renderxor/opencode-llamacpp-v2@latest",
      "options": {
        "maxOutputTokens": 32000,
        "fallbackContext": 131072,
        "refreshIntervalSeconds": 0,
        "reasoning": {
          "enabled": true,
          "cache": true,
          "levels": [],
          "models": {},
          "budgets": {}
        }
      }
    }
  ]
}
```

| Opción | Valor por defecto | Descripción |
| --- | --- | --- |
| `maxOutputTokens` | `32000` | Tope de salida solicitado por OpenCode. Se ajusta al contexto y a un `--n-predict` positivo. No es una capacidad máxima detectada del GGUF. |
| `fallbackContext` | `131072` | Contexto aplicado solo cuando el modelo no declara `--ctx-size`, no ofrece contexto efectivo ni declara `context_length`. `0` desactiva el fallback. |
| `refreshIntervalSeconds` | `0` | `0` desactiva el refresco periódico. Un valor entre `30` y `86400` (24 h) activa consultas periódicas. |
| `reasoning` | ver campos siguientes | Grupo de opciones de razonamiento. |
| `reasoning.enabled` | `true` | Publica variants de razonamiento. `false` los desactiva, pero el plugin sigue leyendo `/props` para herramientas y contexto. |
| `reasoning.cache` | `true` | Guarda niveles y capacidades, incluido el soporte de herramientas, en el almacenamiento persistente del plugin. |
| `reasoning.levels` | `[]` | Niveles de reserva para modelos sin capacidades conocidas. |
| `reasoning.models` | `{}` | Niveles de reserva por ID de modelo; tienen prioridad sobre `levels`. |
| `reasoning.budgets` | `{}` | Presupuesto de tokens por nivel. Se envía como `reasoning_budget_tokens`. |

Reinicia OpenCode y abre `/connect` → `llama.cpp`.

## Instalación manual

La instalación manual es útil para desarrollo, pruebas o entornos sin acceso a npm.

El directorio debe contener `index.js`, `rpc.js`, `tui.js`, `lib/` y `package.json`; las dependencias se instalan con npm en el paso siguiente.

### Windows

1. Copia el contenido del repositorio en:

   ```text
   %USERPROFILE%\.config\opencode\extensions\opencode-llamacpp-v2
   ```

2. Instala la dependencia:

   ```powershell
   cd "$env:USERPROFILE\.config\opencode\extensions\opencode-llamacpp-v2"
   npm install --omit=dev
   ```

3. Añade el plugin a `opencode.jsonc`:

   ```jsonc
   {
     "plugins": [
       {
         "package": "./extensions/opencode-llamacpp-v2",
         "options": {
           "maxOutputTokens": 32000,
           "fallbackContext": 131072
         }
       }
     ]
   }
   ```

### Linux

1. Copia el contenido del repositorio en:

   ```text
   ~/.config/opencode/extensions/opencode-llamacpp-v2
   ```

2. Instala la dependencia:

   ```bash
   cd ~/.config/opencode/extensions/opencode-llamacpp-v2
   npm install --omit=dev
   ```

3. Añade el plugin a `opencode.jsonc`:

   ```jsonc
   {
     "plugins": [
       {
         "package": "./extensions/opencode-llamacpp-v2",
         "options": {
           "maxOutputTokens": 32000,
           "fallbackContext": 131072
         }
       }
     ]
   }
   ```

El paquete utiliza `@opencode/plugin` **2.3.2**. Con otra versión de OpenCode V2 debe verificarse la compatibilidad.

## Conexión

1. Abre `/connect` en OpenCode.
2. Selecciona `llama.cpp`.
3. Introduce la URL del servidor.

La URL puede incluir o omitir el sufijo `/v1`:

```text
http://127.0.0.1:8080/v1
http://127.0.0.1:8080
```

Sustituye `127.0.0.1:8080` por la dirección y el puerto del servidor. Si el servidor está detrás de un proxy con prefijo, incluye ese prefijo en la URL.

4. Introduce la API key configurada en llama.cpp mediante `--api-key`.
5. Confirma la conexión.

Los modelos aparecerán en el selector de modelos de OpenCode. Para forzar una actualización después de modificar presets:

```text
/llamacpp-refresh
```

## Uso

- El selector de modelos muestra los modelos publicados por el router.
- Cada modelo conserva el contexto configurado o el contexto efectivo de la instancia.
- `/llamacpp-refresh` consulta `/models?reload=1`, recarga las fuentes del router y actualiza el catálogo.
- `/llamacpp-options` abre un menú con todas las opciones, las aplica en caliente y guarda los cambios por proyecto.
- Dentro de `/llamacpp-options`, **Muestreo por modelo** ajusta y autocompleta los parámetros de muestreo de cada perfil.
- Si el servidor deja de responder temporalmente, se conserva el último inventario válido de la misma conexión.
- Si el router devuelve un catálogo válido vacío o todos sus modelos se omiten, se retiran los modelos anteriores del selector.
- Al cambiar de cuenta o conexión, el inventario anterior deja de mostrarse.

## Progreso de carga

Mientras el router carga un modelo, el plugin escucha `GET /models/sse` y muestra en el footer de la TUI el modelo, las etapas adicionales y una barra con porcentaje. También muestra el progreso de descarga.

```text
qwen3.5-4b-mtp ███░░░░░░░ 25%
```

- Funciona con cargas iniciadas por OpenCode, por la WebUI o con `POST /models/load`.
- El porcentaje se reparte entre etapas (`text_model`, `spec_model` y `mmproj_model`), pero el nombre solo se muestra para las etapas adicionales.
- Las descargas agregan `done/total` de todos los ficheros.
- Al completarse una descarga se muestra el 100 % brevemente. Si falla, se muestra un error; si se pausa, se oculta la barra.
- Si el router no expone `/models/sse`, la barra se desactiva y el resto del plugin sigue funcionando.
- Requiere una build de llama.cpp que emita `progress` en `status_change`; `b12631` lo hace.

## Thinking effort

OpenCode V2 llama **variants** a los niveles de razonamiento de un modelo. Se seleccionan con el diálogo de variantes, con `Ctrl+T` o con `proveedor/modelo#nivel`.

El plugin publica un variant por cada nivel que llama.cpp confirma. Por ejemplo, una plantilla puede ofrecer:

```text
none, minimal, low, medium, high, max
```

Cada variant envía `reasoning_effort` en la petición. Si se configura un presupuesto, añade además `reasoning_budget_tokens`. Si la plantilla permite `enable_thinking`, se añade `none` junto a los niveles nativos para desactivar el razonamiento.

### Modelos sin niveles: presupuesto de pensamiento

Algunas plantillas no ofrecen niveles de esfuerzo, pero sí permiten activar el pensamiento con `enable_thinking`. En ese caso el plugin replica la WebUI de llama.cpp: usa presupuestos de tokens.

| Variant | Qué envía |
| --- | --- |
| `none` | `enable_thinking: false` |
| `low` | `enable_thinking: true` + `reasoning_budget_tokens: 512` |
| `medium` | `enable_thinking: true` + `reasoning_budget_tokens: 2048` |
| `high` | `enable_thinking: true` + `reasoning_budget_tokens: 8192` |
| `max` | `enable_thinking: true`, sin presupuesto |

Es el caso, por ejemplo, de `qwen3.5-4b-mtp`:

```json
{
  "supports_reasoning_effort": false,
  "reasoning_effort_levels": []
}
```

El presupuesto no trunca la respuesta: cuando el pensamiento llega al límite, llama.cpp fuerza la etiqueta de fin de pensamiento y continúa con la respuesta normal.

`max` deja el presupuesto del servidor sin tocar. Si el servidor arrancó con un `--reasoning-budget` finito, `max` hereda ese valor; para tenerlo realmente ilimitado, arranca llama.cpp con `--reasoning-budget -1` (el valor por defecto).

Los presupuestos se pueden sobrescribir con `reasoning.budgets`, y también se aplican a los niveles de esfuerzo reales si se configuran.

### Cómo se descubren los niveles

1. Tras leer `GET /models`, el plugin busca instancias con `status.value = "loaded"` o `"sleeping"`.
2. Para cada una consulta `GET /props?model=<id>&autoload=false`.
3. Lee `chat_template_caps.reasoning_effort_levels` y descarta `reasoning_effort_rejected`.
4. Publica los niveles como variants y los guarda en la caché del plugin.

`autoload=false` es obligatorio: sin él, el router cargaría un modelo solo para leer sus capacidades.

### Cuándo se actualiza

- Al arrancar y en cada `/llamacpp-refresh`.
- Al seleccionar un modelo de llama.cpp (`session.model.selected`).
- Al recibir el primer token de una respuesta de llama.cpp (`session.step.first-token`).

La caché es persistente entre reinicios de OpenCode. Un modelo dormido conserva sus variants; si la instancia sigue viva, `/props` confirma o corrige los niveles. Un modelo no residente (`unloaded`) usa la caché hasta que vuelve a estar residente.

### Presupuestos

Los modelos sin niveles ya usan presupuestos por defecto (`low=512`, `medium=2048`, `high=8192`). Puedes sobrescribirlos:

```jsonc
"reasoning": {
  "budgets": {
    "low": 1024,
    "medium": 4096,
    "high": 16384
  }
}
```

`reasoning_effort` es una pista para la plantilla Jinja, no un límite duro. Para acotar de verdad, usa un presupuesto.

También puedes ajustarlos en `/llamacpp-options` → **Presupuestos por nivel**. El menú muestra el presupuesto efectivo de cada nivel, configurado o detectado en las variantes, y lo precarga al editar. Si el mismo nivel tiene valores distintos entre modelos, los enumera y deja el campo vacío; al guardar se aplica a ese nivel.

### Niveles de reserva

Si un modelo aún no se ha cargado nunca y no hay caché, el plugin no inventa niveles. Puedes declararlos en `opencode.json` o desde `/llamacpp-options`:

```jsonc
"reasoning": {
  "levels": ["low", "medium", "high"],
  "models": {
    "spark-x2.6-4b": ["low", "high"]
  }
}
```

Solo se deben declarar niveles que la plantilla acepte. Un nivel no soportado hace que llama.cpp responda con HTTP 500.

Estos niveles también se pueden declarar o ajustar desde `/llamacpp-options`, por modelo y sin editar `opencode.json`.

## Opciones

La tabla de la sección «Instalación desde npm» resume todas las opciones y sus valores por defecto. Todas son opcionales: si se omiten, se aplican esos valores.

`/llamacpp-options` abre un menú en la TUI para ver y cambiar todas las opciones sin editar `opencode.json`.

Si el plugin de servidor aún se está cargando (por ejemplo, justo después de instalarlo o actualizarlo), el menú reintenta durante unos segundos antes de dar error.

Precedencia: configuración global → `opencode.json` del proyecto → overrides guardados por el comando. Los overrides viven en el storage del plugin, no en `opencode.json`, y solo guardan los valores que cambias. «Restablecer valores de opencode.json» borra los overrides de ese proyecto.

El menú muestra todos los parámetros con su valor efectivo y su origen (`config`, `modificado` o `por defecto`). Los números se validan antes de enviarse: `refreshIntervalSeconds` acepta `0` o de `30` a `86400`. Los niveles se editan con toggles y un campo para añadir niveles nuevos. En `reasoning.models` se elige primero el modelo y después sus niveles; si los vacías, se recupera el valor de `opencode.json` para ese modelo. En `reasoning.budgets` se elige el nivel y se indican los tokens; dejarlo vacío quita el presupuesto.

En los submenús, `Esc` cancela el diálogo actual y vuelve un nivel; desde el menú principal cierra el menú.

Mientras se aplica un cambio, la TUI muestra «Aplicando opciones…». Si falla el guardado, se muestra un error. Si las opciones se guardan pero falla la actualización del router, la TUI avisa de que el catálogo queda pendiente. Los valores se aplican en el siguiente refresco correcto; puedes forzarlo con `/llamacpp-refresh`. Los overrides son por proyecto: abrir el mismo proyecto desde otro directorio o worktree conserva los mismos valores.

«Opciones aplicadas» confirma que el catálogo ya se ha actualizado. Una sesión abierta puede necesitar reseleccionar el modelo o la variante después de desactivar los niveles de razonamiento.

En **Muestreo por modelo** puedes editar la temperatura, `top_p`, `top_k`, `min_p` y las penalizaciones, por separado para **Con razonamiento** y **Sin razonamiento**. **Con razonamiento** se usa con los niveles de esfuerzo y con la selección predeterminada; **Sin razonamiento** solo se aplica al seleccionar la variante `none`. Ambos perfiles muestran los valores de llama.cpp cuando están disponibles y se guardan por campo: los campos que no edites siguen heredando el servidor. Los valores guardados se envían en las peticiones y prevalecen sobre los del servidor; para volver al valor del servidor, deja el campo vacío. Si un modelo no se ha cargado nunca, el menú avisa y permite configurar ambos perfiles o autocompletar; carga el modelo una vez para leer sus valores del servidor y comprobar si admite `none`.

**Autocompletar desde Hugging Face** busca la ficha con el identificador del modelo y el nombre del archivo GGUF, sigue la cadena `base_model` hasta la ficha fundacional y muestra una tabla con las fuentes, los valores de ambos modos y los campos que ya están configurados. Puedes aplicar solo los campos nuevos o reemplazar los existentes. Si la ficha no separa los modos pero publica una configuración recomendada única, se aplica a ambos. Si faltan datos, el modelo en uso los extrae de la ficha, de cualquier proveedor, con su variante sin razonamiento o `none` cuando existe. Solo se aceptan valores documentados.

`reasoning: false` equivale a `reasoning.enabled: false`: desactiva la publicación de variants, pero el plugin sigue leyendo `/props` para herramientas y contexto.

`fallbackContext` solo se usa cuando el servidor no declara `context_length`. Si algún modelo aún tiene menos contexto real, conviene reducirlo o declarar `--ctx-size` en su preset.

## Descubrimiento de modelos

Para cada entrada de `GET /models`, el plugin aplica estas reglas:

- **Contexto explícito**: `--ctx-size`, `-c` o `-ctx` en `status.args`, o `ctx-size` en `status.preset`.
- **Contexto de `/props`**: `default_generation_settings.n_ctx` de la instancia residente; ya es contexto por slot.
- **Contexto efectivo**: `memory.effective.n_ctx` o `meta.n_ctx` si `/props` no responde.
- **Contexto medido**: `memory.max.n_ctx` cuando el router ha medido el modelo con `--models-memory-margin`; es contexto total.
- **Contexto entrenado**: `context_length` del GGUF cuando no hay contexto explícito, efectivo, medido ni de `/props`. Es el valor que usa llama.cpp cuando `--ctx-size` vale `0` o no se indica.
- **Fallback**: `fallbackContext` solo si ninguna de las fuentes anteriores existe.
- **Slots**: `total_slots` de `/props` para instancias residentes; en su defecto, `--parallel`/`-np` o `parallel` del preset.
- **Modalidades**: `architecture.input_modalities` y `architecture.output_modalities`, corregidas con `modalities` de `/props` (`vision`, `audio`, `video`). El router solo ve `video` en instancias cargadas; un modelo no residente puede no anunciarlo hasta que se cargue.
- **Salida**: solo se publican modelos con salida de texto.
- **Estado**: se omiten modelos en descarga, incompletos o con la última carga fallida.
- **Herramientas**: `capabilities.tools` es `false` si `chat_template_caps.supports_tools` o `supports_tool_calls` es `false`. Si no hay datos, se anuncia `true`.
- **Razonamiento**: si la instancia está cargada o dormida, se leen sus niveles de `chat_template_caps`; si no, se usa la caché del plugin.
- **Variants**: cada nivel se publica como un variant con `settings.reasoningEffort`. Si la plantilla permite `enable_thinking`, se añade un variant `none` que lo desactiva, también cuando el modelo publica niveles de esfuerzo propios.
- **Presupuesto**: si no hay niveles pero la plantilla usa `enable_thinking`, se publican `none/low/medium/high/max` con presupuestos 512/2048/8192.
- **Presupuestos**: si el nivel tiene presupuesto, el variant añade `body.reasoning_budget_tokens`.
- **Fecha**: se ignora `created`, porque en el router representa la hora de la petición, no la fecha de publicación del modelo.

El contexto explícito, el efectivo total, el medido, el entrenado y el fallback se dividen entre slots cuando `--parallel` es mayor que 1 y el KV no es unificado. Los contextos por slot (`/props`, `meta.n_ctx`) no se dividen. Antes de cargar, `context_length` permite estimar el contexto por slot a partir del GGUF; tras la carga, `/props` da el valor efectivo, incluido cualquier ajuste de `--fit`.

## Aviso en la TUI

`/llamacpp-refresh` utiliza un contrato RPC (`rpc.js`) y una parte TUI (`tui.js`). El servidor emite un evento `toast` con el resultado del refresco y la TUI lo convierte en un aviso mediante `ui.toast.show`.

El menú de `/llamacpp-options` usa `getOptions` y `applyOptions`. La TUI envía solo el campo o la clave editada; el servidor valida, persiste en `ctx.storage` e indica si el catálogo ya se ha actualizado. Los métodos `updateOptions` y `resetOptions` siguen disponibles para clientes anteriores.

El aviso solo se muestra al ejecutar el comando manualmente. No aparece en arranques, cambios de credencial ni refrescos periódicos. En modo headless o sin TUI, el resultado queda únicamente en el log del servidor.

## Diagnóstico

### Comprobar el rol del servidor

```bash
curl -s http://127.0.0.1:8080/props | jq '.role'
```

Debe devolver:

```text
"router"
```

El plugin consulta este endpoint al conectar y rechaza un servidor que no esté en modo router. Además exige que cada entrada de `/models` incluya `status`. En un `llama-server` de un solo modelo no existe `role`, `/models` no describe estados y el plugin lo rechaza con un error explícito.

### Comprobar el catálogo

Añade `?reload=1` si acabas de copiar modelos nuevos a `--models-dir` o de cambiar los presets:

```bash
curl -s "http://127.0.0.1:8080/models?reload=1" | jq '.data[].id'
```

Windows:

```powershell
$url = "http://127.0.0.1:8080"
$key = Read-Host "API key de llama.cpp"
$headers = if ($key) { @{ Authorization = "Bearer $key" } } else { @{} }
$r = Invoke-RestMethod -Uri "$url/models" -Headers $headers
$r.data | Select-Object id, @{N="Ctx";E={$_.status.args -join ' '}} | Select-Object -First 5
```

Linux:

```bash
curl -s \
  -H "Authorization: Bearer $LLAMA_API_KEY" \
  http://127.0.0.1:8080/models \
  | jq '.data[] | {id, status: .status.value, args: .status.args}'
```

El servidor debe devolver un objeto JSON con la estructura `{ "data": [...] }`.

### Comprobar los niveles de razonamiento

Con el modelo cargado o dormido:

```bash
curl -s \
  -H "Authorization: Bearer $LLAMA_API_KEY" \
  "http://127.0.0.1:8080/props?model=MODELO&autoload=false" \
  | jq '.chat_template_caps'
```

Debe devolver, entre otros campos:

```json
{
  "supports_reasoning_effort": true,
  "reasoning_effort_levels": ["none", "low", "medium", "high"],
  "reasoning_effort_rejected": []
}
```

Si `supports_reasoning_effort` es `false` o la lista está vacía, la plantilla no ofrece niveles de esfuerzo. Si además usa `enable_thinking`, el plugin publicará `none/low/medium/high/max` con presupuestos de pensamiento.

### Problemas habituales

| Síntoma | Comprobación |
| --- | --- |
| `llama.cpp` no aparece en `/connect` | Verifica que el plugin esté cargado con `opencode plugin list` y que OpenCode se haya reiniciado. |
| No aparecen modelos | Comprueba `GET /props` (`role: "router"`), que `/models` devuelva `data` con `status` por modelo y que los modelos declaren `context_length` o contexto configurado. |
| Error HTTP 404 en `/models` | El servidor no está en modo router; arranca `llama-server` con `--models-dir` o `--models-preset`. |
| Error de autenticación | Revisa la API key y el flag `--api-key` del servidor. |
| Contexto incorrecto | Revisa `--ctx-size`, `--parallel`, `--kv-unified`, `context_length` y `fallbackContext`. |
| El modo agente no usa herramientas | Comprueba `chat_template_caps.supports_tools` y `supports_tool_calls` en `/props`; si son `false`, el plugin publica el modelo sin herramientas. |
| No se muestra el aviso de `/llamacpp-refresh` | El aviso requiere la parte TUI y una conexión TUI activa. En headless solo queda el log. |
| No aparece el selector de variantes | Carga el modelo y ejecuta `/llamacpp-refresh`; comprueba `chat_template_caps` en `/props`. La plantilla puede no ofrecer niveles de esfuerzo. |

El plugin registra los errores con el prefijo `[opencode-llamacpp-v2]` en el log del servidor.

## Pruebas

Desde el directorio del plugin:

```bash
npm test
```

Las pruebas cubren:

- extracción de contexto con `--fit` activo o ausente;
- contexto entrenado (`context_length`), contexto medido (`memory.max.n_ctx`) y contexto por slot de `/props`;
- contexto de fallback configurable;
- resolución de opciones por defecto y overrides;
- menú de opciones: diff de overrides, validación y flujos de diálogo;
- modelos no disponibles;
- variantes de argumentos;
- límites de salida;
- modalidades, incluidas las correcciones de `/props`;
- detección de herramientas según `supports_tools` y `supports_tool_calls`;
- validación del rol de router, catálogo con `status` por modelo y recarga de fuentes con `?reload=1`;
- progreso de carga y descarga: parser SSE, agregación por etapas y barra de la TUI;
- niveles de razonamiento, presupuestos de pensamiento y huellas de plantilla;
- caché persistente para modelos no residentes;
- refresco al recibir el primer token de una respuesta;
- contrato RPC/TUI del aviso;
- contrato de registro con un host OpenCode simulado.

No sustituyen una validación extremo a extremo en una instalación real de OpenCode.

### Prueba E2E contra un router real

Desde una copia del repositorio (el script no se incluye en el paquete npm) y con un router levantado:

```bash
LLAMA_URL=http://127.0.0.1:8080 node scripts/e2e-router.mjs
LLAMA_URL=http://127.0.0.1:8080 node scripts/e2e-router.mjs --reload
LLAMA_URL=http://127.0.0.1:8080 node scripts/e2e-router.mjs --chat qwen3.5-4b-mtp
```

- Sin flags: valida `/props`, el rol de router, `/models` y el mapeo de contexto, modalidades, herramientas y variants.
- `--reload`: prueba `/models?reload=1`.
- `--chat <modelo>`: envía una petición real con una herramienta y exige que el modelo devuelva `tool_calls`.
- `LLAMA_API_KEY` añade `Authorization: Bearer` si el router usa `--api-key`.

El script importa los mismos helpers que el plugin y no necesita OpenCode. No sustituye una sesión completa de OpenCode con `/connect` y selección de modelo.

## Estructura del proyecto

```text
.
├── index.js          # Plugin de servidor: integración, proveedor y comando
├── lib/
│   ├── options.js    # Valores por defecto, overrides y forma editable
│   ├── options-menu.js # Diálogos del comando /llamacpp-options
│   ├── progress.js   # Parseo y formato del progreso de carga y descarga
│   ├── reasoning.js  # Capacidades, variants, huellas y caché de razonamiento
│   ├── router.js     # Descubrimiento y normalización de modelos
│   └── sse.js        # Parser de Server-Sent Events del router
├── rpc.js            # Contrato RPC para avisos, progreso y opciones
├── tui.js            # Parte TUI: toasts, barra de progreso, comando y suscripciones
├── test/             # Pruebas unitarias y de contrato
├── scripts/
│   └── e2e-router.mjs # Prueba manual contra un router llama.cpp real
├── package.json
├── LICENSE
└── README.md
```

El paquete npm solo publica `index.js`, `rpc.js`, `tui.js`, `lib/`, `README.md`, `LICENSE` y `package.json`. Las carpetas `test/` y `scripts/` son de desarrollo y no se incluyen.

## Compatibilidad y limitaciones

- Compatible con OpenCode V2 y la API de plugins `2.3.2`.
- No analiza plantillas Jinja por su cuenta: delega en `chat_template_caps` de llama.cpp.
- Los niveles de razonamiento dependen de la plantilla. Muchos modelos solo permiten activar o desactivar el pensamiento, no elegir esfuerzo; en esos casos se ofrecen `none/low/medium/high/max` con presupuestos de tokens, igual que la WebUI de llama.cpp.
- El primer mensaje tras seleccionar un modelo usa el esfuerzo por defecto del servidor; los variants aparecen después de que el modelo se cargue.
- Un nivel declarado a mano que la plantilla no acepte produce HTTP 500.
- Si el GGUF o la plantilla cambian en la misma ruta, la caché puede quedar obsoleta hasta la siguiente carga. Usa `/llamacpp-refresh` para revalidarla.
- Detecta si la plantilla declara soporte de herramientas, pero no verifica la ejecución real de tool calling.
- En modelos no residentes, la división por slots de un contexto total depende de que `--parallel` y `--kv-unified` estén presentes en `status.args` o en el preset; en residentes se usa `total_slots` y `n_ctx` de `/props`.
- `context_length` es el contexto entrenado del GGUF. Puede ser mayor que el que `--fit` permite; al cargar el modelo, `/props` publica el contexto real en el siguiente refresco.
- No es un plugin para llama-swap.
- No es compatible con un `llama-server` de un solo modelo: requiere el modo router y un catálogo con `status` por modelo.
- Los cambios de API de OpenCode V2 pueden requerir una actualización del plugin.
- Las opciones modificadas con `/llamacpp-options` se guardan por proyecto, se aplican sin reiniciar y no alteran `opencode.json`.
- Debe evitarse ejecutar dos plugins que modifiquen el mismo proveedor y catálogo de modelos.
- El plugin publica el proveedor con ID `llama.cpp`. Si ya existe otro proveedor con ese ID, el usuario debe retirarlo o renombrarlo para evitar colisiones; el plugin no resuelve ese conflicto.
- El servidor llama.cpp puede rechazar un modelo aunque su preset declare `--ctx-size` fijo.

## Seguridad

- OpenCode conserva las credenciales; el plugin no escribe claves en archivos propios.
- HTTP sin TLS no cifra el tráfico: la API key viaja en la petición. En redes no confiables debe usarse HTTPS o un proxy.
- El servidor llama.cpp debe protegerse con `--api-key` si no está limitado a localhost.
- No se deben incluir credenciales en `opencode.jsonc` ni en el repositorio.

## Licencia

MIT. Consulta el archivo `LICENSE`.

## Fuentes

- OpenCode V2, plugins de servidor: https://opencode.ai/docs/build/plugins/server/
- OpenCode V2, plugins TUI: https://opencode.ai/docs/build/plugins/cli/
- OpenCode V2, RPC: https://opencode.ai/docs/build/plugins/rpc/
- Esquemas de OpenCode: https://github.com/anomalyco/opencode/tree/dev/packages/schema/src
- llama.cpp, servidor: https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md

---

# English

[Español](#opencode-llamacpp-v2) | **English**

Plugin for **OpenCode V2** that integrates a **llama.cpp server in router mode** and publishes its models in the OpenCode catalog.

| Item | Value |
| --- | --- |
| npm package | `@renderxor/opencode-llamacpp-v2` |
| Version | `1.3.3` |
| Compatibility | OpenCode V2, plugin API `2.3.2` |
| License | MIT |

### What's new in 1.3.3

- **Per-model sampling**: independent thinking and non-thinking profiles, saved per field, inheriting server values and taking precedence over them.
- **Autocompletar desde Hugging Face**: searches by model identifier and GGUF filename, follows the base model, and shows sources, values, and already-configured fields before applying or replacing.
- **Never-loaded models**: a notice to load them once, plus both profiles and autocomplete while waiting.
- `/llamacpp-options` goes back one level with `Esc`, and budgets show their effective value and prefill it.
- The load bar hides the internal `text_model` stage.

### What's new in 1.3.2

- Account changes and manual reloads are processed even when a refresh is already running. A valid empty inventory removes previous models from the picker.
- Unloaded models with multiple slots advertise an estimated per-slot context when the KV cache is not unified.
- `/llamacpp-options` preserves concurrent edits to different settings, reports pending catalog updates, and offers detected variants when editing budgets.
- Download progress clears when a download finishes, fails, or is paused, and the SSE reader preserves events split across chunks.

## What it is

`opencode-llamacpp-v2` connects OpenCode to a llama.cpp server that runs multiple models through `llama-server`'s router mode. The plugin discovers the available models, reads their context and capabilities, and publishes them as a provider compatible with the OpenAI API.

The plugin does not start or manage llama.cpp. It only reads the catalog exposed by the server and translates it into the OpenCode V2 data model.

## Features

- Adds the `llama.cpp` integration to `/connect`.
- Asks for the server URL and API key.
- Validates that the server is in router mode and reads `models_autoload` and `max_instances` from `GET /props`.
- Discovers models with `GET /models` without loading them.
- Reads the configured context from `--ctx-size`, `-c` or `-ctx`, or from `status.preset`.
- Accepts an explicit context even when `--fit` is enabled.
- Uses per-slot `n_ctx` and `total_slots` from `GET /props` for resident instances.
- Uses `memory.effective.n_ctx` or `meta.n_ctx` when `/props` is unavailable.
- Uses `memory.max.n_ctx` measured by the router when `--models-memory-margin` is active.
- Uses the GGUF `context_length` when there is no explicit or effective context.
- Applies a configurable fallback context only when the server declares neither a context nor `context_length`.
- Maps input and output modalities, name and context to the OpenCode catalog.
- Corrects modalities with `modalities` from `GET /props` for resident instances.
- Advertises `capabilities.tools` from `supports_tools` and `supports_tool_calls`.
- Publishes a configurable output limit, clamped to the context and to `--n-predict`.
- Discovers reasoning levels from loaded or sleeping instances with `GET /props`.
- Publishes those levels as OpenCode `variants` for the thinking effort selector.
- Caches levels and capabilities, including tool support, per connection and model.
- Refreshes the catalog when a model is selected and on the first token of a response.
- Updates the catalog on startup, on connect or account switch, and with `/llamacpp-refresh`.
- Reloads the router sources with `GET /models?reload=1` when running `/llamacpp-refresh`.
- Keeps the last valid inventory for the same connection during temporary failures.
- Avoids mixing inventories from different connections after switching accounts.
- Shows a TUI notice when `/llamacpp-refresh` runs.
- Provides `/llamacpp-options` to view and change every option from the TUI, with per-project overrides.
- Lets you tune per-model, per-mode sampling and autocomplete it from public Hugging Face model cards.
- Listens to `GET /models/sse` and shows load or download progress in the TUI.

## How it works

```text
/connect
   │
   ▼
llama.cpp integration
   │  URL + API key
   ▼
GET /models from the llama.cpp router
   │
   ▼
Model, context and capability normalization
   │
   ▼
OpenCode V2 catalog
```

The plugin registers:

- an API-key authentication integration;
- a provider compatible with `@opencode/ai/providers/openai-compatible`, with ID `llama.cpp`;
- the discovered models and their limits;
- the discovered or cached reasoning variants;
- the `/llamacpp-refresh` and `/llamacpp-options` commands;
- an RPC contract for sending notices to the TUI and managing options.

## Requirements

- OpenCode V2 with the `2.3.x` plugin API.
- A llama.cpp server in router mode that exposes `GET /models`.
- Network access from OpenCode to the llama.cpp server.
- Node.js and npm for the manual installation.

The llama.cpp server can be started with `--models-dir`, `--models-preset`, or both. If authentication is used, `--api-key` must be configured.

## Installing from npm

The recommended installation is through the OpenCode CLI.

### Windows

```powershell
opencode plugin add "@renderxor/opencode-llamacpp-v2@latest"
```

### Linux

```bash
opencode plugin add "@renderxor/opencode-llamacpp-v2@latest"
```

Then add the plugin to `opencode.jsonc`. **No options are required**: every option is optional and the code defaults apply when omitted. The minimal configuration is just the package:

```jsonc
{
  "plugins": ["@renderxor/opencode-llamacpp-v2@latest"]
}
```

Full example with every available option:

```jsonc
{
  "plugins": [
    {
      "package": "@renderxor/opencode-llamacpp-v2@latest",
      "options": {
        "maxOutputTokens": 32000,
        "fallbackContext": 131072,
        "refreshIntervalSeconds": 0,
        "reasoning": {
          "enabled": true,
          "cache": true,
          "levels": [],
          "models": {},
          "budgets": {}
        }
      }
    }
  ]
}
```

| Option | Default | Description |
| --- | --- | --- |
| `maxOutputTokens` | `32000` | Output limit requested by OpenCode. It is clamped to the context and to a positive `--n-predict`. It is not a maximum capability detected from the GGUF. |
| `fallbackContext` | `131072` | Context applied only when the model declares no `--ctx-size`, provides no effective context and declares no `context_length`. `0` disables the fallback. |
| `refreshIntervalSeconds` | `0` | `0` disables periodic refreshes. A value between `30` and `86400` (24 h) enables periodic queries. |
| `reasoning` | see the fields below | Reasoning options group. |
| `reasoning.enabled` | `true` | Publishes reasoning variants. `false` disables them, but the plugin still reads `/props` for tools and context. |
| `reasoning.cache` | `true` | Stores levels and capabilities, including tool support, in the plugin's persistent storage. |
| `reasoning.levels` | `[]` | Fallback levels for models without known capabilities. |
| `reasoning.models` | `{}` | Fallback levels per model ID; they take priority over `levels`. |
| `reasoning.budgets` | `{}` | Token budget per level. It is sent as `reasoning_budget_tokens`. |

Restart OpenCode and open `/connect` → `llama.cpp`.

## Manual installation

The manual installation is useful for development, testing, or environments without npm access.

The directory must contain `index.js`, `rpc.js`, `tui.js`, `lib/` and `package.json`; dependencies are installed with npm in the next step.

### Windows

1. Copy the package contents to:

   ```text
   %USERPROFILE%\.config\opencode\extensions\opencode-llamacpp-v2
   ```

2. Install the dependency:

   ```powershell
   cd "$env:USERPROFILE\.config\opencode\extensions\opencode-llamacpp-v2"
   npm install --omit=dev
   ```

3. Add the plugin to `opencode.jsonc`:

   ```jsonc
   {
     "plugins": [
       {
         "package": "./extensions/opencode-llamacpp-v2",
         "options": {
           "maxOutputTokens": 32000,
           "fallbackContext": 131072
         }
       }
     ]
   }
   ```

### Linux

1. Copy the package contents to:

   ```text
   ~/.config/opencode/extensions/opencode-llamacpp-v2
   ```

2. Install the dependency:

   ```bash
   cd ~/.config/opencode/extensions/opencode-llamacpp-v2
   npm install --omit=dev
   ```

3. Add the plugin to `opencode.jsonc`:

   ```jsonc
   {
     "plugins": [
       {
         "package": "./extensions/opencode-llamacpp-v2",
         "options": {
           "maxOutputTokens": 32000,
           "fallbackContext": 131072
         }
       }
     ]
   }
   ```

The package uses `@opencode/plugin` **2.3.2**. Compatibility must be verified with other OpenCode V2 versions.

## Connection

1. Open `/connect` in OpenCode.
2. Select `llama.cpp`.
3. Enter the server URL.

The URL may include or omit the `/v1` suffix:

```text
http://127.0.0.1:8080/v1
http://127.0.0.1:8080
```

Replace `127.0.0.1:8080` with the server address and port. If the server is behind a proxy with a path prefix, include that prefix in the URL.

4. Enter the API key configured in llama.cpp through `--api-key`.
5. Confirm the connection.

The models will appear in the OpenCode model selector. To force an update after changing presets:

```text
/llamacpp-refresh
```

## Usage

- The model selector shows the models published by the router.
- Each model keeps the configured context or the effective context of the instance.
- `/llamacpp-refresh` queries `/models?reload=1`, reloads the router sources and updates the catalog.
- `/llamacpp-options` opens a menu with every option, applies changes immediately and saves them per project.
- Inside `/llamacpp-options`, **Muestreo por modelo** tunes and autocompletes each sampling profile.
- If the server stops responding temporarily, the last valid inventory for the same connection is kept.
- If the router returns a valid empty catalog or all its models are skipped, the previous models are removed from the selector.
- When the account or connection changes, the previous inventory is no longer shown.

## Load progress

While the router loads a model, the plugin listens to `GET /models/sse` and shows the model, additional stages and a percentage bar in the TUI footer. It also shows download progress.

```text
qwen3.5-4b-mtp ███░░░░░░░ 25%
```

- Works with loads started by OpenCode, by the WebUI, or with `POST /models/load`.
- The percentage is split across stages (`text_model`, `spec_model` and `mmproj_model`), but the name is only shown for the additional stages.
- Downloads aggregate `done/total` from every file.
- Completed downloads briefly show 100%. Failed downloads show an error, and paused downloads hide the bar.
- If the router does not expose `/models/sse`, the bar is disabled and the rest of the plugin keeps working.
- Requires a llama.cpp build that emits `progress` in `status_change`; `b12631` does.

## Thinking effort

OpenCode V2 calls reasoning levels **variants**. They are selected with the variants dialog, with `Ctrl+T`, or with `provider/model#level`.

The plugin publishes one variant per level confirmed by llama.cpp. For example, a template may offer:

```text
none, minimal, low, medium, high, max
```

Each variant sends `reasoning_effort` in the request. If a budget is configured, it also adds `reasoning_budget_tokens`. If the template supports `enable_thinking`, `none` is added alongside native levels to disable reasoning.

### Models without levels: thinking budget

Some templates do not offer effort levels but do allow thinking to be enabled with `enable_thinking`. In that case the plugin mirrors the llama.cpp WebUI: it uses token budgets.

| Variant | What it sends |
| --- | --- |
| `none` | `enable_thinking: false` |
| `low` | `enable_thinking: true` + `reasoning_budget_tokens: 512` |
| `medium` | `enable_thinking: true` + `reasoning_budget_tokens: 2048` |
| `high` | `enable_thinking: true` + `reasoning_budget_tokens: 8192` |
| `max` | `enable_thinking: true`, no budget |

This is the case, for example, of `qwen3.5-4b-mtp`:

```json
{
  "supports_reasoning_effort": false,
  "reasoning_effort_levels": []
}
```

The budget does not truncate the response: when thinking reaches the limit, llama.cpp forces the end-of-thinking tag and continues with the normal response.

`max` leaves the server budget untouched. If the server was started with a finite `--reasoning-budget`, `max` inherits that value; for a truly unlimited budget, start llama.cpp with `--reasoning-budget -1` (the default).

Budgets can be overridden with `reasoning.budgets`, and they also apply to real effort levels when configured.

### How levels are discovered

1. After reading `GET /models`, the plugin looks for instances with `status.value = "loaded"` or `"sleeping"`.
2. For each one it queries `GET /props?model=<id>&autoload=false`.
3. It reads `chat_template_caps.reasoning_effort_levels` and discards `reasoning_effort_rejected`.
4. It publishes the levels as variants and stores them in the plugin cache.

`autoload=false` is required: without it, the router would load a model just to read its capabilities.

### When it updates

- On startup and on every `/llamacpp-refresh`.
- When a llama.cpp model is selected (`session.model.selected`).
- On the first token of a llama.cpp response (`session.step.first-token`).

The cache persists across OpenCode restarts. A sleeping model keeps its variants; if the instance is still alive, `/props` confirms or corrects the levels. A non-resident model (`unloaded`) uses the cache until it becomes resident again.

### Budgets

Models without levels already use default budgets (`low=512`, `medium=2048`, `high=8192`). You can override them:

```jsonc
"reasoning": {
  "budgets": {
    "low": 1024,
    "medium": 4096,
    "high": 16384
  }
}
```

`reasoning_effort` is a hint for the Jinja template, not a hard limit. To enforce a limit, use a budget.

You can also adjust them in `/llamacpp-options` → **Budgets per level**. The menu shows each level's effective budget, whether configured or detected in the variants, and prefills it when editing. If the same level has different values across models, it lists them and leaves the field empty; saving applies that value to the level.

### Fallback levels

If a model has never been loaded and there is no cache, the plugin does not invent levels. You can declare them in `opencode.json` or from `/llamacpp-options`:

```jsonc
"reasoning": {
  "levels": ["low", "medium", "high"],
  "models": {
    "spark-x2.6-4b": ["low", "high"]
  }
}
```

Only declare levels that the template accepts. An unsupported level makes llama.cpp respond with HTTP 500.

These levels can also be declared or adjusted from `/llamacpp-options`, per model and without editing `opencode.json`.

## Options

The table in "Installing from npm" summarizes every option and its default. All options are optional: when omitted, those values apply.

`/llamacpp-options` opens a TUI menu to view and change every option without editing `opencode.json`.

If the server plugin is still loading (for example, right after installing or updating it), the menu retries for a few seconds before failing.

Precedence: global configuration → project `opencode.json` → overrides saved by the command. Overrides live in the plugin storage, not in `opencode.json`, and only store the values you change. "Reset to opencode.json values" clears the overrides for that project.

The menu shows all options with their effective value and origin: the project config, a saved override, or the defaults. Numbers are validated before sending: `refreshIntervalSeconds` accepts `0` or `30` to `86400`. Levels are edited with toggles plus a field to add new levels. In `reasoning.models` you pick a model and then its levels; clearing them restores that model's `opencode.json` value. In `reasoning.budgets` you pick a level and enter the tokens; leaving it empty removes the budget.

In submenus, `Esc` cancels the current dialog and goes back one level; from the main menu it closes the menu.

While a change is applied, the TUI shows a notice. If saving fails, it reports an error. If saving succeeds but refreshing the router fails, the TUI reports that the catalog update is pending. The next successful refresh applies the saved values; you can trigger it with `/llamacpp-refresh`. Overrides are per project: opening the same project from another directory or worktree keeps the same values.

“Opciones aplicadas” confirms that the catalog has been updated. An open session may need to reselect the model or variant after disabling reasoning levels.

Use **Muestreo por modelo** (per-model sampling) to edit temperature, `top_p`, `top_k`, `min_p`, and penalties independently for **Con razonamiento** and **Sin razonamiento**. **Con razonamiento** applies to effort variants and the default selection; **Sin razonamiento** applies only when the `none` variant is selected. Both profiles show llama.cpp values when available and are saved per field: fields you do not edit keep inheriting the server. Saved values are sent with requests and take precedence over the server; clear a field to return to the server value. When a model has never been loaded, the menu warns you and still lets you configure both profiles or autocomplete; load the model once to read its server values and check whether it supports `none`.

**Autocompletar desde Hugging Face** finds the card by model identifier and GGUF filename, follows `base_model` to the foundation card, and shows a table with sources, both modes' values, and which fields are already configured. You can apply only the new fields or replace the existing ones. A card with one recommended configuration and no mode split applies that configuration to both modes. When data is missing, the model in use extracts it from the card, from any provider, using its no-reasoning variant or `none` when available. Only documented values are accepted.

`reasoning: false` is equivalent to `reasoning.enabled: false`: it disables variant publishing, but the plugin still reads `/props` for tools and context.

`fallbackContext` is only used when the server declares no `context_length`. If any model still has less real context, reduce it or declare `--ctx-size` in its preset.

## Model discovery

For each `GET /models` entry, the plugin applies these rules:

- **Explicit context**: `--ctx-size`, `-c` or `-ctx` in `status.args`, or `ctx-size` in `status.preset`.
- **`/props` context**: `default_generation_settings.n_ctx` from the resident instance; it is already a per-slot context.
- **Effective context**: `memory.effective.n_ctx` or `meta.n_ctx` if `/props` does not respond.
- **Measured context**: `memory.max.n_ctx` when the router has measured the model with `--models-memory-margin`; it is a total context.
- **Trained context**: `context_length` from the GGUF when there is no explicit, effective, measured or `/props` context. It is the value llama.cpp uses when `--ctx-size` is `0` or omitted.
- **Fallback**: `fallbackContext` only when none of the previous sources exists.
- **Slots**: `total_slots` from `/props` for resident instances; otherwise `--parallel`/`-np` or `parallel` from the preset.
- **Modalities**: `architecture.input_modalities` and `architecture.output_modalities`, corrected with `modalities` from `/props` (`vision`, `audio`, `video`). The router only sees `video` on loaded instances; a non-resident model may not advertise it until it is loaded.
- **Output**: only models with text output are published.
- **State**: models that are downloading, incomplete, or whose last load failed are skipped.
- **Tools**: `capabilities.tools` is `false` if `chat_template_caps.supports_tools` or `supports_tool_calls` is `false`. When there is no data, it advertises `true`.
- **Reasoning**: if the instance is loaded or sleeping, its levels are read from `chat_template_caps`; otherwise the plugin cache is used.
- **Variants**: each level is published as a variant with `settings.reasoningEffort`. If the template supports `enable_thinking`, a `none` variant that disables it is added as well, including models that publish their own effort levels.
- **Budget**: if there are no levels but the template uses `enable_thinking`, `none/low/medium/high/max` are published with budgets 512/2048/8192.
- **Budgets**: if the level has a budget, the variant adds `body.reasoning_budget_tokens`.
- **Date**: `created` is ignored, because in the router it represents the request time, not the model publication date.

Explicit, total effective, measured, trained and fallback contexts are divided across slots when `--parallel` is greater than 1 and the KV cache is not unified. Per-slot contexts (`/props`, `meta.n_ctx`) are not divided. Before loading, `context_length` provides a per-slot estimate based on the GGUF metadata; after loading, `/props` reports the effective context, including any adjustment made by `--fit`.

## TUI notice

`/llamacpp-refresh` uses an RPC contract (`rpc.js`) and a TUI part (`tui.js`). The server emits a `toast` event with the refresh result and the TUI turns it into a notice through `ui.toast.show`.

The `/llamacpp-options` menu uses `getOptions` and `applyOptions`. The TUI sends only the edited field or key; the server validates it, persists to `ctx.storage`, and reports whether the catalog has been updated. `updateOptions` and `resetOptions` remain available to older clients.

The notice is only shown when the command is run manually. It does not appear on startup, credential changes or periodic refreshes. In headless mode or without a TUI, the result only goes to the server log.

## Diagnostics

### Checking the server role

```bash
curl -s http://127.0.0.1:8080/props | jq '.role'
```

It must return:

```text
"router"
```

The plugin queries this endpoint on connect and rejects a server that is not in router mode. It also requires every `/models` entry to include `status`. A single-model `llama-server` has no `role`, `/models` does not describe states, and the plugin rejects it with an explicit error.

### Checking the catalog

Add `?reload=1` if you have just copied new models to `--models-dir` or changed the presets:

```bash
curl -s "http://127.0.0.1:8080/models?reload=1" | jq '.data[].id'
```

Windows:

```powershell
$url = "http://127.0.0.1:8080"
$key = Read-Host "llama.cpp API key"
$headers = if ($key) { @{ Authorization = "Bearer $key" } } else { @{} }
$r = Invoke-RestMethod -Uri "$url/models" -Headers $headers
$r.data | Select-Object id, @{N="Ctx";E={$_.status.args -join ' '}} | Select-Object -First 5
```

Linux:

```bash
curl -s \
  -H "Authorization: Bearer $LLAMA_API_KEY" \
  http://127.0.0.1:8080/models \
  | jq '.data[] | {id, status: .status.value, args: .status.args}'
```

The server must return a JSON object with the `{ "data": [...] }` structure.

### Checking reasoning levels

With the model loaded or sleeping:

```bash
curl -s \
  -H "Authorization: Bearer $LLAMA_API_KEY" \
  "http://127.0.0.1:8080/props?model=MODEL&autoload=false" \
  | jq '.chat_template_caps'
```

It must return, among other fields:

```json
{
  "supports_reasoning_effort": true,
  "reasoning_effort_levels": ["none", "low", "medium", "high"],
  "reasoning_effort_rejected": []
}
```

If `supports_reasoning_effort` is `false` or the list is empty, the template does not offer effort levels. If it also uses `enable_thinking`, the plugin publishes `none/low/medium/high/max` with thinking budgets.

### Common issues

| Symptom | Check |
| --- | --- |
| `llama.cpp` does not appear in `/connect` | Verify that the plugin is loaded with `opencode plugin list` and that OpenCode was restarted. |
| No models appear | Check `GET /props` (`role: "router"`), that `/models` returns `data` with `status` per model, and that the models declare `context_length` or a configured context. |
| HTTP 404 on `/models` | The server is not in router mode; start `llama-server` with `--models-dir` or `--models-preset`. |
| Authentication error | Check the API key and the server's `--api-key` flag. |
| Wrong context | Check `--ctx-size`, `--parallel`, `--kv-unified`, `context_length` and `fallbackContext`. |
| Agent mode does not use tools | Check `chat_template_caps.supports_tools` and `supports_tool_calls` in `/props`; if they are `false`, the plugin publishes the model without tools. |
| The `/llamacpp-refresh` notice is not shown | The notice requires the TUI part and an active TUI connection. In headless mode it only goes to the log. |
| The variants selector does not appear | Load the model and run `/llamacpp-refresh`; check `chat_template_caps` in `/props`. The template may not offer effort levels. |

The plugin logs errors with the `[opencode-llamacpp-v2]` prefix in the server log.

## Tests

From the plugin directory:

```bash
npm test
```

The tests cover:

- context extraction with `--fit` enabled or absent;
- trained context (`context_length`), measured context (`memory.max.n_ctx`) and per-slot context from `/props`;
- configurable fallback context;
- default option resolution and overrides;
- options menu: override diff, validation and dialog flows;
- unavailable models;
- argument variants;
- output limits;
- modalities, including `/props` corrections;
- tool detection from `supports_tools` and `supports_tool_calls`;
- router role validation, catalog with per-model `status`, and source reload with `?reload=1`;
- load and download progress: SSE parser, stage aggregation and the TUI bar;
- reasoning levels, thinking budgets and template fingerprints;
- persistent cache for non-resident models;
- refresh on the first token of a response;
- RPC/TUI contract for the notice;
- registration contract with a simulated OpenCode host.

They do not replace an end-to-end validation in a real OpenCode installation.

### E2E test against a real router

From a repository checkout (the script is not included in the npm package) and with a running router:

```bash
LLAMA_URL=http://127.0.0.1:8080 node scripts/e2e-router.mjs
LLAMA_URL=http://127.0.0.1:8080 node scripts/e2e-router.mjs --reload
LLAMA_URL=http://127.0.0.1:8080 node scripts/e2e-router.mjs --chat qwen3.5-4b-mtp
```

- Without flags: validates `/props`, the router role, `/models`, and the mapping of context, modalities, tools and variants.
- `--reload`: tests `/models?reload=1`.
- `--chat <model>`: sends a real request with a tool and requires the model to return `tool_calls`.
- `LLAMA_API_KEY` adds an `Authorization: Bearer` header if the router uses `--api-key`.

The script imports the same helpers as the plugin and does not need OpenCode. It does not replace a full OpenCode session with `/connect` and model selection.

## Project structure

```text
.
├── index.js          # Server plugin: integration, provider and command
├── lib/
│   ├── options.js    # Defaults, overrides and editable shape
│   ├── options-menu.js # /llamacpp-options dialogs
│   ├── progress.js   # Load and download progress parsing and formatting
│   ├── reasoning.js  # Capabilities, variants, fingerprints and reasoning cache
│   ├── router.js     # Model discovery and normalization
│   └── sse.js        # Router Server-Sent Events parser
├── rpc.js            # RPC contract for TUI notices, progress and options
├── tui.js            # TUI part: toasts, progress bar, command and subscriptions
├── test/             # Unit and contract tests
├── scripts/
│   └── e2e-router.mjs # Manual test against a real llama.cpp router
├── package.json
├── LICENSE
└── README.md
```

The npm package only publishes `index.js`, `rpc.js`, `tui.js`, `lib/`, `README.md`, `LICENSE` and `package.json`. The `test/` and `scripts/` directories are development-only and are not included.

## Compatibility and limitations

- Compatible with OpenCode V2 and the `2.3.2` plugin API.
- It does not parse Jinja templates itself: it relies on `chat_template_caps` from llama.cpp.
- Reasoning levels depend on the template. Many models only allow thinking to be enabled or disabled, not effort selection; in those cases `none/low/medium/high/max` are offered with token budgets, like the llama.cpp WebUI.
- The first message after selecting a model uses the server's default effort; variants appear after the model loads.
- A manually declared level that the template does not accept produces HTTP 500.
- If the GGUF or the template changes at the same path, the cache may be stale until the next load. Use `/llamacpp-refresh` to revalidate it.
- It detects whether the template declares tool support, but it does not verify actual tool calling.
- For non-resident models, dividing a total context across slots depends on `--parallel` and `--kv-unified` being present in `status.args` or the preset; for resident models, `total_slots` and `n_ctx` from `/props` are used.
- `context_length` is the GGUF trained context. It may be larger than what `--fit` allows; when the model loads, `/props` publishes the real context on the next refresh.
- It is not a plugin for llama-swap.
- It is not compatible with a single-model `llama-server`: it requires router mode and a catalog with per-model `status`.
- OpenCode V2 API changes may require a plugin update.
- Options changed with `/llamacpp-options` are stored per project, apply without a restart, and do not modify `opencode.json`.
- Avoid running two plugins that modify the same provider and model catalog.
- The plugin publishes the provider with ID `llama.cpp`. If another provider with that ID already exists, the user must remove or rename it to avoid collisions; the plugin does not resolve that conflict.
- The llama.cpp server may reject a model even if its preset declares a fixed `--ctx-size`.

## Security

- OpenCode stores the credentials; the plugin does not write keys to its own files.
- Plain HTTP does not encrypt traffic: the API key travels in the request. Use HTTPS or a proxy on untrusted networks.
- The llama.cpp server should be protected with `--api-key` if it is not limited to localhost.
- Do not include credentials in `opencode.jsonc` or in the repository.

## License

MIT. See the `LICENSE` file.

## Sources

- OpenCode V2, server plugins: https://opencode.ai/docs/build/plugins/server/
- OpenCode V2, TUI plugins: https://opencode.ai/docs/build/plugins/cli/
- OpenCode V2, RPC: https://opencode.ai/docs/build/plugins/rpc/
- OpenCode schemas: https://github.com/anomalyco/opencode/tree/dev/packages/schema/src
- llama.cpp, server: https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md
