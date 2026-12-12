# opencode-llamacpp-v2

**Español** | [English](#english)

Plugin para **OpenCode V2** que integra un servidor **llama.cpp en modo router o Strata** y publica sus modelos en el catálogo de OpenCode.

| Dato | Valor |
| --- | --- |
| Paquete npm | `@renderxor/opencode-llamacpp-v2` |
| Versión | `1.3.6` |
| Compatibilidad | OpenCode V2, API de plugins `2.3.2` |
| Licencia | MIT |

### Novedades en 1.3.6

- **Opciones en Desktop**: `/llamacpp-options` abre en OpenCode Desktop una página de ajustes con todas las opciones del plugin, con muestreo por modelo, presupuestos y niveles de razonamiento, como en la TUI.
- **Progreso en Desktop**: la barra de carga y descarga también se muestra en OpenCode Desktop, en la tira inferior de la ventana, con barra verde y porcentaje, y se oculta al terminar con los mismos retardos que la TUI.

### Novedades en 1.3.5

- **Compatibilidad con Strata**: detecta si la conexión apunta a Strata o a un router llama.cpp y publica su catálogo bajo el proveedor `llama.cpp`.
- **Modelos identificados**: los modelos de Strata muestran el sufijo `(strata)` sin cambiar su identificador. El soporte puede activarse o desactivarse desde **Ajustes avanzados**.
- **Cambio de servidor**: `/llamacpp-refresh` detecta el servidor activo en la misma URL y sustituye el catálogo sin mezclar las capacidades de ambos.

### Novedades en 1.3.4

- **Razonamiento durante la compactación**: puedes desactivarlo para los resúmenes de sesión de llama.cpp sin cambiar el razonamiento de los mensajes normales. Si el modelo solo permite elegir el nivel, el plugin usa el esfuerzo mínimo verificado.
- **Idioma del plugin**: puedes elegir español, inglés o detección automática del idioma de la TUI en `/llamacpp-options`.
- **Menú de opciones simplificado**: el muestreo, la compactación y el idioma quedan en el menú principal. Las variantes, los límites de razonamiento y los ajustes del catálogo pasan a **Ajustes avanzados**.
- **Límites de razonamiento más claros**: el menú distingue los límites por variante de los heredados del servidor e indica cuándo no se puede aplicar un límite, como en la variante `none` que desactiva el razonamiento.

### Novedades en 1.3.3

- **Muestreo por modelo**: perfiles independientes con y sin razonamiento, con valores por campo, herencia del servidor y prelación de los valores guardados.
- **Autocompletar desde Hugging Face**: busca por identificador y nombre del GGUF, sigue el modelo base y muestra fuentes, valores y campos ya configurados antes de aplicar o reemplazar.
- **Modelos nunca cargados**: se puede editar o autocompletar el perfil principal mientras se confirma si el modelo admite `none`.
- `/llamacpp-options` vuelve un nivel con `Esc` y los presupuestos muestran su valor efectivo y lo precargan.
- La barra de carga oculta la etapa interna `text_model`.

### Novedades en 1.3.2

- Los cambios de cuenta y las recargas manuales se procesan aunque ya haya un refresco en curso. Un inventario vacío válido retira los modelos anteriores del selector.
- Los modelos no cargados con varios slots anuncian un contexto estimado por slot cuando la caché KV no es unificada.
- `/llamacpp-options` conserva las ediciones simultáneas de opciones distintas, indica si queda pendiente actualizar el catálogo y ofrece las variantes detectadas al editar presupuestos.
- El progreso de descarga se cierra al terminar, fallar o pausarse la descarga, y el lector SSE conserva los eventos divididos entre fragmentos.

## Qué es

`opencode-llamacpp-v2` conecta OpenCode con un router de `llama-server` o con un servidor Strata. El plugin detecta cuál responde, descubre sus modelos, obtiene su contexto y capacidades, y los publica como un proveedor compatible con la API de OpenAI.

El plugin no arranca ni gestiona ninguno de los servidores. Se limita a leer el catálogo que expone el servidor y a traducirlo al modelo de datos de OpenCode V2.

## Características

- Añade la integración `llama.cpp` a `/connect`.
- Solicita la URL del servidor y la API key.
- Detecta Strata o valida que llama.cpp esté en modo router, y lee los datos disponibles de `GET /props`.
- Descubre los modelos con `GET /models` en el router o `GET /v1/models` en Strata, sin cargarlos.
- Distingue los modelos de Strata con `(strata)` y permite desactivar su compatibilidad por proyecto.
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
- Cachea niveles y capacidades del router por conexión y modelo; para Strata usa los datos confirmados en el refresco actual.
- Refresca el catálogo al seleccionar un modelo y al recibir el primer token de una respuesta.
- Actualiza el catálogo al arrancar, al conectar o cambiar de cuenta, con `/llamacpp-refresh` y, si `refreshIntervalSeconds` está activado, periódicamente.
- Recarga las fuentes del router con `GET /models?reload=1` al ejecutar `/llamacpp-refresh`.
- Mantiene el último inventario válido de la misma conexión ante fallos temporales.
- Evita mezclar inventarios de conexiones distintas después de cambiar de cuenta.
- Muestra un aviso en la TUI al ejecutar `/llamacpp-refresh`.
- Ofrece `/llamacpp-options` para ver y modificar todas las opciones desde la TUI, con overrides por proyecto. En OpenCode Desktop, el mismo comando abre la página de ajustes del plugin con todas las opciones.
- Permite ajustar el muestreo por modelo y modo, y autocompletarlo desde fichas públicas de Hugging Face.
- Escucha `GET /models/sse` del router y muestra el progreso de carga o descarga en la TUI y, en OpenCode Desktop, en la tira inferior de la ventana con la barra a todo ancho.

## Cómo funciona

```text
/connect
   │
   ▼
Integración llama.cpp
   │  URL + API key
   ▼
GET /models del router o /v1/models de Strata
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
- Un servidor llama.cpp en modo router que exponga `GET /models`, o un servidor Strata que exponga `GET /v1/models`.
- Acceso de red desde OpenCode al servidor configurado.
- Node.js y npm para la instalación manual.

El servidor llama.cpp puede arrancarse con `--models-dir`, `--models-preset` o ambos. Si se usa autenticación, debe configurarse `--api-key`.

## Instalación desde npm

Elige **una** de las dos formas siguientes; son alternativas y no hay que hacer ambas. Las dos dejan el plugin registrado en `plugins` con la configuración mínima, que es solo el paquete: **no es necesario declarar ninguna opción**, porque todas son opcionales y, si se omiten, se aplican los valores por defecto del código.

### Opción A (recomendada): con el CLI de OpenCode

Ejecuta en PowerShell o en bash:

```bash
opencode plugin add "@renderxor/opencode-llamacpp-v2@latest"
```

`plugin add` instala el paquete y añade automáticamente la entrada `"@renderxor/opencode-llamacpp-v2@latest"` a `plugins` en la configuración global (`%USERPROFILE%\.config\opencode\opencode.jsonc` en Windows, `~/.config/opencode/opencode.jsonc` en Linux). No hay que añadir nada a mano en `opencode.jsonc` en este caso.

### Opción B: entrada manual en `opencode.jsonc`

Si no quieres usar el CLI, **no ejecutes `plugin add`**: añade directamente la entrada a `plugins` en tu `opencode.jsonc` (global o del proyecto). OpenCode instala el paquete si falta al arrancar:

```jsonc
{
  "plugins": ["@renderxor/opencode-llamacpp-v2@latest"]
}
```

### Opciones

En cualquiera de las dos formas, si quieres opciones distintas de las por defecto, sustituye la cadena anterior por el objeto siguiente. En la opción A, edita así la entrada que ha creado `plugin add`. Ejemplo con todas las opciones disponibles:

```jsonc
{
  "plugins": [
    {
      "package": "@renderxor/opencode-llamacpp-v2@latest",
      "options": {
        "maxOutputTokens": 32000,
        "fallbackContext": 131072,
        "refreshIntervalSeconds": 0,
        "strataEnabled": true,
        "compaction": { "reasoning": true },
        "language": "auto",
        "reasoning": {
          "enabled": true,
          "cache": true,
          "levels": [],
          "models": {},
          "budgets": {}
        },
        "sampling": {}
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
| `strataEnabled` | `true` | Activa la compatibilidad con Strata; se puede cambiar desde **Ajustes avanzados**. |
| `compaction.reasoning` | `true` | Mantiene el comportamiento por defecto de la compactación de OpenCode. Con `false`, desactiva el razonamiento donde el modelo lo admite o usa su esfuerzo mínimo verificado. |
| `language` | `"auto"` | Usa el idioma del cliente TUI, o selecciona `"en"` o `"es"` para el proyecto. Si no se puede resolver, se usa inglés. |
| `reasoning` | ver campos siguientes | Grupo de opciones de razonamiento. |
| `reasoning.enabled` | `true` | Publica variants de razonamiento. `false` los desactiva, pero el plugin sigue leyendo `/props` para herramientas y contexto. |
| `reasoning.cache` | `true` | Guarda niveles y capacidades, incluido el soporte de herramientas, en el almacenamiento persistente del plugin. |
| `reasoning.levels` | `[]` | Niveles de reserva para modelos sin capacidades conocidas. |
| `reasoning.models` | `{}` | Niveles de reserva por ID de modelo; tienen prioridad sobre `levels`. |
| `reasoning.budgets` | `{}` | Presupuesto de tokens por nivel. Se envía como `reasoning_budget_tokens`. |
| `sampling` | `{}` | Perfiles de muestreo por modelo y modo (`thinking`/`noThinking`), editables en `/llamacpp-options` → **Muestreo por modelo**. Cada campo sin valor hereda el del servidor. |

Abre `/connect` → `llama.cpp`. Si el plugin aún no aparece, recarga (`/reload`) o reinicia OpenCode.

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

4. Introduce la API key configurada en el servidor; si no requiere clave, usa una clave de conexión como marcador.
5. Confirma la conexión.

Los modelos aparecerán en el selector de modelos de OpenCode. Para forzar una actualización después de modificar presets:

```text
/llamacpp-refresh
```

## Uso

- El selector muestra los modelos del router llama.cpp o de Strata detectado en esa URL. Se conserva el identificador de proveedor `llama.cpp`.
- Cada modelo conserva el contexto configurado o el contexto efectivo de la instancia.
- `/llamacpp-refresh` vuelve a detectar el servidor: en llama.cpp recarga las fuentes con `/models?reload=1`; en Strata consulta `/v1/models` sin cargar ni descargar modelos.
- `/llamacpp-options` abre un menú con todas las opciones, las aplica en caliente y guarda los cambios por proyecto.
- En OpenCode Desktop, `/llamacpp-options` (paleta de comandos o menú `/`) abre **Ajustes › Opciones de llama.cpp**, con las mismas secciones: interruptores y selectores para las opciones simples, muestreo por modelo con autocompletado desde Hugging Face, niveles por modelo y límites de tokens de razonamiento. Cada control aplica el cambio al instante y guarda los overrides por proyecto, igual que en la TUI. Si instalas el plugin desde el código fuente, ejecuta antes `npm run build:gui` para generar el bundle de escritorio (`dist/gui-experimental.cjs`).
- Dentro de `/llamacpp-options`, **Muestreo por modelo** ajusta y autocompleta los parámetros de muestreo de cada perfil.
- Si el servidor deja de responder temporalmente, se conserva el último inventario válido de la misma conexión.
- Si el router devuelve un catálogo válido vacío o todos sus modelos se omiten, se retiran los modelos anteriores del selector.
- Al cambiar de cuenta o conexión, el inventario anterior deja de mostrarse.
- Al sustituir un servidor por otro en el mismo puerto, ejecuta `/llamacpp-refresh`. Si una sesión tenía seleccionado un modelo que ya no existe, selecciona otro manualmente.
- Los modelos de Strata llevan el sufijo `(strata)` en el selector. Puedes ocultarlos en `/llamacpp-options` → **Ajustes avanzados** → **Compatibilidad con Strata**. El ajuste está activado por defecto y se guarda por proyecto.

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
- En Strata no se solicita `/models/sse` y no se muestra progreso de carga.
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

Cuando una plantilla permite activar el razonamiento pero no anuncia niveles propios, el plugin usa presupuestos por defecto (`low=512`, `medium=2048`, `high=8192`). Puedes sobrescribirlos:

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

En `/llamacpp-options` → **Ajustes avanzados** → **Límites de tokens de razonamiento** puedes poner un límite que se aplica a todos los modelos con esa variante. El menú distingue los valores de la variante, los heredados del servidor y los que no son aplicables. La variante `none` creada para apagar el razonamiento no lleva presupuesto; un `none` nativo que indique el esfuerzo mínimo sí puede admitirlo.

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

Edita estos niveles en **Ajustes avanzados** → **Niveles de reserva**. Los niveles por modelo prevalecen sobre los globales; las variantes detectadas tienen prioridad sobre ambos.

## Opciones

La tabla de la sección «Instalación desde npm» resume todas las opciones y sus valores por defecto. Todas son opcionales: si se omiten, se aplican esos valores.

`/llamacpp-options` abre un menú en la TUI con **Razonamiento durante la compactación**, **Muestreo por modelo** e **Idioma**. En **Ajustes avanzados** quedan las variantes, los límites de razonamiento y los ajustes de catálogo. **Mostrar variantes de razonamiento** controla el selector y no cambia si el modelo razona.

Si el plugin de servidor aún se está cargando (por ejemplo, justo después de instalarlo o actualizarlo), el menú reintenta durante unos segundos antes de dar error.

Precedencia: configuración global → `opencode.json` del proyecto → ajustes guardados por el comando. **Restablecer ajustes del proyecto…** pide confirmación antes de borrar los cambios guardados por el plugin, incluidos los perfiles de muestreo.

El menú muestra todos los parámetros con su valor efectivo y su origen (`config`, `modificado` o `por defecto`). Los números se validan antes de enviarse: `refreshIntervalSeconds` acepta `0` o de `30` a `86400`. Los niveles se editan con toggles y un campo para añadir niveles nuevos. En `reasoning.models` se elige primero el modelo y después sus niveles; si los vacías, se recupera el valor de `opencode.json` para ese modelo. En `reasoning.budgets` se elige el nivel y se indican los tokens; dejarlo vacío quita el presupuesto.

En los submenús, `Esc` cancela el diálogo actual y vuelve un nivel; desde el menú principal cierra el menú.

Mientras se aplica un cambio, la TUI muestra «Aplicando opciones…». Si falla el guardado, se muestra un error. Si las opciones se guardan pero falla la actualización del router, la TUI avisa de que el catálogo queda pendiente. Los valores se aplican en el siguiente refresco correcto; puedes forzarlo con `/llamacpp-refresh`. Los overrides son por proyecto: abrir el mismo proyecto desde otro directorio o worktree conserva los mismos valores.

«Opciones aplicadas» confirma que el valor guardado ya está en vigor y, cuando el ajuste afecta al catálogo, que este ya se ha actualizado. Los ajustes que no dependen del catálogo (compactación e idioma) se aplican al momento, sin refresco. Una sesión abierta puede necesitar reseleccionar el modelo o la variante después de desactivar los niveles de razonamiento.

En **Muestreo por modelo** puedes editar la temperatura, `top_p`, `top_k`, `min_p` y las penalizaciones. El **Perfil principal** se usa por defecto y con todas las variantes salvo `none`. **Sin razonamiento** aparece cuando el modelo publica `none` y solo se usa con esa variante. Puedes editar o autocompletar el perfil principal sin cargar antes el modelo. Los valores se guardan por campo; deja un campo vacío para volver al valor del servidor.

**Autocompletar desde Hugging Face** busca la ficha por identificador y nombre del archivo GGUF, sigue `base_model` hasta la ficha fundacional y muestra las fuentes, los valores de los perfiles disponibles y los campos ya configurados. Puedes aplicar solo los campos nuevos o reemplazar los que figuran en la recomendación. Si faltan datos, el modelo en uso puede extraerlos de la ficha. Solo se aceptan valores documentados.

`reasoning: false` equivale a `reasoning.enabled: false`: desactiva la publicación de variants, pero el plugin sigue leyendo `/props` para herramientas y contexto.

`fallbackContext` solo se usa cuando el servidor no declara `context_length`. Si algún modelo aún tiene menos contexto real, conviene reducirlo o declarar `--ctx-size` en su preset.

### Razonamiento durante la compactación

Abre `/llamacpp-options` → **Razonamiento durante la compactación** para cambiar el ajuste en las futuras peticiones de resumen sin reiniciar OpenCode ni recargar un modelo. El ajuste JSON va en `options` del plugin. Los ajustes propios de compactación de OpenCode en el nivel superior siguen controlando cuándo se ejecutan los resúmenes.

El modo desactivado se aplica a las peticiones de compactación manual, automática y en segundo plano enviadas a llama.cpp. El plugin usa los controles de plantilla descubiertos en cada modelo: un ajuste de no-thinking admitido, un presupuesto cero para un bloque de pensamiento reconocido o el esfuerzo mínimo verificado. Las capacidades desconocidas y los modelos sin razonamiento no se tocan. Si un modelo nunca se ha cargado, el descubrimiento no lo carga solo para inspeccionar su plantilla.

OpenCode conserva el control de la selección de modelo. Por defecto, la compactación usa el modelo actual de la sesión. Una sustitución explícita con `agents.compaction.model` sigue teniendo prioridad; las peticiones a otros proveedores no se ven afectadas. Las peticiones normales y la variante de razonamiento seleccionada no cambian.

### Idioma

**Idioma** en `/llamacpp-options` acepta **Automático**, **Inglés** y **Español**. En modo automático, la TUI usa su propio idioma de cliente, incluidas variantes regionales comunes como `es-MX` y `en-GB`. Los idiomas no admitidos y las traducciones ausentes recurren al inglés.

La API actual de plugins TUI de OpenCode no expone una preferencia de idioma de OpenCode independiente. Las cadenas exclusivas del servidor, como el formulario de `/connect` que aporta el plugin y la descripción del comando del servidor, usan el ajuste explícito del proyecto o inglés en modo automático. El idioma del sistema operativo de un servidor remoto no determina el idioma de la TUI.

## Descubrimiento de modelos

Para cada entrada de `GET /models` del router llama.cpp, el plugin aplica estas reglas:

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

En Strata se leen el contexto, el límite de salida y las modalidades de `/v1/models` y, cuando están disponibles, las capacidades y el muestreo de `/props`. Los datos de capacidades de Strata no se reutilizan de la caché. Los niveles `none/low/medium/high` se ofrecen para Qwen4 cuando se detecta el control de razonamiento.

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

El plugin consulta este endpoint al conectar y rechaza un servidor que no esté en modo router. Además exige `status` por modelo en el catálogo: rechaza un catálogo en el que ninguna entrada lo incluye. En un `llama-server` de un solo modelo no existe `role`, `/models` no describe estados y el plugin lo rechaza con un error explícito.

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
- idioma y comportamiento del menú en inglés y español, incluido el idioma guardado;
- JSON de compactación saliente para distintas capacidades del modelo, incluidas las peticiones ordinarias sin cambios;
- contrato de registro con un host OpenCode simulado.

No sustituyen una validación extremo a extremo en una instalación real de OpenCode.

### Prueba E2E de compactación con OpenCode

Con las dependencias del proyecto instaladas y un ejecutable de OpenCode V2 disponible, ejecuta `node scripts/e2e-opencode-compaction.mjs`. Si `opencode` no es ejecutable directamente en tu sistema, define `OPENCODE_EXE` con la ruta al ejecutable. La prueba levanta servidores OpenCode aislados y un fixture HTTP en loopback, y comprueba las peticiones reales de resumen manual, automático y en segundo plano. No necesita ficheros GGUF.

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
│   ├── i18n.js       # Idiomas del servidor y de la TUI (es/en), errores localizados
│   ├── options.js    # Valores por defecto, overrides y forma editable
│   ├── options-menu.js # Diálogos del comando /llamacpp-options
│   ├── progress.js   # Parseo y formato del progreso de carga y descarga
│   ├── reasoning.js  # Capacidades, variants, huellas y caché de razonamiento
│   ├── router.js     # Descubrimiento y normalización de modelos
│   ├── sampling.js   # Campos, validación y perfiles de muestreo por modelo
│   ├── sampling-recommendations.js # Recomendaciones desde fichas de Hugging Face
│   └── sse.js        # Parser de Server-Sent Events del router
├── rpc.js            # Contrato RPC para avisos, progreso y opciones
├── tui.js            # Parte TUI: toasts, barra de progreso, comando y suscripciones
├── test/             # Pruebas unitarias y de contrato
├── scripts/
│   ├── e2e-opencode-compaction.mjs # E2E de compactación contra OpenCode real
│   └── e2e-router.mjs # Prueba manual contra un router llama.cpp real
├── package.json
├── LICENSE
└── README.md
```

El paquete npm solo publica `index.js`, `rpc.js`, `tui.js`, `lib/`, `README.md`, `LICENSE` y `package.json`. Las carpetas `test/` y `scripts/` son de desarrollo y no se incluyen.

## Compatibilidad y limitaciones

- Compatible con OpenCode V2 y la API de plugins `2.3.2`.
- Compatible con Strata y con el router de llama.cpp; la barra de progreso de carga solo está disponible para el router.
- Usa `chat_template_caps` de llama.cpp y comprueba la plantilla Jinja publicada en busca de controles conocidos.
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
- Strata, referencia del servidor: https://github.com/Niko1221/Strata/blob/main/docs/DETAILS.md

---

# English

[Español](#opencode-llamacpp-v2) | **English**

Plugin for **OpenCode V2** that integrates a **llama.cpp server in router mode or Strata** and publishes its models in the OpenCode catalog.

| Item | Value |
| --- | --- |
| npm package | `@renderxor/opencode-llamacpp-v2` |
| Version | `1.3.6` |
| Compatibility | OpenCode V2, plugin API `2.3.2` |
| License | MIT |

### What's new in 1.3.6

- **Desktop options**: `/llamacpp-options` opens a settings page in OpenCode Desktop with every plugin option, including per-model sampling, budgets, and reasoning levels, like in the TUI.
- **Desktop progress**: the load and download bar also shows in OpenCode Desktop, in the window's bottom strip, with a green bar and percentage, and hides when finished with the same delays as the TUI.

### What's new in 1.3.5

- **Strata support**: detects whether the connection points to Strata or a llama.cpp router and publishes its catalog under the `llama.cpp` provider.
- **Identified models**: Strata models display the `(strata)` suffix without changing their identifiers. Support can be enabled or disabled under **Advanced settings**.
- **Server switching**: `/llamacpp-refresh` detects the active server at the same URL and replaces the catalog without mixing their capabilities.

### What's new in 1.3.4

- **Reasoning during compaction**: you can turn it off for llama.cpp session summaries without changing reasoning for regular messages. If the model only supports selecting an effort level, the plugin uses the lowest verified effort.
- **Plugin language**: choose English, Spanish, or automatic detection of the TUI language in `/llamacpp-options`.
- **Simpler options menu**: sampling, compaction, and language stay in the main menu. Variants, reasoning limits, and catalog settings move to **Advanced settings**.
- **Clearer reasoning limits**: the menu distinguishes per-variant limits from server defaults and shows when a limit does not apply, such as for the `none` variant that turns reasoning off.

### What's new in 1.3.3

- **Per-model sampling**: independent thinking and non-thinking profiles, saved per field, inheriting server values and taking precedence over them.
- **Autocomplete from Hugging Face**: searches by model identifier and GGUF filename, follows the base model, and shows sources, values, and already-configured fields before applying or replacing.
- **Never-loaded models**: editing and autocomplete are available for the main profile while `none` support is unknown.
- `/llamacpp-options` goes back one level with `Esc`, and budgets show their effective value and prefill it.
- The load bar hides the internal `text_model` stage.

### What's new in 1.3.2

- Account changes and manual reloads are processed even when a refresh is already running. A valid empty inventory removes previous models from the picker.
- Unloaded models with multiple slots advertise an estimated per-slot context when the KV cache is not unified.
- `/llamacpp-options` preserves concurrent edits to different settings, reports pending catalog updates, and offers detected variants when editing budgets.
- Download progress clears when a download finishes, fails, or is paused, and the SSE reader preserves events split across chunks.

## What it is

`opencode-llamacpp-v2` connects OpenCode to a `llama-server` router or a Strata server. The plugin detects which one is responding, discovers its models, reads their context and capabilities, and publishes them as a provider compatible with the OpenAI API.

The plugin does not start or manage either server. It only reads the catalog exposed by the server and translates it into the OpenCode V2 data model.

## Features

- Adds the `llama.cpp` integration to `/connect`.
- Asks for the server URL and API key.
- Detects Strata or validates that llama.cpp is in router mode, and reads available information from `GET /props`.
- Discovers models with `GET /models` on the router or `GET /v1/models` on Strata without loading them.
- Identifies Strata models with `(strata)` and allows support to be disabled per project.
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
- Caches router levels and capabilities per connection and model; Strata uses data confirmed during the current refresh.
- Refreshes the catalog when a model is selected and on the first token of a response.
- Updates the catalog on startup, on connect or account switch, with `/llamacpp-refresh`, and periodically when `refreshIntervalSeconds` is enabled.
- Reloads the router sources with `GET /models?reload=1` when running `/llamacpp-refresh`.
- Keeps the last valid inventory for the same connection during temporary failures.
- Avoids mixing inventories from different connections after switching accounts.
- Shows a TUI notice when `/llamacpp-refresh` runs.
- Provides `/llamacpp-options` to view and change every option from the TUI, with per-project overrides. In OpenCode Desktop, the same command opens the plugin's settings page with every option.
- Lets you turn off reasoning during native session compaction and use the plugin in English or Spanish.
- Lets you tune per-model, per-mode sampling and autocomplete it from public Hugging Face model cards.
- Listens to the router's `GET /models/sse` and shows load or download progress in the TUI and, in OpenCode Desktop, in the window's bottom strip with a full-width bar.

## How it works

```text
/connect
   │
   ▼
llama.cpp integration
   │  URL + API key
   ▼
GET /models from the router or /v1/models from Strata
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
- A llama.cpp server in router mode that exposes `GET /models`, or a Strata server that exposes `GET /v1/models`.
- Network access from OpenCode to the configured server.
- Node.js and npm for the manual installation.

The llama.cpp server can be started with `--models-dir`, `--models-preset`, or both. If authentication is used, `--api-key` must be configured.

## Installing from npm

Pick **one** of the two ways below; they are alternatives and you do not do both. Both leave the plugin registered in `plugins` with the minimal configuration, which is just the package: **no options are required**, because every option is optional and the code defaults apply when they are omitted.

### Option A (recommended): with the OpenCode CLI

Run this in PowerShell or bash:

```bash
opencode plugin add "@renderxor/opencode-llamacpp-v2@latest"
```

`plugin add` installs the package and automatically adds the `"@renderxor/opencode-llamacpp-v2@latest"` entry to `plugins` in the global configuration (`%USERPROFILE%\.config\opencode\opencode.jsonc` on Windows, `~/.config/opencode/opencode.jsonc` on Linux). You do not need to add anything by hand to `opencode.jsonc` in this case.

### Option B: manual entry in `opencode.jsonc`

If you do not want to use the CLI, **do not run `plugin add`**: add the entry directly to `plugins` in your `opencode.jsonc` (global or project-local). OpenCode installs the package at startup if it is missing:

```jsonc
{
  "plugins": ["@renderxor/opencode-llamacpp-v2@latest"]
}
```

### Options

In either case, if you want options other than the defaults, replace the string above with the object below. With option A, edit the entry that `plugin add` created like this. Full example with every available option:

```jsonc
{
  "plugins": [
    {
      "package": "@renderxor/opencode-llamacpp-v2@latest",
      "options": {
        "maxOutputTokens": 32000,
        "fallbackContext": 131072,
        "refreshIntervalSeconds": 0,
        "strataEnabled": true,
        "compaction": { "reasoning": true },
        "language": "auto",
        "reasoning": {
          "enabled": true,
          "cache": true,
          "levels": [],
          "models": {},
          "budgets": {}
        },
        "sampling": {}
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
| `strataEnabled` | `true` | Enables Strata support; it can be changed under **Advanced settings**. |
| `compaction.reasoning` | `true` | Keeps OpenCode's default compaction behavior. Set to `false` to disable reasoning where the model supports it, or use its lowest verified effort. |
| `language` | `"auto"` | Use the TUI client's locale, or select `"en"` or `"es"` for the project. Falls back to English. |
| `reasoning` | see the fields below | Reasoning options group. |
| `reasoning.enabled` | `true` | Publishes reasoning variants. `false` disables them, but the plugin still reads `/props` for tools and context. |
| `reasoning.cache` | `true` | Stores levels and capabilities, including tool support, in the plugin's persistent storage. |
| `reasoning.levels` | `[]` | Fallback levels for models without known capabilities. |
| `reasoning.models` | `{}` | Fallback levels per model ID; they take priority over `levels`. |
| `reasoning.budgets` | `{}` | Token budget per level. It is sent as `reasoning_budget_tokens`. |
| `sampling` | `{}` | Per-model sampling profiles by mode (`thinking`/`noThinking`), edited under `/llamacpp-options` → **Sampling per model**. Fields without a value inherit the server value. |

Open `/connect` → `llama.cpp`. If the plugin does not appear yet, reload (`/reload`) or restart OpenCode.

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

4. Enter the server's API key; if it does not require one, use a placeholder connection key.
5. Confirm the connection.

The models will appear in the OpenCode model selector. To force an update after changing presets:

```text
/llamacpp-refresh
```

## Usage

- The model selector shows models from the llama.cpp router or Strata detected at that URL. The provider ID remains `llama.cpp`.
- Each model keeps the configured context or the effective context of the instance.
- `/llamacpp-refresh` detects the server again: llama.cpp reloads sources using `/models?reload=1`; Strata queries `/v1/models` without loading or unloading models.
- `/llamacpp-options` opens a menu with every option, applies changes immediately and saves them per project.
- In OpenCode Desktop, `/llamacpp-options` (command palette or `/` menu) opens **Settings › llama.cpp options**, with the same sections: switches and selects for the simple options, per-model sampling with Hugging Face autocomplete, per-model levels and reasoning token limits. Every control applies its change immediately and saves per-project overrides, just like in the TUI. If you install the plugin from source, run `npm run build:gui` first to generate the desktop bundle (`dist/gui-experimental.cjs`).
- Inside `/llamacpp-options`, **Sampling per model** tunes and autocompletes each sampling profile.
- If the server stops responding temporarily, the last valid inventory for the same connection is kept.
- If the router returns a valid empty catalog or all its models are skipped, the previous models are removed from the selector.
- When the account or connection changes, the previous inventory is no longer shown.
- After replacing one server with the other on the same port, run `/llamacpp-refresh`. If a session had selected a model that no longer exists, select another model manually.
- Strata models have a `(strata)` suffix in the selector. To hide them, go to `/llamacpp-options` → **Advanced settings** → **Strata compatibility**. The setting is on by default and is saved per project.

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
- Strata does not use `/models/sse`, so load progress is not displayed.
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

When a template supports a thinking toggle but does not publish effort levels, the plugin provides default budgets (`low=512`, `medium=2048`, `high=8192`). You can override them:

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

Use `/llamacpp-options` → **Advanced settings** → **Reasoning token limits** to set a limit across models with the same variant. The menu distinguishes variant limits, inherited server limits, and cases where a limit does not apply. A synthetic `none` that turns thinking off has no budget; a native minimum effort named `none` can still accept one.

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

Edit these levels under **Advanced settings** → **Fallback levels**. Per-model fallback levels override global fallback levels; detected variants take precedence over both.

## Options

The table in "Installing from npm" summarizes every option and its default. All options are optional: when omitted, those values apply.

`/llamacpp-options` opens a TUI menu with **Reasoning during compaction**, **Sampling per model**, and **Language**. **Advanced settings** contains variant, reasoning limit, and catalog controls. **Show reasoning variants** controls the selector and does not change whether a model reasons.

If the server plugin is still loading (for example, right after installing or updating it), the menu retries for a few seconds before failing.

Precedence: global configuration → project `opencode.json` → options saved by the command. **Reset project settings…** asks before clearing the plugin's saved changes for the project, including sampling profiles.

The menu shows all options with their effective value and origin: the project config, a saved override, or the defaults. Numbers are validated before sending: `refreshIntervalSeconds` accepts `0` or `30` to `86400`. Levels are edited with toggles plus a field to add new levels. In `reasoning.models` you pick a model and then its levels; clearing them restores that model's `opencode.json` value. In `reasoning.budgets` you pick a level and enter the tokens; leaving it empty removes the budget.

In submenus, `Esc` cancels the current dialog and goes back one level; from the main menu it closes the menu.

While a change is applied, the TUI shows a notice. If saving fails, it reports an error. If saving succeeds but refreshing the router fails, the TUI reports that the catalog update is pending. The next successful refresh applies the saved values; you can trigger it with `/llamacpp-refresh`. Overrides are per project: opening the same project from another directory or worktree keeps the same values.

“Options applied” confirms that the saved value is in effect and, for settings that affect the catalog, that the catalog has been refreshed. Settings that do not depend on the catalog (compaction and language) take effect immediately, without a refresh. An open session may need to reselect the model or variant after disabling reasoning levels.

Use **Sampling per model** to edit temperature, `top_p`, `top_k`, `min_p`, and penalties. The **Main profile** applies by default and with every variant except `none`. **Without reasoning** is shown when the model exposes `none` and applies only with that variant. You can edit or autocomplete the main profile before loading the model. Values are saved per field; clear a field to return to the server value.

**Autocomplete from Hugging Face** finds the card by model identifier and GGUF filename, follows `base_model` to the foundation card, and shows sources, suggested values for the available profiles, and which fields are already configured. You can add only new fields or replace the fields covered by the recommendations. When data is missing, the active model can extract it from the card. Only documented values are accepted.

`reasoning: false` is equivalent to `reasoning.enabled: false`: it disables variant publishing, but the plugin still reads `/props` for tools and context.

`fallbackContext` is only used when the server declares no `context_length`. If any model still has less real context, reduce it or declare `--ctx-size` in its preset.

### Reasoning during compaction

Open `/llamacpp-options` → **Reasoning during compaction** to change the setting for future summary requests without restarting OpenCode or reloading a model. The JSON setting belongs under the plugin's `options`. OpenCode's own top-level `compaction` settings still control when summaries run.

Disabled mode applies to manual, automatic, and background compaction requests sent to llama.cpp. The plugin uses each model's discovered template controls: a supported no-thinking setting, a zero budget for a recognized thinking block, or the lowest verified effort. Unknown capabilities and models without reasoning are left alone. If a model has never been loaded, discovery does not load it just to inspect its template.

OpenCode keeps control of model selection. By default compaction uses the session's current model. An explicit `agents.compaction.model` override still takes precedence; requests to other providers are unaffected. Normal prompts and the selected reasoning variant are unchanged.

### Language

**Language** in `/llamacpp-options` accepts **Automatic**, **English** and **Spanish**. In automatic mode, the TUI uses its own client locale, including common regional variants such as `es-MX` and `en-GB`. Unsupported locales and missing translations fall back to English.

The current OpenCode TUI plugin API does not expose a separate OpenCode language preference. Server-only strings, such as the `/connect` form supplied by the plugin and the server command description, use the project's explicit setting or English in automatic mode. A remote server's OS locale does not determine the TUI's language.

## Model discovery

For each llama.cpp router `GET /models` entry, the plugin applies these rules:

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

For Strata, the plugin reads context, output limit and modalities from `/v1/models` and, when available, capabilities and sampling from `/props`. Strata capabilities are not reused from the cache. The `none/low/medium/high` levels are offered for Qwen4 when the thinking control is detected.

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

The plugin queries this endpoint on connect and rejects a server that is not in router mode. It also requires per-model `status` in the catalog: it rejects a catalog where no entry includes it. A single-model `llama-server` has no `role`, `/models` does not describe states, and the plugin rejects it with an explicit error.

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
- English and Spanish locale and menu behavior, including the saved language override;
- outgoing compaction JSON for different model capabilities, including unchanged ordinary requests;
- registration contract with a simulated OpenCode host.

### Compaction E2E test with OpenCode

With the project's dependencies installed and an OpenCode V2 executable available, run `node scripts/e2e-opencode-compaction.mjs`. Set `OPENCODE_EXE` to the executable's path if `opencode` is not directly executable on your system. The test starts isolated OpenCode servers and a loopback HTTP fixture, then checks the actual manual, automatic and background summary requests. It does not need any GGUF files.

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
│   ├── i18n.js       # Server and TUI locales (es/en), localized errors
│   ├── options.js    # Defaults, overrides and editable shape
│   ├── options-menu.js # /llamacpp-options dialogs
│   ├── progress.js   # Load and download progress parsing and formatting
│   ├── reasoning.js  # Capabilities, variants, fingerprints and reasoning cache
│   ├── router.js     # Model discovery and normalization
│   ├── sampling.js   # Sampling fields, validation and per-model profiles
│   ├── sampling-recommendations.js # Recommendations from Hugging Face cards
│   └── sse.js        # Router Server-Sent Events parser
├── rpc.js            # RPC contract for TUI notices, progress and options
├── tui.js            # TUI part: toasts, progress bar, command and subscriptions
├── test/             # Unit and contract tests
├── scripts/
│   ├── e2e-opencode-compaction.mjs # Compaction E2E against a real OpenCode
│   └── e2e-router.mjs # Manual test against a real llama.cpp router
├── package.json
├── LICENSE
└── README.md
```

The npm package only publishes `index.js`, `rpc.js`, `tui.js`, `lib/`, `README.md`, `LICENSE` and `package.json`. The `test/` and `scripts/` directories are development-only and are not included.

## Compatibility and limitations

- Compatible with OpenCode V2 and the `2.3.2` plugin API.
- Compatible with Strata and the llama.cpp router; load progress is only available for the router.
- It uses llama.cpp's `chat_template_caps` and checks the reported Jinja template for known request controls.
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
- Strata, server reference: https://github.com/Niko1221/Strata/blob/main/docs/DETAILS.md
