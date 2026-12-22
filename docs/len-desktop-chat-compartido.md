# Len Desktop con el chat de OpenLen

Revisión estática del 21 de diciembre de 2026. Base local ca879665b con cambios de trabajo. Propuesta para un primer prototipo, sin ejecutar agentes ni validar facturación.

## Decisión

Mantener una sola experiencia de conversación en React. Elegir el agente al crear el hilo. Len conserva su ejecución en servidor. En Desktop, Rust administra la conexión entre el mismo chat y un agente local. Empezar con Claude mediante ACP y un proyecto existente de OpenLen. El primer resultado verificable es editar un título, ver el borrador actualizado y retomar el hilo tras cerrar la aplicación.

## Qué hacen los otros clientes

### Happy

- [loop.ts](https://github.com/slopus/happy/blob/f36b10b/packages/happy-cli/src/claude/loop.ts#L78) alterna modos. El modo remoto permite controlar la sesión desde una interfaz distinta de la terminal. El proceso que ejecuta Claude sigue viviendo en el equipo anfitrión.
- [claudeRemote.ts](https://github.com/slopus/happy/blob/f36b10b/packages/happy-cli/src/claude/claudeRemote.ts#L131) prepara la reanudación y el modo de permisos. [sdk/query.ts](https://github.com/slopus/happy/blob/f36b10b/packages/happy-cli/src/claude/sdk/query.ts#L30) adapta las opciones a la función query del SDK oficial. Pasa directorio, modelo, servidores MCP, cancelación y callback canUseTool. Admite una secuencia asíncrona de mensajes.
- [claudeRemoteLauncher.ts](https://github.com/slopus/happy/blob/f36b10b/packages/happy-cli/src/claude/claudeRemoteLauncher.ts#L105) limpia permisos pendientes del proceso anterior, asocia decisiones a las herramientas y convierte los mensajes antes de enviarlos al cliente de sesión. [providerAuth.ts](https://github.com/slopus/happy/blob/f36b10b/packages/happy-cli/src/claude/utils/providerAuth.ts) diferencia la cuenta Happy del acceso a Claude y evita reintentar un mensaje automáticamente tras un fallo de autenticación.

Aplicaría la separación de identidades y la gestión de permisos pendientes. El control remoto desde móvil, el daemon y la sincronización entre dispositivos pueden esperar. Si más adelante se necesita una función exclusiva del SDK, un proceso auxiliar TypeScript sería una alternativa a ACP para Claude. Evitar mantener los dos caminos simultáneamente.

### Zed y el adaptador independiente de Claude

- [connection.rs](https://github.com/zed-industries/zed/blob/424843e/crates/acp_thread/src/connection.rs#L295) define operaciones de conversación. [v1.rs](https://github.com/zed-industries/zed/blob/424843e/crates/agent_servers/src/acp/v1.rs#L1421) implementa crear, cargar, enviar y cancelar. Sus pruebas cubren actualizaciones inmediatas y cierres durante la creación. Registrar el receptor antes de iniciar la sesión evita perder el primer evento.
- [session_updates.rs](https://github.com/zed-industries/zed/blob/424843e/crates/agent_servers/src/acp/session_updates.rs#L213) normaliza mensajes completos, fragmentos, actividad de herramientas y planes. [acp_thread.rs](https://github.com/zed-industries/zed/blob/424843e/crates/acp_thread/src/acp_thread.rs#L7055) mantiene el estado del hilo y gestiona permisos. [conversation_view.rs](https://github.com/zed-industries/zed/blob/424843e/crates/agent_ui/src/conversation_view.rs) contiene la presentación. La referencia a una versión concreta del adaptador en acp.rs:1655 pertenece a una prueba.
- [claude-agent-acp v1](https://github.com/agentclientprotocol/claude-agent-acp/blob/53364f5/src/v1/acp-agent.ts#L11226) activa mensajes parciales y selecciona el ejecutable de Claude Code. [sdk-to-acp.ts](https://github.com/agentclientprotocol/claude-agent-acp/blob/53364f5/src/sdk-to-acp.ts#L301) traduce las respuestas. Las solicitudes de [permiso](https://github.com/agentclientprotocol/claude-agent-acp/blob/53364f5/src/v1/acp-agent.ts#L9669) requieren una respuesta del cliente. El adaptador ya resuelve esta traducción. Len solo necesita implementar el lado cliente de ACP para las capacidades que anuncie.

## Dónde intervenir en OpenLen

Rutas relativas a components/workspace-v2 salvo indicación. Las líneas son orientativas.

| Pieza actual | Cambio propuesto |
| --- | --- |
| chat/use-chat-version.ts, chat/new-chat-panel.tsx:317 y panels/chat-panel.tsx:335 | El panel nuevo ya es el predeterminado. Los dos llaman al mismo hook. Mantener el anterior como está. Desktop monta el nuevo. |
| chat/chat-composer.tsx y chat/new-chat-panel.tsx:876 | Añadir selector por capacidades en el compositor actual. Web ofrece Len. Desktop añade los agentes detectados. |
| chat/use-agent-chat.ts:1627–1748 | Extraer el POST, el lector SSE y la decodificación a un transporte web. Caracterizar primero el comportamiento con eventos grabados sintéticos. Mantener la ruta antigua de ai-design intacta. |
| chat/use-agent-chat.ts:1749–2228 | Separar la aplicación de eventos del lector. Conservar el orden, las referencias del turno y el cierre tras error seguido de done. El contrato de red incluye más datos que AgentStreamEvent de lib/agent/loop.ts, por ejemplo conversationId y centicredits. |
| chat/use-agent-chat.ts:588, 993, 2750, 2831 | Delegar detener, recuperar, dirigir y responder según el origen del turno. Desactivar operaciones que el agente no anuncie. |
| chat/use-chat-sessions.ts y chat/use-agent-chat.ts:886, 3029 | Mantener historial web y restoreTurn para Len. Añadir almacenamiento local de hilos externos y proyectarlos al formato visual existente. |
| lib/mcp/tools/index.ts, edit.ts y publish.ts | Reutilizar lectura, escritura y publicación. Respetar versiones y autorizaciones del proyecto. |

## Interfaz mínima propuesta

```ts
type RunKey = { threadId: string; runId: string }
type Run = {
  events: AsyncIterable<ChatEvent>
  cancel(): Promise<void>
  decide(requestId: string, optionId: string): Promise<void>
}
interface ChatRuntime {
  capabilities: ReadonlySet<string>
  start(key: RunKey, input: ChatInput): Run
}
```

ChatEvent y ChatInput son tipos por extraer. El identificador local existe antes de recibir un turnoId o sessionId, así que Detener funciona incluso durante el arranque. Capturar el runtime en cada Run. Un cambio de selector nunca debe redirigir una respuesta pendiente. Mantener los eventos exclusivos de Len como variantes propias. El adaptador web conserva los campos originales del SSE.

### Recorrido de un turno local

1. El chat genera threadId y runId. Rust abre el adaptador de versión fijada por stdio, negocia capacidades ACP y crea o carga una sesión. Asociar cuenta OpenLen, proyecto, agente, identidad externa y sesión. Si cambia la cuenta, invalidar la asociación activa. Nunca reutilizar sesiones entre usuarios.
2. Configurar OpenLen MCP mediante su URL y flujo OAuth actuales, verificando que el adaptador admite el transporte y la autorización. La identidad MCP es independiente de la suscripción de Claude. Para un proyecto cloud, usar un directorio de trabajo aislado y evitar exponer el repositorio local por defecto. Mostrar el proyecto elegido y verificar el alcance real del permiso MCP antes de habilitar escrituras.
3. Enviar la petición al agente local. El canal de Tauri transporta eventos tipados. Mantener el orden por sesión, descartar eventos de ejecuciones cerradas y agrupar texto para evitar un render por fragmento. Conservar la misma lista de mensajes y el mismo Markdown.
4. Tras una escritura MCP confirmada, invalidar y recargar el borrador afectado. En edit_file pasar expected_version de read_file. Si existe un conflicto, volver a leer antes de editar. Un cambio local de archivo no implica un cambio en OpenLen. Evitar reemplazar cambios pendientes del editor. Si se corta la sesión tras escribir, reconciliar con el proyecto al volver.
5. Persistir la asociación y la transcripción visual localmente. Al reanudar, reconciliar la reproducción del agente con lo ya mostrado. Si no hay identificadores estables, reconstruir el historial desde una sola fuente. Si el agente no soporta carga, mostrar el historial y ofrecer un hilo nuevo. Cambiar de agente crea otra sesión con un resumen que el usuario revisa.

| Señal de ACP | Efecto en el chat |
| --- | --- |
| agent_message_chunk | Añadir texto al turno. No volver a añadir el mensaje completo al finalizar. |
| tool_call y tool_call_update | Crear o actualizar una tarjeta por sesión y toolCallId. Usar una variante genérica si no hay equivalencia en las tarjetas de Len. |
| request_permission | Presentar las opciones reales y devolver la elegida a la solicitud ACP pendiente. Al cerrar, cancelar las decisiones pendientes. |
| Respuesta final a prompt | Finalizar una vez, distinguiendo éxito, límite y cancelación. No crear créditos, versiones ni turnos del servidor. |
| Error o fin de proceso inesperado | Marcar interrumpido, conservar lo visible y ofrecer reconexión sin repetir escrituras. |

Hay tres decisiones distintas. ACP autoriza una operación del agente local. El evento mcp_approval de Len corresponde a conectores invocados por el agente web. La herramienta publish de OpenLen puede devolver approval_required, approval_url y approval_id. En ese caso abrir el consentimiento oficial y repetir la misma operación con el ID tras la aprobación. Aceptar una tarjeta ACP no concede el permiso de publicación.

## Entrega y verificación

1. Extraer el transporte web detrás del hook actual con pruebas de paridad de texto, tarjetas, interrupción, error seguido de done, publicación e historial. Ejecutar las pruebas use-agent-chat.* existentes. Verificar que la web no importa Tauri.
2. Montar el panel compartido en una ventana local con transporte simulado. Aislar las dependencias de Next, navegación, sesión y URLs relativas. Usar un cliente explícito para los servicios remotos. Mantener el puente nativo fuera de las vistas previas de proyectos y del contenido remoto. Comprobar que el chat local no llama a /api/agent, cancelar, responder ni al guardado automático del chat web.
3. Probar Claude ACP con una cuenta real en un proyecto de prueba. Comprobar autenticación oficial, origen de facturación, primer fragmento, permiso rechazado, cancelación antes del primer evento, reinicio y dos hilos simultáneos. No cambiar automáticamente a una API de pago. Si el origen de facturación es desconocido, indicarlo.
4. Verificar lectura y edición mediante MCP, conflicto de versiones y aprobación de publicación sin publicar en producción. Confirmar que el borrador mostrado coincide con el servidor. Añadir el segundo agente solo cuando estas pruebas pasen con el mismo panel.

La revisión no certifica el uso comercial con suscripciones. Consultar [facturación](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan) y [condiciones de integración](https://code.claude.com/docs/en/legal-and-compliance) antes de distribuir. El hecho de que el SDK consuma cuota en una sesión concreta no garantiza permiso comercial ni disponibilidad futura.
