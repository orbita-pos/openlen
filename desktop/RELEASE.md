# Publicar una versión de Len Desktop

Quien tenga la app recibe la versión nueva sola y la instala cuando pulsa «Reiniciar». El flujo es [len-desktop-release.yml](../.github/workflows/len-desktop-release.yml).

## Una sola vez: la clave

🔴 Quien tenga la clave y pueda publicar en el repositorio puede instalar lo que quiera en los ordenadores de los usuarios. Si se pierde, las apps ya instaladas no podrán actualizarse nunca. La crea una persona en su terminal, y ningún agente la ve.

1. Desde `desktop/`, crearla. Pide una contraseña:

   ```powershell
   npx tauri signer generate -w "$HOME\len-desktop.key"
   ```

2. Guardar `len-desktop.key` y su contraseña en el gestor de contraseñas.
3. En GitHub, Settings → Environments, crear `len-desktop-release`: con aprobación obligatoria («Required reviewers») y sólo para la rama `master`.
4. En ese entorno, dos secretos: `TAURI_SIGNING_PRIVATE_KEY`, con el texto del fichero, y `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
5. Borrar `len-desktop.key` del ordenador.
6. Poner el texto de `len-desktop.key.pub`, que es público, en `plugins.updater.pubkey` de [tauri.conf.json](src-tauri/tauri.conf.json). Mientras esté vacío, la app no busca versiones y lo dice.

## Cada versión

1. Subir el número en `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `package.json` y `package-lock.json`. El flujo se niega si no coinciden o si no es mayor que el publicado.
2. Con el cambio en `master`, lanzar `len-desktop-release` en GitHub, con lo que cambia escrito para quien la usa.
3. Pasan las pruebas y se hace el instalador. Entonces GitHub pide la aprobación.
4. Al aprobarla se firma, se sube y, lo último, cambia `latest.json`. Si algo falla antes, nadie recibe nada.

## Dejar atrás las versiones viejas

Si un cambio en la web rompe «Len · tus páginas» en las apps ya instaladas, se sube en uno `DESKTOP_CONTRACT` ([desktop-contract.ts](../lib/movil/desktop-contract.ts)) y las que lleven el número anterior avisan de que son demasiado antiguas.

🔴 En este orden: primero se publica la versión que lleva el número nuevo y después se despliega la web. Al revés, a todos se les pediría una versión que no existe.

## Volver atrás

Se publica una versión más alta con el código anterior: la app nunca baja de número.

🔴 Por eso una versión nueva no puede escribir los chats de forma que la anterior no los lea. `history.rs` ignora un chat con otro `VERSION`, y parecería perdido.
