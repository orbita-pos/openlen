# Len Desktop · referencia del 21 de diciembre de 2026

## Condiciones de Anthropic para repartir la aplicación

Leídas el 21 de diciembre de 2026. Es una lectura técnica, no un dictamen legal. Fuentes: [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance), [Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) y [Linked billing](https://platform.claude.com/docs/en/manage-claude/oauth-apps/linked-billing).

| Punto | Qué dicen | Len Desktop hoy |
| --- | --- | --- |
| Suscripción de la persona | Un tercero no puede ofrecer el inicio de sesión de Claude.ai ni enviar peticiones con planes Free, Pro, Max o Ultra de sus usuarios. Con el Agent SDK, clave de API salvo aprobación previa | **Zona gris.** Usa el SDK y ofrece abrir el inicio de sesión de Claude Code |
| Excepción | No impiden que alguien inicie sesión con su plan en el Claude Code original, sin modificar | Dudoso. Se usa el Claude Code de la persona, pero a través del SDK |
| Formas de acceso | Un producto que ejecuta Claude Code no puede quitar ni restringir ninguna, tampoco la clave de API | Cumple desde la octava iteración: acepta todas y ofrece el plan o la API |
| Repartir el SDK | Sus condiciones comerciales cubren usarlo en productos para clientes. No hay un permiso expreso para incluir su código en un instalador | Va dentro de `agent.mjs`. Hay que preguntarlo |
| Credenciales | No se pueden recoger, guardar ni intermediar | Cumple. El acceso lo hace Claude Code y nada pasa por la aplicación |
| Nombre | «Claude» o «Claude Agent», no «Claude Code» como nombre del agente. Sí se puede decir que se ejecuta Claude Code | El agente se llama «Claude». Revisar los textos antes de repartir |

**Conclusión.** Con clave de API es el camino que Anthropic describe. Con la suscripción sigue sin haber garantía mientras no haya una aprobación escrita. «Linked billing» no sirve aquí: no admite suscripciones y pide un servidor propio que haga las peticiones.

**Otros lo hacen.** [Orca](https://github.com/stablyai/orca) (`bdba4a6b`) usa el Claude Code de la persona a través del mismo SDK, abre `claude auth login --claudeai` y acepta claves. No se encontró una aprobación pública. Que lo haga no nos da permiso.

## Condiciones de OpenAI y de Google para repartir la aplicación

Leídas el 29 de diciembre de 2026. Es una lectura técnica, no un dictamen legal.

**Google: permitido por escrito.** Las [condiciones de Antigravity](https://antigravity.google/terms/) admiten su programa sin modificar con una interfaz de terceros por ACP, y también llamarlo como herramienta o subagente de otro (el equipo de Len). Prohíben usar sus credenciales fuera de él, modificarlo, tratarlo como un simple proxy del modelo y compartir o revender un plan entre varias personas. Len Desktop cumple: arranca el programa de la persona y no lee sus credenciales. Google puede usar las conversaciones para mejorar sus productos, salvo que la persona lo apague en sus ajustes.

**OpenAI: permitido hoy, con dos dudas.** Fuentes: [app-server](https://learn.chatgpt.com/docs/app-server), [Sign in with ChatGPT](https://developers.openai.com/siwc/token-sharing-open-source), sus [condiciones](https://openai.com/policies/sign-in-with-chatgpt-terms/) (4 de noviembre de 2026) y los [términos de uso](https://openai.com/policies/row-terms-of-use/).

| Punto | Qué dicen | Len Desktop hoy |
| --- | --- | --- |
| Entrar con la cuenta de Codex | Una aplicación local o de código abierto ya hecha puede seguir; recomiendan pasar a «Sign in with ChatGPT» (SIWC). Nunca se ha permitido para servicios comerciales o alojados | Es local, gratis y AGPL. **Duda:** OpenLen vende créditos y Len está en la misma ventana |
| SIWC en código abierto | Abierto a aplicaciones de código abierto y locales, también con app-server. De pago o alojadas: hay que pedirlo con un formulario | No se usa todavía |
| Varias cuentas | SIWC prohíbe permitir o fomentar crear varias cuentas, dividir el uso, **rotar cuentas** o eludir los límites. Los términos de uso prohíben eludir límites | Desde la cuadragesimonovena iteración no se ofrece pasar a otra cuenta al agotarse el plan. **Duda:** siguen cabiendo hasta cinco, que la persona elige a mano |
| Cobrar por ello | Con SIWC, usar el plan propio no puede costar nada en la aplicación | Cumple |
| Nombre y logo | Sólo como autorizan, sin aparentar respaldo | Cumple: el dibujo no es su logo, y la app se presenta como `len-desktop` |

**Las cuentas de Claude y de Google.** No se encontró una regla tan expresa: las dos prohíben saltarse sus medidas de protección, en general.

**OpenCode** sigue escondido por decisión de Jesús (29 de diciembre de 2026) hasta probarlo con una cuenta real.

## Quincuagesimoctava iteración: sitios permitidos y sesiones

Cuarta y última parte del navegador.

- **Cuánto vale el permiso.** Cuando un agente quiere entrar en un sitio, la persona elige: en ese chat, hasta que cierre la aplicación (en todos los chats) o siempre. Antes sólo valía para ese chat.
- **La red de casa, siempre cada vez.** Un router o una impresora no se pueden permitir para más tiempo, y Rust lo rechaza aunque la ventana lo pidiera.
- **Sólo ese sitio.** Permitir `example.com` no permite `otro.example.com`.
- **«Sitios permitidos»**, en el menú del navegador (`browser-sites.tsx`): los de todos los chats, con lo que dura cada uno. Al quitar uno, deja de valer en todos y el agente tiene que volver a preguntar, también a mitad de un turno.
- **Sesiones.** Se guardan, como antes. Ahí mismo se puede marcar que se olviden cada vez que se abre la aplicación.
- **Dónde se guarda.** En `browser-sites.json`, junto a los demás datos de la aplicación (`allowed.rs`): los nombres de los sitios de «siempre» y la casilla. Los otros permisos no se escriben. Si el fichero no se entiende, no hay ningún sitio permitido.

**Límites.** Las sesiones se borran al volver a abrir la aplicación, no al cerrarla: hasta entonces siguen en el disco. Si no se pueden borrar, el navegador no abre ninguna página. «Borrar los datos del navegador» quita también los permisos de los chats y los de hasta cerrar, pero no los de «siempre», que se quitan de la lista. No se importan las sesiones de Chrome, a propósito.

## Quincuagesimoséptima iteración: anotar sobre la página

Tercera de cuatro partes.

- **Comentarios.** El botón de señalar (o Ctrl+Mayús+S) sirve ahora para anotar: se pulsa algo de la página, se escribe qué se quiere de ello y queda un número encima. Se ponen varios, se cambian pulsando su número y se quitan (`browser-notes.tsx`).
- **Medir.** Se pulsa una cosa y luego la otra, y dice cuántos píxeles hay entre ellas; si una está dentro de la otra, los cuatro márgenes. Pulsar dos veces la misma anota su tamaño. Son los píxeles de la página, no los del dibujo, aunque se vea más pequeña.
- **Al chat, juntas y sólo al pulsar.** «Pasar al chat» las pone en la caja con lo que la persona escribió fuera de las citas y lo de la página citado. No se envía nada. Van como mucho cuatro imágenes, las de un mensaje; las demás notas van sin la suya.
- **No se pierden** al cerrar el panel, al cambiar de pestaña o si el agente se pone a trabajar: el panel recuerda cuántas hay. Un número sólo se dibuja en la página donde se puso (`where` en `page.js`: cada carga de la página da otros nombres).
- **Como antes:** se hace sobre una imagen, así que la página no nota nada, y lo que hay en un campo de contraseña o de tarjeta no sale.

Antes, pulsar algo lo pasaba directamente a la caja. Ahora hay que pulsar además «Pasar al chat».

**Límites.** Las notas se pierden al cerrar la aplicación. Si la página se recarga, siguen contando y se pueden pasar, pero sin su número encima.

## Quincuagesimosexta iteración: pestañas en el navegador

Segunda de cuatro partes. Faltan anotar sobre la página, y las sesiones y sitios permitidos.

- **Cada chat tiene sus pestañas**, hasta 20 (`TabRef` en `browser.rs`). Se abren, se cierran, se ordenan arrastrando o con Ctrl+Mayús+Re Pág/Av Pág, se silencian y se reabre la última cerrada. Con clic derecho está todo. Ctrl+T, Ctrl+W, Ctrl+Mayús+T y Ctrl+Tab sirven también desde dentro de la página. Cerrar la última cierra el panel.
- **Lo que una página abre aparte va a una pestaña nueva.** Antes sustituía a la página. Como mucho una cada medio segundo, para que ninguna llene la ventana.
- **Los agentes las usan**, con `tabs_context`, `tabs_create`, `tabs_select` y `tabs_close`, y con `tabId` en las demás herramientas. Las que abren salen detrás de la que mira la persona. Sin `tabId` siguen en la que usaban en ese turno, aunque la persona cambie de pestaña.
- **Los permisos son los de antes:** por chat y por sitio, decididos en Rust. Un agente no ve la dirección ni el título de una pestaña en un sitio al que no se le dejó entrar, y sólo cierra las que abrió él.
- **Despiertas, ocho a la vez** entre todos los chats (antes cinco páginas). La que lleva más tiempo sin usarse se duerme y vuelve a cargar al mirarla; nunca la que se ve, la que suena o la que usa un agente.

**Arreglado de paso.** La opción elegida con las flechas en la lista de direcciones no se distinguía: usaba un color que no existe.

**Probado.** Las reglas, el panel y, con el motor de verdad, que la página abra otra pestaña, y mirarla, silenciarla y cerrarla. Visto en claro, oscuro y estrecho, con páginas de muestra.

**Sin probar.** La aplicación instalada, un agente real con varias pestañas, oír de verdad que una se calla y las teclas pulsadas dentro de una página.

**Límites.** Al cerrar la aplicación las pestañas no se guardan. Una pestaña dormida pierde lo escrito en ella. Una página que abre otra para entrar con Google u otro servicio puede no recibir la respuesta, porque la nueva no queda unida a la primera; antes tampoco.

## Quincuagesimoquinta iteración: el navegador busca, y un menú para lo demás

Primera de cuatro partes para que el navegador integrado sea completo. Faltan las pestañas, anotar sobre la página, y las sesiones y sitios permitidos.

- **La barra busca.** Lo que no es una dirección se busca en Google (`whereto` en `sites.rs`). Lo que lleva una contraseña (`nombre:clave@sitio`), empieza como una clave conocida, es una ruta del ordenador o abre otro programa no va a ningún sitio. **Sólo busca la persona:** un agente sigue necesitando una dirección (`address`), y la búsqueda no le da permiso para ver Google.
- **Direcciones recordadas.** Las que la persona escribió y se abrieron, hasta 100, en la ventana. Sin lo que va detrás de `?` o `#`, que puede llevar claves, y sin las búsquedas. Se olvidan con «Borrar los datos del navegador».
- **Menú «⋯».** Copiar el enlace, guardar una captura (PNG, donde la persona diga), abrir fuera, recargar todo sin lo guardado, ver como ordenador, tableta o teléfono, y borrar los datos. Ctrl+L lleva a la barra, también desde la página.
- **Vacío, enseña lo que hay en marcha** (`here.rs`): prueba 38 puertos habituales de las herramientas de webs, sólo en este ordenador, y enseña los que contestan una página. No prueba los demás, que pueden ser de una base de datos.

**Probado.** Las reglas, el panel y, con el motor de verdad, la captura y la recarga completa. La ventana de esa prueba ignora ahora el ratón: antes fallaba si estaba encima.

**Falla, y ya fallaba antes de este cambio:** `cancel_during_start` (`tests/runs.rs`) pide que parar a un agente que arranca tarde menos de 500 ms, y en este ordenador tarda más.

**Sin probar.** La aplicación instalada, Ctrl+L desde dentro de una página y el cuadro de Windows para guardar. **Límites.** Un servidor en un puerto poco habitual no sale en la lista: se escribe su dirección. Una clave de un tipo desconocido, escrita sola en la barra, se buscaría en Google.

## Quincuagesimocuarta iteración: el mismo panel en los chats de Len

**Qué ve la persona.** El botón de la derecha está también en los chats de Len, en lugar del globo. Dentro: la página del proyecto y lo que ha hecho ese chat (tareas, subagentes y archivos para ti). Len trabaja en la nube: ahí no hay archivos cambiados, terminal ni carpeta de este ordenador.

**Cómo.** `len-view.tsx` usa las piezas de `side-panel.tsx`; `onTurns` es ahora de los dos tipos de chat. El estado de un subagente de Len se lee de `subagentsLive`, como su tarjeta. Al abrir un proyecto se ve su página, como antes. Las teclas son las mismas: Ctrl+Mayús+P la página, Ctrl+\ el panel.

**Límites.** Los asistentes no tienen panel. El botón de los chats de Len no lleva número.

**Sin probar:** visto con un proyecto inventado. No con la cuenta de una persona, ni en la aplicación instalada.

## Quincuagesimotercera iteración: el panel de la derecha, con un solo botón

**Qué ve la persona.** Arriba a la derecha, un botón en lugar de cinco, con el número de archivos cambiados. Abre un panel: arriba, Archivos cambiados, Navegador, Terminal y «Abrir la carpeta», con su nombre y su rama; debajo, lo que ha hecho ese chat: tareas, subagentes y archivos para ti, cada parte sólo si tiene algo. Una herramienta ocupa el sitio del panel, con una flecha para volver. El tema está ahora al pie de la lista de chats.

**Cómo.** `side-panel.tsx`. El chat dice sus turnos con `onTurns` (`chat-host.tsx`), sólo el que está en pantalla, y `createWork` los resume fuera de la vista: una respuesta cambia a cada palabra y no hay que volver a pintar la ventana entera.

- Nunca hay dos cosas al lado del chat. Cada chat recuerda dónde estaba su panel, mientras la ventana siga abierta.
- Pulsar un subagente lleva a su tarjeta en el chat. Una lista de tareas vieja y acabada no sale.
- Teclas: Ctrl+Mayús+D los cambios, Ctrl+Mayús+P el navegador, Ctrl+\ el panel (en un terminal, esa es suya) y Ctrl+` el terminal, como antes.
- El punto azul del navegador, cuando hay algo sin ver, está en el botón.

**Límites.** Con el teclado dentro de una página del navegador integrado, esas teclas son de la página. Lo que hizo otro agente antes de «seguir con otro» no sale en el resumen. Los asistentes siguen con su propia barra.

**Sin probar:** visto con datos inventados, en claro, en oscuro y en ventana estrecha. No en la aplicación instalada, ni con una página de verdad en el navegador.

## Quincuagesimosegunda iteración: los asistentes, en una fila

**Qué ve la persona.** Debajo de sus chats, «Len · tus páginas» y una sola fila, «Tus asistentes», con las tres primeras caras y cuántos son. Al pulsarla se abre hacia arriba un menú con todos. Con más de ocho se pueden buscar, sin mirar los acentos. Con uno en pantalla, la fila lleva su cara y su nombre. Un punto marca al que está contestando. Quien sólo tiene uno ve su fila de siempre, sin menú.

**Cómo.** `assistants-menu.tsx`, con el mismo mando que los demás menús (`useMandoDesplegable`). Antes la zona crecía con cada asistente hasta el 40 % de la lista.

- El punto lo dice la vista de cada uno (`onWorking` en `her-view.tsx`): sólo de los que se han abierto en esta ventana y en el chat que tienen abierto. Al que trabaja en otro sitio no se le ve.

**Sin probar:** visto con datos inventados, en claro, en oscuro y en ventana estrecha. No en la aplicación instalada.

## Quincuagesimoprimera iteración: tus asistentes

**Qué ve la persona.** Debajo de sus chats, junto a «Len · tus páginas», una fila por cada asistente suyo, con su figura. Al pulsarla se abre su chat en el centro: la figura viva, su color, sus conversaciones a la izquierda y los créditos que quedan. Windows avisa cuando termina o se para, con su nombre.

**Cómo.** Es el panel de la web (`ChatPanelView` con `assistant`), en `her-view.tsx`; la lista viene de `GET /api/assistants` (`assistants.ts`), que ya aceptaba la llave. No hay nada nuevo en Rust. En el código sigue siendo `len` quien contesta, y `len:her` guarda cuál: una versión anterior no conoce esa clave y abre Len. El servidor dice ahora también qué conversación da (`chatId` en `GET /api/assistants/[id]/chat`); con uno que no lo dice, el primer mensaje va a la última que hubo y su nombre no sale en la barra.

- 🔴 El primer mensaje que trae el fichero de un agente se manda solo en la web; aquí espera en la caja.
- Si un asistente deja de ser suyo, o al cerrar la sesión, se pasa a Len.
- «Hablar con Lucía», en la tarjeta que deja Len, la abre aquí en vez de seguir un enlace de la web (`openAssistant` en `chat-host.tsx`).

**Límites.** Lo que hablan con ella los visitantes, sus pedidos, sus herramientas y sus ajustes siguen en la web: «Abrir en el navegador» lleva allí.

**Sin probar:** visto con datos inventados y en un tema claro. No en la aplicación instalada, ni con un asistente ni un aviso de Windows de verdad.

## Quincuagésima iteración: un agente encuentra y lee otros chats de la carpeta

29 de diciembre de 2026, sobre `72171afb7`. Es lo que Len ya hace en la web con `list_chats` y `session_search`.

**Qué hay.** «¿Cómo va el chat del menú?»: el agente lo busca por su nombre (`list_chats`), ve si sigue trabajando y lee lo que se habló (`read_chat`). Vale para Claude, ChatGPT, Gemini y Len en una carpeta.

| Regla | Dónde |
| --- | --- |
| Sólo chats de la misma carpeta; el que trabaja en una copia cuenta como de la original | `others.rs`, `beside` |
| Los de otro agente, o de otra cuenta del mismo, esperan un «Permitir en este chat» antes de decir ni un nombre. El sí vale para ese chat y ese agente hasta cerrar la app; el no, para el turno | `others.rs`, `permit` |
| Lee mensajes, pasos y qué archivos cambió, no su contenido: 40 KB como mucho, el primer mensaje y los últimos | `handover.rs`, `record` |
| Lo leído va enmarcado como datos, no como órdenes | `others.rs`, `read` |
| De un chat que siguió a otro sólo se dice que hubo uno antes | `others.rs`, `read` |
| Una revisión y un chat sin carpeta no ven ninguno | `others.rs`, `call` |

**Límites.** Se busca por el nombre, no por lo que se dijo dentro. Leer no escribe en el otro chat ni gasta su plan, pero sí el de quien lee. Lo pegado en un mensaje se lee tal cual, también una clave. Si la persona tarda más de 50 segundos en contestar, el agente lo dice y acaba; el sí vale para la próxima vez. Un agente sigue pudiendo escribir sólo a los chats que abrió o al que lo abrió.

🔴 **El permiso guarda la herramienta de la app, no el disco.** En la primera prueba real ChatGPT leyó el chat de Claude abriendo `~/.claude/projects`, sin tarjeta: puede leer los archivos de la persona, y ya podía antes de esto. Desde entonces las indicaciones de la app (`INSTRUCTIONS`, `doorway.rs`) dicen que los otros chats se ven sólo con estas herramientas. Es una indicación, no un candado: las dos veces siguientes pidió permiso, aunque en una miró antes los nombres de esas carpetas.

**Probado** con chats inventados, la tarjeta en pantalla en español y japonés, y con agentes de verdad en una copia de la aplicación: Claude leyó un chat de ChatGPT con el sí; Gemini y ChatGPT respetaron el no; ChatGPT leyó uno de Claude con el sí; Claude vio que otro chat suyo seguía trabajando, sin tarjeta. **Sin probar:** Len en una carpeta, otra cuenta del mismo agente ni la aplicación instalada.

## Cuadragesimonovena iteración: al agotarse el plan no se ofrece otra cuenta

Decisión de Jesús (29 de diciembre de 2026) tras leer las condiciones de OpenAI, que prohíben fomentar que se rote entre cuentas para saltarse los límites. Vale para Claude, ChatGPT y Gemini.

- **El aviso** dice qué cuenta llegó a su límite y cuándo vuelve, y sigue ofreciendo esperar («Seguir cuando vuelva») o pasar a otro agente. No nombra las otras cuentas ni consulta lo que les queda. Con varias cuentas sale aunque no haya nada que ofrecer.
- **Se quitó también por dentro:** la orden `continue_with` de Rust ya no existe, ni su permiso.
- **Sigue igual:** añadir cuentas y elegir a mano la de los chats nuevos. Un chat que ya había seguido en otra cuenta se abre y se ve como antes.
- **Límite:** nada impide a la persona elegir a mano otra cuenta para un chat nuevo con la primera agotada.

**Probado** con agentes de mentira y en pantalla, en español. **Sin probar:** la aplicación instalada y un límite agotado de verdad.

## Cuadragesimoctava iteración: «Conecta tu cuenta de OpenCode», construido y sin ofrecer

28 de diciembre de 2026, sobre `346787fa2`.

**Qué hay.** Cada persona entra con su propia cuenta de OpenCode, por el navegador y con un código: la app no pide ni ve contraseñas ni claves. Antes de nada se lee que cobra OpenCode, no Len Desktop. En el menú salen primero los modelos de su plan Go y, aparte y con una moneda, los que se cobran de su saldo; el primero de éstos espera un «Usar mi saldo», que vale para ese modelo y esa cuenta. Al pie, «Ver lo que llevas gastado» (la web de OpenCode) y «Desconectar la cuenta». Los modelos gratis no salen, y Rust los niega aunque alguien los pida.

🔴 **Sigue sin ofrecerse** (`OFFERED`, `WITHHELD`) hasta probarlo con una cuenta de verdad.

**Cómo.** `opencode_server.rs` abre un `opencode serve --stdio` sólo para preguntar, entrar o salir: escucha en 127.0.0.1 con una contraseña al azar y se cierra al acabar. Los chats siguen por ACP. Qué se cobra se sabe por el proveedor y el precio, nunca por el nombre: `opencode-go` es el plan; `opencode` con precio, el saldo; lo demás no se enseña. La dirección del navegador no pasa por la página: Rust sólo abre `https://opencode.ai/console/…`. El sí al saldo se guarda en `balance.json`; los síes de antes a los gratis (`accepted.json`) ya no se leen. Los resúmenes de un chat largo los hace el modelo de ese chat.

**Límites.** Una cuenta a la vez. Sin cifras de lo que queda: pedirlas exigiría guardar sus claves. Si en la web de OpenCode está encendido usar el saldo al pasar el límite del plan, OpenCode sigue cobrando y la app no lo ve. Un chat de cuando era gratis vuelve a poder seguirse si la persona elige un modelo de su cuenta, y uno empezado con una cuenta puede seguir con otra.

**Sin probar, hasta tener una cuenta con plan o saldo:** entrar del todo, los modelos y precios que da una cuenta, un mensaje, un cobro, qué dice al acabarse el plan o el saldo, que desconectar la revoque, y si la configuración de una organización puede cambiar el modelo de los resúmenes. `examples/opencode_probe.rs` sirve para esa prueba (`connect`, `talk`, `leave`).

## Cuadragesimoséptima iteración: OpenCode deja de ofrecerse

28 de diciembre de 2026, sobre `266179878`.

**Por qué.** OpenCode contestó por escrito que una aplicación no puede ofrecer sus modelos gratis; sí puede usarse si cada persona trae su propio acceso. Hoy Len Desktop sólo sabe usarlo con los gratis, así que no se ofrece hasta que exista «Conecta tu cuenta de OpenCode».

**Qué ve la persona.** OpenCode no sale en el menú de quién contesta, ni para seguir un chat, ni para revisar, ni en lo que propone otro agente. Sus chats siguen en la lista: se abren, se leen, se renombran, se borran y pueden seguir con otro agente. Arriba dicen que por ahora no se ofrece y que no se envía nada. «Chat nuevo» desde uno de ellos empieza con Claude, y la app ya no se abre en OpenCode aunque fuera el último.

**Cómo.** `OFFERED` en `opencode.rs`: con `false`, `program()` contesta `notOffered` antes de buscar nada, así que no arranca, no se descarga y no recibe ningún mensaje, lo pida quien lo pida. La ventana lo sabe por `WITHHELD` (`board.ts`); una prueba (`withheld.test.tsx`) falla si no dicen lo mismo. Nada de lo construido se ha quitado, y sus pruebas siguen corriendo con el OpenCode de mentira.

**Límites.** El programa ya descargado (273 MB) se queda en la carpeta de datos de la app: no se usa ni se borra. Las versiones 0.2.0 ya instaladas lo siguen ofreciendo hasta que se instale una nueva. `examples/opencode_probe.rs` contesta `notOffered` mientras tanto.

**Sin probar:** visto con datos inventados, no en la aplicación instalada ni con un chat viejo de verdad.

## Cuadragesimosexta iteración: los avisos del proyecto en «Len · tus páginas»

28 de diciembre de 2026, sobre `dea39b0c5`.

**Qué hay.** Encima del chat con Len salen los mismos cuatro avisos que en la web, con sus botones: la página publicada no carga (y «Arreglar con Len»), lo que avisa una tarea («Hazlo»), lo que piden los visitantes al asistente («Que Len lo haga») y las pruebas A/B (elegir la ganadora, alargarla, traerla al borrador). Lo que pone a Len a trabajar se sigue en el propio chat.

**Qué se hace en la web.** Publicar, y comparar y lanzar una prueba A/B: el botón abre el proyecto en el navegador. Las tarjetas «Crear» siguen sólo en la web.

**Cómo.** Es la misma pieza (`chat/project-notices.tsx`), que ya no mira la barra de direcciones: la web le dice qué tarjeta nombra el enlace. En el servidor aceptan ahora la llave de la app `GET …/assistant-requests`, `GET …/ab` y `POST …/ab/[expId]/bring`, las tres en `lib/movil/rutas-de-la-app.ts` y con el permiso de siempre sobre el proyecto. Crear, comparar y lanzar una prueba A/B siguen sólo con la sesión de la web, y una prueba lo vigila.

🔴 Hasta que se despliegue la web, los del asistente y los de A/B no salen: el servidor contesta 401 y la app no dice nada.

**Sin probar:** visto con datos inventados, no con avisos reales de un proyecto.

## Cuadragesimoquinta iteración: avisar de una versión vieja en «Len · tus páginas»

28 de diciembre de 2026, sobre `29c55c465`.

**Qué hay.** Si OpenLen ha seguido adelante sin esta versión de la app, el chat con Len de tus páginas lo dice encima, y desde ahí se busca, se descarga y se instala la nueva. Antes de reiniciar dice qué se perdería, como al pie de la ventana. Si la app no puede actualizarse sola, o ha buscado y no encuentra nada, lleva a la página de descargas.

**Cómo.** Un número, `DESKTOP_CONTRACT` (`lib/movil/desktop-contract.ts`), que la web y la app llevan dentro. `GET /api/movil/account` dice el suyo, y si es mayor que el de la app sale el aviso (`old-version.tsx`). Cuándo se sube está en [RELEASE.md](RELEASE.md). Avisa y no bloquea: se puede seguir escribiendo.

🔴 Las apps 0.2.0 ya instaladas no traen este aviso: sólo sirve desde la próxima versión. Y necesita que se despliegue la web.

**La comprobación de GitHub.** `len-desktop.yml` no se había ejecutado nunca: sólo saltaba con un «pull request», y aquí se sube directo a `master`. Ahora salta también al subir:
- si cambia `desktop/`, la ventana, Rust y todo lo demás (`len-desktop.yml`);
- si cambia lo de la web de lo que está hecha (componentes, `lib/`, textos, estilos, rutas), sólo la ventana y Len en una carpeta (`len-desktop-window.yml`).

**Sin probar:** el aviso se ha visto con datos inventados, no con un servidor que diga un número mayor. Los dos flujos no han corrido en GitHub: la primera vez será al subir `master`, y puede salir en rojo por algo de aquella máquina.

## Cuadragesimocuarta iteración: ChatGPT, Gemini y OpenCode también preguntan con botones

28 de diciembre de 2026, sobre `29c55c465`.

**Qué hay.** La tarjeta de preguntas de Claude vale ahora para los otros tres: elegir una o varias, escribir otra o «Saltar».

**Cómo** (`questions.rs`). La ventana dice que sabe enseñar formularios a todos menos a Len, y sólo en un chat. Cada uno rellena el suyo a su manera, y `read` y `fill` lo saben por su nombre:

| Agente | Su formulario | Cuándo pregunta |
| --- | --- | --- |
| Claude | `question_0` y `question_0_custom` | Cuando quiere |
| OpenCode 2.6.7 | `q0` y `q0_custom`. Antes pedía permiso para cada cosa: preguntar ya no (`question` en sus reglas). Si la pregunta habla de contraseñas o claves, él mismo no la manda | Cuando quiere |
| Gemini (`agy`) | `q1` y `q1_other`; la pregunta va en `title` y cada respuesta lleva un número, que es lo que se le devuelve | Cuando quiere |
| ChatGPT (`codex-acp` 2.16.1) | Dos. Planificando, el nombre que ponga el modelo, en el orden de `required`. Fuera de ahí, `question_0`…, sin `toolCallId` y con `_meta.codex.delivery: "async"`. En las dos lo propio va como «None of the above» más una nota | Cuando quiere |

- 🔴 Las de fuera del plan (`async`) no paran a Codex: contestarlas le manda un mensaje. Con el turno en marcha entra en él, pero acabado empezaría otro que nadie sigue. Por eso, al acabar o detener un turno, la app cierra las que queden con un error, que es lo único que no le dice nada en nombre de la persona (`unseen`). Queda un instante sin cubrir: contestar justo cuando el turno acaba.
- Con esas, ChatGPT escribe además las preguntas en el chat, encima de la tarjeta. Y no tiene «elegir varias»: ofrece la combinación como una opción más.
- 🔴 Una pregunta que ChatGPT marca como secreta no se enseña: lo escrito quedaría en un chat.
- Un formulario que no tenga, entero, la forma de las preguntas de ese agente sigue sin enseñarse.

**De dónde salen las formas:** del código del adaptador de Codex, del programa de OpenCode y del de Antigravity (`buildQuestionElicitation`). Si uno cambia la suya, la pregunta no se enseña.

**Con los agentes reales** (28/12/2026, en la copia de prueba, modelos por defecto): con OpenCode, Gemini y ChatGPT planificando, dos preguntas juntas con una respuesta escrita, «Saltar» y detener con la pregunta abierta; los tres repitieron lo elegido. ChatGPT sin planificar, sólo las dos preguntas juntas. La primera vez con ChatGPT salió por la vía `async`, que entonces se rechazaba: no hubo tarjeta y se quedó esperando. **Sin probar de verdad:** saltar, detener o dejar que acabe el turno con una `async` abierta; eso sólo lo cubren las pruebas automáticas.

## Cuadragesimotercera iteración: «Len · tus páginas» se acerca a la web

28 de diciembre de 2026, sobre `29c55c465`.

**Qué hay.** En el chat con Len de tus páginas ya se pueden soltar archivos en la ventana, se ven los créditos que quedan (al pulsarlos se abren los planes en el navegador) y un proyecto nuevo elige qué va a ser: Web, Juego o Herramienta. Son las opciones de la portada de openlen.com: allí página y app son una sola, «Web».

**Cómo.**
- *Soltar* (`files.ts` `dropsOf`, `files.rs` `read`, `chat/use-host-drops.ts`): la página no se entera de lo que se suelta en la ventana, así que Rust le da el contenido y sube por el mismo camino que el «+». 🔴 Sólo se lee lo que la persona soltó o adjuntó, por el nombre que le puso la app y nunca por su ruta. Hasta 50 MB; lo que no cabe o Len no admite se dice con su nombre. Con otro chat delante, es para ese chat.
- *Créditos y opciones* (`len-start.tsx`, `GET /api/movil/account`): una sola pregunta al servidor. Se vuelve a mirar al acabar cada turno y al volver a la ventana. En un proyecto de otra persona no se enseñan los créditos: allí se gastan los suyos.
- *Qué va a ser* (`birth` en `use-agent-chat.ts`): viaja con cada mensaje mientras el proyecto está en blanco, también al reintentar. El servidor sólo hace caso si sigue en blanco.

🔴 **Créditos y opciones necesitan que se despliegue la web**: la ruta es nueva y, mientras no conteste, la app no enseña ninguna de las dos. Soltar archivos no depende de eso.

**Sin probar:** nada de esto se ha hecho con una cuenta de verdad ni arrastrando un archivo desde Windows. Hay pruebas automáticas y fotos de la pantalla con datos inventados.

## Cuadragesimosegunda iteración: qué salió en cada paso

28 de diciembre de 2026, sobre `29c55c465`.

**Qué hay.** Un paso de un agente local se abre y enseña lo que dejó escrito: lo que dijo un comando o por qué falló. Si falló, el motivo va también en la propia línea. Se guarda con el chat y está al volver a abrir la app.

**Cómo** (`outputs.rs`, `runs.rs`, `runs/bring.rs`, `chat/steps-card.tsx`). Cada agente lo cuenta a su manera: Claude y Len, un texto al final; Codex, a trozos mientras corre y el código de salida aparte; OpenCode, también en `rawOutput`. Llega a la ventana al acabar el paso, no mientras corre.
- De un archivo leído o cambiado no se enseña nada si fue bien: lo que cambia ya está en «Ver cambios».
- 🔴 De un paso que nombra un archivo de claves (`.env`, llaves, certificados) no se guarda lo que dijo, ni aunque falle. Se mira lo que se pidió, no el texto: una búsqueda en toda la carpeta que tope con una clave sí la enseñaría.
- Hasta 4.000 letras por paso: el principio y el final.
- No sale de la app: ni en `conversation.md` al seguir con otro agente ni en los pasos que el equipo manda al servidor.

**Probado con el Claude real** (Opus 5.6, un mensaje, en una copia aparte): un comando que va bien, uno que acaba en 3 y la lectura de un archivo que no existe enseñan lo suyo; la lectura que va bien, nada. Al cerrar y reabrir la app sigue ahí. Lo que cambió al verlo: el texto va sobre fondo sólido, porque el dibujo de un tema se colaba detrás.

**Sin probar** con ChatGPT, OpenCode ni Len en una carpeta reales: sus formas salen del código de sus adaptadores y de los agentes de mentira. La de Gemini no se ha visto.

## Cuadragesimoprimera iteración: Claude pregunta con botones

28 de diciembre de 2026, sobre `ae9003c19`.

**Qué hay.** Claude puede preguntar con respuestas para elegir (su `AskUserQuestion`): una o varias, escribir otra o «Saltar». Sale la misma tarjeta que usa Len en la web, y el aviso de Windows dice qué pregunta.

**Cómo** (`questions.rs`, `runs.rs`, `runtime/asked-card.tsx`).
- El adaptador le quita esa herramienta a Claude si la ventana no dice que sabe enseñar formularios (`elicitation.form`). Ahora lo dice, sólo a Claude y sólo en un chat: en el equipo de Len nadie las vería.
- 🔴 Decirlo abre también los formularios de cualquier servidor MCP, que podrían pedir una contraseña. Sólo se enseña el que tiene, entero, la forma de las preguntas de Claude; los demás se cancelan sin enseñarse.
- Rust sólo deja pasar respuestas que se ofrecieron. Una que no encaja deja la pregunta donde estaba. Parar el turno la cancela; «Saltar» se lo dice a Claude, que sigue.

| Agente | Preguntas con botones |
| --- | --- |
| Claude | Sí |
| ChatGPT, Gemini y OpenCode | Desde la cuadragesimocuarta iteración |

**Probado de verdad** el 28 de diciembre, en la ventana de una copia aparte y con el Claude de la persona (Opus 5.6, tres mensajes): una pregunta de un toque, dos juntas (varias opciones en una y una respuesta escrita en la otra), «Saltar», y «Detener» con una pregunta abierta. Claude recibió justo eso, y el chat siguió.

**Límites.** Al contestar, la tarjeta se va y no queda escrito qué se eligió, como con los permisos.

**Sin probar todavía:** el aviso de Windows de una pregunta.

## Cuadragésima iteración: lo que OpenCode hace cuando nadie mira

28 de diciembre de 2026, sobre `fc40712ea`. Lo que quedaba por probar de OpenCode 2.6.7, en la copia de prueba y hablando directamente con él por ACP.

| Fallo encontrado | Arreglo |
| --- | --- |
| Sus automatizaciones se ejecutan solas más tarde, con el turno ya acabado. Medido: un comando cada minuto, con un solo permiso, el de crearla | `"automations": false` en `config`: deja de tener la herramienta |
| `/init`, `/review`, `/goal` y `/compact` dan el turno por acabado y trabajan después: la app enseñaba una respuesta vacía y no veía sus permisos | `commands_of.rs` (`UNSEEN`): sólo en OpenCode, no se ofrecen, y escritos dan `unseenCommand` sin enviar nada. No dice cuándo termina, así que no se le puede esperar |

**Funcionó como se esperaba:** el otro modelo que no aprende de lo escrito (Hy4); con uno que puede aprender, el aviso sale y no se envía nada antes del sí. Las habilidades (`/opencode`) trabajan dentro del turno.

**Límites.** `/review` y `/compact` se piden con palabras, o con «Que lo revise…». Al subir de versión de OpenCode hay que volver a mirar los cuatro comandos.

**Sin probar todavía:** contestar con un modelo que puede aprender (el sí es de la persona), un modelo gratis agotado de verdad (sólo con el de mentira), subir de verdad desde él, `/report` (publica en GitHub) y `/browser`.

## Trigesimonovena iteración: OpenCode de verdad

28 de diciembre de 2026, sobre `2195c2956`. OpenCode 2.6.7 descargado desde la app en una copia con sus propios datos (unos 20 s, sin cuenta) y usado como una persona, con el modelo por defecto.

| Fallo encontrado | Arreglo |
| --- | --- |
| Pedía permiso por cada paso del navegador y enseñaba código: envuelve las herramientas de un servidor en su `execute`, que ejecuta lo que él escribe | `execute` se niega en `config`: entonces las ofrece una a una. `of_opencode` las dice como los demás. Rellenar un campo pasó de cuatro permisos a ninguno |
| «Allow once» salía en inglés | `replies.ts` |

**Funcionó como se esperaba:** encontrar y arreglar dos fallos puestos, pidiendo permiso para cada cambio y comando (20 s); texto e imagen adjuntos; corregir a mitad; parar; cambios, modelos, uso, `/`, `@` y la ventana de volver atrás; revisar los cambios de ChatGPT sin tocar nada; seguir un chat de Gemini sabiendo lo anterior; la tarjeta de subida; cerrar a mitad sin dejar ningún proceso, y «Seguir» después.

**Límites.** El modelo por defecto no lee PDF: lo dice, y el archivo no se pierde sin avisar. Pide permiso por cada comando, también los que sólo miran: una revisión pidió once.

Lo que quedó sin probar está en la iteración de arriba.

## Trigesimoctava iteración: usarla entera, con los agentes reales

28 de diciembre de 2026, sobre `514deee60`. Una copia compilada como la del instalador, con sus propios datos, manejada como lo haría una persona, con Claude, ChatGPT y Gemini de verdad en una tienda de usar y tirar.

| Fallo encontrado | Arreglo |
| --- | --- |
| 🔴 **Gemini no recibía los archivos de texto adjuntos**, ni `conversation.md` ni `changes.md`: seguía un chat o revisaba sin ellos, y nada avisaba | Medido con Antigravity 1.6.4: un `resource` de texto en `blob` se pierde; en `text` llega. Las imágenes y los PDF llegan en `blob`. `files::block` manda el texto como `text`, sólo a Gemini |
| Gemini pedía permiso por cada paso del navegador de la app y enseñaba su JSON. Además, una revisión suya no negaba por sí sola las herramientas de otros servidores: preguntaba | Llama con `call_mcp_tool` y `ServerName`/`ToolName`. `of_gemini` lo dice como los demás, y `is_foreign` conoce las ajenas |
| Los botones de los permisos salían en inglés | `replies.ts`. Lo que no conoce se queda como vino |
| Al cerrar la app con un trabajo a medias, el chat decía que se había cerrado el agente | Ese turno acaba como `interrupted` |
| Con la web ya subida, el agente mandaba a la persona a pulsar otra vez la tarjeta vieja, que ya no tiene botón (visto por Jesús con Len) | La herramienta y su respuesta dicen que cada tarjeta sube una vez (`uploads.rs`). Gemini, con un cambio después de subir, puso una nueva sin que se lo pidieran; con Len no se ha repetido |

**Funcionó como se esperaba:** preguntar, editar y permitir con los tres; corregir a mitad (ChatGPT); comentar una línea; `/` y `@`; modelo y uso; volver atrás y deshacerlo; copia aparte, no traerla con cambios sin commit y traerla después; terminal; navegador, señalar y tamaño de teléfono; seguir con otro agente; revisar y devolverlo; un chat que abre otro y sigue con su resultado; texto sin enviar tras cerrar; «Seguir» tras un corte; buscar, agrupar y la lista de chats del terminal.

**Límites.** Un chat abierto por otro no sale en la lista hasta que su agente contesta, unos segundos; mientras, se abre desde su tarjeta. Si a Gemini se le niega un paso, puede acabar sin decir nada.

**Comprobado otra vez con los arreglos**, en la copia recompilada: Gemini leyó el texto adjunto y rellenó un campo en el navegador en ocho pasos sin pedir permiso; sus botones salieron en español; al cerrar con dos trabajos a medias no quedó ningún proceso y cada chat dijo que se cerró Len Desktop.

**Después, ese mismo día:** Jesús probó Len en una carpeta y la subida con su cuenta, y funcionan; OpenCode, en la iteración de arriba. **Sin probar todavía:** los botones en español con Claude y ChatGPT, y que una revisión de Gemini niegue las herramientas de otros servidores (sólo en las pruebas).

## Trigesimoséptima iteración: señalar en el navegador

27 de diciembre de 2026, sobre `f3ff1e400` y la lista de copias, que sigue sin commit. La persona señala algo de la página y eso entra en el cuadro del chat; no se envía nada.

| Pieza | Cómo |
| --- | --- |
| Señalar | Botón del panel o `Ctrl+Mayús+S`, también con el teclado dentro de la página (`webview.rs`). La página se aparta y en su sitio queda su imagen: el ratón, el clic y la rueda son de la ventana (`Pointer`, `browser-panel.tsx`) |
| Qué hay ahí | Se pregunta a `page.js`, que corre aparte del código de la página: `under`, `scroll` y `take`. La posición va como parte de la imagen, de 0 a 1, así que vale también como teléfono |
| Lo que entra en el cuadro | Un recorte (`Files::write`, como lo pegado) y unas líneas citadas: dirección, qué es y cómo se llama, su etiqueta, dónde está y su texto (`sayTaken`) |
| Se acaba solo | Con `Esc`, si el agente empieza a usar la página, si la página cambia de dirección o si cambia el tamaño de la ventana |

🔴 No se usa el modo de inspección del motor: en el marco de otro sitio el clic podía llegar a la página. 🔴 Lo escrito en un campo de contraseña o de tarjeta no sale nunca, y un recorte que lo tocaría no se hace. 🔴 Lo de la página va citado y dicho como suyo, para que el agente no lo tome por palabras de la persona. De las direcciones de enlaces e imágenes se quita lo que va tras `?`.

**Límites.** No dice en qué archivo está. El marco de otro sitio se señala entero; si es de pago, va sin imagen, y se sabe por su nombre, su dirección o su permiso. Mientras se señala, la página se ve quieta. La dirección de la propia página va entera, con lo que lleve tras `?`. El recorte puede enseñar datos que se vean ahí: están en el cuadro y se pueden quitar.

**Comprobado en Windows.** Con WebView2 de verdad (`tests/webview.rs`): la imagen mide lo que se ve, se señala dentro de sombras, de marcos y del marco de otro sitio, a tamaño normal y de teléfono, y la página no recibe ni un clic. En la app compilada: señalar, bajar con la rueda, `Esc`, el atajo desde la ventana y dos seguidos en el cuadro, en claro y en oscuro.

**Con los agentes reales** (`examples/point_probe.rs`, un mensaje, en una copia aparte de un repositorio de usar y tirar cuya página tiene tres botones iguales): Claude (15 s), ChatGPT (43 s) y Gemini (34 s) cambiaron sólo el señalado. La carpeta de la persona quedó igual.

**Sin probar todavía** con OpenCode ni con Len, el atajo con el teclado dentro de la página, una página de pago real y la app instalada.

## Trigesimosexta iteración: la lista de copias viejas

27 de diciembre de 2026, sobre `f3ff1e400`. Diseño local, `2026-12-27-copias-viejas-len-desktop`. Hasta ahora una copia sólo se borraba desde su chat: sin él, se quedaba en el disco y nadie la veía.

| Pieza | Cómo |
| --- | --- |
| Dónde | «Copias de carpetas», en la cabecera de la lista de chats, sólo si hay alguna (`src/shelf.ts`, `shelf-panel.tsx`) |
| Qué enseña | De cada copia: proyecto, chats, último uso, tamaño, lo que git no guarda y se borraría, y los commits que sólo están en su rama. Primero las que no tienen chat. Ninguna marcada |
| Cómo las encuentra | `branches/shelf.rs`. Mira `.len/worktrees` en los proyectos donde la app hizo copias, apuntados en `copies.json`, y en los de los chats que hay |
| Borrar | Se mira otra vez y se borra sólo si está como se enseñó (`seen`). Antes se cierran los agentes que la tienen abierta. La carpeta la borra `take_away`; la rama y los chats se quedan |
| Con cambios sin commit | De una en una, con sus nombres delante y una segunda confirmación |
| Nunca | La de un chat que está trabajando, una con commits que no están en ninguna rama, o una que git tiene bloqueada, no reconoce o lleva submódulos |
| Restos | Lo que quedó de una borrada a medias (`<nombre>.gone`) se quita al abrir la lista |

🔴 La página dice un nombre, nunca una ruta. 🔴 Una copia con submódulos tampoco se borra ya desde su chat: sus commits están dentro de la copia y se irían con ella.

**Límites.** De un proyecto cuyos chats se borraron todos antes de esta versión no se sabe nada. El tamaño se cuenta durante 4 segundos entre todas; si no da tiempo, dice «más de». Una terminal abierta en la copia no se cierra sola: se avisa. Las copias de otros programas no salen.

**Comprobado en Windows** con la app compilada, una carpeta de usuario vacía y un repositorio de usar y tirar: se ven las copias sin chat, se borran una limpia y otra con cambios, la bloqueada no se puede marcar y las ramas siguen. Mirado en claro y en oscuro.

**Con los agentes reales** (la misma prueba): mientras Claude, ChatGPT o Gemini trabajan, su copia no se borra; con cambios pide el sí, y al darlo se cierra el agente y se borra.

🔴 Con Claude falló la primera vez: `copyOpen`. Windows termina lo que un agente abrió un poco después de decir que ya está, y hasta entonces eso retiene la carpeta. `Tree::kill` (`acp.rs`) espera ahora a cada proceso, hasta 2 segundos. No sirve contar los que quedan: el número baja antes de que suelten la carpeta (`tests/tree.rs`).

**Sin probar todavía** con OpenCode ni con Len, con copias grandes de un proyecto real y en la app instalada.

## Trigesimoquinta iteración: seguir cuando un trabajo se corta

27 de diciembre de 2026, sobre `ea7c0067c`.

| Pieza | Cómo |
| --- | --- |
| Cuándo sale «Seguir» | Bajo la última respuesta, si no llegó a su final y el agente ya había hecho o escrito algo: la app se cerró, el agente se cayó, falló la conexión o llegó a su tope de pasos (`was_cut`, en `history.rs`) |
| Cuándo no | Si la persona lo paró, si se acabó el plan (eso tiene su propio aviso), si el modelo se negó, si el chat ya no cabe, o si no llegó a hacer nada: entonces se reintenta |
| Qué hace | Un turno nuevo en el mismo chat y con la misma sesión, contestado como el chat está ahora. El agente lee que se cortó y que mire primero lo que ya está hecho (`GoOn::Cut`, en `family.rs`). Es el mismo camino que «seguir cuando vuelva el plan» |

🔴 No se envía nada sin pulsar, tampoco al volver a abrir la app. 🔴 La página sólo dice qué chat: si se puede seguir y lo que lee el agente lo pone Rust. Una revisión sigue sin poder editar.

**Comprobado** con las pruebas y mirando la página en claro y en oscuro con un chat cortado de mentira.

**Límites.** «Reintentar» sigue al lado y es otra cosa: manda el mensaje entero otra vez. Si el agente ya no conserva la sesión, el turno falla diciéndolo y «Seguir» no vuelve a salir.

**Sin probar todavía** con un agente de verdad cortado a mitad.

## Trigesimocuarta iteración: lo que no se envió sigue en su caja

27 de diciembre de 2026, sobre `924a51436`.

| Pieza | Cómo |
| --- | --- |
| Qué se guarda | De cada chat de los cinco agentes: lo escrito, lo adjunto, el mensaje que espera a que acabe el turno y las notas sobre líneas cambiadas. En `boxes.json`, en la carpeta de la app (`boxes.rs`, `src/boxes.ts`) |
| Cuándo | 0,3 s después de dejar de escribir, y enseguida cuando la caja se vacía. Las escrituras van de una en una: lo ya enviado no puede volver porque llegue tarde una más vieja |
| Al abrir | Se abre el chat que estaba delante, con su caja como estaba. Los demás la recuperan al abrirlos. Nada se envía |
| Chats sin empezar | Salen en la lista con su primera línea. Vuelven con su carpeta, su rama o copia elegida, su cuenta y, si eran una revisión, con su límite de sólo leer |
| «Reiniciar» | Ya no avisa de lo que queda guardado. Sí de lo escrito a Len en sus páginas, que no se guarda, y de una caja que no se pudo escribir en el disco |

🔴 La página nombra los archivos por su número, nunca por su ruta. 🔴 Un chat sin empezar se guarda con su origen: sin él, una revisión volvería como un chat que puede editar. 🔴 La cuenta habitual elegida a mano no es lo mismo que ninguna elegida.

**Comprobado en Windows** con la app compilada y una carpeta de usuario vacía: se escribe, se pega un archivo, se cierra y al volver a abrir están los dos en la caja; cambiado el texto, vuelve el nuevo. No se envió nada.

**Arreglado de paso.** Los archivos que prepara la app se llamaban `1-conversation.md` y `1-changes.md`, y el código los buscaba sin el número: si el agente no llegaba a arrancar, el segundo intento iba sin ellos, y el aviso de volver atrás podía decir que el agente recordaba lo que en realidad iba adjunto. Ahora llevan su nombre.

**Límites.** Se pierde lo tecleado en los últimos 0,3 s si la app se cierra en ese momento. Un archivo que se movió o se borró ya no sale. Un `@archivo` vuelve como texto, sin su enlace. Un texto que escribió la app («Revisa…», «Sigue…») y la persona no tocó no se guarda: se prepara otra vez con un clic. Un primer mensaje que se cierra mientras se hace su copia no vuelve.

**Sin probar todavía** con un agente de verdad trabajando y un mensaje en espera.

## Trigesimotercera iteración: actualizaciones automáticas

27 de diciembre de 2026, sobre `62f5b55fa`. Diseño local, `2026-12-27-firma-y-actualizaciones-len-desktop`, parte 1. La firma de Windows es aparte y no está hecha. Versión 0.2.0, la primera que se actualiza.

| Pieza | Cómo |
| --- | --- |
| Buscar | `updates.rs`, con `tauri-plugin-updater` 2.14.1. Al abrirse y cada seis horas pide `latest.json` a GitHub y baja la versión nueva a la memoria. Se puede apagar |
| Qué se acepta | Sólo una versión más alta, firmada con la clave de OpenLen y para ese número (`requireSignedVersion`): un instalador viejo no puede hacerse pasar por nuevo |
| Aviso | `update-foot.tsx`, al pie de la barra lateral. Nada se instala sin pulsar, tampoco al cerrar |
| Lo que se perdería | Antes de cerrar dice si hay algo trabajando, una terminal abierta o texto sin enviar, también en chats que no están delante |
| Instalar | Se para todo como al cerrar la app, y el instalador la vuelve a abrir. Si no arranca, se reabre la versión de antes |
| Publicar | `len-desktop-release.yml` y `scripts/release.mjs`. Los pasos, en [RELEASE.md](RELEASE.md) |

🔴 Sin clave en `tauri.conf.json` no se busca nada, y la app dice que esa copia no se actualiza sola. La clave la crea una persona, no un agente. **Creada por Jesús el 28 de diciembre de 2026:** aquí sólo está la parte pública; la secreta, en su gestor de contraseñas y en el entorno `len-desktop-release` de GitHub, que pide su aprobación y sólo admite `master`. Falta publicar la primera versión: sin ella no hay nada que encontrar.

**Comprobado en Windows** con la app compilada, una clave de usar y tirar, una carpeta de usuario vacía y un instalador falso: encuentra la versión, la baja, avisa del texto sin enviar, se cierra en un segundo y llama al instalador con `/P /UPDATE /R`.

**Límites.** La versión bajada se guarda en memoria: si se cierra la app sin instalarla, se baja otra vez. Los chats a los que se les acabó el plan siguen esperando después de reiniciar; un trabajo a medias, no.

**Sin probar todavía:** el flujo de GitHub, que sólo se puede lanzar cuando esté en `master`, y una actualización con un instalador de verdad.

**De paso:** la lista de ficheros con claves de Len en una carpeta (`agent/secrets.ts`) se había quedado corta frente a la de Rust desde `bd4a7d83a`. Vuelven a ser la misma.

## Trigesimosegunda iteración: la primera vez

27 de diciembre de 2026, sobre `7bacaeacf`. Diseño y plan locales, `2026-12-27-cinco-mejoras-len-desktop` y `2026-12-27-len-desktop-la-primera-vez`. Quinta y última entrega: instalar un agente con un botón y traer chats del terminal.

| Pieza | Cómo |
| --- | --- |
| Instalar | `install.rs`. Donde había un enlace, un botón que antes dice de dónde viene. Corre el instalador oficial de cada casa (`claude.ai`, `chatgpt.com`, `antigravity.google`), sin permisos de administrador; la dirección está escrita en Rust y la página sólo dice cuál |
| Cuándo vale | Cuando el programa aparece y contesta a `--version`. Si no, lo dice, quita lo que quedó a medias y ofrece el enlace para hacerlo a mano. Si ya estaba, no corre nada |
| Uno cada vez | Con «Cancelar», que para el instalador y todo lo que abrió. Hace falta 1 GB libre |
| Traer chats | `runs/bring.rs`, `bring.tsx`. Un botón en la cabecera de la lista enseña los de los últimos 30 días, con su carpeta y su fecha y ninguno marcado. La lista la da el agente (`session/list`): la app no abre sus archivos |
| Qué se trae | Una copia (`session/fork`) con lo dicho, los pasos y los archivos cambiados (`session/load`). El original queda como estaba. No se envía nada ni corre nada de la persona (servidores, hooks) |
| Después | Es un chat como los demás: sigue en su copia y en su carpeta, y se puede volver atrás en la conversación |

**Límites.** Sólo se traen de Claude y de ChatGPT: los demás guardan aparte lo de esta app y lo del terminal. Se miran los de la cuenta elegida. La copia aparece también en la lista del terminal, y si se borra aquí, sigue allí. Un chat cuya carpeta ya no está se ve, pero no se puede traer. Las fechas de cada mensaje no llegan: se usa la del chat. De lo hecho antes de traerlo no hay foto de la carpeta, así que esos archivos no se pueden devolver.

**Comprobado con los adaptadores de verdad** (0.119.0 y 2.16.1), con chats inventados en carpetas aparte, sin cuenta y sin enviar nada: los dos listan, copian y dan el chat entero.

**Sin probar todavía:** ningún instalador se ha corrido de verdad, ni nada de esto en la ventana instalada o con los chats de una persona.

## Trigesimoprimera iteración: cerrar una copia aparte

27 de diciembre de 2026, sobre `e34308544`. Diseño y plan locales, `2026-12-27-cinco-mejoras-len-desktop` y `2026-12-27-len-desktop-cerrar-una-copia`. Cuarta de cinco entregas: al pie del panel de cambios de un chat que trabaja en una copia, «Traer a main», «Pedir propuesta en GitHub» y «Borrar la copia».

| Pieza | Cómo |
| --- | --- |
| Traer | `branches/joins.rs`. Los commits de la copia pasan a la rama de la que salió, en la carpeta original. Primero se prueba con `git merge-tree`, que no toca la carpeta; al confirmar se hace sólo si nada cambió desde lo que se enseñó |
| Sin commit, o choca | No trae nada: deja en la caja el mensaje para que lo haga el agente. La app no envía nada |
| Lo que ha de cumplir la carpeta original | Estar en esa rama, sin cambios sin commit y sin otro chat trabajando. Los archivos nuevos que git no conoce no estorban, salvo que lleguen con ese nombre: una unión de git escribe encima de lo ignorado sin avisar, así que se niega y los nombra |
| Lo que nunca hace | Forzar, descartar, guardar un stash (tampoco si git lo tiene puesto) o subir nada. Si git falla a mitad, deja la carpeta como estaba |
| Propuesta en GitHub | Sólo llena la caja, y sólo si el proyecto tiene un remoto. La abre el agente, con el acceso de la persona |
| Borrar la copia | El borrado que ya había. La rama y el chat se quedan; un mensaje en ese chat dice que la copia se borró (`copyGone`) |

**Límites.** Traer necesita git 2.38; con uno anterior lo dice. De las copias hechas antes no se sabe de qué rama salieron: se usa la que tenga la carpeta original, y se ve antes de confirmar. Los hooks del proyecto no corren al unir, como en el resto de lo que hace la app con git. Mientras dos chats trabajen en la misma copia, no se puede borrar; un chat hijo que trabaja en la de quien lo abrió puede traer, pero no borrarla.

**Sin probar todavía:** en la ventana instalada, con un agente real y con una propuesta de verdad en GitHub.

## Trigésima iteración: seguir cuando vuelva el plan

27 de diciembre de 2026, sobre `03b02972a`. Diseño y plan locales, `2026-12-27-cinco-mejoras-len-desktop` y `2026-12-27-len-desktop-seguir-cuando-vuelva`. Tercera de cinco entregas: la casilla «Seguir aquí cuando vuelva» en el aviso de plan agotado.

| Pieza | Cómo |
| --- | --- |
| Quién decide | `resumes.rs`. La página dice qué chat y con qué modelo; la hora se la pregunta Rust al agente, con la cuenta de ese chat. Nunca cambia de cuenta |
| A la hora | Vuelve a leer los límites. Con plan, el chat sigue con el modelo y los permisos que tenía; sin plan, espera a la hora nueva. Si no puede leerlos, lo intenta cada 5 minutos, 12 veces |
| El envío | El camino de los chats hijos (`family.rs`, `go_on`): la página recibe un número y las palabras las pone Rust. Si no llega al agente, no se queda para otro mensaje |
| Límites | Apagado siempre. Sólo si vuelve en menos de 24 horas. Si se agota otra vez a mitad, vuelve a esperar: tres veces como mucho hasta que la persona escriba |
| Se cancela | Con «Cancelar», al escribir en el chat, al cambiar su modelo, esfuerzo o permisos, al borrarlo o al quitar la cuenta |
| No sigue solo | Si a esa hora la app estaba cerrada, o el ordenador llevaba dormido más de 30 minutos: lo dice en el chat y con un aviso de Windows, y ofrece «Seguir ahora». Abierta otra vez antes de la hora, sigue esperando |

**Límites.** Len, OpenCode y el pago por uso no tienen esa hora y no lo ofrecen. Gemini no dice que un mensaje se cortó por el plan, así que con él no se vuelve a esperar solo. El ordenador no se mantiene despierto.

**Sin probar todavía:** con un plan agotado de verdad, y en la ventana instalada.

## Vigesimonovena iteración: volver atrás

27 de diciembre de 2026, sobre `bd4a7d83a`. Diseño y plan locales, `2026-12-27-cinco-mejoras-len-desktop` y `2026-12-27-len-desktop-volver-atras`. Segunda de cinco entregas: «Editar desde aquí», bajo cada mensaje de la persona.

| Pieza | Cómo |
| --- | --- |
| La conversación | Un chat nuevo con lo de antes de ese mensaje, y el mensaje en la caja. No se envía nada y el otro chat queda entero. Al saludar se piden marcas (`session.cursors`); de cada turno se guarda la del final (`history::Mark`) y el chat nuevo empieza con `session/fork` hasta la del turno anterior |
| Sin marcas, o si la copia falla | Lo de antes va adjunto en `conversation.md`, como al seguir con otro agente. En un chat de antes de esta versión no hay marcas |
| Los archivos | `snapshots/returns.rs`. Uno a uno, sólo si se marca, y sólo los que siguen exactamente como los dejó el último turno de ese chat. Se mira otra vez al confirmar |
| Deshacer | Lo necesario se escribe antes de tocar nada; si no se puede, no se toca nada. Con la misma regla |
| Nunca | Claves, lo que ignora git, más de 10 MB, lo que no se copió y lo que lleva fuera de la carpeta. Tampoco con otro chat trabajando en ella, en otra rama, con una fusión a medias o si falta la foto de un turno |

**Comprobado sin gastar:** Claude Code 2.1.354 y Codex dan las marcas, y la copia olvida lo posterior (con un modelo de mentira y guiones aparte). Gemini acepta el saludo nuevo; no se sabe si da marcas.

**Límites.** «Deshacer» está hasta enviar el primer mensaje o cerrar la ventana. De los archivos adjuntos de un mensaje sólo se guarda el nombre: tras reiniciar hay que adjuntarlos otra vez, y se dice.

**Sin probar todavía:** con un agente de verdad desde la app, con OpenCode y en la ventana instalada.

## Vigesimoctava iteración: ver todos los cambios y comentar

27 de diciembre de 2026, sobre `dddd88490`. Diseño y plan locales, `2026-12-27-cinco-mejoras-len-desktop` y `2026-12-27-len-desktop-ver-todos-los-cambios`. Primera de cinco entregas.

| Pieza | Cómo |
| --- | --- |
| La foto de la carpeta | `snapshots.rs`. Justo antes de cada mensaje y al acabar, también si se para o falla. A git sólo se le pregunta (`branches::listing`), sin ejecutar los filtros del repositorio, y en su carpeta no se escribe nada |
| Qué se copia | Sólo lo que git no tiene igual, con sus bytes exactos, en los datos de la app. De cada turno queda lo que cambió |
| Qué no | Lo que ignora git, las claves (`is_secret`, ampliada), lo que pasa de 10 MB y las imágenes, vídeos y similares que pasen entre todos de 100 MB. De eso se dice que cambió y por qué no se ve |
| Topes | 1 GB en total, 2 GB libres en el disco, 20.000 archivos fuera de git y 10 segundos. Una foto que no se puede hacer nunca para el mensaje |
| El panel | `read_changes`: «Este chat» o «Último mensaje», también con lo de antes de seguir con otro agente. Mientras trabaja se ven sus pasos; al acabar, lo que dice la carpeta. Si de algún turno no hay foto, lo dice |
| Comentar | `notes.ts`. Un comentario por línea, de cada chat, en memoria. «Llevar a la caja» pone archivo, línea y código en la caja y no envía nada |
| Que lo revise otro | Recibe también lo que cambió un comando |

**Lo que no hace:** sin git, y en las carpetas añadidas, sigue como antes. Lo que la persona u otro chat cambien mientras trabaja el agente también sale, y el panel lo dice.

**Sin probar todavía:** con un agente de verdad y en la ventana instalada.

## Vigesimoséptima iteración: de tu carpeta a OpenLen

26 de diciembre de 2026, sobre `a6641f97a`. Diseño y plan locales, `2026-12-26-carpeta-a-openlen`. Fase 2 de Len en local, para los cinco agentes: piden subir una carpeta y sale una tarjeta. Nada sube sin «Subir», y publicar es otro clic.

| Pieza | Cómo |
| --- | --- |
| La herramienta | `upload_to_openlen`, en el servidor MCP de la app (`doorway.rs`). Contesta en el acto: la tarjeta la pulsa la persona |
| Qué sube | Lo decide `packing.rs`: una web con `index.html`, una app React como las de OpenLen o lo compilado en `dist`, `build` u `out`. Se quedan claves, enlaces, lo que aparta git y los documentos que la web no nombra. Un documento va por su dirección: enlazar `docs/contrato.pdf` no sube `clientes/contrato.pdf` |
| La tarjeta | `uploads.rs`. Si la carpeta cambió desde que se enseñó, se enseña otra vez. Un corte no crea otro proyecto: el número de un proyecto que se está creando se guarda por carpeta y cuenta hasta que OpenLen contesta |
| El servidor | `POST` y `PUT /api/projects/from-folder`: entra todo o nada, con versión para deshacer, y vuelve a mirar si hay claves. Sólo acepta un ZIP sin comprimir, y corta lo que pase del tope mientras lo lee |
| Actualizar | Se comparan tres huellas: la carpeta, OpenLen y la última subida (`/.openlen/upload.json`). Lo cambiado sólo en OpenLen se queda; lo cambiado en los dos lo decide la persona. «Que los junte» sólo cuenta para un archivo si el agente lo recibió y luego lo cambió |
| Apagarlo | `OPENLEN_FOLDER_UPLOAD=0`. No depende de que Len en local esté encendido |

**Probado** con un guion de punta a punta, sin tocar producción: Rust subió tres carpetas (HTML, React, Vite) a la ruta de verdad con una base de usar y tirar, y se publicaron en una carpeta temporal. El `clientes.xlsx` de cada una no estaba en lo enviado, ni en la base, ni en lo publicado.

**Sin probar.** Un agente real que la llame, el servidor desplegado, publicar con una cuenta y la app instalada.

**Límites.** 48 MB y 5.000 archivos por subida. Una carpeta llamada como una ruta que OpenLen se reserva (`/api/`, `/uploads/`…) no se puede subir: hay que renombrarla. Lo que se escribe en las páginas desde OpenLen no baja solo a la carpeta: sólo con «Que los junte».

## Vigesimosexta iteración: Len en una carpeta del ordenador

26 de diciembre de 2026, sobre `5a0a8b5f5`. Diseño y plan locales, `2026-12-26-len-en-local`. Fase 1: Len trabaja en una carpeta como los otros cuatro, con los créditos de OpenLen de la persona. «Len · tus páginas» sigue igual.

| Pieza | Cómo |
| --- | --- |
| El agente | `len.mjs` (`desktop/agent/`), un agente ACP más, con el mismo bucle que la web (`runAgentLoop`). Lee, escribe y ejecuta aquí |
| El modelo | Cada llamada va de `len.mjs` a Rust, que tiene la clave, y de ahí a `POST /api/agent/local`. El servidor pone el prompt y las herramientas y cobra esa llamada |
| Lo dicho | Sólo en el ordenador. El servidor guarda en memoria la última respuesta 2 minutos, para no cobrarla dos veces si se corta la línea. Un deploy la pierde |
| Los permisos | Mirar dentro de la carpeta no pregunta. Cambiar, ejecutar, salir de ella y los ficheros con claves, sí (`permissions.ts`) |
| Encenderlo | `OPENLEN_LOCAL_LEN=1`, o la persona en `OPENLEN_LOCAL_LEN_ONLY_USERS`. Apagado, la ventana no lo ofrece |

**Sin probar.** Un encargo real con el modelo, y cuántos créditos gasta; el servidor desplegado; la app instalada. Todo lo de ahora es con un modelo de mentira.

## Vigesimoquinta iteración: el navegador integrado

26 de diciembre de 2026, sobre `a9fbafcac`. Diseño y plan locales, `2026-12-26-navegador-len-desktop`. El agente abre y prueba lo que programa en una página dentro de la ventana, y la persona la ve y la usa.

| Pieza | Cómo |
| --- | --- |
| La página | WebView2, creado con `wry` (la misma versión que usa Tauri) y no a través de Tauri: así no recibe `__TAURI_INTERNALS__`. Datos en su propia carpeta. Se maneja por el protocolo de depuración, sin abrir ningún puerto (`webview.rs`) |
| Las reglas | `browser.rs` y `sites.rs`, en Rust: este ordenador y los ficheros de la carpeta, sin preguntar; una web, una vez por sitio y chat; la red de casa, cada vez. Se mira dónde está la página en el momento de actuar |
| Las herramientas | Ocho, con los nombres del navegador de Claude Code, por la misma puerta local de `start_chat` (`doorway.rs`) |
| La pregunta | Un permiso más del turno (`Event::Permission.site`); si el turno acaba, la pregunta también |
| La ventana | `browser.ts`, `browser-panel.tsx`. La página se pinta por encima de todo lo nuestro: cuando un menú tiene que pasar por delante, se cambia por una foto suya |

**No tocar sin leer.** `hide()` en WebView2 deja las capturas sin contestar para siempre: la página se saca de la vista, nunca se esconde. Fuera de este ordenador no hay `javascript_tool`, ni se escribe en campos de contraseña o tarjeta.

**Sin comprobar.** Que ChatGPT, Gemini y OpenCode acepten una imagen como respuesta de una herramienta, y que cada agente deje vivo su servidor entre turnos. Piden un mensaje real con cada uno.

## Vigesimocuarta iteración: un chat abre otros chats

26 de diciembre de 2026, sobre `2975970ae` más la fusión de `feat/child-chats` (los chats hijos de la web). Diseño y plan locales, `2026-12-26-chats-hijos-len-desktop`. El modelo es Claude Code desktop: un chat propone otros, con su encargo; aparecen debajo del suyo y, al acabar todos, él sigue solo con lo que trajeron.

| Pieza | Cómo |
| --- | --- |
| Las dos herramientas | `start_chat` y `message_chat`, en un servidor MCP de la propia app (`doorway.rs`), sólo en 127.0.0.1, con una clave distinta por conversación, abierto sólo mientras hay alguna. Se da en `session/new`, como el de OpenLen: no se toca la configuración de nadie |
| Las reglas | `family.rs`, en Rust: siempre hay tarjeta, sólo en un turno que escribió la persona, 5 chats trabajando y 10 abiertos por mensaje suyo; un hijo no abre otros por su cuenta y el que revisa tampoco |
| La vuelta | La escribe la app al acabar el turno del hijo, no el modelo. El padre despierta una sola vez, cuando no trabaja ninguno |
| Permisos | Los de cada chat, como siempre: abrir uno no le da permiso para nada |
| La ventana | `family.ts`, `proposals.tsx`; el panel compartido arranca un turno sin mensaje (`LocalSend`), en un chat que puede no estar en pantalla |

**Lo que se ve antes de pulsar.** El encargo entero, quién lo hace (se puede cambiar), qué plan gasta, qué empresa lo leerá si es otra, y que este chat seguirá solo. «Copia aparte» va sin marcar y dice que sale del último commit y que sus cambios se quedan en su rama.

**Preguntado a los programas instalados, abriendo una conversación y sin enviar ningún mensaje.** Claude (adaptador 0.119.0), ChatGPT (codex-acp 2.16.1) y Gemini (agy) aceptan el servidor con su clave y piden la lista de herramientas. OpenCode no está preparado en este ordenador: sin comprobar.

**Con los agentes reales** (26/12/2026, `examples/family_probe.rs`, carpeta de usar y tirar, cuatro turnos, 51 s): a Claude se le pidieron dos archivos hechos por otros chats, uno de Claude y otro de Gemini. Propuso las dos tarjetas con el agente pedido en cada una; pulsadas, los dos trabajaron a la vez, cada uno hizo sólo su archivo y sin pedir permisos (modo «acepta ediciones», heredado), y el primero siguió solo una vez, cuando acabó el último, leyó los dos y contestó. Las tarjetas las pulsó la sonda, no una persona.

**Falta.** ChatGPT y OpenCode proponiendo o haciendo un encargo, que un modelo proponga chats sin que se le pida, y todo esto en la aplicación instalada.

## Vigesimotercera iteración: los menús `/` y `@`

La misma caja de la web, con lo del agente que contesta. `/` al principio enseña sus comandos y habilidades; `@`, los archivos y carpetas donde trabaja el chat. Elegir sólo escribe: nada se envía hasta que la persona pulsa.

- **La lista la dice el agente** (`available_commands_update`), con la descripción de su autor. Aquí no hay ninguna escrita a mano: si no da nada, no hay menú y lo escrito sale igual.
- **Antes del primer mensaje** se abre el agente sólo para preguntarle, sin enviar nada, y se recuerda por cuenta y carpeta mientras la app está abierta. Mientras, «Buscando comandos…».
- **`/login` y `/logout` no se ofrecen ni se envían:** la cuenta se cambia en la app, que si no seguiría creyendo que es la de antes. `model`, `clear` y `rename` no se ofrecen: la app tiene los suyos.
- **Las habilidades de ChatGPT** se ven como `/nombre` y se escriben `$nombre`, que es como él las llama.
- **`@`** da lo que git conoce y lo nuevo que no ignora; sin git, la carpeta hasta ocho niveles. Nunca archivos de entorno, claves ni certificados, ni lo que haya detrás de un enlace. En una copia aparte, los de la copia.
- **Va el texto tal cual y un `resource_link`** con la dirección, sin el contenido: lo lee el agente, con sus permisos. Rust sólo deja salir lo que él mismo ofreció. Lo que se borra del texto no va.
- **Fuera:** señalar otros chats, líneas o recursos de MCP; crear habilidades; las de OpenCode.

**Con los agentes reales, sin enviar ningún mensaje** (26/12/2026, `cargo run --example commands_probe`): Claude da 89 en 2 s, ChatGPT 89 en 13 s y Gemini 31 en 11 s. Claude y ChatGPT no guardan esa conversación; Gemini deja una vacía en la carpeta de la app, que no sale en la lista de chats. El `/plan` de ChatGPT avisa de su cambio de modo y la caja lo sigue. Si a la persona le falta aceptar que se paga aparte, no hay menú hasta que lo acepte.

**Sin probar:** OpenCode de verdad (no está descargado en este equipo), enviar un comando o un `@` a un agente real, y la app instalada.

## Vigesimosegunda iteración: avisos de Windows

Un aviso cuando un agente pide permiso (con sonido), termina (sin él) o se para por un fallo (con él), como la app de Claude Code. Vale para los cuatro agentes y para Len: lo que su equipo espera de la persona, y cuándo termina o se para él.

- **Calla** si ese chat está en pantalla y la ventana es la activa; si lo paró la persona; y si algo que esperaba sale justo después (se espera un segundo antes de decir que terminó). Con otro chat delante, sí avisa.
- **Uno por chat**: el siguiente ocupa su sitio, y se retira al contestar, al abrir el chat, al borrarlo y al cerrar la app. Pulsarlo trae la ventana y abre ese chat, como un clic en la lista. El permiso se da en la app: en el aviso puede no caber entero.
- **Cuándo y con qué palabras lo decide la página** (`notices.ts`); `notices.rs` los enseña. Lo que dice un agente entra en el documento como texto, nunca como XML, en una línea de hasta 160 letras y sin caracteres que lo hagan leerse al revés.
- **Windows sólo los enseña de una app que conoce**: el instalador escribe `com.openlen.desktop` en su acceso directo. Donde no los enseña (sin instalar, o apagados en su Configuración, que es donde se apagan), lo que espera a la persona hace parpadear la barra de tareas.
- **La primera vez**, Windows contesta con un error al preguntarle si los enseña (la app nunca ha avisado): se enseña igual y se pregunta después. Con «No molestar» van al centro de notificaciones, sin saltar ni sonar.
- **Probado en Windows de verdad** (`cargo run --example notices_probe`): sale, se sustituye y se retira. **Sin probar:** que pulsarlo traiga la ventana minimizada (`… -- press`), y en la app instalada.

## Vigesimoprimera iteración: elegir la rama y trabajar en una copia aparte

Un chat nuevo elige debajo de la caja en qué rama empieza, o si trabaja en una copia aparte de la carpeta (un `git worktree`). Igual para los cuatro agentes: lo hace la app antes de despertar a ninguno.

- **Nada cambia hasta el primer mensaje.** Si no se puede, no se envía nada, el texto y los archivos vuelven a la caja y se dice por qué. Empezado el chat, ya no se mueve.
- **Cambiar de rama** es `git switch` sin forzar nada, con las negativas de Claude Code: otro chat trabajando en esa carpeta (de cualquier agente: `Desk`), cambios sin guardar que chocan, commits que no están en ninguna rama, la rama abierta en otra carpeta. Los cambios que no chocan se quedan donde estaban. Nunca `stash`, `--force` ni descartar.
- **La copia** va en `<repositorio>/.len/worktrees/<nombre>`, con una rama nueva `len/<nombre>` desde el último commit, y se apunta en `.git/info/exclude`, no en el `.gitignore`. No lleva lo que no está en commits ni lo que git ignora, salvo lo que diga `.worktreeinclude`. Si `.len` es un enlace, no se hace.
- **Borrar la copia** sólo con su chat y si la persona lo marca, diciendo antes lo que git no guarda. No se ofrece si tiene cambios sin guardar o si otro chat trabaja en ella. Su rama se queda.
- 🔴 `git worktree remove` **borra sin avisar lo ignorado y sigue los enlaces** hasta vaciar la carpeta a la que llevan. Por eso la app aparta la carpeta, la borra ella (`remove_dir_all` no sigue enlaces) y git sólo la olvida.
- **git se ejecuta sólo en `branches.rs`**, por su ruta entera (un repositorio puede traer su propio `git.exe`), sin ganchos, sin `fsmonitor` y sin pedir contraseñas. La página manda un nombre de rama, nunca una ruta.
- **Un primer mensaje que aún no ha salido** no está guardado en ningún sitio: `unsent.ts` lo tiene en la lista mientras la ventana está abierta. Al cerrar la app se pierde, como lo escrito sin enviar.
- **Fuera:** crear ramas con nombre propio, ramas que sólo están en el servidor, cambiar de rama a mitad de un chat, traer los cambios de una copia, botones de commit y PR, y limpiar copias solas.

**Probado** (25/12/2026) con repositorios de verdad de usar y tirar y agentes de mentira. **Sin probar:** con un agente real y con la app instalada.

## Vigésima iteración: corregirle a mitad, su lista de tareas y la rama

| | Corregir a mitad | Lista de tareas |
| --- | --- | --- |
| Claude, ChatGPT | Sí, `_session/steering` | Sí, `plan` |
| OpenCode | Sí, `_session/steering` | Sí: es su paso `todowrite`, que aquí se cuenta como la de los demás |
| Gemini | No lo ofrece. Lo escrito espera y sale cuando termina, y la caja lo dice antes de escribir | No la manda |

- **Quién puede ser corregido lo dice su saludo** (`_meta.steering.supported`), no su nombre. Se pide `promptRequired`: a uno que acaba de terminar no se le abre otro turno que aquí nadie seguiría.
- **La corrección entra en el mismo turno** (`Runs::add`), con sus archivos, y se guarda con él (`Turn.added`): sale al volver a abrir el chat, en `conversation.md` y en lo que recibe quien revisa.
- **Lo que no puede entrar espera** a la vista, encima de la caja, con «Recuperar»: Gemini, una orden como `/compact`, o uno que ya terminaba. Al acabar bien se envía solo, y lo que se esté escribiendo sigue en la caja. Si se para o falla, vuelve a la caja y no se envía nada.
- **Si no contesta en 20 s** el texto se queda en la caja: puede que lo haya recibido, y decide la persona. Lo que espera no se guarda en el disco: al cerrar la app se pierde, como lo escrito sin enviar.
- **La lista** se guarda con el turno. La de un ayudante suyo no se enseña (sus pasos sí: «Ayudantes y archivos entregados»). `todowrite` de OpenCode ya no pide permiso: sólo escribe su propia lista.
- **La rama** (`branch.rs`) se lee de los archivos de git, sin ejecutar nada, también en una copia de trabajo. Sin rama, el principio del commit. No se sigue un `.git` que apunte a otro ordenador: sólo con mirar, Windows le diría quién es la persona. Se mira otra vez al terminar cada turno y al volver a la ventana. Desde la vigesimoprimera iteración se elige antes del primer mensaje; después, cambiarla es cosa del agente o de la terminal.

**Con los agentes reales:** sólo se miró qué ofrecen, sin mensajes (23/12/2026): el saludo de Claude y de Gemini, y el código de ChatGPT y de OpenCode. **Sin probar:** una corrección de verdad, la lista de verdad y la app instalada.

## Decimonovena iteración: seguir un chat con otro agente

Un chat empezado sigue con otro agente sin volver a explicar nada. «Seguir con ChatGPT» está en el menú de debajo de la caja y, cuando se acaba el plan, en el aviso, junto a las otras cuentas. Se ve como el mismo chat: lo anterior arriba, una línea que dice quién contesta desde ahí, y la caja lista. No se envía nada hasta que la persona pulsa.

- **Por debajo es un chat nuevo** del otro agente, en las mismas carpetas, con `conversation.md` adjunto. El de antes no se toca y sigue en la lista. Rust guarda de dónde viene (`history.rs`, `Earlier`: agente, chat y último mensaje que pasó) y sólo se copia eso: lo anterior se lee cada vez de su chat. Si se borra, o es de otra cuenta, se dice que ya no está y el chat sigue.
- **`conversation.md`** (`handover.rs`) lleva toda la cadena, con el nombre de quien contestó cada vez, en 100.000 bytes: el primer mensaje y los últimos que quepan. Es un registro: nunca lo que leyeron los pasos ni lo que hay en los archivos.
- **Mientras trabaja no se puede**, y el menú lo dice. Manda el último clic.
- **Lo que se estaba escribiendo** va con el chat, con sus archivos, y se queda también donde estaba. Un último mensaje que no tuvo respuesta va a la caja. Uno preparado y sin enviar vuelve tal como se dejó si se pide otra vez, salvo que el primero haya seguido; pasado a un tercero lleva sólo su archivo, y de vuelta a su agente se abre el chat de antes con lo escrito.
- **Si el agente no pudo arrancar** (sin sesión, sin instalar), el mensaje siguiente vuelve a llevar `conversation.md` aunque la persona lo escriba de nuevo en vez de reintentar.
- **«Archivos cambiados» y «Que lo revise…»** cuentan lo de antes de la línea. Los nombres de los archivos con claves se guardan con el chat: borrar el de antes no hace que su contenido salga en `changes.md`.
- **Una revisión sigue como revisión**, sólo lectura, y no se ofrece a quien hizo el trabajo. Lo decide Rust.
- **El aviso de plan agotado** sale ahora también con una sola cuenta, si hay otro agente. Seguir con otra cuenta pinta igual lo anterior.
- **Límites:** si dos agentes hicieron el trabajo, sólo se descarta como revisor al último. Lo anterior no lleva los archivos de la persona, sólo su nombre.

**Con los agentes reales** (23/12/2026, `examples/go_on_probe.rs`, un mensaje a cada uno, «Sigue con lo que falta»): Claude (18 s) y ChatGPT (35 s) hicieron el archivo que faltaba, con la regla dicha sólo en el chat anterior, sin repetir el otro ni preguntar. **Sin probar:** Gemini, OpenCode y la app instalada.

## Decimoctava iteración: que lo revise otro

Lo que un chat cambió lo revisa otro agente, en un chat nuevo suyo que sólo lee. «Que lo revise…» está en «Archivos cambiados» y en el menú de debajo de la caja; «Pasar a Claude», bajo la última respuesta del revisor. Los dos dejan la caja escrita y ninguno envía.

- **Qué recibe** (`src-tauri/src/review.rs`): `changes.md`, de 100.000 bytes como mucho, con lo que se pidió y el antes y el después de cada sitio. No van las explicaciones del agente. De un `.env` (y todo lo que empiece así), una clave o un certificado sólo se dice que cambió, también si se le cambió el nombre. Si no cabe, van los cambios últimos y se dice cuántos faltan.
- **La marca** (`history.rs`, `Review`) la guarda Rust con el chat: sigue al reabrir la app, al seguir con otra cuenta y al cambiar de revisor antes de enviar. Con otra cuenta, `changes.md` se vuelve a escribir.
- **No escribe** (`runs.rs`): cada mensaje va en modo Plan diga lo que diga la página; no se le da OpenLen; a Claude se le quitan además las herramientas de editar, porque las reglas propias de la persona podrían permitirlas sin preguntar; y todo permiso que no sea leer, buscar, consultar o ejecutar un comando se contesta que no sin preguntar. Codex dice «execute» también al usar una herramienta de un servidor: esos pasos se recuerdan y se niegan. Leer un archivo de claves, si pide permiso, también se niega.
- **La vuelta** se escribe debajo de lo que hubiera en la caja, como cita y una sola vez, y los archivos adjuntos se quedan.
- **Límites:** si un agente lee la carpeta sin pedir permiso, la aplicación no puede impedir que abra un `.env`: sólo se lo pide el mensaje. Lo que la persona escribió con una clave dentro también va. Los comandos se siguen preguntando, y uno que la persona acepte o ya tenga permitido puede cambiar algo, igual que una herramienta de un servidor MCP suyo que ya tenga permitida. Lo que cambió un comando no está en `changes.md`.

**Con el agente real** (23/12/2026, `examples/review_probe.rs`, carpeta de usar y tirar con tres fallos puestos): Claude encontró los tres en 16 segundos, sin proponer un plan, y los archivos quedaron iguales. Fue antes de quitarle las herramientas de editar. ChatGPT, con el plan agotado, llegó como `spent`; ya con plan encontró también los tres en 29 segundos, sin tocar los archivos. **Sin probar:** Gemini y OpenCode revisando, y la app instalada.

## Decimoséptima iteración: una sola lista de chats

El selector de agente de arriba ya no existe. La barra lleva los chats de Claude, ChatGPT, Gemini y OpenCode juntos, por día, cada uno con la cara de quien contesta, y un clic abre cualquiera.

- **La lista** (`desktop/src/board.ts`) no guarda nada: cada agente conserva sus chats, su motor, sus avisos y sus cuentas. De los agentes que no se han abierto se leen los chats guardados sin arrancarlos.
- **Abrir un chat** (`App.tsx`, `wish`): el agente de ese chat pasa delante cuando el chat ya está leído, y manda el último clic. Uno que no se puede leer deja a la persona donde estaba.
- **Quién contesta** se elige debajo de la caja, y ahí van también sus cuentas. Un chat sin empezar pasa a otro agente con su texto, sus fotos y archivos y sus carpetas (`carry_folders`), y no se envía nada; el modo vuelve a Manual. Uno empezado se queda con el suyo: con otro empieza un chat nuevo.
- **Lo escrito y sin enviar no se pierde** al irse a otro chat o a otro agente, mientras la app siga abierta: ese chat se queda montado, y «Chat nuevo» vuelve al que estaba a medias.
- **Con otra cuenta desde fuera:** si la lista de un agente llega sin el chat que se abrió al arrancar, ese chat se cierra.
- **Sin sesión**, los chats de un agente se leen igual, también con una sola cuenta.
- **OpenCode** recuerda ya qué chats son suyos (`opencode::whose`): antes no salían hasta abrirlo.
- **Al abrir la app** se vuelve al último chat (`len:last-chat`); antes, a uno nuevo o al último de ese agente.
- **Len** es una fila fija abajo, y desde sus páginas se vuelve con «Todos los chats».

Comprobado con agentes de mentira y con capturas en claro, oscuro y con un tema, a 1200 y 420 píxeles, y con 0 y 300 chats. **Sin probar:** en la app instalada con los agentes reales.

### La lista de chats, por carpeta

Los chats de todos salen bajo la carpeta en la que trabajan; la usada más recientemente, arriba (27/12/2026). El botón de encima de la lista la pone por día, como antes, y se recuerda, igual que las carpetas plegadas (`len:chats-by`, `grouping.ts`).

- **La carpeta la dice Rust** con la lista (`history.rs`, `Entry.folder`): la que eligió la persona, también cuando el chat trabaja en una copia aparte o sigue a otro que está en una (`branches.rs`, `original`). Sin carpeta elegida, «Sin carpeta».
- **Un chat hijo va con el que lo abrió**, trabaje donde trabaje.
- **Dos carpetas con el mismo nombre** dicen dentro de cuál están. Plegada, una carpeta sigue diciendo que algo trabaja en ella. Al buscar no hay ninguna plegada.

## Decimosexta iteración: OpenCode, gratis y sin cuenta

Un cuarto agente para quien no tiene ningún plan. Se prepara con un clic: baja [OpenCode](https://opencode.ai) 2.6.7 (125 MB) y habla con sus modelos gratis por ACP. No hay cuentas, ni límites de un plan, ni OpenLen dentro, y no entra en el equipo de Len.

- **La descarga** (`opencode_setup.rs`): una sola versión, de su propia casa en GitHub, y sólo si su SHA-256 es el fijado. Lo que queda a medias se borra. Al acabar se abre una vez, porque el primer arranque es lento (unos 39 s medidos, con otro trabajo pesado a la vez; después, 4 s).
- **Cómo arranca** (`opencode.rs`, `OpenCode::begin`), medido con el programa real:
  - 🔴 Por defecto lo permite todo. Aquí pregunta por todo menos leer y listar dentro de las carpetas del chat, y también por los `.env`.
  - 🔴 Buscar dentro de los archivos (`grep`) también pregunta: su permiso dice qué se busca y no dónde, y con un `allow` enseñaba un `.env` sin preguntar.
  - 🔴 `OPENCODE_DISABLE_CLAUDE_CODE` no apaga `~/.agents/skills`: mandaba los nombres y descripciones de las skills de la persona en cada mensaje. La regla `skill: deny` lo quita.
  - Los subagentes están apagados: podían usar un modelo que la persona no aceptó.
  - 🔴 Una carpeta ajena puede traer plugins, servidores y permisos que corren solos. `OPENCODE_DISABLE_PROJECT_CONFIG=1` lo apaga; el `AGENTS.md` o `CLAUDE.md` del proyecto se le dice por su nombre, sin seguir enlaces.
  - 🔴 Sin `OPENCODE_DISABLE_CLAUDE_CODE=1` envía el `~/.claude/CLAUDE.md` de la persona.
  - Sus carpetas son de la app (`XDG_*`): no ve ni toca un OpenCode que ya esté instalado. Las variables `OPENCODE_*` heredadas se quitan, y sólo se admite el proveedor `opencode`: una clave del entorno no añade modelos de pago.
  - El agente que pone títulos está apagado: usaba otro modelo.
- **Qué modelo recibe lo escrito**: 🔴 si el modelo pedido no está, OpenCode usa `big-pickle` sin avisar, y puede entrenar con ello. Por eso cada mensaje lleva su modelo. Los dos que [dicen no guardar ni entrenar](https://opencode.ai/docs/zen) (`QUIET`) van primero; cualquier otro espera el sí de la persona, que se guarda para ese modelo. Si no queda ninguno de los dos, no se elige otro: se dice.
- «Permitir siempre» no se ofrece: OpenCode lo guardaría donde la persona no puede verlo ni quitarlo.
- Un archivo nuevo sólo se ve entero en la petición de permiso; de ahí sale lo que enseña «Archivos cambiados».

**Con el OpenCode real** (`examples/opencode_probe.rs`, 23/12, tres mensajes al modelo por defecto): descarga y comprobación en 30 s; dentro de una carpeta hostil, con una clave falsa en el entorno, leyó una carpeta añadida, pidió permiso para escribir, siguió el chat después de cerrarse, vio una foto y, con un «no», no ejecutó la orden. No corrió nada de esa carpeta y no apareció nada en las carpetas propias de OpenCode. Las tres últimas reglas se comprobaron después con el mismo programa y un modelo de mentira en este equipo, mirando lo que se enviaba: antes salían el `.env` y las skills; ahora, no.

**Pendiente, menor:** la lista de modelos se pide una vez por apertura; cualquier fallo al descomprimir se achaca a la falta de espacio; cerrar la app a media preparación deja hasta 400 MB hasta que se vuelva a preparar; al borrar un chat queda la copia de OpenCode en la carpeta de la app; y «puedes probar otro modelo» sale también cuando falla la red.

**Sin probar:** la ventana instalada (las capturas son con un OpenCode de mentira), un modelo gratis agotado de verdad y un Windows limpio.

**Antes de repartirlo:** preguntar a OpenCode (`help@anoma.ly`) si sus modelos gratis se pueden usar desde otra aplicación.

## Decimoquinta iteración: varias cuentas de Claude y de ChatGPT

La persona añade hasta cinco cuentas suyas de Claude y otras cinco de ChatGPT, ve lo gastado de cada una y elige con cuál empiezan los chats nuevos. Con una sola, lo único nuevo es «Añadir cuenta» en el menú de «Claude» o «ChatGPT». Lo que sigue vale para los dos; lo propio de ChatGPT, al final.

- **Una carpeta por cuenta** (`accounts.rs`): Claude Code la recibe en `CLAUDE_CONFIG_DIR` y allí guarda su sesión, sus ajustes y su historial. La de siempre no recibe nada. Len Desktop no lee ni copia credenciales; `accounts.json` guarda el nombre, un resumen de quién era y cuál está elegida, nunca un correo.
- **Un chat sigue con la cuenta con la que empezó** (`history.rs`, `home`), también si se elige otra mientras trabaja. Los chats de antes son de la de siempre. Si en la carpeta de una cuenta entró otra persona, no se envía nada.
- 🔴 **Ningún camino cambia de cuenta sin un clic**, tampoco al gastarse un plan. No hay ajuste para ello.
- **Añadir** abre el inicio de sesión oficial (`claude auth login --claudeai`). Si vuelve una cuenta que ya estaba, se dice y no queda nada. Con la API no se pueden añadir: Claude Code no separa ese acceso por carpetas.
- **Quitar** detiene lo que trabaja con ella, cierra su sesión con Claude Code y borra su carpeta y sus chats. Si no se puede cerrar la sesión, no se borra nada. La de siempre no se quita desde aquí.
- **Volver a entrar** en una cuenta añadida sólo vale con la misma persona: con otra, se cierra esa sesión y se dice.
- Si la lista de cuentas no se puede leer, se aparta y no se borra ninguna carpeta. Sólo se limpian las que quedaron apuntadas en ella como de nadie (`spare`).
- El sí a un cobro aparte es de cada cuenta (`billing.rs`).
- La cuenta añadida empieza sin los ajustes, skills ni servidores de la otra; los de cada proyecto sí valen. OpenLen se conecta otra vez en cada una.

- **Cuando se agota** (fase 2, `spent.ts`, `spent-notice.tsx`): el adaptador contesta `-32003` cuando el plan no da más y Rust lo llama `spent`; el texto del error no se interpreta. Después se leen los límites de esa cuenta para saber de qué modelo es y cuándo vuelve. Si el turno falló con otro error del agente, sólo se avisa si algún límite está al 100 %. El aviso sale en los chats de esa cuenta que usan ese modelo, y se va a su hora o cuando un turno acaba bien.
- **Seguir con otra cuenta:** se quitó en la cuadragesimonovena iteración, por las condiciones de OpenAI.

Probado con agentes de mentira (`tests/accounts.rs`, `tests/runs.rs`, `src/accounts*.test.*`). Con el Claude Code real y sin enviar ningún mensaje (`examples/accounts_probe.rs`): una carpeta nueva está sin sesión, y cerrar la sesión en ella no toca la cuenta de siempre.

**Sin probar:** dos cuentas reales a la vez (hace falta que la persona entre con una segunda) y un límite agotado de verdad.

**Las de Gemini** (fase 4, `gemini.rs`), medido con `agy` 1.6.2 y sin enviar mensajes:

- Cada una tiene su carpeta (`agy --gemini_dir <carpeta>`; con guion bajo, porque con guion no vale delante de `login` ni de `usage`) y su lista (`accounts-gemini.json`). La cuenta de siempre se llama igual que antes.
- 🔴 **La carpeta sola no basta**: sin `AGY_CLI_FORCE_FILE_TOKEN_STORAGE=1`, Antigravity contesta con la cuenta de siempre y no avisa. Las dos cosas se ponen en un solo sitio (`Gemini::begin`).
- 🔴 **Esa variable no está documentada** y una actualización podría quitarla. Por eso se pregunta también por una carpeta siempre vacía: si allí hay alguien, las cuentas no están separadas (`notApart`) y con las añadidas no se envía nada. Se mira antes de iniciar sesión, y otra vez a los cinco minutos o cuando cambia el programa. Sólo vale que Antigravity diga «not signed in»: si la pregunta falla, no se sigue.
- Hueco conocido: si la variable dejara de valer y además la cuenta de siempre no tuviera sesión, la cuenta que se intenta añadir quedaría como la de siempre. No se guarda como añadida ni se pierde ninguna sesión.
- Antes de cada mensaje, si en la carpeta de una cuenta añadida hay otra persona, no se envía nada (`signedOut`).
- Al quitar una se borran sus archivos de sesión, sin leerlos. `agy logout` no se usa: nada dice que no cierre la de siempre.
- Un turno sin plan puede acabar bien, con el aviso escrito como texto. Con dos cuentas o más se leen los límites después de cada turno, y sólo ellos deciden. Los modelos de Google tienen un plan y los de otras casas, otro. El JSON puede omitir la cifra cuando es cero (`omitempty` en el programa): sin cifra y con hora de vuelta se toma como agotado. Eso no se ha visto con un plan agotado de verdad.
- El equipo de Len trabaja siempre en la cuenta de siempre, y su panel enseña los límites de esa.

**Sin probar con Gemini:** una segunda cuenta real, `agy acp` en una carpeta con sesión después de esta versión, y un límite agotado de verdad.

**Las de ChatGPT** (fase 3, `codex.rs`):

- Cada una tiene su carpeta en `CODEX_HOME` y su lista (`accounts-codex.json`), aparte de las de Claude. En la carpeta de siempre (`~/.codex`) no se escribe nada.
- 🔴 **Una carpeta nueva no tiene aislamiento en Windows**: medido con Codex 0.167.0-alpha.3.2 y sin enviar mensajes, sus comandos escribían fuera del proyecto también en modo de sólo lectura. Por eso, antes de que nadie entre, `prepare` escribe un `config.toml` con `[windows] sandbox = "mxc"` y, si no vale, `"unelevated"`; nunca `"elevated"`, que pide administrador. Si Codex sigue diciendo que no está preparado, la cuenta no se añade.
- **Sin aislamiento no se envía nada** (`noSandbox`), tampoco con la cuenta de siempre. Se pregunta con `windowsSandbox/readiness`: vale `ready` y `updateRequired`; un Codex que no sepa contestar no vale. Una respuesta mala no se recuerda. Los chats de esa cuenta se siguen leyendo.
- Si una cuenta añadida pierde el aislamiento (por ejemplo, porque otro Codex más nuevo no entiende `mxc`), se vuelve a poner sola en su carpeta, sin tocar lo demás de su `config.toml`. La de siempre la prepara la persona.
- Volver a entrar no deja a nadie de quien no se sepa quién es: se cierra esa sesión. Quitar una cuenta cancela el inicio de sesión que esté a medias.
- La sesión de la cuenta y la de sus servidores MCP van en archivos de su carpeta (`cli_auth_credentials_store`, `mcp_oauth_credentials_store`), no en el almacén de Windows, que es de todas.
- Sólo se añaden cuentas del plan de ChatGPT, nunca una clave.
- Conectar OpenLen se hace en la cuenta del chat que lo pidió, no en la elegida.
- El aviso de agotada y «Seguir con otra» son los mismos: `codex-acp` contesta el mismo `-32003`.
- Límite conocido: dos cuentas de ChatGPT con el mismo correo (la personal y la de una empresa) cuentan como una.

Probado con un Codex de mentira (`tests/codex.rs`) y, con el real y sin mensajes (`examples/accounts_probe.rs <carpeta> codex`): la carpeta preparada queda aislada (escribe dentro, no fuera, y nada en sólo lectura), está sin sesión, y cerrarla no cambia la cuenta de siempre. **Sin probar:** entrar de verdad con una segunda cuenta de ChatGPT, dos a la vez y un límite agotado de verdad.

La pregunta a Anthropic (abajo) tiene que incluir también las varias cuentas.

## Decimocuarta iteración: el equipo de Len, sólo con Gemini

Len puede dar un encargo a Gemini en el ordenador de la persona. Apagado por defecto en tres sitios: el servidor (`OPENLEN_LOCAL_TEAM=1`, o `OPENLEN_LOCAL_TEAM_ONLY_USERS`), cada proyecto y cada ordenador.

- El encargo se guarda en el servidor (`subagentRuns`, `executor = "device"`); la ventana lo recoge (`src/team.ts`), Rust decide si puede y en qué carpeta (`src-tauri/src/team.rs`), y el resultado vuelve a Len por el mismo camino que sus otros subagentes. La ventana pregunta cada 2 s mientras hay trabajo o se acaba de escribir a Len, y cada 15 s tras dos minutos de calma.
- La carpeta la elige la persona en la ventana del sistema; ni la página ni Len pueden nombrar otra. Un encargo a la vez, ocho por mensaje, 30 minutos cada uno, ninguno con más del 90 % del plan gastado ni con una cuenta que se cobre aparte.
- Si en el chat hay texto que escribieron otras personas, el encargo espera el sí de la persona, que lo lee entero.
- Sin latido durante dos minutos, el encargo se cierra y Len se entera con el siguiente mensaje.
- Cerrar la sesión de OpenLen o apagar el equipo en el servidor detiene al agente. La consulta del plan y la de la cuenta tienen 15 s (`acp::say`); sin respuesta sobre el plan, el encargo empieza igual.

Probado con agentes de mentira y una base Postgres en memoria (`src/team-flow.test.tsx`). 

**Un encargo real a Gemini (22/12, `examples/team_probe.rs`, sin Len ni servidor):** dos textos de una línea leídos y un permiso para escribir, 32 s.
- En Manual pregunta antes de escribir, con el fichero y el contenido; con un no, no escribe.
- 🔴 Tras un no, termina su turno: ni una palabra, y como si hubiera acabado bien. `deliver.ts` le dice a Len que no lo dé por hecho.
- Gastó cerca de un 1 % de la semana del plan (de 89,5 a 90,5 %) y otro 1 % de las cinco horas. Una sola medida.
- Su proceso ya no estaba a los 4 s de acabar.

**Sin probar:** qué dice al salir a internet, si pregunta antes de borrar, un encargo que llegue al final, y el recorrido con Len y el servidor de verdad. La migración (`npm run subagents:migrate`) va antes que el código en producción.

Claude y ChatGPT no están en el equipo: Claude espera la respuesta de Anthropic (abajo).

## Decimotercera iteración: contexto, límites del plan y menú de la carpeta

- **Contexto** (`usage.ts`, `usage-menu.tsx`): el círculo junto al modelo. Lo dicen los tres agentes con `usage_update` de ACP; se guarda con cada turno, así que vuelve al abrir la app. «Compactar» deja `/compact` en la caja: lo envía la persona. Sólo en Claude, donde se vio bajar de 92 mil a 15 mil tokens: codex-acp no conoce esa orden y Antigravity la anuncia, pero en un chat corto contestó vacío y no bajó. El desglose por categorías no está: el adaptador de Claude no lo manda.
- **Límites** (`limits.rs`, `read_limits`): se preguntan sólo al abrir el panel y valen un minuto o hasta el siguiente turno. Claude Code, con `get_usage` (experimental: puede cambiar); Codex, con `account/rateLimits/read`; Antigravity, con `agy usage --json`, que dice lo que queda y tarda unos 4 s. Sin mensajes ni coste. Si un agente no contesta o no hay plan, la sección no sale.
- **Carpeta** (`folder-menu.tsx`): mostrar en el Explorador, copiar la ruta, cambiar, agregar y abrir en la terminal. En un chat empezado, cambiar abre un chat nuevo, porque la sesión sólo se reanuda en la suya.

## Duodécima iteración: Gemini, con el Antigravity de la persona

**Qué hay.** El selector ofrece también Gemini: conversaciones, carpetas, modelos, modos y avisos propios. Por detrás corre [Antigravity CLI](https://antigravity.google/docs/ide/extensions/acp) (`agy acp`), el programa de Google sin modificar, con la cuenta de Google de la persona. La app de Antigravity no lo trae: se instala aparte (333 MB), y comparte con ella el inicio de sesión. No viaja en el instalador de Len Desktop.

**Por qué no Gemini CLI.** Sus [condiciones](https://github.com/google-gemini/gemini-cli/blob/main/docs/resources/faq.md) prohíben que otra aplicación use su inicio de sesión. Las de [Antigravity](https://antigravity.google/terms) (sección 6, leídas el 22/12/2026) permiten ponerle una interfaz de terceros por ACP mientras el programa vaya sin modificar, y prohíben sacar sus credenciales o usarlo de modelo para otro agente. No hablan de repartir esa interfaz a otras personas: volver a mirarlo antes de publicar.

**Cómo** (`gemini.rs`, `dialect.rs`).
- La cuenta la dice `agy login --status`; tarda 1,8 s, así que vale cinco minutos. Sus credenciales no se leen. Una cuenta que no sea la de Google de una persona pide el permiso de pago aparte. `GEMINI_API_KEY` se le quita del entorno.
- 🔴 **Su modo «Default» escribe en la carpeta de trabajo sin preguntar** (medido, y [documentado](https://antigravity.google/docs/cli/permissions)). La regla `ask: write_file(*)` lo arregla, pero sólo vale en su `settings.json`: `agy --settings … acp` la acepta y la ignora. Por eso arranca con `--app-data-dir len-desktop`, una carpeta de ajustes y chats de esta app en `~/.gemini/len-desktop`; la de la persona no se toca. Se copian sus reglas `allow`, `deny` y `ask`, `strict` y la caja de la terminal. Los créditos comprados quedan apagados (`useG1Credits: false`). Si esos ajustes no se pueden escribir, no arranca.
- Con esa regla también pregunta en «Aceptar ediciones» y «Automático»: ahí contesta la app (`Launch.lets`), sólo para ediciones dentro de las carpetas del chat, con los enlaces resueltos, y nunca dentro de `.git`, `.agents`, `.gemini`, `.claude`, `.codex` ni `.vscode`.
- `--app-data-dir` sale en `agy acp --help`, no en la documentación: mirarlo si una versión nueva deja de arrancar.

**OpenLen no está dentro de Gemini.** Antigravity no pide el inicio de sesión de un servidor MCP por ACP, así que no se le da el de OpenLen. Haría falta que Len Desktop hiciera ese inicio de sesión y pasara la llave en la cabecera.

## Undécima iteración: ChatGPT, con el Codex de la persona

**Qué hay.** El selector ofrece Claude, ChatGPT y Len. ChatGPT usa el Codex que la persona ya tiene (la app de ChatGPT lo trae; también vale el de npm, WinGet o PATH) y su cuenta. Tiene sus propias conversaciones, carpetas, modelos, permiso de pago aparte y avisos; Claude queda como estaba.

**Cómo.** `codex-acp` 2.16.1 (Apache-2.0) entre la ventana y Codex, igual que el adaptador de Claude. `dialect.rs` traduce lo que ese adaptador llama de otra manera: modos, esfuerzo, planes y pasos de OpenLen. `codex.rs` pregunta al propio Codex (`codex app-server`) de quién es la cuenta y qué modelos hay, y lo recuerda hasta que cambia la fecha de `auth.json` o `config.toml`; su contenido no se lee. Sólo la suscripción de ChatGPT pasa sin preguntar: una clave, otro proveedor o un modelo local piden el mismo permiso de pago aparte que en Claude. El modo sin permisos no se ofrece.

**Codex no viaja.** `@openai/codex` está sustituido por `scripts/no-codex`: el paquete real son unos 370 MB y la persona usa el suyo.

**OpenLen dentro de ChatGPT.** Codex no pide el inicio de sesión con una dirección, sólo dice que falta. El botón «Conectar» ejecuta `codex mcp login openlen` con la dirección en los argumentos, así que no se escribe nada en su `config.toml`; las credenciales las guarda Codex.

**Condiciones.**
- OpenAI: su documentación de [app-server](https://learn.chatgpt.com/docs/app-server) admite este inicio de sesión en aplicaciones locales o de código abierto y recomienda pasar a [«Sign in with ChatGPT»](https://developers.openai.com/siwc). No vale para un servicio alojado o comercial. Leído el 22/12/2026: volver a mirarlo antes de publicar.
- El dibujo del selector no es el logo de OpenAI, que es marca suya.

**Comprobado.** Pruebas de Rust y de la ventana con un agente de mentira que habla como `codex-acp`. Con el Codex real de este ordenador: cuenta, modelos, sesión, modos y esfuerzo, y ventana real, sin enviar mensajes y sin procesos abiertos al salir.

**Sin comprobar.** Un mensaje real a ChatGPT, un permiso real de Codex, el inicio de sesión desde el botón y OpenLen conectado dentro de Codex.

## Décima iteración: hablar con Len

- Arriba de la barra lateral se elige con quién se habla, **Claude** o **Len** (`engine.tsx`, `len:engine`). Claude lleva la mascota de Claude Code (`claude-face.tsx`), porque Jesús la pidió: es de Anthropic, y antes de repartir la aplicación hay que pedirles permiso o cambiarla. La vista que no se ve sigue montada: su turno no se corta. Con Len el panel es el de la web, con su host `web`; lo nuevo del compartido son `Bar`, `Sidebar` y `sideQuestions` opcionales en ese host, que la web no usa.
- **La sesión** es la del teléfono (`/movil/entrar` → `openlen://entrar` → `POST /api/movil/llave`). Se entra en el navegador de la persona; el instalador registra `openlen:` y la app abierta recibe la vuelta por la instancia única. Sólo vale la vuelta que trae la palabra que esta app acaba de dar (32 bytes al azar), y una vez. La llave se guarda en el Administrador de credenciales de Windows.
- **La red** (`len.rs`, `len.ts`): la ventana sigue sin conexión propia. Lo que el chat pide a `/api/…` lo lleva Rust con la llave, siempre a `https://openlen.com`, sin seguir redirecciones; la página nunca ve la llave ni puede nombrar otra dirección ni la ruta que la da. La respuesta vuelve a trozos. Un 401 de `/api/projects` o `/api/agent` cierra la sesión; los demás no, porque hay rutas que sólo aceptan la de la web.
- **Proyectos** (`len-projects.tsx`): el último abierto aquí, si no el más reciente, si no uno en blanco. La lista, «Proyecto nuevo» y cerrar sesión salen del nombre del proyecto.
- **La página al lado** (`len-view.tsx`) es el borrador en el lienzo, y se vuelve a pedir cuando Len cambia algo. Hace falta que el servidor deje enmarcarla (`DESKTOP_ORIGIN`, `lib/movil/cors.ts`); con uno de antes se ofrece abrirla en el navegador. El marco no puede llamar a la app.
- Con Len la barra enseña la página y el tema. Carpeta, terminal y archivos cambiados son de Claude, que trabaja en este ordenador.
- Un enlace del chat a la web («/new?…», «/api/billing/…») se abre en el navegador (`of_openlen`).
- **Sólo en la web:** las preguntas al margen, los avisos del proyecto (Len Watch, tareas que avisan, A/B), las tarjetas «Crear» y soltar archivos con Len (se eligen o se pegan). Los logos de las fuentes salen desde el 28/12/2026: los pide la ventana por el puente (`logoOf`, `len.ts`), porque una imagen no puede llevar la llave.
- **Botones que fallaban (28/12).** Deshacer, conectar un servicio, guardar una clave, escribir al equipo, guardar una habilidad y el dominio de correo pedían rutas que sólo aceptaban la sesión de la web; ahora aceptan también la llave (`rutas-de-la-app.ts`). Borrar una clave, desconectar el dominio y gestionar miembros siguen sólo en la web. Un servicio con inicio de sesión se conecta en el navegador de la persona (`openOutside`) y la app pregunta al volver. El selector de fotos lleva dentro la lista de OpenLen y sube como una foto pegada; aquí no tiene «Tus subidas», recortar el fondo ni editar con IA. `/btw` ya no se ofrece. Sin probar en la ventana de verdad.
- **Hasta desplegar el servidor** no hay página al lado, votos, esfuerzo guardado, menú de skills, `@` ni turnos más antiguos: esas rutas todavía no aceptan la llave. El chat, los proyectos y publicar sí.

## Novena iteración: el diseño, con los temas de OpenLen

- La ventana ya no lleva la barra de Windows: tiene la suya (`title-bar.tsx`), con la lista de chats, chat nuevo, el nombre del chat, la página del proyecto (sólo si hay proyecto), la carpeta de Claude, el tema y los tres botones de ventana. Se mueve arrastrándola y se maximiza con doble clic.
- Los 29 temas de `lib/themes/bundled` van dentro de la app, más «Sin tema». Empieza con Honu Lagoon. La elección se guarda en este ordenador (`len:theme`), no en la cuenta de OpenLen. El claro u oscuro lo pone el tema; sin tema, el sistema.
- La barra lateral (`sidebar.tsx`) va de arriba abajo: chat nuevo, buscar por nombre y los chats por día. En ventana estrecha es un cajón. La barra de arriba conserva siempre la carpeta y el tema, y desde el nombre del chat se renombra o se borra.
- La caja de escribir es de una línea y crece con el texto (`desktop.css`).
- El modelo y el esfuerzo se eligen debajo de la caja (`model-menu.tsx`, `models.ts`, `models.rs`). Ningún modelo está escrito aquí: cada vez que arranca la app, un Claude Code abierto sólo para eso (`claude -p` en stream-json: sin mensaje, sin hooks, sin servidores MCP y sin guardar nada) dice sus modelos, cuáles van en «Más modelos», lo que usa ahora y, al nombrarle cada modelo de ahora por su nombre entero, si la cuenta necesita créditos de uso (`credits_required`). Cada chat guarda su elección, los nuevos toman la última, y se aplica a esa sesión (`session/set_config_option`) antes del mensaje; los ajustes de Claude Code no se tocan. Sin elegir nada, manda Claude Code. Un modelo que la cuenta no admite no envía el mensaje y lo dice.
- El «+» de la caja (`plus-menu.tsx`) abre archivos, carpeta y modo de permisos (`mode-menu.tsx`): Automático, Manual, Aceptar ediciones y Planificación. El modo es de cada chat y uno nuevo siempre empieza en Manual. Automático sólo sale con los modelos que lo tienen (`supportsAutoMode`). «Omitir permisos» no se ofrece. Debajo de la caja (`below-box.tsx`) van las carpetas, el modelo y, sólo cuando no es Manual, el modo.
- Carpetas (`folders.ts`, `Folders` en `history.rs`): la ventana del sistema la abre Rust y la página nunca escribe una ruta para añadirla. La primera de un chat sin empezar es donde Claude trabaja y queda fija con el primer mensaje, porque una sesión sólo se reanuda en su carpeta; las demás van como `additionalDirectories`, y al cambiarlas se reabre la conexión. La sesión y la forma de pago se comprueban en esa carpeta, porque puede traer sus propios ajustes. Si ya no existe, no se envía nada.
- Archivos (`files.ts`, `files.rs`): elegidos (Ctrl+U), soltados en la ventana o pegados; hasta 4 fotos y 4 archivos por mensaje. La página los conoce por un número, no por su ruta. Dentro del mensaje van las imágenes de hasta 3,5 MB, los PDF de hasta 10 MB y los textos de hasta 200 KB; de lo demás va la ruta, y lo abre Claude. Lo pegado se copia en los datos de la app y se borra con su chat. Del historial vuelven los nombres, no las fotos. Probado con el agente de mentira; falta un mensaje real con un archivo.
- «Archivos cambiados» (`changes.ts`, `changes-panel.tsx`) enseña lo que cada paso cambió de verdad: el diff que da el adaptador al acabar un `Edit` o un `Write`, también de un subagente. Se guarda con el turno (`history.rs`, `changes`; más de 200 KB, sólo que cambió). Lo que cambia un comando no se ve, y el panel lo dice. Probado con el agente de mentira; falta un mensaje real que edite un archivo.
- La terminal (`terminal.rs`, `terminals.ts`, `terminal-panel.tsx`) es de la persona: ConPTY con `portable-pty` y `xterm.js`, con PowerShell 7 si está en el PATH y si no el de Windows. Va a la derecha del chat, en pestañas (en una ventana estrecha, debajo). Cada chat tiene las suyas, en la carpeta donde trabaja; escondidas siguen, y se cierran con su chat, con la app o al dejar un chat nuevo sin escribir. Se abre con su botón o con Ctrl y la tecla de debajo de Escape. Claude no ve lo que hay en ella. Un programa que imprime sin parar espera a la ventana (1 MB por delante). Antes de publicar: juntar también las licencias de los paquetes de Rust, que `LICENSES.txt` aún no trae.
- El dibujo se queda quieto con movimiento reducido, sin tarjeta gráfica o por debajo de 50 imágenes por segundo, con la misma regla que la web (`motion-guard.ts`).
- Medido en los 29 a 1280×800, en la columna del chat: todos los textos llegan a 4,5:1 en el 99 % de los puntos. Tres necesitaron más velo que en la web (`VEIL`, `themes.ts`).
- En el chat compartido sólo hay tres huecos opcionales: `ChatHost.Bar`, `ChatHost.Sidebar` y `ChatHost.Tools`. La web no usa ninguno.
- «Abrir la carpeta» no recibe ninguna ruta de la página: abre siempre `Documentos\Len Desktop`.

## Octava iteración: cualquier forma de pagar Claude

La aplicación ya no exige una suscripción personal (`billing.rs`).

- **El plan de Claude** (Pro, Max, Ultra o Team) entra sin preguntar, como antes.
- **Lo demás** (clave de API, Console, Enterprise, token, Bedrock, Vertex u otra dirección) también entra, pero la primera vez se avisa de que puede cobrarse aparte. Hasta el «sí» no se envía nada. El «sí» vale para esa forma concreta y se guarda en `billing.json` como una huella, sin claves ni correos. Mientras se use, el pie del chat lo dice.
- **Sin sesión** se elige entre el plan (`--claudeai`) y la API (`--console`). Los dos los hace Claude Code en el navegador: ninguna clave pasa por la aplicación.

**Comprobado.** Con el Claude Code real (2.1.354), una clave falsa, una configuración vacía y un servidor local en lugar de Anthropic: 0 peticiones antes del «sí» y 1 después, con la clave. Coste: cero. Rust 52 pruebas, ventana 31, y las tres pantallas a 1000 y 420 px.

**Los dos casos que quedaban sin aviso.**

- **En los archivos de configuración.** Claude Code no dice en su estado si un token, una dirección o la carpeta de trabajo cambian quién cobra. La aplicación mira qué ajustes ponen esos archivos (los de la persona, la carpeta y la organización) y avisa igual. Solo se queda con los nombres, nunca con los valores.
- **Con un chat abierto.** Claude Code aplica esos cambios sin reiniciarse. Ahora se comprueba antes de cada mensaje (unos 0,3 s). Si cambia quién paga, se avisa; tras el «sí», el mismo chat sigue con un proceso nuevo.

**Comprobado con el Claude Code real y servidores locales**, con la salida a internet cerrada: token en el archivo, cambio con el chat abierto, Bedrock y Vertex. Cada vez, 0 peticiones antes del «sí» y respuesta después. Coste: cero.

**Un gasto que no controlamos.** Tras cada mensaje, Claude Code pide a un modelo un título para la conversación. Aquí no se ve. `CLAUDE_CODE_DISABLE_TERMINAL_TITLE` no lo apaga a través del SDK (medido: 4 peticiones para 2 mensajes con y sin él).

**Con una cuenta real**, en una configuración aparte y sin enviar ningún mensaje: «Iniciar sesión en Claude Code» entró con el plan sin avisos. «Usar la API de Anthropic» entró por Console (`authMethod: api_key`, `apiKeySource: /login managed key`), salió el aviso y «Usarla» guardó el permiso.

**Límites.** No se envió un mensaje pagado con Console, ni se probaron cuentas reales de Bedrock o Vertex. Las políticas de empresa que llegan por el registro de Windows no se miran. Si cambia el valor de una clave pero no la forma de pagar, no se vuelve a preguntar.

## Séptima iteración · F6, editar un proyecto de OpenLen

Claude edita un borrador con las herramientas de OpenLen y la ventana enseña al lado cómo queda. La conexión la pone la aplicación: cada sesión de ACP lleva el MCP de OpenLen, así que funciona en cualquier carpeta y no toca la configuración de nadie. La clave la guarda Claude Code, nunca la aplicación.

| Comprobación | Resultado |
| --- | --- |
| Pruebas de Rust, `fmt` y `clippy -D warnings` | 46 correctas: 10 de `tests/openlen.rs` y 28 de turnos, sin avisos |
| Pruebas de Desktop | 30 correctas, 6 de `project-preview.test.tsx` |
| Claude real contra un OpenLen de prueba | Listó, leyó, cambió el título y miró el resultado en un solo turno |
| El mismo turno, con la página cambiada «desde la web» entre leer y escribir | El primer cambio dio conflicto y no escribió. Claude volvió a leer, pidió permiso otra vez y conservó el cambio ajeno |
| Cerrar, abrir y pedir la publicación | El chat volvió con su proyecto, sin imagen. «Yes» a Claude dejó el panel en «En la web todavía no ha cambiado nada» y el enlace para aprobar |
| Claude real contra `mcp.openlen.com`, sin sesión | Sale «Conecta OpenLen». «Ahora no» lo quita, y vuelve al nombrar OpenLen |
| Conexión real, autorizada por la persona | Funciona. Con ella, Claude cambió el título de un borrador de prueba, la ventana enseñó la captura real, y al reabrir el chat lo restauró. Cada cambio se leyó también por otra conexión. El proyecto siguió sin publicar |
| Web: chat, herramientas, asistente y espacio | 1053 correctas en 120 archivos |
| Web: TypeScript y ESLint | Sin errores. Los 3 avisos ya existían |
| Web: 6 capturas contra la referencia de F0 | 0 píxeles distintos y mismo texto. En la primera pasada Chromium se cerró en 4 de ellas y hubo que repetirlas |
| Web: detener, red caída, error, 413 y «Len apagado» | Mismo texto final en los 5 |

**Decisiones.**

- **El estado sale de lo que contestan las herramientas**, nunca de lo que Claude dice. `openlen.rs` lo sigue por chat y solo cuenta las herramientas `mcp__openlen__`.
- Un cambio que se permitió y se cortó sin respuesta queda como «puede estar guardado o no». Uno que nadie permitió, no.
- Permitir a Claude que publique no es publicar: falta la aprobación en OpenLen, y el panel lo dice.
- La tarjeta de permiso nombra el proyecto y el archivo, enseña el antes y el después, y avisa si no es el proyecto de ese chat.
- La imagen llega dentro de la respuesta. No se usa su dirección, que caduca a los 10 minutos, ni se guarda. Un cambio nuevo la quita.
- Con el chat se guardan solo el identificador, el título y el enlace del proyecto.
- «Ver cómo queda» escribe la petición en la caja y la persona la manda: gasta su cuota.
- En la web solo cambian un aviso opcional al abrir un chat local y a qué chat local llega un borrador.

**Límites.**

- La prueba real fue sobre un borrador sin publicar. No se ha comprobado con un proyecto publicado que su sitio siga igual, ni un conflicto en el OpenLen real, ni una publicación real.
- Al guardar, OpenLen añade al `<head>` etiquetas para compartir sacadas del título. Si después se cambia el título, esas etiquetas se quedan con el anterior.
- El límite real de acceso es el que se concede al autorizar en OpenLen. La aplicación avisa, no lo sustituye.
- «Yes, and don't ask again» es de Claude Code y vale para esa herramienta en todos los proyectos. Desde entonces no sale la tarjeta, ni su aviso de otro proyecto.
- Los textos de los botones de permiso vienen de Claude Code, en inglés.
- El build de producción de la web no se repitió en esta fase.
- `LEN_MCP_URL` cambia la dirección solo en compilaciones de desarrollo.

## Sexta iteración · F7 y F8, historial, recuperación, inicio de sesión e instalador

Se hizo antes que F6 (editar un proyecto de OpenLen), porque sin esto la aplicación no se podía usar fuera del repositorio.

| Comprobación | Resultado |
| --- | --- |
| Pruebas de Rust, `fmt` y `clippy -D warnings` | 30 correctas, 22 de ellas de turnos, sin avisos |
| Pruebas de Desktop | 24 correctas |
| Matar Claude a media respuesta (real, versión final) | Lo escrito se queda, se explica, y el siguiente mensaje recordó la palabra del primero en 2 s |
| Matar la aplicación a media respuesta (real) | Ningún proceso suelto. Al abrirla de nuevo, el mismo chat con sus 4 turnos, el último marcado como interrumpido, y Claude seguía recordando |
| Recargar la ventana (real) | Los mismos 5 turnos, sin repetidos |
| Sin Node en el PATH | La versión final arranca Claude con el Node que lleva dentro |
| Iniciar sesión, con una carpeta de Claude vacía | Abre `claude auth login` oculto, espera, se cancela y se cierra con la ventana. **No se completó un inicio de sesión real** |
| Enlaces | `https` se abre en el navegador del sistema. `file:///…calc.exe` no abre nada |
| Instalador NSIS | 27,6 MB, para el usuario actual, sin firmar. **Se generó pero no se ejecutó**: la prueba usó el programa y los recursos ya compilados |
| Web: chat, herramientas, asistente y espacio | 1053 correctas en 120 archivos, las mismas que en F5 |
| Web: 6 capturas contra la referencia de F0 | Mismo texto en las 6. Cinco idénticas y una con 1 píxel que cambia un nivel de color (119 a 120). La primera pasada dio además 12 píxeles en otra, que al repetirla dio 0 |
| Web: detener, red caída, error, 413 y «Len apagado» | Mismo texto final en los 5 |
| Web: TypeScript, ESLint y build de producción | Sin errores. 433 páginas, `/new` 192 kB y 732 kB de primera carga (731 en F5) |

**Fallos que salieron al probar.**

- Si moría Claude pero no su adaptador, el chat quedaba roto para siempre («Resource not found»). El agente de mentira no lo enseñaba. Ahora, tras cualquier turno que acaba en error, el siguiente mensaje abre otro proceso y reanuda la misma sesión.
- Lo último que Claude escribía antes de una pausa no llegaba al disco. Ahora se guarda cada segundo mientras haya algo nuevo.

**Decisiones, y qué cambia del plan.**

- **Un JSON por chat en vez de SQLite.** Son pocos datos que se leen enteros, y cada escritura sustituye el fichero de una vez. Ahorra una dependencia en C y las migraciones.
- **El historial lo escribe Rust** con los mismos eventos que ve la ventana, así que no se pierde si la página cae.
- Se guarda lo que escribió la persona, la respuesta y el nombre de cada paso. No se guardan permisos ni lo que leyeron las herramientas. Va sin cifrar.
- Los chats llevan un resumen de la cuenta, no el correo, y otra cuenta no los ve.
- La lista «Chats» es la de la web (`chat-sessions-list.tsx`), alimentada por `use-local-chats.ts`. Un chat que está trabajando sigue aunque se abra otro.
- Al abrir la aplicación vuelve el último chat. Al recargar, el que estaba abierto.
- El inicio de sesión corre en un job object que no arrastra a sus hijos: cancelar no cierra el navegador de la persona.
- Instalada, Claude trabaja en `Documentos\Len Desktop`. En desarrollo, en el repositorio, con sus chats aparte (`threads-dev`).
- El instalador lleva Node y el adaptador en un fichero (`scripts/bundle-agent.mjs`). Claude Code es el de la persona, y se busca en `~/.local/bin`, WinGet, npm global y el PATH.
- La prueba de Playwright con transporte simulado que pedía F8 no se hizo: las de Vitest cubren el mismo panel, y la ventana real se maneja por CDP.

**Límites.**

- **No repartir todavía.** Ver «Condiciones de Anthropic». Falta también firmar el instalador: sin firma, Windows avisa al abrirlo.
- **Instalado y desinstalado en el equipo de desarrollo** (en silencio, `/S`). Instala en 9 s: 105 MB en `%LOCALAPPDATA%\Len Desktop`, con accesos en el menú Inicio y el escritorio. Abre en 1,4 s desde el acceso directo, sin consolas y sin duplicarse al abrirla otra vez. Muestra los chats que ya había. El Node y el adaptador instalados responden a `initialize`. Instalar encima no cambia nada.
- **Al desinstalar** se van la carpeta, los accesos y la entrada de Aplicaciones. Se quedan a propósito los chats (sin cambios), `Documentos\Len Desktop` y la clave `HKCU\Software\OpenLen\Len Desktop`. Los chats y la clave se borran solo si se marca «eliminar los datos», y eso no se probó para no borrar chats reales.
- Sin probar en un Windows limpio, ni las pantallas del instalador, ni un mensaje enviado desde la copia instalada.
- Lo que la app guarda en `%LOCALAPPDATA%` cuando se abre desde una sesión de Claude puede quedar en una copia privada de esa aplicación: comprobarlo siempre desde una terminal normal.
- El flujo de GitHub (`.github/workflows/len-desktop.yml`) no se ha ejecutado.
- Si el navegador no devuelve solo el inicio de sesión y pide pegar un código, la ventana no tiene dónde. Hay que cancelar y repetir.
- La carpeta de trabajo no se puede elegir.

## Quinta iteración · F5, conversación real con Claude Code

La ventana habla con Claude Code por ACP, sin terminal a la vista y con la suscripción de la persona. El agente simulado queda solo para las pruebas.

| Comprobación | Resultado |
| --- | --- |
| Pruebas de Rust contra un agente ACP de mentira (`tests/fake-agent.mjs`), `fmt` y `clippy -D warnings` | 18 correctas, 15 de ellas de turnos, sin avisos |
| Pruebas de Desktop | 17 correctas: puente, permiso en pantalla y textos de cada final |
| Turno 1 real | Respuesta con ñ y emoji en 4 s |
| Turno 2 real | Recordó la palabra del primero y escribió una tabla |
| Turno 3 real | Pidió permiso para escribir un archivo. Mientras esperaba no existía. Con «No» no se creó, y siguió con texto |
| Detener ese turno | 94 ms |
| Red durante los tres turnos | Ninguna petición fuera de la ventana y su IPC. Nada a `/api/agent`, así que ningún crédito de Len |
| Recargar mientras Claude arranca | Sus procesos terminan en unos 2 s y la ventana sigue |
| Cerrar la ventana | Los cuatro procesos (node y claude) terminaron |
| Con una variable `ANTHROPIC_*` en el entorno | Se niega antes de enviar nada y lo explica |
| Web: chat, herramientas, asistente y espacio | 1053 correctas en 120 archivos |
| Web: 6 capturas contra la referencia de F0 y las 5 escenas contra F4 | 0 píxeles distintos y mismo texto |
| Web: TypeScript y ESLint | Sin errores. Los 4 avisos ya existían |
| Web: build de producción en la copia de D: | Salida 0, 433 páginas, `/new` 192 kB y 731 kB, como en F4 |

**Cuota.** Los tres turnos fueron cuatro respuestas de claude-opus-5-6, el modelo que la persona tiene elegido. La primera escribió 79 716 tokens en caché (instrucciones, reglas del repositorio y herramientas) y las siguientes los leyeron de ahí. No se midió cuánto resta eso de la suscripción. El adaptador tiene una consulta `quota/status` que la app aún no usa.

**Cómo queda partido.** `acp.rs` lleva el proceso y su JSON-RPC. `runs.rs` lleva los turnos: un proceso por conversación, un solo final por turno y permisos atados a ventana, conversación, turno y solicitud. `claude.rs` decide programa, carpeta y cuenta. `commands.rs` son las tres órdenes que la página puede dar. `claude-runtime.ts` es el puente, y `runtime/permission-card.tsx` la tarjeta compartida.

**Decisiones.**

- El agente y todo lo que arranca van en un job object de Windows: el sistema los cierra aunque la aplicación muera.
- Al detener, Claude tiene 8 s para cerrar el turno. Si no contesta se cierra su proceso, y el siguiente mensaje reanuda la misma conversación.
- La sesión empieza en modo normal aunque los ajustes digan `auto`: pregunta por todo lo que las reglas de la persona no permitan ya. Esas reglas y sus hooks se aplican, así que algunos comandos corren sin preguntar.
- Las opciones del permiso salen tal cual las manda Claude, en inglés y en su orden.
- Los pasos llevan el nombre que les da Claude, nunca el de una herramienta de Len que se llame igual.
- Recargar la ventana cierra los procesos de sus conversaciones.

**Límites de entonces.** El inicio de sesión, la reanudación con Claude real, los enlaces, el historial y el instalador. Resueltos en la sexta iteración.

## Cuarta iteración · F4, el mismo panel en una ventana Tauri

El agente es simulado. Esto prueba la ventana y el panel, no una conversación real.

| Comprobación | Resultado |
| --- | --- |
| Pruebas de Desktop (`npm test` en `desktop`) | 9 correctas. Montar el panel y hacer un turno entero no llama a ninguna ruta web |
| Pruebas de Rust, `cargo fmt` y `clippy -D warnings` | 3 correctas, sin avisos |
| Frontend | Trozo principal de 231 kB comprimidos, sin next-auth ni el router de Next. El mapa y el visor de PDF van aparte |
| Ventana real, con Vite y con el binario debug de ficheros incrustados | Acentos, Mayús+Intro, Intro, tabla, lista, código, seguimiento del scroll, detener, tema claro y oscuro |
| Aislamiento en ese binario | La CSP bloquea fetch a otro origen. Navegar fuera, abrir ventanas y pedir `window.close` por IPC se rechazan |
| Cerrar a mitad de un turno | El proceso termina |
| Web: chat, herramientas, asistente y espacio | 911 correctas. Tras el último cambio del compositor se repitieron las 222 de los 35 archivos que lo usan |
| Web: MCP y contratos del hook | 760 correctas |
| Web: 6 capturas contra la referencia de F0 | 0 píxeles distintos y mismo texto |
| Web: detener, red caída, error, 413 y «Len apagado» | Mismo texto final en los 5 |
| Web: TypeScript, ESLint y build de producción | Sin errores. 433 páginas, `/new` 192 kB y 731 kB de primera carga |

En «red caída» y «Len apagado» el contador apuntó además `GET /api/agent/esfuerzo`, la lectura que el panel hace al montar. Medido desde antes de cargar la página, ocurre una sola vez: con la máquina lenta cayó justo después de instalarse el contador. Varias capturas necesitaron repetirse porque Chromium se cerraba. La memoria de la página se midió y es estable, y pasaron al liberar memoria del sistema.

**Cómo queda partido.** `chat-panel-view.tsx` es la vista compartida, `new-chat-panel.tsx` es el contenedor web (sesión, avisos y selector de imágenes) y `chat-host.tsx` dice en qué entorno se está. Desktop monta la vista con un entorno local, y su conversación vive solo en memoria.

**Lo que Desktop oculta** porque depende del servidor: menciones, skills, `/btw`, modos y esfuerzo, plan, objetivos, tareas programadas, valoraciones, deshacer, lista de chats y corregir a mitad de turno.

**Corregido al mirar la ventana.**

- El CSS pide «Inter» y el paquete la llama «Inter Variable», así que salía la fuente del sistema.
- Vite incrustaba las fuentes pequeñas como `data:` y la CSP las bloqueaba.
- La caja ofrecía corregir el rumbo mientras el agente trabaja, algo que en local no se puede.

**Pendiente para F5.** Tarjeta de permisos. Cierre garantizado desde Rust si el agente no responde al cancelar. Registrar la causa de los errores locales. Nombres de herramientas, porque `Read` saldría como «Leyendo la página». Los enlaces de una respuesta no abren nada. El historial y la lista de chats son de F7, y el instalador de F8 (`bundle.active` está en `false`).

No se añadió `@inariwatch/capture`: Desktop no ejecuta Node, solo lo usa para compilar.

Para abrirla, desde la raíz y con sus dependencias instaladas. La primera compilación de Rust tardó unos 8 minutos.

```powershell
npm.cmd --prefix desktop install
$env:CARGO_TARGET_DIR = "D:\len-desktop-target"
npm.cmd --prefix desktop run tauri dev
```

## Tercera iteración · cierre de F0 y comparación de F2 y F3

Dos copias aisladas en D:, la original (`len-test-ca879665b-3488`) y otra igual salvo los archivos del chat (`len-after-3489`). Mismo next.config.ts, limitado a una CPU. Servidor simulado de `/dev/chat`, sin créditos ni modelo.

| Comprobación | Original | Con F2 y F3 |
| --- | --- | --- |
| Build de producción | Salida 0, 433 páginas, `/new` 191 kB y 729 kB de primera carga | Salida 0, 433 páginas, `/new` 192 kB y 730 kB |
| Panel antiguo, nuevo y ai-design a 1440×900 y 390×844 | 6 capturas | 0 píxeles distintos y mismo texto en las 6 |
| Detener, red caída, error, 413 y «Len apagado → ai-design» | Texto final y rutas llamadas | Idénticos en los 5 |
| Vitest de chat y MCP | 1327 correctas, 4 omitidas, antes de añadir pruebas | 1341 correctas, 0 omitidas, 159 archivos |
| Contratos del hook, con solapamiento | | 87 correctas |
| TypeScript y ESLint | | Salida 0. Los dos avisos de use-agent-chat.ts ya existían |

La captura sustituye la antigüedad y la duración de cada turno («hace N»), que cambian en cada corrida, y espera a que carguen las fotos. Control negativo del comparador: nuevo frente a clásico da 30 931 píxeles distintos.

El build con los cambios muestra un aviso de `jose` en el Edge Runtime que la referencia no da. Llega del middleware de autenticación, ajeno a estos cambios, y se atribuye al enlace de `node_modules` fuera de la raíz de esa copia (no se ha repetido con dependencias propias). El de `replay-scenes` al copiar trazas sale en ambos.

**Corregido en la revisión, cada caso con una prueba que falló antes.**

- Regresión web de F3: si la primera petición de parar se perdía por la red, volver a pulsar ■ no la repetía hasta pasados 20 s. Ahora, con el turno identificado, cada pulsación vuelve a pedirlo, como antes. Antes del identificador sigue saliendo una sola. Las tres pruebas web de paridad pasan también contra el hook original.
- Detener decidía por el runtime del último render y no por la ejecución viva. Un turno local quedaba sin parar si el panel perdía el runtime a mitad.

**Pendiente para F4 y F5, visto en la revisión.** En local, las fotos, los archivos y las menciones salen del compositor, pero `start(key, text)` no los recibe: ocultarlos o ampliar el contrato en F4. Si un agente local no cierra tras cancelar, el turno sigue ocupado, porque la espera máxima de 20 s solo existe en la web: F5 debe garantizar el cierre desde Rust. El `catch` local muestra un error genérico y no registra la causa.

**Memoria.** Con 16 GB, un Next dev en frío llega a unos 5 GB y deja a Chromium sin memoria virtual (se cierra sin mensaje o da `spawn UNKNOWN`). Compilar una vez, reiniciar con `--max-old-space-size=2200` y capturar después. Las capturas, los textos y los scripts (`len-reference.cjs`, `len-scenes.cjs`, `len-compare.py`) están en `.cache`, fuera de Git.

## Segunda iteración · chat compartido

Ejecución individual en el árbol de trabajo. Los cambios se dejaron sin commit. La fase 1 usa Rust de forma independiente y en esta iteración se usó un doble de agente para evitar consumo real.

| Prueba | Resultado |
| --- | --- |
| Caracterización previa del hook | Dos pruebas verdes en el código original. Dos conversaciones, recarga, UTF-8 fragmentado, detener antes del ID y error seguido de cierre |
| Lector SSE | Rojo por módulo ausente. Verde al extraer el lector y preservar eventos desconocidos, campos extra y errores de conexión |
| Ejecución local | El envío con el doble falló inicialmente por la ruta web. Los casos de doble parada y carga de historial también detectaron fallos, corregidos en el controlador |
| Regresión de adjuntos | La prueba existente detectó una espera antes de la instantánea. La selección y los adjuntos se capturan en el mismo tramo síncrono |
| Vitest de chat y MCP | 1335 correctas, 4 omitidas. PostgreSQL de prueba local, máximo dos workers |
| Pruebas específicas del hook y de contratos entre módulos | 85 correctas, con solapamiento respecto a la suite anterior |
| TypeScript | npm run typecheck con tsBuildInfoFile aislado en .cache, salida 0 |

**Decisiones.** La interfaz local de texto devuelve un flujo tipado. El transporte web conserva la respuesta HTTP y la forma de cada evento SSE para que el hook pueda mantener sus errores, reenganche, créditos, confirmaciones y ruta clásica. El hook conserva el único estado visual de turnos. El código nativo no se importa en Next. Los turnos locales no se reenvían a Len al fallar.

**Límite de F3.** La ausencia de tráfico web se ha verificado en el hook con texto local y cancelación. El panel completo aún tiene servicios Next, historial, habilidades y sondeos propios. Mantener el runtime local sin activar en producción hasta aislarlos en F4. La presentación de permisos, las herramientas ACP reales y el cierre del proceso corresponden a F5.

Para repetir desde la raíz en un entorno con la base local de pruebas disponible:

```powershell
npm.cmd run typecheck -- --tsBuildInfoFile .cache/len-typecheck.tsbuildinfo
npm.cmd test -- components/workspace-v2/chat lib/mcp --minWorkers=1 --maxWorkers=2
npm.cmd test -- credits-client.test motivo-llega-a-la-tarjeta undo-turn.test adjuntos-por-turno carpeta-cambiada desktop-parity runtime/turn runtime/web-stream --minWorkers=1 --maxWorkers=1
```

Windows, base ca879665b. Los cambios anteriores en infra/MCP_OAUTH_RUNBOOK.md, lib/len-bench/conductor.ts, lib/len-bench/sesion.ts, package.json y scripts/len-bench.ts quedaron fuera del trabajo. El [plan local](../docs/superpowers/plans/2026-12-21-len-desktop.md) está en una carpeta ignorada por Git.

## F0 · lectura y pruebas existentes

- `npm run typecheck -- --incremental false` terminó con código 0.
- `npm test -- components/workspace-v2/chat lib/mcp` ejecutó también mcp-connectors. 1287 pruebas pasaron, 44 quedaron omitidas y 9 suites de PostgreSQL fallaron al conectar a localhost en el sandbox. Al repetir solo las 9 con acceso a PostgreSQL local, sus 40 pruebas pasaron. Resultado combinado de dos ejecuciones: 1327 correctas, 4 omitidas. Registros locales en .cache/len-f0-{tests,types,pg}.log.
- Entonces quedaban pendientes el build aislado, la referencia visual y las pruebas de paridad. Se cerraron en la segunda y la tercera iteración.

## Ayudantes y archivos entregados (28/12/2026)

- **Un ayudante es una tarjeta**, no un paso: qué hace, cómo va, sus pasos y lo que contestó (`LocalHelpers`, `chat/local-steps.ts`). Claude marca los pasos de un ayudante con `_meta.claudeCode.parentToolUseId`. No tiene botón de parar: se para con su turno.
- **ChatGPT dice que lanzó uno y cuándo acabó**, nunca qué hace ni qué contestó: su tarjeta sólo lleva el nombre y cómo va (`rawInput.activityKind` y `agentThreadId`). Los de OpenCode están apagados; Gemini y Len en una carpeta no tienen.
- **Un archivo se entrega con `present`**, una herramienta de la app que tienen los cinco (`src-tauri/src/runs/present.rs`), hasta 4 por llamada. No pide permiso ni copia nada: el archivo sigue donde está.
- **La app se presenta a los agentes** (`instructions` de `doorway.rs`) y les dice que un enlace a un archivo en su respuesta no abre nada. Sin eso, ChatGPT tenía `present` y puso enlaces.
- 🔴 La página nunca manda una ruta: manda el agente, el chat y el número del archivo, y Rust mira otra vez, al abrirlo, que siga dentro de las carpetas del chat y que no sea de claves.
- 🔴 Un archivo nunca se abre con su programa: las imágenes, los vídeos, los PDF y los textos se ven dentro (hasta 50 MB), y el resto se señala en su carpeta.

**Con los agentes reales** (28/12/2026, en una copia aparte de la app): Claude y ChatGPT lanzaron dos ayudantes a la vez, se vieron trabajar y acabar, y los dos entregaron sus dos archivos con `present` por su cuenta. Un texto se vio dentro; un CSV y un SVG se señalaron en su carpeta. **Sin probar:** Gemini, OpenCode y Len en una carpeta con `present`, los logos de las fuentes con la cuenta de una persona, y la app instalada.

## F1 · prueba personal

Cargo 1.95.0, Claude Code 2.1.352 y claude-agent-acp 0.119.0. El MCP openlen ya figuraba conectado en la carpeta de este repositorio. La cuenta inicialmente desconectada pasó a claude.ai, firstParty y Pro tras el inicio de sesión del usuario.

Rust inició el adaptador vía Node y stdio. ACP 1 anunció loadSession. Una única solicitud real devolvió un fragmento de texto, una llamada list_projects completada y end_turn. No se guardaron respuestas ni nombres de proyectos. El programa comprueba la identidad de la herramienta y el estado, sin validar el número de proyectos. La consulta puede enviar metadatos del listado a Claude. No se solicitó escritura. La prueba no mide facturación, reanudación efectiva ni latencia de streaming prolongado.

### Repetición desde la raíz en PowerShell

El primer comando solo hace falta si falta el adaptador. Se omite el binario opcional para usar la instalación personal del CLI. El ejemplo usa la carpeta raíz como cwd para heredar la configuración local del MCP.

```powershell
npm.cmd install --prefix .cache/len-probe --ignore-scripts --omit=optional --no-audit --no-fund @agentclientprotocol/claude-agent-acp@0.119.0
Set-Location desktop/src-tauri
$env:CARGO_TARGET_DIR = "$PWD/target"
cargo fmt --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked
cargo run --locked --example claude_probe -- initialize
cargo run --locked --example claude_probe -- account
```

Solo para una nueva consulta que consume cuota del proveedor, desde desktop/src-tauri:

```powershell
cargo run --locked --example claude_probe -- read
```

El ejemplo rechaza solicitudes de permiso distintas de list_projects. Este control solo se aplica cuando Claude solicita permiso. No sustituye al aislamiento de herramientas o a las restricciones del servidor. Se ejecuta con los permisos ya concedidos al CLI en el proyecto. La integración final deberá comprobar capacidades y permisos en cada contexto. No redistribuir la caché ni asumir que otro directorio hereda este MCP.
