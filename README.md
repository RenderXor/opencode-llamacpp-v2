# opencode-llamacpp-v2

Plugin para **OpenCode V2** que integra un servidor **llama.cpp en modo router** y publica sus modelos en el catálogo de OpenCode.

| Dato | Valor |
| --- | --- |
| Paquete npm | `@renderxor/opencode-llamacpp-v2` |
| Versión | `1.0.4` |
| Compatibilidad | OpenCode V2, API de plugins `2.3.2` |
| Licencia | MIT |

## Qué es

`opencode-llamacpp-v2` conecta OpenCode con un servidor llama.cpp que ejecuta varios modelos mediante el modo router de `llama-server`. El plugin descubre los modelos disponibles, obtiene su contexto y capacidades, y los publica como un proveedor compatible con la API de OpenAI.

El plugin no arranca ni gestiona llama.cpp. Se limita a leer el catálogo que expone el servidor y a traducirlo al modelo de datos de OpenCode V2.

## Características

- Añade la integración `llama.cpp` a `/connect`.
- Solicita la URL del servidor y la API key.
- Descubre los modelos con `GET /models`, sin cargarlos.
- Obtiene el contexto configurado desde `--ctx-size`, `-c` o `-ctx`, o desde `status.preset`.
- Acepta contexto explícito aunque `--fit` esté activo.
- Usa `memory.effective.n_ctx` o `meta.n_ctx` para instancias cargadas.
- Aplica un contexto de fallback configurable cuando no hay contexto explícito ni efectivo.
- Traslada modalidades de entrada y salida, nombre y contexto al catálogo de OpenCode.
- Anuncia `capabilities.tools: true` para todos los modelos.
- Publica un límite de salida configurable, ajustado al contexto y a `--n-predict`.
- Descubre los niveles de razonamiento de las instancias cargadas o dormidas con `GET /props`.
- Publica esos niveles como `variants` de OpenCode para el selector de thinking effort.
- Cachea los niveles por conexión y modelo en el almacenamiento persistente del plugin.
- Refresca el catálogo al seleccionar un modelo y al recibir el primer token de una respuesta.
- Actualiza el catálogo al arrancar, al conectar o cambiar de cuenta y con `/llamacpp-refresh`.
- Mantiene el último inventario válido de la misma conexión ante fallos temporales.
- Evita mezclar inventarios de conexiones distintas después de cambiar de cuenta.
- Muestra un aviso en la TUI al ejecutar `/llamacpp-refresh`.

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
- el comando `/llamacpp-refresh`;
- un contrato RPC para enviar avisos a la TUI.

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

Después, añade las opciones en la entrada creada dentro de `opencode.jsonc`:

```jsonc
{
  "plugins": [
    {
      "package": "@renderxor/opencode-llamacpp-v2@latest",
      "options": {
        "maxOutputTokens": 32000,
        "fallbackContext": 131072
      }
    }
  ]
}
```

Reinicia OpenCode y abre `/connect` → `llama.cpp`.

## Instalación manual

La instalación manual es útil para desarrollo, pruebas o entornos sin acceso a npm.

El directorio debe contener `index.js`, `rpc.js`, `tui.js`, `lib/options.js`, `lib/router.js` y `package.json`.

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
- `/llamacpp-refresh` vuelve a consultar `/models` y actualiza el catálogo.
- Si el servidor deja de responder temporalmente, se conserva el último inventario válido de la misma conexión.
- Al cambiar de cuenta o conexión, el inventario anterior deja de mostrarse.

## Thinking effort

OpenCode V2 llama **variants** a los niveles de razonamiento de un modelo. Se seleccionan con el diálogo de variantes, con `Ctrl+T` o con `proveedor/modelo#nivel`.

El plugin publica un variant por cada nivel que llama.cpp confirma. Por ejemplo, una plantilla puede ofrecer:

```text
none, minimal, low, medium, high, max
```

