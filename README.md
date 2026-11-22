# opencode-llamacpp-v2

Plugin para OpenCode V2 que integra un servidor **llama.cpp en modo router** y publica sus modelos en el catálogo de OpenCode.

| Dato | Valor |
| --- | --- |
| Paquete npm | `@renderxor/opencode-llamacpp-v2` |
| Versión | `0.1.0` |
| Compatibilidad | OpenCode V2, API de plugins `2.3.2` |
| Licencia | MIT |

## Estado

Prototipo funcional. La lógica de descubrimiento, normalización y mapeo de modelos está cubierta por pruebas automáticas y por un host OpenCode simulado. Falta la validación extremo a extremo en una instalación real de OpenCode.

## Características

- Añade la integración `llama.cpp` a `/connect`.
- Solicita la URL del servidor y la API key. OpenCode conserva las credenciales; el plugin no escribe claves en archivos propios.
- Descubre los modelos mediante `GET /models`, sin cargarlos.
- Obtiene el contexto configurado desde `--ctx-size`, `-c` o `-ctx` en `status.args`; si no aparece, lo lee de `status.preset`.
- Acepta un contexto explícito aunque `--fit` esté activo. `--fit` solo ajusta argumentos no fijados.
- Usa `memory.effective.n_ctx` o `meta.n_ctx` para una instancia cargada cuando están disponibles.
- Aplica `fallbackContext` cuando no hay contexto explícito ni efectivo.
- Ignora `created` de `/models`: en el router ese campo representa la hora de la petición, no la fecha de publicación del modelo.
- Traslada las modalidades de entrada y salida, el nombre y el contexto al catálogo V2.
- Anuncia `capabilities.tools: true` para todos los modelos. llama.cpp soporta tool calling mediante `--jinja`; el plugin no ejecuta una prueba real de herramientas.
- Publica `limit.output` con un tope configurable, ajustado al contexto y a `--n-predict` cuando es positivo.
- Actualiza el catálogo al arrancar, al conectar o cambiar de cuenta y mediante `/llamacpp-refresh`.
- Mantiene el último inventario válido de la misma conexión ante un fallo temporal del servidor.
- Evita mezclar el inventario de una conexión anterior después de cambiar de cuenta.

## Requisitos

- OpenCode V2 con la API de plugins `2.3.x`.
- Un servidor llama.cpp en modo router que exponga `GET /models`.
- Acceso de red desde OpenCode al servidor llama.cpp.
- Node.js y npm para la instalación manual del paquete.

## Instalación desde npm

1. Instala el plugin:

   ```powershell
   opencode plugin add "@renderxor/opencode-llamacpp-v2@latest"
   ```

2. Añade las opciones en la entrada creada dentro de `opencode.jsonc`:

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

3. Elimina el proveedor estático `providers["llama.cpp"]` de la configuración: ahora lo crea el plugin.

4. Desactiva el descubrimiento de llama.cpp en `opencode-models-discovery`. Si ese plugin solo se utilizaba para llama.cpp, puede retirarse.

5. Reinicia OpenCode y abre `/connect` → `llama.cpp`.

## Instalación manual

1. Copia el contenido del repositorio en:

   ```text
   %USERPROFILE%\.config\opencode\extensions\opencode-llamacpp-v2
   ```

   El directorio debe contener `index.js`, `lib/router.js`, `rpc.js`, `tui.js` y `package.json`.

2. Instala la dependencia de OpenCode V2:

   ```powershell
   cd "$env:USERPROFILE\.config\opencode\extensions\opencode-llamacpp-v2"
   npm install --omit=dev
   ```

   El plugin utiliza `@opencode/plugin` **2.3.2**. Con otra versión de OpenCode V2 debe verificarse la compatibilidad.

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

4. Elimina el proveedor estático `providers["llama.cpp"]` y desactiva el descubrimiento de llama.cpp en `opencode-models-discovery`.

5. Reinicia OpenCode y abre `/connect` → `llama.cpp`.

## Conexión

En `/connect` → `llama.cpp`, introduce la URL del servidor y la API key configurada en llama.cpp.

La URL puede incluir o omitir el sufijo `/v1`:

```text
http://127.0.0.1:8080/v1
http://127.0.0.1:8080
```

Sustituye `127.0.0.1:8080` por la dirección y el puerto reales del servidor. El plugin conserva prefijos de proxy al construir la ruta `/models`.

## Descubrimiento de modelos

El plugin consulta `GET /models` relativo a `/v1`. Para cada modelo:

- Contexto explícito: `--ctx-size`, `-c` o `-ctx` en `status.args`, o `ctx-size` en `status.preset`.
- Contexto efectivo: `memory.effective.n_ctx` o `meta.n_ctx` si la instancia está cargada.
- Fallback: `fallbackContext` cuando no hay contexto explícito ni efectivo.
- Modalidades: `architecture.input_modalities` y `architecture.output_modalities`.
- Salida: solo se publican modelos con salida de texto.
- Estado: se omiten los modelos en descarga, incompletos o con la última carga fallida.
- Herramientas: todos los modelos publicados anuncian `capabilities.tools: true`.

El contexto publicado es el configurado o el efectivo de la instancia. No se divide por `--parallel`; si el servidor usa varios slots sin KV unificado, el límite por petición puede ser inferior.

## Opciones

Las opciones se añaden al objeto del plugin dentro de `plugins`:

| Campo | Predeterminado | Descripción |
| --- | --- | --- |
| `maxOutputTokens` | `32000` | Tope de salida solicitado por OpenCode. Se ajusta al contexto y a un `--n-predict` positivo. No es una capacidad máxima detectada del GGUF. |
| `fallbackContext` | `131072` | Contexto aplicado cuando el modelo no declara `--ctx-size` ni ofrece un contexto efectivo. `0` desactiva el fallback y omite esos modelos. |
| `refreshIntervalSeconds` | `0` | `0` desactiva el refresco periódico. Un valor mayor o igual que `30` activa consultas periódicas. |

Ejemplo:

```jsonc
"options": {
  "maxOutputTokens": 65536,
  "fallbackContext": 131072,
  "refreshIntervalSeconds": 0
}
```

`fallbackContext` es una suposición configurable. Si algún modelo tiene menos contexto real, conviene reducirlo o declarar `--ctx-size` en su preset.

## Aviso en la TUI

`/llamacpp-refresh` utiliza un contrato RPC (`rpc.js`) y una parte TUI (`tui.js`). El servidor emite un evento `toast` con el resultado del refresco y la TUI lo convierte en un aviso mediante `ui.toast.show`.

El aviso solo se muestra al ejecutar el comando manualmente. No aparece en arranques, cambios de credencial ni refrescos periódicos. En modo headless o sin TUI, el resultado queda únicamente en el log.

## Diagnóstico

El servidor debe devolver un objeto JSON con la estructura `{ "data": [...] }` en `GET /models`.

Comprobación desde PowerShell:

```powershell
$url = "http://127.0.0.1:8080"
$key = Read-Host "API key de llama.cpp"
$headers = if ($key) { @{ Authorization = "Bearer $key" } } else { @{} }
$r = Invoke-RestMethod -Uri "$url/models" -Headers $headers
$r.data | Select-Object id, @{N="Ctx";E={$_.status.args -join ' '}} | Select-Object -First 5
```

Los modelos sin `--ctx-size` válido ni contexto efectivo se publican con `fallbackContext`. Si `fallbackContext` es `0`, se omiten. Los modelos en descarga, incompletos o con la última carga fallida se omiten siempre.

Ante un error de autenticación, conexión o payload, el plugin registra un aviso `[opencode-llamacpp-v2]` en el log del servidor.

## Pruebas

Desde el directorio del plugin:

```powershell
npm test
```

Las pruebas cubren:

- extracción de contexto con `--fit` activo o ausente;
- contexto de fallback configurable;
- modelos no disponibles;
- variantes de argumentos;
- límites de salida;
- modalidades;
- anuncio de herramientas;
- contrato RPC/TUI del aviso;
- contrato de registro con un host OpenCode simulado.

No sustituyen una validación extremo a extremo en OpenCode real.

## Limitaciones

- No analiza plantillas Jinja ni crea variantes de razonamiento.
- No verifica la ejecución real de tool calling.
- No divide el contexto por `--parallel`.
- No es un plugin para llama-swap.
- HTTP sin TLS no cifra el tráfico: la API key viaja en la petición. En redes no confiables debe usarse HTTPS o un proxy.
- Los cambios de API de OpenCode V2 pueden requerir una actualización del plugin.
- Debe evitarse ejecutar dos plugins que modifiquen el mismo proveedor y catálogo de modelos.
- El servidor llama.cpp puede rechazar un modelo aunque su preset declare `--ctx-size` fijo.
- El aviso de `/llamacpp-refresh` requiere la parte TUI y una conexión TUI activa.

## Licencia

MIT. Consulta el archivo `LICENSE`.

## Fuentes

- OpenCode V2, plugins de servidor: https://opencode.ai/docs/build/plugins/server/
- OpenCode V2, plugins TUI: https://opencode.ai/docs/build/plugins/cli/
- OpenCode V2, RPC: https://opencode.ai/docs/build/plugins/rpc/
- Esquemas de OpenCode: https://github.com/anomalyco/opencode/tree/dev/packages/schema/src
- llama.cpp, servidor: https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md
