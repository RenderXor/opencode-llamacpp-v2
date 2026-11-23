# Pendientes

Este archivo recoge las mejoras que no forman parte del bloque de prioridad alta ya implementado (herramientas por modelo, contexto desde `context_length` y `/props`, validación de router y `?reload=1`) ni de la barra de progreso de la versión 1.2.0.

## Prioridad media

### 1. Ciclo de vida del modelo

El router sabe cargar, dormir y descargar modelos. El plugin todavía no lo explota.

- [ ] Precargar el modelo al seleccionarlo con `POST /models/load` cuando `models_autoload` sea `false` o cuando interese evitar la espera del primer mensaje.
- [ ] Añadir `/llamacpp-load <modelo>`, `/llamacpp-unload <modelo>` y `/llamacpp-status`.
- [ ] En `/llamacpp-status`, mostrar modelos cargados, dormidos, memoria efectiva, `total_slots`, `max_instances` y qué modelo se desalojaría por LRU.
- [ ] Avisar cuando `max_instances` sea 1 o cuando cargar un modelo vaya a desalojar otro.
- [ ] Respetar `models_autoload=false`: hoy el plugin publica modelos `unloaded` aunque el router no los cargue automáticamente. Decidir si se ocultan, se marcan o se precargan al seleccionarlos.

Endpoints implicados:

```text
POST /models/load      { "model": "<id>" }
POST /models/unload    { "model": "<id>" }
GET  /models/sse
GET  /props            -> models_autoload, max_instances, role
```

### 2. Suscripción a `/models/sse`

Implementado en 1.2.0 para la barra de progreso. El heurístico de `session.step.first-token` se mantiene como respaldo.

- [x] Abrir `GET /models/sse` con la API key y `AbortSignal` para poder cerrar al apagar el plugin.
- [x] Procesar `status_change` (`loading`, `loaded`, `sleeping`, `unloaded`, `downloading`, `incomplete`).
- [x] Al pasar a `loaded`, refrescar `/props?model=<id>&autoload=false` para capturar contexto por slot, modalidades, herramientas y niveles de razonamiento antes del primer token.
- [x] Mostrar progreso de carga o descarga con `progress` y `memory` cuando el usuario haya pedido la acción.
- [x] Reconectar con backoff si el servidor se reinicia.
- [x] Agregar descargas por `done/total` y repartir la carga entre `text_model`, `spec_model` y `mmproj_model`.
- [x] Mostrar el prefill con `GET /slots?model=<id>` cada segundo y ocultarlo 2,5 segundos después de empezar la generación. No cerrar con `session.step.first-token` (se emite al abrir el stream, antes del prefill real).
- [ ] Añadir `memory` al evento de progreso para mostrar VRAM durante la carga.
- [ ] No se usará `--metrics` de momento; el prefill sale de `/slots`.

Nota: `GET /models/sse` también está disponible en modo de un solo modelo, pero el plugin exige modo router.

### 3. Errores de carga visibles

- [ ] Convertir `status.failed` y `exit_code` en un aviso con el nombre del modelo y la causa.
- [ ] Distinguir errores típicos: modelo demasiado grande para VRAM, plantilla que rechaza un nivel de razonamiento (HTTP 500), herramienta no soportada, contexto por encima del entrenado.
- [ ] Mantener el aviso en la TUI y, en headless, dejar el detalle en el log.
- [ ] Valorar marcar la conexión con un estado de error cuando el servidor no sea un router.

### 4. Invalidación de caché por `build_info`

- [ ] Guardar el `build_info` del router (`state.server.build`) junto con la caché.
- [ ] Invalidar las capacidades cacheadas cuando cambie el build, porque el parser de razonamiento y de herramientas puede cambiar entre versiones.
- [ ] Mantener compatibilidad con la caché existente (`CACHE_VERSION = 1`): añadir el campo sin romper entradas antiguas.

### 5. Multimodal: `supports_typed_content`

- [ ] Leer `chat_template_caps.supports_typed_content` en `parseCaps`.
- [ ] Si es `false`, no anunciar `image`/`audio`/`video` aunque `architecture.input_modalities` los incluya, o al menos avisar.
- [ ] Documentar que `--mmproj` es necesario para visión y que `--media-path` solo afecta a rutas `file://`.

### 6. `supports_preserve_reasoning`

- [ ] Leer `chat_template_caps.supports_preserve_reasoning`.
- [ ] Decidir si OpenCode debe reenviar el razonamiento en el historial cuando la plantilla no lo preserve.
- [ ] Revisar el comportamiento de `reasoning_format: deepseek-legacy` (etiquetas en `content` y `reasoning_content` a la vez).

## Detalles menores

- [ ] Usar `aliases` del router para mostrar nombres alternativos en el selector.
- [ ] Usar `tags` para agrupar o filtrar modelos.
- [ ] Exponer `source` y `can_remove` para borrar modelos descargados.
- [ ] Añadir descarga de modelos con `POST /models` y borrado con `DELETE /models` (con confirmación).
- [ ] Gestionar adaptadores LoRA con `GET/POST /lora-adapters`.
- [ ] Estudiar embeddings y rerank (`/v1/embeddings`, `/v1/rerank`); OpenCode hoy no los consume, así que es fuera de alcance.
- [ ] Estudiar `reasoning_control` (`/v1/chat/completions/control`) para cortar un razonamiento en vuelo; OpenCode no tiene UI para ello.
- [ ] Añadir `time.released` y `cost` a los modelos si OpenCode los muestra como desconocidos.
- [ ] Añadir diagnóstico de `endpoint_slots` y `endpoint_metrics` en `/llamacpp-status`.
- [x] Validación contra un router real con `scripts/e2e-router.mjs`: descubrimiento, `?reload=1` y tool call real.
- [ ] Validación E2E con una instalación real de OpenCode V2: `/connect`, selección de modelo, sesión y tool calling desde el agente.
- [x] Tests de `assertRouterRole` y del catálogo sin `status` por modelo.

## Referencias

- Router de llama.cpp: `GET /models`, `GET /models/sse`, `POST /models/load`, `POST /models/unload`, `POST /models`, `DELETE /models`.
- `GET /props` sin `model`: `role`, `models_autoload`, `max_instances`, `build_info`.
- `GET /props?model=<id>&autoload=false`: `default_generation_settings.n_ctx`, `total_slots`, `modalities`, `chat_template_caps`, `build_info`, `is_sleeping`.
- `GET /models`: `context_length`, `memory`, `aliases`, `tags`, `source`, `can_remove`, `sidecars`.