Cada variant envía `reasoning_effort` en la petición. Si se configura un presupuesto, añade además `reasoning_budget_tokens`.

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

### Niveles de reserva

Si un modelo aún no se ha cargado nunca y no hay caché, el plugin no inventa niveles. Puedes declararlos manualmente:

```jsonc
"reasoning": {
  "levels": ["low", "medium", "high"],
  "models": {
    "spark-x2.6-4b": ["low", "high"]
  }
}
```

Solo se deben declarar niveles que la plantilla acepte. Un nivel no soportado hace que llama.cpp responda con HTTP 500.

## Opciones

Las opciones se declaran en el objeto del plugin dentro de `opencode.jsonc`. Todas son opcionales: si no se declara ninguna, se aplican los valores por defecto del código.

| Campo | Predeterminado | Descripción |
| --- | --- | --- |
| `maxOutputTokens` | `32000` | Tope de salida solicitado por OpenCode. Se ajusta al contexto y a un `--n-predict` positivo. No es una capacidad máxima detectada del GGUF. |
| `fallbackContext` | `131072` | Contexto aplicado cuando el modelo no declara `--ctx-size` ni ofrece contexto efectivo. `0` desactiva el fallback y omite esos modelos. |
| `refreshIntervalSeconds` | `0` | `0` desactiva el refresco periódico. Un valor mayor o igual que `30` activa consultas periódicas. |
| `reasoning` | ver abajo | Descubrimiento, caché y variants de razonamiento. |

### Opciones de razonamiento

| Campo | Predeterminado | Descripción |
| --- | --- | --- |
| `enabled` | `true` | Activa el descubrimiento y la publicación de variants. `false` lo desactiva por completo. |
| `cache` | `true` | Guarda los niveles en el almacenamiento persistente del plugin para reutilizarlos tras un reinicio. |
| `levels` | `[]` | Niveles de reserva para modelos sin capacidades conocidas. |
| `models` | `{}` | Niveles de reserva por ID de modelo; tienen prioridad sobre `levels`. |
| `budgets` | `{}` | Presupuesto de tokens por nivel. Se envía como `reasoning_budget_tokens`. |

`reasoning: false` es equivalente a `enabled: false`.

Ejemplo completo:

```jsonc
"options": {
  "maxOutputTokens": 65536,
  "fallbackContext": 131072,
  "refreshIntervalSeconds": 0,
  "reasoning": {
    "enabled": true,
    "cache": true,
    "levels": [],
    "models": {
      "spark-x2.6-4b": ["low", "high"]
    },
    "budgets": {
      "low": 1024,
      "high": 16384
    }
  }
}
```

Si una opción no se declara en `opencode.jsonc`, se aplica su valor por defecto desde el código. Si se declara, su valor prevalece sobre el valor por defecto.

Configuración mínima, sin opciones:

```jsonc
{
  "plugins": ["@renderxor/opencode-llamacpp-v2@latest"]
}
```

Ejemplo con todas las opciones:

```jsonc
"options": {
  "maxOutputTokens": 65536,
  "fallbackContext": 131072,
  "refreshIntervalSeconds": 0
}
```

`fallbackContext` es una suposición configurable. Si algún modelo tiene menos contexto real, conviene reducirlo o declarar `--ctx-size` en su preset.

## Descubrimiento de modelos

Para cada entrada de `GET /models`, el plugin aplica estas reglas:

- **Contexto explícito**: `--ctx-size`, `-c` o `-ctx` en `status.args`, o `ctx-size` en `status.preset`.
- **Contexto efectivo**: `memory.effective.n_ctx` o `meta.n_ctx` si la instancia está cargada.
- **Fallback**: `fallbackContext` cuando no existe contexto explícito ni efectivo.
- **Modalidades**: `architecture.input_modalities` y `architecture.output_modalities`.
- **Salida**: solo se publican modelos con salida de texto.
- **Estado**: se omiten modelos en descarga, incompletos o con la última carga fallida.
- **Herramientas**: todos los modelos publicados anuncian `capabilities.tools: true`.
- **Razonamiento**: si la instancia está cargada o dormida, se leen sus niveles de `chat_template_caps`; si no, se usa la caché del plugin.
- **Variants**: cada nivel se publica como un variant con `settings.reasoningEffort`.
- **Presupuesto**: si no hay niveles pero la plantilla usa `enable_thinking`, se publican `none/low/medium/high/max` con presupuestos 512/2048/8192.
- **Presupuestos**: si el nivel tiene presupuesto, el variant añade `body.reasoning_budget_tokens`.
- **Fecha**: se ignora `created`, porque en el router representa la hora de la petición, no la fecha de publicación del modelo.

El contexto publicado es el configurado o el efectivo de la instancia. Cuando `--parallel` es mayor que 1 y el KV no es unificado, el contexto total se divide entre slots. `meta.n_ctx` se interpreta como contexto por slot y no se divide de nuevo.

## Aviso en la TUI

`/llamacpp-refresh` utiliza un contrato RPC (`rpc.js`) y una parte TUI (`tui.js`). El servidor emite un evento `toast` con el resultado del refresco y la TUI lo convierte en un aviso mediante `ui.toast.show`.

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

### Comprobar el catálogo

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
| No aparecen modelos | Comprueba que `/models` devuelva `data` y que los modelos tengan contexto explícito o cargado. |
| Error de autenticación | Revisa la API key y el flag `--api-key` del servidor. |
| Contexto incorrecto | Revisa `--ctx-size`, `--parallel`, `--kv-unified` y `fallbackContext`. |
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
- contexto de fallback configurable;
- resolución de opciones por defecto y overrides;
- modelos no disponibles;
- variantes de argumentos;
- límites de salida;
- modalidades;
- anuncio de herramientas;
- niveles de razonamiento, presupuestos de pensamiento y huellas de plantilla;
- caché persistente para modelos no residentes;
- refresco al recibir el primer token de una respuesta;
- contrato RPC/TUI del aviso;
- contrato de registro con un host OpenCode simulado.

No sustituyen una validación extremo a extremo en una instalación real de OpenCode.

## Estructura del proyecto

```text
.
├── index.js          # Plugin de servidor: integración, proveedor y comando
├── lib/
│   ├── options.js    # Valores por defecto y resolución de opciones
│   ├── reasoning.js  # Capacidades, variants, huellas y caché de razonamiento
│   └── router.js     # Descubrimiento y normalización de modelos
├── rpc.js            # Contrato RPC para avisos de la TUI
├── tui.js            # Parte TUI: suscripción y toasts
├── test/             # Pruebas unitarias y de contrato
├── package.json
├── LICENSE
└── README.md
```

## Compatibilidad y limitaciones

- Compatible con OpenCode V2 y la API de plugins `2.3.2`.
- No analiza plantillas Jinja por su cuenta: delega en `chat_template_caps` de llama.cpp.
- Los niveles de razonamiento dependen de la plantilla. Muchos modelos solo permiten activar o desactivar el pensamiento, no elegir esfuerzo; en esos casos se ofrecen `none/low/medium/high/max` con presupuestos de tokens, igual que la WebUI de llama.cpp.
- El primer mensaje tras seleccionar un modelo usa el esfuerzo por defecto del servidor; los variants aparecen después de que el modelo se cargue.
- Un nivel declarado a mano que la plantilla no acepte produce HTTP 500.
- Si el GGUF o la plantilla cambian en la misma ruta, la caché puede quedar obsoleta hasta la siguiente carga. Usa `/llamacpp-refresh` para revalidarla.
- No verifica la ejecución real de tool calling.
- El contexto por slot depende de que `--parallel` y `--kv-unified` estén presentes en `status.args` o en el preset.
- No es un plugin para llama-swap.
- Los cambios de API de OpenCode V2 pueden requerir una actualización del plugin.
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
