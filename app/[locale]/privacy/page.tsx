import type { Metadata } from "next";
import { setRequestLocale } from "next-intl/server";
import { LegalPage } from "@/components/legal-page";
import { Link } from "@/i18n/navigation";

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || "https://openlen.com";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  return {
    title: locale === "es" ? "Aviso de privacidad" : "Privacy Policy",
    description:
      locale === "es"
        ? "Qué datos personales trata OpenLen, para qué, con quién los comparte y cómo ejercer tus derechos (LFPDPPP y RGPD)."
        : "What personal data OpenLen processes, why, who it shares it with, and how to exercise your rights (LFPDPPP and GDPR).",
    alternates: { canonical: `${SITE_URL}/${locale}/privacy` },
  };
}

export default async function PrivacyPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const es = locale === "es";

  return (
    <LegalPage
      title={es ? "Aviso de privacidad" : "Privacy Policy"}
      updated={es ? "Última actualización: 26 de diciembre de 2026" : "Last updated: December 26, 2026"}
    >
      {es ? (
        <>
          <p>
            <strong>Jesús Bernal</strong>, que opera OpenLen, es el responsable
            del tratamiento de los datos personales que recabamos a través del
            creador de landing pages con IA en openlen.com. Este aviso explica qué
            datos personales tratamos, para qué, con quién los compartimos y cómo
            puedes ejercer tus derechos. Funciona como nuestro{" "}
            <strong>Aviso de Privacidad</strong> conforme a la Ley Federal de
            Protección de Datos Personales en Posesión de los Particulares de
            México (LFPDPPP) y, para visitantes de la Unión Europea, conforme al
            Reglamento General de Protección de Datos (RGPD).
          </p>
          <p>
            Lo importante primero: no vendemos tus datos, no los compartimos con
            anunciantes, no recabamos categorías especiales de datos personales
            sensibles (como salud o biometría), protegemos los datos sensibles
            de cuentas conectadas con cifrado en tránsito y en reposo, y nuestra
            analítica es respetuosa y sin cookies.
          </p>

          <h2>Responsable del tratamiento</h2>
          <p>
            El responsable de tus datos personales es{" "}
            <strong>Jesús Bernal</strong>, que opera OpenLen, con sede en México.
            Para cualquier asunto de privacidad, incluido el ejercicio de tus
            derechos, escríbenos a{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a>.
          </p>

          <h2>Qué datos recopilamos</h2>
          <ul>
            <li>
              <strong>Datos de cuenta</strong> — tu correo, nombre opcional, URL
              de imagen de perfil opcional, contraseña protegida mediante hash
              (bcrypt), plan, rol y saldo de créditos de IA. Puedes iniciar sesión
              con Google mediante Auth.js.
            </li>
            <li>
              <strong>Tu contenido</strong> — los proyectos que creas (título,
              brief y HTML), las versiones guardadas y las transcripciones de
              edición por chat (incluidas las URL de imágenes que adjuntes en el
              chat). Este contenido se elimina en cascada al borrar tu cuenta.
            </li>
            <li>
              <strong>Datos de facturación y pago</strong> — tu suscripción de
              pago se gestiona a través de <strong>Polar</strong> (Polar Software
              Inc., Estados Unidos), que actúa como nuestro comerciante registrado
              (Merchant of Record). Polar trata los datos de pago y los datos
              financieros o patrimoniales (datos de tarjeta, dirección de
              facturación e impuestos), emite la factura y cobra los impuestos
              aplicables. OpenLen solo conserva el estado de tu suscripción y tu
              plan; <strong>nunca</strong> almacenamos números de tarjeta.
            </li>
            <li>
              <strong>Cuentas conectadas</strong> — cuando conectas Vercel o
              GitHub para exportar, guardamos un token de acceso{" "}
              <strong>cifrado</strong> (AES-256-GCM). Al desconectar la cuenta, el
              token se elimina.
            </li>
            <li>
              <strong>Dominios personalizados</strong> — un token de verificación
              aleatorio para comprobar la propiedad del dominio mediante un
              registro DNS TXT.
            </li>
            <li>
              <strong>Tokens de restablecimiento de contraseña</strong> — solo
              guardamos un hash del token, con una vigencia de 1 hora.
            </li>
            <li>
              <strong>Envíos de formularios en páginas publicadas</strong> —
              cuando un visitante envía un formulario en la página publicada de un
              usuario, guardamos los valores de los campos más metadatos (la
              dirección IP y el User-Agent del visitante, conservados brevemente
              para protección frente a spam y abuso, además del referente y el
              país, dispositivo y navegador derivados). Ver el apartado «Datos de
              visitantes».
            </li>
            <li>
              <strong>Chat de las páginas publicadas</strong> — si el dueño de una
              página activa el chat, guardamos lo que el visitante da para abrir
              una conversación (un nombre de usuario y, si quiere, un nombre
              visible, un correo y una contraseña protegida mediante hash) y los
              mensajes que intercambia con el dueño o su equipo, que llegan a la
              Bandeja del dueño. Si la página tiene además el asistente, las
              preguntas del visitante se envían a nuestro proveedor de IA para
              contestarlas con el contenido de la página, y no las guardamos. Ver
              el apartado «Datos de visitantes».
            </li>
            <li>
              <strong>Bases de datos y cuentas de las páginas publicadas</strong> —
              si el dueño de una página le activa una base de datos, guardamos en
              nuestros servidores lo que su página guarde en ella, en las tablas y
              con las reglas de acceso que el dueño define. Si la página tiene
              cuentas de usuario, guardamos el correo de cada visitante que se
              registra, su contraseña protegida mediante hash (bcrypt), los datos
              que la página añada a su perfil y, por cada sesión, el navegador
              (User-Agent) y la dirección IP. Ver el apartado «Datos de
              visitantes».
            </li>
            <li>
              <strong>Analítica de páginas publicadas</strong> — analítica
              respetuosa, <strong>sin cookies</strong>, mediante un beacon del
              mismo origen. Ver el apartado «Analítica».
            </li>
            <li>
              <strong>Uso de la aplicación</strong> — cuando usas OpenLen con tu
              cuenta, registramos unos pocos pasos de la pantalla de Crear: que la
              viste, que empezaste a escribir, que enviaste una descripción, que
              abriste una plantilla y, si la generación falló, un código del
              motivo. Nunca guardamos lo que escribes. Si tu navegador envía «No
              rastrear» o Global Privacy Control, no registramos nada. Estos
              registros se borran a los 90 días.
            </li>
            <li>
              <strong>Notificaciones</strong> — si activas las notificaciones en
              tu navegador, guardamos la suscripción push que él crea (una
              dirección de su servicio de notificaciones y sus claves) y el
              navegador desde el que la activaste, para avisarte de mensajes y
              formularios nuevos. Se borra al desactivarlas o al borrar tu cuenta.
            </li>
          </ul>
          <p>
            <strong>Consentimiento expreso para datos financieros.</strong> Los
            datos financieros o patrimoniales asociados a tu plan de pago se tratan
            con tu <strong>consentimiento expreso</strong>, otorgado al contratar
            el plan de pago, conforme al artículo 8 de la LFPDPPP.
          </p>
          <p>
            <strong>No recabamos categorías especiales de datos personales sensibles.</strong>{" "}
            OpenLen no solicita ni trata categorías especiales de datos personales
            sensibles conforme a la LFPDPPP o al RGPD (por ejemplo, origen racial
            o étnico, estado de salud, creencias religiosas, opiniones políticas,
            preferencia sexual o datos biométricos). Cuando conectas servicios de
            terceros con alcances sensibles (como Google Calendar), esos datos y
            sus tokens se protegen conforme al apartado{" "}
            <strong>«Protección de datos y seguridad»</strong>.
          </p>

          <h2>Para qué usamos tus datos (finalidades)</h2>
          <p>
            <strong>Finalidades primarias (necesarias para el servicio).</strong>{" "}
            Estas finalidades son indispensables para prestarte el servicio:
          </p>
          <ul>
            <li>Autenticarte y mantener tu sesión.</li>
            <li>Guardar, editar, generar y publicar tus páginas por ti.</li>
            <li>Medir y aplicar tu saldo de créditos de IA y tu plan.</li>
            <li>
              Enviar correos transaccionales (verificación, restablecimiento de
              contraseña, avisos de clientes potenciales de tus formularios) y,
              por cuenta del dueño de una página, los de confirmación y
              recuperación de las cuentas de su página.
            </li>
            <li>
              Procesar el pago de tu suscripción a través de Polar y conservar el
              estado de tu suscripción y plan.
            </li>
            <li>Mantener la seguridad del servicio y prevenir abuso o fraude.</li>
          </ul>
          <p>
            <strong>Finalidades secundarias.</strong> No tratamos tus datos para
            finalidades secundarias: no hacemos publicidad, prospección comercial
            ni elaboración de perfiles con fines de marketing. Si en el futuro
            introdujéramos alguna finalidad secundaria, te ofreceríamos un
            mecanismo de oposición por correo a{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a> que no
            condicionaría la prestación del servicio.
          </p>
          <p>
            <strong>Generación con IA.</strong> Para crear y editar tus páginas,
            Len envía a <strong>DeepInfra</strong> y, en parte de sus turnos, a{" "}
            <strong>Fireworks AI</strong> (proveedores de modelos, en Estados
            Unidos) lo que necesita para trabajar: tus mensajes, los ficheros del
            proyecto, la salida de la terminal y de git, lo que lee de la base de
            datos del proyecto, capturas de la página y, si eres el dueño y le
            pides revisarlos, los envíos de formularios y los mensajes de tus
            visitantes. Los utilizan únicamente para producir el resultado
            solicitado conforme a sus términos de API. Si editas una imagen con IA, esa imagen y tu
            instrucción se envían a <strong>OpenAI</strong> con la misma finalidad.
            Si hablas con Len por voz desde la app, el audio también va a OpenAI,
            para la llamada o para transcribir la nota; no guardamos el audio.
            Cuando Len ejecuta programas en su terminal, lo hace en un ordenador
            aislado de <strong>E2B</strong> (Estados Unidos), uno por proyecto, que
            recibe los ficheros del proyecto y lo que leen y escriben esos comandos
            (también lo que Len lea de la base de datos del proyecto desde la
            terminal), nunca los envíos de formularios, los mensajes ni las visitas
            que guarda OpenLen; se borra tras una semana sin uso. No
            tomamos ninguna decisión automatizada con efectos jurídicos sobre ti.
          </p>
          <p>
            <strong>Len en las carpetas de tu ordenador.</strong> En la app de
            escritorio puedes pedirle a Len que trabaje en una carpeta tuya. Lo que
            escribes, lo que Len lee de esa carpeta, la salida de los comandos que
            ejecuta y las imágenes que mira pasan por OpenLen y van a DeepInfra o a
            Fireworks AI, donde corre su modelo. OpenLen no guarda ese texto ni esas
            imágenes: la conversación se queda en tu ordenador, y nuestro servidor
            sólo retiene en memoria, unos minutos, su última respuesta, para no
            cobrártela dos veces si se corta la conexión. Sí guardamos cuántos
            créditos gastó cada respuesta.
          </p>
          <p>
            <strong>Las carpetas que subes a OpenLen.</strong> Desde la app de
            escritorio puedes subir a tu cuenta la web de una carpeta, sólo cuando
            pulsas «Subir», «Actualizar» o «Usar los de la carpeta». Se guardan en OpenLen, como
            los de cualquier proyecto tuyo, los archivos que dice la tarjeta: la
            app deja en tu ordenador los que llevan claves y los documentos que la
            web no nombra. Nadie más los ve hasta que publicas; al publicar,
            cualquiera puede abrir los de la web.
          </p>
          <p>
            <strong>Len y tus resultados.</strong> Si le pides a Len que revise tus
            visitas, tus formularios o los mensajes de tu chat, Len los lee para
            contestarte. Los mensajes y formularios contienen datos que tus
            visitantes te dieron (por ejemplo su nombre, su correo o su teléfono):
            se procesan con nuestro proveedor de IA (ver subencargados) sólo para
            esa respuesta, sin la IP ni el navegador del visitante, y quedan en la
            conversación de Len de tu proyecto.
          </p>

          <h2>Google Calendar y otros conectores</h2>
          <p>
            Puedes conectar a Len servicios tuyos de fuera de OpenLen, como tu{" "}
            <strong>Google Calendar</strong>. Al conectarlo inicias sesión en
            Google y le das a OpenLen permiso para ver la lista de tus
            calendarios, ver y editar tus eventos y consultar tu disponibilidad
            (libre u ocupado). Len o tu asistente leen o cambian tu calendario{" "}
            <strong>sólo cuando tú se lo pides</strong> (también en una tarea
            que tú programaste), y sólo lo que esa petición necesita.
          </p>
          <ul>
            <li>
              El servidor de Calendar de OpenLen no guarda tus eventos: los pide a
              Google en cada llamada y se los pasa a Len. La conexión (tus tokens
              de acceso y actualización de Google) se guarda cifrada en reposo
              con <strong>AES-256-GCM</strong> y viaja siempre sobre{" "}
              <strong>HTTPS/TLS</strong>. Puedes desconectarla cuando quieras en
              Herramientas → Conectores (lo que revoca el token ante Google y lo
              borra de inmediato) o desde la configuración de seguridad de tu
              cuenta de Google. Consulta el detalle completo de salvaguardas en{" "}
              <strong>«Protección de datos y seguridad»</strong>.
            </li>
            <li>
              Lo que Len leyó de tu calendario se guarda con esa conversación,
              como el resto de lo que hablas con Len. OpenLen borra una
              conversación cuando lleva 30 días sin mensajes (lo hace la próxima
              vez que se usa el proyecto), y todas al borrar el proyecto o
              suprimir tu cuenta. Como el resto de la conversación, se envía a
              nuestros proveedores de IA (ver «Generación con IA») sólo para que
              Len te conteste, también en los mensajes siguientes de esa
              conversación.
            </li>
            <li>
              Esos datos no los leen personas de OpenLen, salvo que tú nos lo
              pidas para darte soporte, por seguridad o porque la ley lo exija. No
              se usan para entrenar ni mejorar modelos de IA, ni para publicidad.
            </li>
            <li>
              En un proyecto compartido con otras personas, Len no usa tus
              conectores: todos los miembros leen ese chat. Lo tuyo se pide en tu
              asistente o en un proyecto sólo tuyo. Si compartes un proyecto
              donde Len ya usó tus conectores, lo que leyó entonces sigue en esa
              conversación y los miembros pueden verlo; OpenLen te lo recuerda al
              invitar a alguien.
            </li>
          </ul>
          <p>
            El uso que OpenLen hace de la información recibida de las API de
            Google, y su transferencia a cualquier otra aplicación, se ajustará a
            la{" "}
            <a href="https://developers.google.com/terms/api-services-user-data-policy">
              Política de Datos de Usuario de los Servicios de API de Google
            </a>
            , incluidos los requisitos de Uso Limitado. En el original:
            &ldquo;OpenLen&apos;s use and transfer to any other app of
            information received from Google APIs will adhere to the Google API
            Services User Data Policy, including the Limited Use
            requirements.&rdquo;
          </p>

          <h2>Protección de datos y seguridad</h2>
          <p>
            Aplicamos medidas de seguridad técnicas, administrativas y operativas
            para proteger la confidencialidad, integridad y disponibilidad de tus
            datos personales y de los datos sensibles obtenidos mediante cuentas
            conectadas y APIs de Google frente a accesos no autorizados,
            alteración, divulgación o destrucción:
          </p>
          <ul>
            <li>
              <strong>Cifrado en tránsito (HTTPS/TLS)</strong> — todas las
              comunicaciones entre tu navegador, los servidores de OpenLen y las
              APIs externas (incluidos los flujos OAuth y las APIs de Google) se
              transmiten cifradas mediante HTTPS/TLS con verificación estricta de
              certificados. Las peticiones de conectores exigen exclusivamente
              HTTPS, rechazan redirecciones no autorizadas y fijan la dirección IP
              pública resuelta para prevenir ataques SSRF.
            </li>
            <li>
              <strong>Cifrado en reposo (AES-256-GCM y hashing seguro)</strong> —
              los tokens OAuth de acceso y actualización (incluidos los de Google
              Calendar, GitHub y Vercel) y las credenciales de conectores se
              almacenan cifrados en reposo mediante <strong>AES-256-GCM</strong>{" "}
              (cifrado autenticado con vector de inicialización y etiqueta únicos
              por registro y claves derivadas mediante HKDF-SHA256 desde secretos
              del servidor), nunca en texto plano. Las contraseñas se guardan
              únicamente como hash salado con <strong>bcrypt</strong> y los tokens
              de restablecimiento de contraseña solo como hash con vigencia de 1
              hora.
            </li>
            <li>
              <strong>Controles de acceso y aislamiento por usuario</strong> — el
              acceso a las rutas autenticadas utiliza cookies de sesión{" "}
              <code>httpOnly</code> y los flujos OAuth emplean parámetros{" "}
              <code>state</code> criptográficos de un solo uso con caducidad de 10
              minutos y verificación del emisor. Tus tokens y datos de Google
              están estrictamente aislados a tu cuenta autenticada: el agente de
              IA no dispone de ninguna herramienta para leer ni exportar tokens en
              bruto, los conectores se desactivan automáticamente en proyectos
              compartidos con otros miembros y el personal de OpenLen no accede a
              los datos de APIs de Google salvo por solicitud de soporte del
              usuario, razones de seguridad o mandato legal.
            </li>
            <li>
              <strong>Minimización, retención limitada y revocación</strong> —
              solicitamos únicamente los alcances mínimos necesarios para las
              funciones que activas. El conector de Google Calendar no conserva
              una base de datos aparte de tus eventos: solo consulta Google bajo
              demanda cuando tú lo pides. Las conversaciones caducan a los 30 días
              de inactividad y se eliminan al borrar el proyecto o tu cuenta. Al
              desconectar un servicio en Herramientas → Conectores, OpenLen
              solicita la revocación del token al proveedor (RFC 7009) y borra de
              inmediato los tokens cifrados de nuestra base de datos.
            </li>
            <li>
              <strong>Infraestructura segura y respuesta ante incidentes</strong>{" "}
              — la aplicación y sus bases de datos operan en servidores con acceso
              restringido y cuentas de servicio con privilegios mínimos. En caso
              de detectar un incidente de seguridad que afecte datos sensibles,
              revocaremos credenciales comprometidas, mitigaremos la causa y te
              notificaremos conforme a la legislación aplicable (LFPDPPP y RGPD).
            </li>
          </ul>

          <h2>Analítica</h2>
          <p>
            En las páginas publicadas usamos analítica respetuosa y{" "}
            <strong>sin cookies</strong>, con un beacon del mismo origen. Solo
            guardamos: tipo de evento (vista o clic), el href y la etiqueta del
            enlace, el referente, el país (código de 2 letras a partir de
            Cloudflare), el dispositivo, el navegador y un{" "}
            <strong>hash salado e irreversible</strong> del User-Agent (uaHash).{" "}
            <strong>Cloudflare</strong> (CDN) deriva el código de país de 2 letras
            en el edge; la analítica <strong>no almacena ninguna IP</strong> ni
            ningún dato derivado de la IP. Nuestra analítica respetuosa{" "}
            <strong>nunca</strong> guarda IPs completas, cookies ni el User-Agent
            en bruto. Los registros de analítica en bruto se eliminan a
            los <strong>90 días</strong>; el resumen diario conserva únicamente
            conteos agregados.
          </p>

          <h2>Datos de visitantes en páginas publicadas (responsable y encargado)</h2>
          <p>
            Cuando un visitante envía un formulario, escribe en el chat o crea una
            cuenta en la página publicada de un usuario, o cuando esa página
            guarda datos en su base de datos, el{" "}
            <strong>dueño de la página es el responsable</strong> de esos datos
            personales y <strong>OpenLen actúa como encargado</strong>,
            tratándolos por cuenta del dueño. Eso incluye los correos de
            confirmación y de recuperación de las cuentas de la página, que
            enviamos en su nombre. Esta relación se rige por un acuerdo de
            tratamiento de datos (encargado conforme a la LFPDPPP / art. 28 del
            RGPD) disponible a solicitud en{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a>. Los dueños de
            páginas deben contar con su propia base legal y su propio aviso de
            privacidad, y atender los derechos de sus visitantes. OpenLen{" "}
            <strong>no</strong> usa los datos de los visitantes para sus propios
            fines. Si eres visitante y deseas ejercer derechos sobre datos que
            diste en una página, contacta al dueño de esa página.
          </p>

          <h2>Cookies</h2>
          <p>
            Solo usamos cookies estrictamente necesarias: la cookie de sesión de
            Auth.js (httpOnly) en las rutas con sesión iniciada, y una cookie CSRF
            de corta duración <strong>ol_oauth_state</strong> (httpOnly, ~10
            minutos) durante la conexión con Vercel o GitHub. A los visitantes de
            las páginas sólo les ponemos una cookie cuando ellos la piden:{" "}
            <strong>ol_chat</strong> (httpOnly, 30 días) al abrir una conversación
            en el chat de una página, y <strong>ol_pv_…</strong> (httpOnly, 12
            horas) al desbloquear con contraseña un enlace de vista previa. No
            usamos cookie de idioma ni cookies de analítica, marketing o de
            terceros, por lo que no mostramos banner de consentimiento. Ten en
            cuenta que las páginas
            creadas por usuarios pueden incrustar código de terceros que sí
            establezca cookies; eso es responsabilidad del dueño de la página. Más
            detalles en nuestra{" "}
            <Link href="/cookie-policy">política de cookies</Link>.
          </p>

          <h2>Tus derechos</h2>
          <p>
            <strong>Derechos ARCO (México).</strong> Tienes derecho de Acceso,
            Rectificación, Cancelación y Oposición sobre tus datos personales. Para
            ejercerlos, escríbenos a{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a>. Tu solicitud
            debe incluir tu nombre y datos de contacto, un documento que acredite
            tu identidad (o, en su caso, la representación legal), y una descripción
            clara de los datos personales y del derecho que deseas ejercer.
            Responderemos a tu solicitud en un plazo máximo de{" "}
            <strong>20 días</strong> y, de resultar procedente, la haremos efectiva
            dentro de los <strong>15 días</strong> siguientes. El ejercicio de
            estos derechos es <strong>gratuito</strong>. Si consideras que tu
            derecho a la protección de datos no fue debidamente atendido, puedes
            acudir ante la{" "}
            <strong>Secretaría Anticorrupción y Buena Administración</strong>, que
            asumió las funciones de protección de datos del extinto INAI en marzo
            de 2025.
          </p>
          <p>
            <strong>Revocación del consentimiento.</strong> Puedes revocar en
            cualquier momento el consentimiento que nos hayas otorgado para el
            tratamiento de tus datos, escribiendo a{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a>. La revocación
            puede implicar que dejemos de prestarte el servicio. Atenderemos tu
            solicitud en un plazo máximo de <strong>20 días</strong>.
          </p>
          <p>
            <strong>Derechos RGPD (Unión Europea).</strong> Si te encuentras en la
            UE, tienes derecho de acceso, rectificación, supresión, portabilidad y
            oposición, así como a la limitación del tratamiento. Tienes derecho a{" "}
            <strong>oponerte</strong> (art. 21 del RGPD) a los tratamientos que
            realizamos sobre la base del interés legítimo (seguridad y analítica
            respetuosa). También puedes presentar una{" "}
            <strong>reclamación ante una autoridad de control</strong> de la
            UE/EEE. Para ejercer cualquiera de estos derechos, escríbenos al mismo
            correo.
          </p>
          <p>
            <strong>Bases de licitud (RGPD).</strong> Tratamos tus datos de cuenta
            y tu contenido para <strong>ejecutar el contrato</strong> de servicio,
            incluida la generación de páginas con IA; enviamos correos
            transaccionales y procesamos el pago de tu suscripción por la misma
            base de ejecución del contrato (y, en su caso, para cumplir
            obligaciones legales fiscales); y mantenemos la seguridad y la
            analítica respetuosa sobre la base del{" "}
            <strong>interés legítimo</strong>.
          </p>
          <p>
            <strong>Representante en la UE (art. 27 del RGPD).</strong> Antes de
            ofrecer planes de pago a consumidores de la UE, designaremos un
            representante en la Unión Europea conforme al artículo 27 del RGPD y
            publicaremos sus datos de contacto.
          </p>

          <h2>Conservación de datos</h2>
          <ul>
            <li>
              <strong>Cuenta y contenido</strong> — se conservan mientras tu cuenta
              esté activa y se eliminan al atender tu solicitud de supresión por
              correo.
            </li>
            <li>
              <strong>Tokens de cuentas conectadas (OAuth)</strong> — se conservan
              hasta que desconectas la cuenta.
            </li>
            <li>
              <strong>Tokens de restablecimiento de contraseña</strong> — 1 hora.
            </li>
            <li>
              <strong>Analítica en bruto</strong> — 90 días; después solo se
              conservan conteos agregados.
            </li>
            <li>
              <strong>Estado de suscripción y plan</strong> — mientras tu cuenta
              esté activa; los datos de pago los conserva Polar conforme a sus
              propias políticas y obligaciones legales.
            </li>
            <li>
              <strong>Envíos de formularios, mensajes del chat y datos de las
              bases de datos de las páginas</strong> — se conservan según las
              instrucciones del dueño de la página (responsable de esos datos).
              La sesión de chat de un visitante caduca a los 30 días.
            </li>
          </ul>

          <h2>Supresión de la cuenta</h2>
          <p>
            Aún no existe un botón de autoservicio para eliminar la cuenta. Para
            solicitar la supresión de tu cuenta y de tus datos, escríbenos a{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a> y procesaremos
            tu solicitud.
          </p>

          <h2>Encargados y terceros</h2>
          <p>
            Compartimos datos con los proveedores que nos ayudan a operar el
            servicio. Distinguimos dos categorías:
          </p>
          <ul>
            <li>
              <strong>Encargados</strong> (tratan datos por cuenta de OpenLen, sin
              que se requiera tu consentimiento adicional): Cloudflare (CDN),
              Hetzner (alojamiento del servidor de aplicación y de las bases de
              datos), DeepInfra (generación con IA), Fireworks AI (generación con
              IA en parte de los turnos y revisión por visión), OpenAI (edición de
              imágenes con IA y la voz de la app), Exa (búsqueda en internet cuando Len busca algo),
              E2B (el ordenador aislado de la terminal de Len),
              Resend (correo transaccional) e{" "}
              <strong>InariWatch</strong> (<code>@inariwatch/capture</code>,
              monitoreo de errores). InariWatch es un producto hermano del mismo
              operador, por lo que la captura de errores es de primera parte y no
              de un tercero independiente.
            </li>
            <li>
              <strong>Terceros responsables</strong> (tratan datos bajo su propia
              responsabilidad): <strong>Polar</strong> para los datos de pago;{" "}
              <strong>Google</strong> cuando eliges
              iniciar sesión con OAuth; y <strong>Vercel</strong> o{" "}
              <strong>GitHub</strong> cuando tú inicias una exportación de tus
              páginas.
            </li>
          </ul>
          <p>
            La finalidad de compartir estos datos es exclusivamente prestar y
            operar el servicio que solicitas. Consulta la lista completa y
            actualizada de todos los subencargados en nuestra página de{" "}
            <Link href="/subprocessors">subencargados</Link>.
          </p>
          <p>
            <strong>Cláusula de negativa.</strong> Cuando una transferencia
            requiera tu consentimiento, puedes negarte escribiéndonos a{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a>; ten en cuenta
            que negarte a las transferencias necesarias para el servicio puede
            impedir su prestación.
          </p>

          <h2>Transferencias internacionales</h2>
          <p>
            Algunos de nuestros proveedores tratan datos fuera de tu país. Nuestro
            servidor (Hetzner), donde viven la aplicación y sus bases de datos,
            está en <strong>Ashburn, Virginia, Estados Unidos</strong>. La
            generación de páginas con IA usa DeepInfra y Fireworks AI, la
            edición de imágenes
            con IA y la voz de la app usan OpenAI, la búsqueda en internet usa Exa,
            la terminal de Len usa E2B, los correos usan Resend y el cobro de suscripciones usa Polar, todos
            también en <strong>Estados Unidos</strong>. Para los destinatarios en Estados
            Unidos, estas transferencias se amparan en las{" "}
            <strong>Cláusulas Contractuales Tipo</strong> de la Comisión Europea
            y/o en el <strong>Marco de Privacidad de Datos UE-EE. UU.</strong>{" "}
            (EU-US Data Privacy Framework); puedes solicitar copia de estas
            garantías al correo de contacto. DeepInfra es la excepción: no publica
            un acuerdo de tratamiento de datos ni nombra un mecanismo de
            transferencia, y lo usamos con sus términos públicos, según los cuales
            no guarda en disco lo que recibe, no registra su contenido y no
            entrena con él. Al usar OpenLen, estas transferencias se realizan para
            prestarte el servicio.
          </p>

          <h2>Lo que no hacemos</h2>
          <p>
            No vendemos tus datos, no los compartimos con anunciantes, no usamos
            datos de APIs de Google para entrenar modelos de IA generalizados y no
            recabamos categorías especiales de datos personales sensibles (como
            salud o biometría).
          </p>

          <h2>Cambios</h2>
          <p>
            Podemos actualizar este aviso; publicaremos la fecha de la última
            actualización al inicio de esta página.
          </p>

          <h2>Contacto</h2>
          <p>
            ¿Dudas o solicitudes de privacidad? Escríbenos a{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a>.
          </p>
        </>
      ) : (
        <>
          <p>
            <strong>Jesús Bernal</strong>, operating OpenLen, is the controller
            (responsable) of the personal data we collect through the AI
            landing-page builder at openlen.com. This notice explains what personal
            data we process, why, who we share it with, and how you can exercise
            your rights. It serves as our <strong>Aviso de Privacidad</strong>{" "}
            under Mexico&apos;s Federal Law on the Protection of Personal Data Held
            by Private Parties (LFPDPPP) and, for visitors in the European Union,
            under the General Data Protection Regulation (GDPR).
          </p>
          <p>
            The headline first: we don&apos;t sell your data, we don&apos;t share
            it with advertisers, we don&apos;t collect special-category sensitive
            personal data (such as health or biometric data), we protect sensitive
            connected-account data with encryption in transit and at rest, and our
            analytics are privacy-first and cookieless.
          </p>

          <h2>Data controller</h2>
          <p>
            The controller (responsable) of your personal data is{" "}
            <strong>Jesús Bernal</strong>, operating OpenLen, based in Mexico. For
            any privacy matter, including exercising your rights, email{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a>.
          </p>

          <h2>What we collect</h2>
          <ul>
            <li>
              <strong>Account data</strong> — your email, optional name, optional
              profile-image URL, hashed password (bcrypt), plan, role, and AI
              credit balance. You can sign in with Google via Auth.js.
            </li>
            <li>
              <strong>Your content</strong> — the projects you create (title,
              brief, and HTML), saved version snapshots, and chat-edit transcripts
              (including the URLs of images you attach in chat). This content is
              cascade-deleted with your account.
            </li>
            <li>
              <strong>Billing and payment data</strong> — your paid subscription is
              managed through <strong>Polar</strong> (Polar Software Inc., United
              States), which acts as our Merchant of Record. Polar processes
              payment and financial/patrimonial data (card details, billing
              address, and tax), issues the invoice, and collects applicable taxes.
              OpenLen stores only your subscription status and plan; we{" "}
              <strong>never</strong> store card numbers.
            </li>
            <li>
              <strong>Connected accounts</strong> — when you connect Vercel or
              GitHub to export, we store an <strong>encrypted</strong>{" "}
              (AES-256-GCM) access token. Disconnecting the account deletes the
              token.
            </li>
            <li>
              <strong>Custom domains</strong> — a random verification token to
              prove domain ownership via a DNS TXT record.
            </li>
            <li>
              <strong>Password-reset tokens</strong> — we store only a hash of the
              token, with a 1-hour expiry.
            </li>
            <li>
              <strong>Published-page form submissions</strong> — when a visitor
              submits a form on a user&apos;s published page, we store the field
              values plus metadata (the visitor&apos;s IP address and User-Agent,
              retained briefly for spam and abuse protection, plus the referrer and
              derived country, device, and browser). See the
              &quot;Visitor data&quot; section.
            </li>
            <li>
              <strong>Published-page chat</strong> — if a page owner turns on
              chat, we store what a visitor gives to open a conversation (a
              username and, optionally, a display name, an email, and a hashed
              password) and the messages they exchange with the owner or their
              team, which land in the owner&apos;s Inbox. If the page also has the
              assistant, the visitor&apos;s questions are sent to our AI provider
              to answer them from the page&apos;s content, and we don&apos;t store
              them. See the &quot;Visitor data&quot; section.
            </li>
            <li>
              <strong>Published-page databases and accounts</strong> — if a page
              owner gives their page a database, we store on our servers whatever
              the page saves in it, in the tables and under the access rules the
              owner defines. If the page has user accounts, we store each
              signed-up visitor&apos;s email, their hashed password (bcrypt), the
              data the page adds to their profile and, for each session, the
              browser (User-Agent) and IP address. See the &quot;Visitor
              data&quot; section.
            </li>
            <li>
              <strong>Published-page analytics</strong> — privacy-first,{" "}
              <strong>cookieless</strong> analytics via a same-origin beacon. See
              the &quot;Analytics&quot; section.
            </li>
            <li>
              <strong>App usage</strong> — when you use OpenLen with your account,
              we record a few steps on the Create screen: that you saw it, that you
              started typing, that you submitted a description, that you opened a
              template, and, if generation failed, a code for the reason. We never
              store what you type. If your browser sends &quot;Do Not Track&quot; or
              Global Privacy Control, we record nothing. These records are deleted
              after 90 days.
            </li>
            <li>
              <strong>Notifications</strong> — if you turn on notifications in
              your browser, we store the push subscription it creates (an address
              on its notification service and its keys) and the browser you turned
              them on from, to alert you to new messages and form submissions. It
              is deleted when you turn them off or delete your account.
            </li>
          </ul>
          <p>
            <strong>Express consent for financial data.</strong> The
            financial/patrimonial data associated with your paid plan are processed
            with your <strong>express consent</strong>, given when you contract the
            paid plan, in accordance with article 8 of the LFPDPPP.
          </p>
          <p>
            <strong>We do not collect special-category sensitive personal data.</strong>{" "}
            OpenLen does not request or process special categories of personal
            data under the LFPDPPP or GDPR (for example, racial or ethnic origin,
            health status, religious beliefs, political opinions, sexual
            preference, or biometric data). When you connect third-party services
            with sensitive API scopes (such as Google Calendar), that data and its
            tokens are protected under the{" "}
            <strong>&ldquo;Data protection and security&rdquo;</strong> section
            below.
          </p>

          <h2>What we use your data for (purposes)</h2>
          <p>
            <strong>Primary purposes (necessary for the service).</strong> These
            purposes are indispensable to provide the service to you:
          </p>
          <ul>
            <li>Authenticate you and keep your session.</li>
            <li>Store, edit, generate, and publish your pages for you.</li>
            <li>Measure and apply your AI credit balance and plan.</li>
            <li>
              Send transactional emails (verification, password reset, lead
              notifications from your forms) and, on a page owner&apos;s behalf,
              the confirmation and recovery emails of their page&apos;s accounts.
            </li>
            <li>
              Process your subscription payment through Polar and keep your
              subscription status and plan.
            </li>
            <li>Keep the service secure and prevent abuse or fraud.</li>
          </ul>
          <p>
            <strong>Secondary purposes.</strong> We do not process your data for
            secondary purposes: we run no advertising, no commercial prospecting,
            and no profiling for marketing. If we ever introduced a secondary
            purpose, we would offer you an opt-out by email at{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a> that would not
            condition the provision of the service.
          </p>
          <p>
            <strong>AI generation.</strong> To create and edit your pages, Len
            sends <strong>DeepInfra</strong> and, in some of its turns,{" "}
            <strong>Fireworks AI</strong> (model providers, in the United States)
            what it needs to work: your messages, the project&apos;s files, the
            output of the terminal and of git, what it reads from the
            project&apos;s database, screenshots of the page and, if you are the
            owner and ask it to review them, your visitors&apos; form submissions
            and messages. They use them solely to produce the requested output
            under their API terms.
            If you edit an image with AI, that image and your instruction are sent
            to <strong>OpenAI</strong> for the same purpose. If you talk to Len by
            voice from the app, the audio also goes to OpenAI, for the call or to
            transcribe the note; we don&apos;t store the audio. When Len runs
            programs in its terminal, it does so on an isolated computer at{" "}
            <strong>E2B</strong> (United States), one per project, which receives
            the project&apos;s files and what those commands read and write (also
            what Len reads from the project&apos;s database from the terminal),
            never the form submissions, messages or visits OpenLen stores; it is
            deleted after a week unused. We make no
            automated decision producing legal effects concerning you.
          </p>
          <p>
            <strong>Len in your computer&apos;s folders.</strong> In the desktop
            app you can ask Len to work in a folder of yours. What you write, what
            Len reads from that folder, the output of the commands it runs and the
            pictures it looks at go through OpenLen to DeepInfra or Fireworks AI,
            where its model runs. OpenLen doesn&apos;t store that text or those
            pictures: the conversation stays on your computer, and our server only
            holds its last answer in memory, for a few minutes, so you aren&apos;t
            charged twice if the connection drops. We do keep how many credits each
            answer used.
          </p>
          <p>
            <strong>Folders you upload to OpenLen.</strong> From the desktop app you
            can upload a folder&apos;s site to your account, only when you press
            &ldquo;Upload&rdquo;, &ldquo;Update&rdquo; or &ldquo;Use the folder&rsquo;s&rdquo;. The files the card names are
            stored in OpenLen like those of any project of yours: the app leaves on
            your computer the ones that hold keys and the documents the site
            doesn&apos;t name. Nobody else sees them until you publish; once you do,
            anyone can open the site&apos;s.
          </p>
          <p>
            <strong>Len and your results.</strong> If you ask Len to review your
            visits, form submissions or chat messages, Len reads them to answer
            you. Messages and submissions contain data your visitors gave you (for
            example their name, email or phone): they are processed by our AI
            provider (see subprocessors) only for that answer, without the
            visitor&apos;s IP or browser, and they stay in your project&apos;s Len
            conversation.
          </p>

          <h2>Google Calendar and other connectors</h2>
          <p>
            You can connect services of yours outside OpenLen to Len, such as
            your <strong>Google Calendar</strong>. When you connect it, you sign
            in to Google and give OpenLen permission to see the list of your
            calendars, see and edit your events, and check your availability
            (free or busy). Len or your assistant read or change your calendar{" "}
            <strong>only when you ask them to</strong> (including in a task you
            scheduled), and only what that request needs.
          </p>
          <ul>
            <li>
              OpenLen&apos;s Calendar server doesn&apos;t store your events: it
              asks Google for them on each call and hands them to Len. The
              connection (your Google OAuth access and refresh tokens) is stored
              encrypted at rest with <strong>AES-256-GCM</strong> and transmitted
              exclusively over <strong>HTTPS/TLS</strong>. You can remove it at
              any time in Tools → Connectors (which revokes the token with Google
              and immediately deletes it from our database) or from your Google
              Account security settings. See full safeguards in{" "}
              <strong>&ldquo;Data protection and security&rdquo;</strong> below.
            </li>
            <li>
              What Len read from your calendar is kept with that conversation,
              like everything else you discuss with Len. OpenLen deletes a
              conversation once it has gone 30 days without messages (it does so
              the next time the project is used), and all of them when you delete
              the project or your account. Like the rest of the conversation,
              it is sent to our AI providers (see &ldquo;AI generation&rdquo;)
              only so Len can answer you, including in later messages of that
              conversation.
            </li>
            <li>
              No one at OpenLen reads that data, unless you ask us to for support,
              for security, or because the law requires it. It is not used to train
              or improve AI models, nor for advertising.
            </li>
            <li>
              In a project shared with other people, Len doesn&apos;t use your
              connectors: every member reads that chat. Ask for what&apos;s yours
              in your assistant or in a project only you use. If you share a
              project where Len already used your connectors, what it read then
              stays in that conversation and members can see it; OpenLen reminds
              you of this when you invite someone.
            </li>
          </ul>
          <p>
            OpenLen&apos;s use and transfer to any other app of information
            received from Google APIs will adhere to the{" "}
            <a href="https://developers.google.com/terms/api-services-user-data-policy">
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements.
          </p>

          <h2>Data protection and security</h2>
          <p>
            We implement technical, administrative, and operational security
            mechanisms to protect the confidentiality, integrity, and availability
            of your personal data and sensitive data accessed through connected
            accounts and Google APIs against unauthorized access, alteration,
            disclosure, or destruction:
          </p>
          <ul>
            <li>
              <strong>Encryption in transit (HTTPS/TLS)</strong> — all
              communications between your browser, OpenLen&apos;s servers, and
              external APIs (including Google OAuth flows and Google APIs) are
              encrypted in transit using HTTPS/TLS with strict certificate
              validation. Connector requests enforce HTTPS-only transport, reject
              untrusted redirects, and pin the resolved public IP address to
              prevent SSRF attacks.
            </li>
            <li>
              <strong>Encryption at rest (AES-256-GCM and secure hashing)</strong>{" "}
              — OAuth access and refresh tokens (including Google Calendar,
              GitHub, and Vercel tokens) and connector credentials are encrypted
              at rest using <strong>AES-256-GCM</strong> authenticated encryption
              (unique 96-bit IV and authentication tag per record, with keys
              derived via HKDF-SHA256 from server-side secrets) and are never
              stored in plaintext. Account passwords are stored only as salted{" "}
              <strong>bcrypt</strong> hashes, and password-reset tokens are stored
              only as one-way hashes expiring after 1 hour.
            </li>
            <li>
              <strong>Access controls and per-user isolation</strong> —
              authenticated sessions use <code>httpOnly</code> cookies, and OAuth
              connector sign-ins use single-use cryptographic <code>state</code>{" "}
              tokens expiring after 10 minutes plus issuer verification. Your
              OAuth tokens and Google user data are strictly isolated to your
              authenticated account: the AI agent has no tool to read or export
              raw tokens, connectors are automatically disabled in shared
              multi-member projects, and OpenLen personnel do not access Google
              API user data except at your request for support, for security, or
              as required by law.
            </li>
            <li>
              <strong>Data minimization, limited retention, and revocation</strong>{" "}
              — we request only the minimum OAuth scopes needed for the features
              you enable. OpenLen&apos;s Google Calendar connector does not store
              your events in a separate database: it fetches them on demand only
              when you ask. Conversations expire after 30 days of inactivity and
              are deleted when you delete the project or your account. When you
              disconnect a service in Tools → Connectors, OpenLen sends a
              best-effort <strong>RFC 7009</strong> token revocation request to
              the provider and immediately deletes the encrypted tokens from our
              database.
            </li>
            <li>
              <strong>Secure infrastructure and incident response</strong> — our
              application and databases run in restricted-access server
              environments using least-privilege service accounts. If a security
              incident affecting sensitive user data is detected, we revoke
              affected credentials, remediate the root cause, and notify affected
              users in accordance with applicable law (LFPDPPP and GDPR).
            </li>
          </ul>

          <h2>Analytics</h2>
          <p>
            On published pages we use privacy-first, <strong>cookieless</strong>{" "}
            analytics via a same-origin beacon. We store only: event type (view or
            click), the link href and label, the referrer, the country (2-letter
            code from Cloudflare), the device, the browser, and a{" "}
            <strong>salted, non-reversible hash</strong> of the User-Agent
            (uaHash). <strong>Cloudflare</strong> (CDN) derives the 2-letter
            country code at the edge; the analytics{" "}
            <strong>store no IP</strong> and nothing IP-derived is persisted. Our
            privacy-first analytics <strong>never</strong> store full IP
            addresses, cookies, or the raw User-Agent. Raw analytics rows are
            deleted after <strong>90 days</strong>; a daily rollup keeps only
            aggregate counts.
          </p>

          <h2>Visitor data on published pages (controller and processor)</h2>
          <p>
            When a visitor submits a form, writes in the chat, or creates an
            account on a user&apos;s published page, or when that page saves data
            in its database, the <strong>page owner is the data controller</strong>{" "}
            for that personal data and <strong>OpenLen acts as a processor</strong>,
            handling it on the owner&apos;s behalf. That includes the confirmation
            and recovery emails of the page&apos;s accounts, which we send in the
            owner&apos;s name. This relationship is governed by a data-processing
            agreement (processor / encargado under Art. 28 GDPR / LFPDPPP)
            available on request at{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a>. Page owners
            must have their own lawful basis and their own privacy notice, and must
            honor their visitors&apos; rights. OpenLen does <strong>not</strong>{" "}
            use visitors&apos; data for its own purposes. If you&apos;re a visitor
            and want to exercise rights over data you gave a page, contact that
            page&apos;s owner.
          </p>

          <h2>Cookies</h2>
          <p>
            We use only strictly-necessary cookies: the Auth.js session cookie
            (httpOnly) on signed-in routes, and a short-lived{" "}
            <strong>ol_oauth_state</strong> CSRF cookie (httpOnly, ~10 minutes)
            during the Vercel or GitHub connect flow. On published pages we only
            set a cookie on visitors when they ask for it:{" "}
            <strong>ol_chat</strong> (httpOnly, 30 days) when they open a
            conversation in a page&apos;s chat, and <strong>ol_pv_…</strong>{" "}
            (httpOnly, 12 hours) when they unlock a password-protected preview
            link. We use no locale cookie and no analytics, marketing, or
            third-party cookies, so we show no consent banner. Note that pages
            built by users may embed third-party code that
            does set cookies; that is the page owner&apos;s responsibility. More
            detail in our <Link href="/cookie-policy">cookie policy</Link>.
          </p>

          <h2>Your rights</h2>
          <p>
            <strong>ARCO rights (Mexico).</strong> You have the rights of Access,
            Rectification, Cancellation (erasure), and Opposition over your
            personal data. To exercise them, email{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a>. Your request
            must include your name and contact details, a document proving your
            identity (or legal representation, where applicable), and a clear
            description of the personal data and of the right you wish to exercise.
            We will respond within a maximum of <strong>20 days</strong> and, if
            the request is well-founded, make it effective within the following{" "}
            <strong>15 days</strong>. Exercising these rights is{" "}
            <strong>free of charge</strong>. If you believe your right to data
            protection was not properly addressed, you may turn to the{" "}
            <strong>Secretaría Anticorrupción y Buena Administración</strong>, which
            assumed the data-protection functions of the former INAI in March 2025.
          </p>
          <p>
            <strong>Revocation of consent.</strong> You may revoke at any time the
            consent you have given us to process your data by emailing{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a>. Revocation may
            mean we can no longer provide the service to you. We will respond to
            your request within a maximum of <strong>20 days</strong>.
          </p>
          <p>
            <strong>GDPR rights (European Union).</strong> If you&apos;re in the EU,
            you have the rights to access, rectify, erase, port, and object to the
            processing of your data, as well as to restrict processing. You have
            the right to <strong>object</strong> (Art. 21 GDPR) to the processing
            we carry out on the basis of legitimate interest (security and
            privacy-first analytics). You may also lodge a{" "}
            <strong>complaint with an EU/EEA supervisory authority</strong>. To
            exercise any of these rights, email the same address.
          </p>
          <p>
            <strong>Lawful bases (GDPR).</strong> We process your account data and
            content to <strong>perform the service contract</strong>, including AI
            page generation; we send transactional emails and process your
            subscription payment on the same contract-performance basis (and, where
            applicable, to comply with legal tax obligations); and we maintain
            security and privacy-first analytics on the basis of{" "}
            <strong>legitimate interest</strong>.
          </p>
          <p>
            <strong>EU representative (Art. 27 GDPR).</strong> Before offering paid
            plans to EU consumers, we will designate a representative in the
            European Union under Article 27 GDPR and publish their contact details.
          </p>

          <h2>Data retention</h2>
          <ul>
            <li>
              <strong>Account and content</strong> — kept while your account is
              active and deleted when we process your erasure request by email.
            </li>
            <li>
              <strong>Connected-account (OAuth) tokens</strong> — kept until you
              disconnect the account.
            </li>
            <li>
              <strong>Password-reset tokens</strong> — 1 hour.
            </li>
            <li>
              <strong>Raw analytics</strong> — 90 days; after that, only aggregate
              counts are kept.
            </li>
            <li>
              <strong>Subscription status and plan</strong> — while your account is
              active; payment data is kept by Polar under its own policies and
              legal obligations.
            </li>
            <li>
              <strong>Form submissions, chat messages, and page database
              data</strong> — kept per the page owner&apos;s instruction (the
              owner is the controller for that data). A visitor&apos;s chat
              session expires after 30 days.
            </li>
          </ul>

          <h2>Account deletion</h2>
          <p>
            There is no self-service delete button yet. To request erasure of your
            account and data, email{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a> and we&apos;ll
            process your request.
          </p>

          <h2>Processors and third parties</h2>
          <p>
            We share data with the providers that help us run the service. We
            distinguish two categories:
          </p>
          <ul>
            <li>
              <strong>Processors</strong> (process data on OpenLen&apos;s behalf, no
              additional consent required): Cloudflare (CDN), Hetzner
              (hosting of the application server and databases), DeepInfra (AI
              generation), Fireworks AI (AI generation in some turns and vision
              review), OpenAI (AI image editing and the app&apos;s voice), Exa (web search when Len
              looks something up), E2B (the isolated computer of Len&apos;s
              terminal), Resend (transactional email), and{" "}
              <strong>InariWatch</strong> (
              <code>@inariwatch/capture</code>, error monitoring). InariWatch is a
              sister product of the same operator, so error capture is first-party,
              not an independent third party.
            </li>
            <li>
              <strong>Third-party controllers</strong> (process data under their
              own responsibility): <strong>Polar</strong> for payment data;{" "}
              <strong>Google</strong> when you choose to
              sign in via OAuth; and <strong>Vercel</strong> or{" "}
              <strong>GitHub</strong> when you initiate an export of your pages.
            </li>
          </ul>
          <p>
            The purpose of sharing this data is solely to provide and operate the
            service you request. See the full, up-to-date list of all subprocessors
            on our <Link href="/subprocessors">subprocessors</Link> page.
          </p>
          <p>
            <strong>Right to refuse.</strong> Where a transfer requires your
            consent, you may refuse by emailing{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a>; note that
            refusing transfers necessary for the service may prevent us from
            providing it.
          </p>

          <h2>International transfers</h2>
          <p>
            Some of our providers process data outside your country. Our server
            (Hetzner), where the application and its databases live, is in{" "}
            <strong>Ashburn, Virginia, United States</strong>. AI page generation
            uses DeepInfra and Fireworks AI, AI image editing and the app&apos;s voice use
            OpenAI, web search uses Exa, Len&apos;s terminal uses E2B, email uses
            Resend, and subscription
            billing uses Polar, all also in the <strong>United States</strong>. For
            recipients in the United States, these transfers are covered by the
            European Commission&apos;s <strong>Standard Contractual Clauses</strong>{" "}
            and/or the <strong>EU-US Data Privacy Framework</strong>; you can
            request a copy of these safeguards at the contact email. DeepInfra is
            the exception: it publishes no data processing agreement and names no
            transfer mechanism, and we use it under its public terms, under which
            it does not store what it receives on disk, does not log its content
            and does not train on it. By using OpenLen, these transfers take place
            to deliver the service to you.
          </p>

          <h2>What we don&apos;t do</h2>
          <p>
            We don&apos;t sell your data, share it with advertisers, use Google
            API user data to train generalized AI/ML models, or collect
            special-category sensitive personal data (such as health or biometric
            data).
          </p>

          <h2>Changes</h2>
          <p>
            We may update this notice; we&apos;ll post the last-updated date at the
            top of this page.
          </p>

          <h2>Contact</h2>
          <p>
            Questions or privacy requests? Email{" "}
            <a href="mailto:info@jesusbr.com">info@jesusbr.com</a>.
          </p>
        </>
      )}
    </LegalPage>
  );
}
