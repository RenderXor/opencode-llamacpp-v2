# opencode-llamacpp-v2

Plugin llama.cpp router para OpenCode V2 (prototipo 0.1.0). Paquete npm: `@renderxor/opencode-llamacpp-v2`.

**Estado:** prototipo para OpenCode **V2** (API 2.3.2). La lógica del inventario ha pasado pruebas automáticas y la interacción con la API de plugins se ha probado con un *host simulado*. **No se ha probado aún con una instancia real de OpenCode ni con tu llama.cpp**. 

## Funcionalidad

- Añade la integración **llama.cpp** a `/connect`.
- Solicita una **URL** y después una **API key**. OpenCode guarda los datos en su sistema de credenciales; el plugin no escribe claves en archivos propios.
- Recupera los datos de la conexión activa mediante `ctx.integration.connection.active` y `resolve`.
- Consulta `GET /models` (ruta relativa a `/v1`, compatible con prefijos de proxy).
- Descubre los modelos sin cargarlos y obtiene `limit.context` de un `--ctx-size` explícito en `status.args`; si falta, lo lee de `status.preset`. `--fit` solo ajusta argumentos no fijados, así que no invalida un contexto explícito.
- Si no hay contexto explícito ni efectivo, aplica `fallbackContext` (131.072 por defecto) para mantener el modelo disponible.
- Omite los modelos en descarga, incompletos o con la última carga fallida.
- No usa `created` de `/models`: en el router ese campo es la hora de la petición, no la fecha de release del modelo.
- Da prioridad a `memory.effective.n_ctx` o `meta.n_ctx` para una instancia **cargada**, cuando se proporcionan.
- Traslada `architecture.input_modalities`, `architecture.output_modalities`, nombre y contexto al catálogo V2.
- Anuncia `capabilities.tools: true` para todos los modelos, porque llama.cpp soporta tool calling mediante `--jinja`; no se realiza una prueba real de ejecución.
- Publica `limit.output`, configurable (32.000 por defecto), sin superar el contexto ni `--n-predict` positivo si aparece.
- Actualiza al arrancar, al conectarse/cambiar de cuenta y mediante el comando `/llamacpp-refresh`. El intervalo periódico es optativo.
- `/llamacpp-refresh` muestra un aviso emergente en la TUI con el resultado: modelos actualizados, modelos omitidos o error.
- Mantiene el último inventario válido en un fallo temporal del servidor, para la misma conexión, y no muestra el inventario de una conexión anterior tras cambiar de cuenta.

No analiza plantillas Jinja ni crea variantes de razonamiento. No verifica ejecución real de tool calling. Si no hay `--ctx-size` explícito ni datos de una instancia cargada, aplica el fallback configurable en lugar de calcularlo. No divide el contexto por `--parallel`. No es un plugin para llama-swap.

## Instalación desde npm

El paquete se publica como `opencode-llamacpp-v2`.

1. Instala el plugin:

   ```powershell
   opencode plugin add "@renderxor/opencode-llamacpp-v2@latest"
   ```

2. Edita la entrada creada en `opencode.jsonc` para añadir las opciones:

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

   **Quita** el proveedor `providers["llama.cpp"]` de la configuración, porque ahora lo crea el plugin. **Desactiva el descubrimiento de llama.cpp en `opencode-models-discovery`**; si solo lo usabas para llama.cpp, puedes quitar ese plugin. No elimines otros proveedores ajenos al router.

3. Reinicia OpenCode y abre `/connect` → `llama.cpp`.

4. Introduce la dirección **`http://192.168.2.49:8080/v1`** y después la API key en el cuadro nativo. La URL puede introducirse con o sin `/v1`.

5. Comprueba en el selector de modelos que aparecen los presets y que OpenCode muestra el contexto correcto. Ejecuta `/llamacpp-refresh` para forzar una nueva consulta tras editar presets.

   Tras ejecutar `/llamacpp-refresh`, la TUI muestra un aviso emergente con el número de modelos actualizados y los omitidos. El resultado también queda en el log del servidor. El aviso requiere la parte TUI del plugin, que OpenCode carga automáticamente; en modo headless o servidor sin TUI no se muestra.

## Instalación manual

1. Copia el contenido del repositorio en:

   `C:\Users\anexu\.config\opencode\extensions\opencode-llamacpp-v2`

   El directorio debe contener `index.js`, `lib/router.js`, `rpc.js`, `tui.js` y `package.json`.

2. Instala la dependencia V2 en un terminal de PowerShell conectado a Internet:

   ```powershell
   cd C:\Users\anexu\.config\opencode\extensions\opencode-llamacpp-v2
   npm install --omit=dev
   ```

   Este prototipo utiliza `@opencode/plugin` **2.3.2**. Si utilizas otra versión de OpenCode V2, debe verificarse su compatibilidad antes de darla por supuesta.

3. Haz copia de seguridad de tu `opencode.jsonc` y ajusta su array `plugins`:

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

   **Quita** el proveedor `providers["llama.cpp"]` de la configuración, porque ahora lo crea el plugin. **Desactiva el descubrimiento de llama.cpp en `opencode-models-discovery`**; si solo lo usabas para llama.cpp, puedes quitar ese plugin. No elimines otros proveedores ajenos al router.

4. Reinicia OpenCode y abre `/connect` → `llama.cpp`.

5. Introduce la dirección **`http://192.168.2.49:8080/v1`** y después la API key en el cuadro nativo. La URL puede introducirse con o sin `/v1`.

6. Comprueba en el selector de modelos que aparecen los presets y que OpenCode muestra el contexto correcto. Ejecuta `/llamacpp-refresh` para forzar una nueva consulta tras editar presets.

   Tras ejecutar `/llamacpp-refresh`, la TUI muestra un aviso emergente con el número de modelos actualizados y los omitidos. El resultado también queda en el log del servidor. El aviso requiere la parte TUI del plugin, que OpenCode carga automáticamente; en modo headless o servidor sin TUI no se muestra.

## Opciones

Añade opciones a la entrada del plugin (en el objeto `options`):

| Campo | Predeterminado | Significado |
| --- | --- | --- |
| `maxOutputTokens` | `32000` | Tope de salida que OpenCode puede solicitar; ajustado también al contexto y a un `--n-predict` positivo. No es una capacidad máxima detectada del GGUF. |
| `fallbackContext` | `131072` | Contexto que se asigna cuando el modelo no declara `--ctx-size` ni ofrece un contexto efectivo. `0` desactiva el fallback y omite esos modelos. Es una suposición configurable: ajústala si algún modelo tiene menos contexto real. |
| `refreshIntervalSeconds` | `0` | `0` desactiva refresco periódico; un valor >=30 activa consultas periódicas. |

Ejemplo:

```jsonc
"options": {
  "maxOutputTokens": 65536,
  "fallbackContext": 131072,
  "refreshIntervalSeconds": 0
}
```

El plugin anuncia `tools: true` para todos los modelos. OpenCode solo anuncia esa capacidad; la ejecución real de una herramienta depende de la plantilla y del modelo concretos.

## Aviso en la TUI

`/llamacpp-refresh` usa un contrato RPC (`rpc.js`) y una parte TUI (`tui.js`). El servidor emite un evento `toast` con el resultado del refresco y la TUI lo convierte en un aviso mediante `ui.toast.show`. Si no hay TUI conectada, el evento no tiene suscriptor y el plugin sigue funcionando; el resultado queda en el log.

El aviso no se muestra en arranques, cambios de credencial ni refrescos periódicos: solo al ejecutar el comando manualmente.

## Diagnóstico

El servidor debe devolver una respuesta con la estructura `{ "data": [...] }` para `GET /models`. En PowerShell:

```powershell
$key = Read-Host "API key de llama.cpp"
$r = Invoke-RestMethod -Uri "http://192.168.2.49:8080/models" -Headers @{ Authorization = "Bearer $key" }
$r.data | Select-Object id, @{N="Ctx";E={$_.status.args -join ' '}} | Select-Object -First 5
```

Un modelo sin un `--ctx-size` válido ni un contexto efectivo de una instancia cargada se publica con el `fallbackContext` configurado. Si `fallbackContext` es `0`, se omite intencionadamente. Los modelos en descarga, incompletos o con la última carga fallida se omiten siempre. Se usa `memory.effective.n_ctx` únicamente cuando el modelo esté cargado y se devuelva ese dato.

En caso de error de autenticación, fallo de conexión o error en el payload, el plugin registra un aviso `[opencode-llamacpp-v2]` en el log. El prototipo no tiene todavía panel de estado propio ni mecanismos de autorización avanzada.

## Pruebas

En la carpeta del plugin:

```powershell
npm test
```

Las pruebas cubren la extracción del contexto con `--fit` activo o ausente, el fallback configurable, modelos no disponibles, variantes de los argumentos, límites de salida, modalidades, tools siempre anunciado, el contrato RPC/TUI del aviso y un **host OpenCode simulado**. No suponen una validación extremo a extremo en OpenCode real.

## Fuentes oficiales consultadas

- OpenCode V2: https://github.com/anomalyco/opencode/blob/dev/services/site/src/docs/content/build/plugins/server.mdx
- OpenCode TUI: https://opencode.ai/docs/build/plugins/cli/
- OpenCode RPC: https://opencode.ai/docs/build/plugins/rpc/
- OpenCode: https://github.com/anomalyco/opencode/blob/dev/packages/plugin/src/promise/integration.ts
- OpenCode: https://github.com/anomalyco/opencode/blob/dev/packages/plugin/src/promise/provider.ts
- OpenCode: https://github.com/anomalyco/opencode/blob/dev/packages/schema/src/model.ts
- llama.cpp: https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md

## Limitaciones y precauciones

- En uso sobre red local, HTTP no cifra el tráfico: la API key viaja en la petición. Utiliza una LAN de confianza o HTTPS/proxy cuando el acceso no sea local y controlado.
- Cualquier cambio de API de OpenCode V2 puede requerir actualizar el plugin.
- Evita dos plugins que modifiquen el mismo proveedor y catálogo de modelos simultáneamente.
- El servidor llama.cpp puede rechazar o fallar al cargar un modelo aunque su preset declare `--ctx-size` fijo.
- El aviso de `/llamacpp-refresh` depende de la parte TUI y de una conexión TUI activa. En modo headless o servidor sin TUI, el resultado solo queda en el log.

## Licencia

MIT © 2026 renderxor. Consulta `LICENSE`.
