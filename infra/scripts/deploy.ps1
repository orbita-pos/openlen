# infra/scripts/deploy.ps1 -- one-command Windows deploy to Hetzner.
#
# Replaces the manual scp + ssh-extract + ssh-swap dance:
#   1. npm run build
#   2. npm run billing:migrate (idempotent DB migration, before the swap)
#   3. compose standalone (cp static + public into .next/standalone)
#   4. tar to openlen-deploy.tar.gz
#   5. scp the tarball to /root/ on the box
#   6. extract to /opt/openlen-app-staging
#   7. systemd stop -> atomic mv swap -> start
#   8. cleanup local + remote tarball
#   9. smoke test
#
# Usage (from repo root):
#   npm run deploy:prod
#   npm run deploy:prod -- -PreserveCaddy  # app-only release; preserve live proxy config
#
# Override defaults via env vars:
#   $env:OPENLEN_HOST = "openlen"          # ssh alias from ~/.ssh/config
#   $env:OPENLEN_REMOTE_PATH = "/opt/openlen-app"
#   $env:OPENLEN_AI_CREATION_TARGET_MODE = "enabled" # or "disabled"; required
#   $env:OPENLEN_AI_CREATION_TARGET_ROLLOUT_PERCENT = "10" # 1..99 enabled; 0 disabled
#   $env:OPENLEN_FABLE_PARITY_APPROVED_REVISION = "<git sha>" # exact release revision
#   $env:OPENLEN_SKIP_BUILD = "1"          # reuse existing .next/standalone
#   $env:OPENLEN_SKIP_MIGRATE = "1"        # skip billing:migrate (already applied)
#   $env:OPENLEN_SKIP_CRATES_REBUILD = "1" # skip the Rust crate rebuild step.
#                                          # RISKY — the atomic swap wipes
#                                          # /opt/openlen-app/node_modules/
#                                          # @openlen/*, so the rebuild is what
#                                          # puts linux-x64-gnu .node binaries
#                                          # back. Without it prod crashes with
#                                          # MODULE_NOT_FOUND at runtime.
#                                          # Only set when you're sure (rare).

#   -PackageOnly  checks, builds and packages, and stops before touching the box (GitHub runs it: app-build.yml)
#   -FromCI       deploys the package GitHub built for this commit, instead of building here (npm run deploy:ci)
param([switch]$PreserveCaddy, [switch]$PackageOnly, [switch]$FromCI)

$ErrorActionPreference = "Stop"

# GitHub's Linux runner (-PackageOnly). Windows PowerShell 5.1 has no $IsLinux: there it's empty, so false.
if ($IsLinux) {
  Set-Alias npm.cmd npm
  Set-Alias powershell pwsh
  $env:TEMP = [System.IO.Path]::GetTempPath()
}

$host_ = if ($env:OPENLEN_HOST) { $env:OPENLEN_HOST } else { "openlen" }
$remoteDir = if ($env:OPENLEN_REMOTE_PATH) { $env:OPENLEN_REMOTE_PATH } else { "/opt/openlen-app" }
$tarballName = "openlen-deploy.tar.gz"
$stagingDir = "$remoteDir-staging"
$backupDir = "$remoteDir.old"
# --- El ceremonial de Fable es de ENCENDER FABLE, no de desplegar ----
#
# Estas puertas —modo de rollout declarado, revision aprobada a mano,
# scorecard de paridad con sus 19 variables, topes de gasto en micro-MXN—
# se pusieron para que la ruta creativa de Fable no pudiera activarse sin
# revision ni sin tope. Eso sigue siendo correcto.
#
# Lo que estaba mal era CUANDO se exigian: en TODO despliegue. Un release
# que no toca Fable —el JavaScript del modelo, el editor, un arreglo de
# tres bugs— tenia que montar el ritual entero para poder salir. El efecto
# medido (2026-08-23): no se podia desplegar nada.
#
# Ahora la regla es la que siempre debio ser: sin $env:OPENLEN_AI_CREATION_TARGET_MODE
# el despliegue NO TOCA los interruptores de Fable en el box —los deja como
# esten— y no pide nada. Poner la variable es pedir cambiarlos, y ahi el
# ritual vuelve ENTERO. Las puertas no se quitaron; se ataron a la decision
# que protegen.
$targetMode = $env:OPENLEN_AI_CREATION_TARGET_MODE
$targetRolloutPercent = $env:OPENLEN_AI_CREATION_TARGET_ROLLOUT_PERCENT
$tocaFable = $targetMode -ne $null -and $targetMode -ne ""
if ($tocaFable) {
  if ($targetMode -ne "enabled" -and $targetMode -ne "disabled") {
    throw "OPENLEN_AI_CREATION_TARGET_MODE must be enabled or disabled (unset it to leave the box untouched)"
  }
  if ($targetMode -eq "enabled" -and ($targetRolloutPercent -notmatch '^(?:[1-9]|[1-9][0-9])$')) {
    throw "Enabled AI creation requires OPENLEN_AI_CREATION_TARGET_ROLLOUT_PERCENT from 1 through 99"
  }
  if ($targetMode -eq "disabled" -and $targetRolloutPercent -ne "0") {
    throw "Disabled AI creation requires OPENLEN_AI_CREATION_TARGET_ROLLOUT_PERCENT=0"
  }
  $releaseRevision = (& git rev-parse HEAD).Trim()
  if ($LASTEXITCODE -ne 0 -or $releaseRevision -notmatch '^[a-f0-9]{40}([a-f0-9]{24})?$') {
    throw "Unable to resolve the current release revision"
  }
  if ($env:OPENLEN_FABLE_PARITY_APPROVED_REVISION -ne $releaseRevision) {
    throw "OPENLEN_FABLE_PARITY_APPROVED_REVISION must equal the current release revision"
  }
}

function Step($n, $msg) {
  Write-Host ""
  Write-Host "[$n/7] $msg" -ForegroundColor Cyan
}

# Los here-strings heredan los saltos de linea del ARCHIVO. Si deploy.ps1 queda
# en CRLF (un editor de Windows, una herramienta que escribe CRLF), cada linea
# que viaja por ssh llega a bash con un CR pegado: `set -e` muere con
# "set: -: invalid option" -- o sea que la guarda de errores se apaga en
# silencio -- y las rutas se convierten en 'nombre' + CR. .gitattributes fuerza
# eol=lf, asi que el repo esta bien; esto protege la COPIA DE TRABAJO. Paso por
# aqui todo script remoto. (Reproducido el 2026-07-30: un deploy abortado en el
# paso 6 con exactamente esos sintomas.)
function Sh($cmd) { $cmd -replace "`r`n", "`n" }

# --- 0. Espacio en disco ------------------------------------------------
# Un deploy escribe lo MISMO TRES VECES: el build llena .next, el paso 3 copia
# .next/static + public dentro de .next/standalone, y el paso 4 empaqueta todo
# en un tarball. Sin sitio para las tres, Windows no falla limpio: el I/O se
# degrada hasta PARECER un cuelgue.
#
# Pasó de verdad (2026-08-19): un deploy corrió HORAS en el paso 1 sin mandar
# nada, con 3,3 GB libres y un `.next` de 4 GB atrapado de builds anteriores.
# Un simple `du` sobre esa carpeta tardaba más de cinco minutos.
#
# Esta comprobación cuesta milisegundos y convierte esas horas en un mensaje.
#
# DOS NIVELES, y los números salen de lo medido aquel día, no del susto:
#   < 5 GB  aborta — con 3,3 GB el deploy se arrastró horas
#   < 9 GB  avisa  — cabe, pero sin holgura si `.next` vuelve a crecer a 4 GB
# Abortar por encima de eso sería bloquear deploys que sí caben, y un guard que
# estorba se acaba desactivando — que es peor que no tenerlo.
if (-not $IsLinux) {
# Windows PowerShell can leave Free/Used unset even though DriveInfo can read
# the volume. An unavailable metric must not become a false zero-space result.
$bytesLibres = (Get-PSDrive C).Free
if ($null -eq $bytesLibres) {
  $bytesLibres = [System.IO.DriveInfo]::new("C:\").AvailableFreeSpace
}
$libreGB = [math]::Round($bytesLibres / 1GB, 1)
# With GitHub's package nothing is built here: only the package has to fit.
$minimoGB = if ($FromCI) { 2 } else { 5 }
$comodoGB = if ($FromCI) { 3 } else { 9 }
if ($libreGB -lt $minimoGB) {
  Write-Host ""
  Write-Host "  ESPACIO INSUFICIENTE: $libreGB GB libres en C:, hacen falta $minimoGB." -ForegroundColor Red
  Write-Host "  Un deploy escribe .next, luego lo copia, luego lo empaqueta." -ForegroundColor Yellow
  Write-Host "  Con menos espacio no falla: se arrastra durante horas." -ForegroundColor Yellow
  Write-Host ""
  Write-Host "  Lo que mas suele ocupar (y es regenerable):" -ForegroundColor Yellow
  Write-Host "    Remove-Item -Recurse -Force .next     # suele rondar los 4 GB"
  Write-Host ""
  throw "Espacio en disco insuficiente ($libreGB GB < $minimoGB GB)"
}
if ($libreGB -lt $comodoGB) {
  Write-Host "  espacio en C:: $libreGB GB libres - justo, pero cabe." -ForegroundColor Yellow
  Write-Host "  Si el deploy se arrastra, borra .next (suele rondar los 4 GB)." -ForegroundColor DarkGray
} else {
  Write-Host "  espacio en C:: $libreGB GB libres" -ForegroundColor DarkGray
}
}

# Hybrid-only creation is a release invariant, including when a prebuilt
# standalone bundle is reused. Keep these checks outside the skip-build branch.
#
# With -FromCI these and the typecheck already ran on GitHub, on this very commit. The gates that need what only this
# machine has (production's scenes, a model's key, caddy) run here and not there.
if (-not $FromCI) {
npm.cmd run generation:fable-parity:gate
if ($LASTEXITCODE -ne 0) { throw "Deterministic Fable parity gate failed" }
npm.cmd run generation:visual-engine-assets:gate
if ($LASTEXITCODE -ne 0) { throw "Visual Engine assets gate failed" }
npm.cmd run generation:page-engine:gate
if ($LASTEXITCODE -ne 0) { throw "Page engine gate failed" }
npm.cmd run typecheck
if ($LASTEXITCODE -ne 0) { throw "Typecheck failed" }
}
if (-not $PackageOnly) {
# LA PUERTA DE LEN 3.1 (capa 1, spec local 2026-10-24-len-3-1-layers-0-1): lo que
# vio el modelo tiene que volver byte a byte en el turno siguiente, las escenas
# reales de produccion (se bajan por ssh, solo lectura) se repiten y se pintan, y
# los fallos del proveedor se comportan como se fijo. Sin modelo y sin base: $0.
npm.cmd run len-replay:gate
if ($LASTEXITCODE -ne 0) { throw "len-replay:gate failed - the reason is right above" }

# El dominio que PINTA la interfaz se hornea en el bundle, y el bundle se
# compila aqui. Sin esta variable el build sale diciendo openlen.com aunque el
# box publique en otro dominio: no falla, miente. Paso el 2026-08-23.
# Y desde el 2026-09-09 comprueba TAMBIEN que la interfaz use la variable en
# vez de escribir el dominio a mano, que es como volvio a pasar. Por eso el
# mensaje ya no puede dar por hecho cual de los dos motivos fue: lo dice el
# propio gate, aqui solo se corta.
npm.cmd run publish-host:gate
if ($LASTEXITCODE -ne 0) { throw "publish-host:gate ha fallado - el motivo esta justo arriba" }

# EL CADDYFILE TIENE QUE PARSEAR.
#
# Caddy es el tier web entero: el apex hace de proxy a Next y los dos comodines
# sirven /var/www/openlen/<sub>/ de disco. Un Caddyfile que no parsea no arranca
# el servicio, y hasta el 2026-09-16 este fichero NO SE VALIDABA NUNCA: no habia
# `caddy` en la maquina de desarrollo, asi que el primer sitio donde se
# descubria un error de sintaxis era ESTE, con el servicio ya parado.
#
# SALIDA 2 = NO COMPROBADO (no hay caddy aqui), y eso NO es un aprobado: se
# corta igual. Un despliegue que sigue porque el instrumento no estaba es
# exactamente la jaula abierta con el cartel puesto. Se instala con
# `scoop install caddy` y se vuelve a lanzar.
npm.cmd run infra:caddy
if ($LASTEXITCODE -ne 0) { throw "infra:caddy - el Caddyfile no se ha podido dar por valido (el motivo esta justo arriba)" }

# LOS MODELOS QUE NOMBRA LA POLITICA TIENEN QUE EXISTIR.
#
# Es la unica puerta de esta lista que necesita RED, y por eso no podia ser una
# prueba. El 2026-08-27 el papel con vision quedo apuntando a un modelo que
# devuelve 404 y se descubrio QUINCE DIAS despues, de rebote: `tsc` ve una
# cadena bien escrita, las pruebas afirman QUE cadena hay -y estaban verdes-, el
# smoke del paso 7 es un `curl -I /` que la home contesta sin hablar con ningun
# modelo, y el fallo en ejecucion es blando A PROPOSITO. Cuatro capas de red y
# el agujero pasaba por las cuatro.
#
# Cuesta ~3 tokens. Va aqui, ANTES del build, porque un modelo muerto no se
# arregla desplegando mas rapido.
npm.cmd run modelos:comprobar
if ($LASTEXITCODE -ne 0) { throw "Hay un modelo de MODEL_POLICY que no responde - el detalle esta justo arriba" }

# LO QUE EL REPO NOMBRA TIENE QUE EXISTIR.
#
# `infra:huerfanos` ya existia y detectaba bien. No estaba enganchado en NINGUN
# sitio -ni aqui, ni en CI, ni en las puertas- asi que podia estar en rojo sin
# que pasara nada, y lo estaba: tres rutas de prueba fantasma, dos de ellas
# dentro de `generation:page-engine:gate`, que es una puerta de DESPLIEGUE.
#
# Y esto no se nota solo, por como se portan los dos corredores: `vitest run
# fichero-que-no-existe` y `node --test fichero-que-no-existe` NO fallan — lo
# ignoran y salen 0. Comprobado el 2026-09-12. O sea que nombrar mal un fichero
# de prueba no rompe la puerta: le baja la cobertura EN VERDE, que es la unica
# forma de perder una prueba sin enterarse.
#
# Es el espejo de `lib/ninguna-prueba-a-oscuras.test.ts` (pruebas que existen y
# no corre nadie); esto son rutas que corren y no existen. Las dos mitades
# hacen falta.
npm.cmd run infra:huerfanos
if ($LASTEXITCODE -ne 0) { throw "El repo nombra algo que no existe - el detalle esta justo arriba" }

# LOS DIEZ IDIOMAS, ENTEROS Y COMPILABLES.
#
# TRES comprobaciones que ya existian y no llamaba NADIE -ni npm, ni CI, ni el
# deploy-: `i18n-parity` (mismas claves que en), `i18n-placeholders` (mismos
# {args} y <tags>) y `i18n-compile`, que se autodenomina «gold-standard gate»
# porque pasa cada mensaje por el MISMO parser ICU que usa next-intl en
# ejecucion. Sin engancharlas podian estar en rojo sin consecuencia, y parity lo
# estaba: 14 derivas en 7 idiomas.
#
# Lo que se escapaba por ahi es user-facing y mudo: a esos 7 idiomas les faltaba
# `aiStatus.seeCode`/`seePage`, que es el rotulo del boton de ver el codigo
# mientras nace la pagina. `tsc` no ve una clave de traduccion que falta.
npm.cmd run i18n:gate
if ($LASTEXITCODE -ne 0) { throw "Los mensajes de algun idioma no cuadran - el detalle esta justo arriba" }
}

if ($FromCI) {
  if ($tocaFable) { throw "-FromCI can't change Fable's switches: that release builds here" }
  Step 1 "Fetching & verifying GitHub's build of this commit..."
  node scripts/fetch-app-build.mjs
  if ($LASTEXITCODE -ne 0) { throw "fetch-app-build failed (exit $LASTEXITCODE)" }
} else {

# --- 1. Build ----------------------------------------------------------
#
# 🔴 EL DEV LEVANTADO ES LA CAUSA DOCUMENTADA DEL BUNDLE FRANKENSTEIN. El
# incidente del 2026-08-01 empieza asi: `npm run build` murio a medias porque el
# dev server sostenia locks sobre `.next`, el `rm -rf` siguiente no lo borro
# todo, y el build de despues se fusiono con los restos. Salio exit 0 y tumbo
# produccion.
#
# Las guardas del paso 3b CAZAN el resultado; esto quita el disparador, que es
# mas barato que detectarlo. Y se comprueba el PUERTO y no los procesos de node:
# matar todo node a ciegas se llevaria por delante las herramientas de quien
# despliega — incluida la sesion que lanzo el script.
if ($env:OPENLEN_SKIP_BUILD -ne "1") {
  $devVivo = if ($IsLinux) { @() } else { @(Get-NetTCPConnection -State Listen -LocalPort 3000 -ErrorAction SilentlyContinue) }
  if (@($devVivo).Count -gt 0) {
    throw ("Hay algo escuchando en :3000 — el dev server. Sostiene locks sobre .next y el build " +
           "puede salir MEZCLADO (asi se tumbo prod el 2026-08-01). Parálo y vuelve a lanzar.")
  }
  Step 1 "Building Next.js standalone..."
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  if ($PackageOnly) { npm run build } else { npm run build | Out-Null }
  if ($LASTEXITCODE -ne 0) { throw "Build failed (exit $LASTEXITCODE)" }
  $sw.Stop()
  Write-Host ("    done in {0}s" -f [math]::Round($sw.Elapsed.TotalSeconds, 1))
} else {
  Step 1 "Skipping build (OPENLEN_SKIP_BUILD=1) -- reusing .next/standalone"
}

# --- 2. (Las migraciones se movieron al paso 6.2) ---------------------
# Las migraciones YA NO corren aquí. Corrían con `npm run <x>:migrate`, que lee
# .env.local — o sea la base de DESARROLLO desde que dev y prod se separaron
# (2026-07-20). Cada paso de migración del deploy llevaba meses siendo un no-op
# contra producción; solo no se notó porque esas columnas ya existían allá. La
# primera columna realmente nueva (publishedHomeHash, 2026-07-30) tiró prod: el
# código desplegado seleccionaba una columna que la migración había añadido
# "con éxito" a la base equivocada.
#
# Ahora corren EN EL BOX (paso 6.2), contra DATABASE_URL_DIRECT, que apunta al
# rol dueño de las tablas. Siguen ejecutándose ANTES del swap atómico, que es
# la invariante que importa: el código nuevo no debe arrancar contra un esquema
# viejo. OPENLEN_SKIP_MIGRATE=1 sigue saltándoselas.

# --- 3. Compose standalone with static + public -----------------------
Step 3 "Composing standalone (copying .next/static + public/)..."
New-Item -ItemType Directory -Force -Path ".next/standalone/.next/static" | Out-Null
Copy-Item -Recurse -Force ".next/static/*" ".next/standalone/.next/static/"
if (Test-Path "public") {
  New-Item -ItemType Directory -Force -Path ".next/standalone/public" | Out-Null
  Copy-Item -Recurse -Force "public/*" ".next/standalone/public/"
}

# LAS FUENTES DE LAS PLANTILLAS VIAJAN A LA CAJA (2026-09-02).
#
# La galeria sirve desde R2, pero el HTML editable vive en templates/starter/.
# Cuando esas dos cosas se separan —paso el 01/09: se limpiaron los `on*` de 19
# plantillas y los ficheros se quedaron SOLO en el disco de Jesus— la unica
# forma de reconciliarlas es republicar CONTRA PRODUCCION, y eso no se puede
# hacer desde su portatil: su DATABASE_URL es un Postgres local de Windows y no
# tiene claves de R2, asi que `templates:republish-one` escribiria en su maquina
# e imprimiria «ok».
#
# Con las fuentes aqui, /api/internal/republish-templates las compara con la
# galeria EN PROCESO y republica lo que haya derivado. Es tambien lo que hace
# que R2 se pueda re-derivar de un artefacto de despliegue.
#
# Sin los `.preview.html`: son la vista previa, no el cuerpo publicable.
if (Test-Path "templates/starter") {
  New-Item -ItemType Directory -Force -Path ".next/standalone/templates-starter" | Out-Null
  $fuentes = Get-ChildItem "templates/starter" -Filter "*.html" |
    Where-Object { $_.Name -notlike "*.preview.html" }
  $fuentes | Copy-Item -Destination ".next/standalone/templates-starter/" -Force
  $mb = [math]::Round((($fuentes | Measure-Object -Property Length -Sum).Sum)/1MB, 1)
  Write-Host ("    fuentes de plantillas: {0} ficheros, {1} MB" -f $fuentes.Count, $mb)
}

# El file-tracing de Next SIEMPRE omite este manifest, en cada build; no es
# senal de un bundle corrupto, falta siempre. Se copiaba a mano desde el
# 2026-08-02 y por tanto se podia olvidar — que es exactamente la clase de paso
# manual que ya tumbo prod una vez.
$interceptionManifest = ".next/server/interception-route-rewrite-manifest.js"
if (Test-Path $interceptionManifest) {
  Copy-Item -Force $interceptionManifest ".next/standalone/.next/server/"
} else {
  Write-Host "    (sin interception-route-rewrite-manifest.js que copiar)"
}

# Next's Windows file tracer cannot always recreate npm workspace junctions in
# the standalone tree (EPERM without symlink privileges). Materialize the small
# JS package wrappers explicitly; step 6.5 builds and adds the Linux .node
# binaries before the atomic swap.
$nativeCrates = @("html-engine", "images", "rate-limit", "bundler")
foreach ($crate in $nativeCrates) {
  $sourceDir = "crates/$crate"
  $targetDir = ".next/standalone/node_modules/@openlen/$crate"
  # On Linux, Next's tracer leaves a link here: a real folder takes its place.
  $traced = Get-Item -Force $targetDir -ErrorAction SilentlyContinue
  if ($IsLinux -and $traced -and $traced.LinkType) { $traced.Delete() }
  New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
  Copy-Item -Force "$sourceDir/index.js", "$sourceDir/index.d.ts", "$sourceDir/package.json" $targetDir
  if (-not (Test-Path "$targetDir/index.js")) { throw "Missing native crate wrapper: $crate" }
}

# Bundle the cron entrypoints into self-contained ESM (deps inlined) so the
# systemd timers run them with plain `node` — the standalone prunes
# node_modules and never ships scripts/ or lib/ source. esbuild emits into
# .next/standalone/cron/ -> /opt/openlen-app/cron/ on the box; env comes from
# the units' systemd EnvironmentFile at runtime.
Step 3 "Bundling cron entrypoints (esbuild) for systemd timers..."
npm run cron:bundle
if ($LASTEXITCODE -ne 0) { throw "cron:bundle failed (exit $LASTEXITCODE)" }

Step 3 "Bundling DB migrations (esbuild) to run on the box..."
npm run migrations:bundle
if ($LASTEXITCODE -ne 0) { throw "migrations:bundle failed (exit $LASTEXITCODE)" }

# LOS ENTREGABLES DE LEN 3.0 (infra/artifacts/README.md): el worker y la vista
# previa viajan en el mismo paquete, en .next/standalone/artifacts/, con lo que
# su traza necesita. Van SIEMPRE, encendidos o no: un servicio habilitado que
# arranca sobre una carpeta sin su bundle es la palanca que no vuelve a ningun
# sitio. El binario nativo de imagenes es el de Windows aqui; el paso 6.5 pone
# el de Linux y el 6.6 comprueba la instalacion en la caja.
Step 3 "Bundling the deliverables worker + preview (esbuild + trace)..."
npm run artifacts:bundle
if ($LASTEXITCODE -ne 0) { throw "artifacts:bundle failed (exit $LASTEXITCODE)" }

if ($env:OPENLEN_BUILD_CRATES_ON_BOX -ne "1" -and $env:OPENLEN_SKIP_CRATES_REBUILD -ne "1") {
  Step 3 "Fetching & SHA-256 verifying prebuilt Linux N-API binaries (zero on-box rustc)..."
  node scripts/fetch-native-prebuilds.mjs --standalone-dir .next/standalone
  if ($LASTEXITCODE -ne 0) { throw "fetch-native-prebuilds failed (exit $LASTEXITCODE)" }
}

# Never relabel reused output. A normal build receives its attestation only
# after Next and all local standalone composition steps succeeded; skip-build
# can only verify the pre-existing revision/build/artifact identity.
# La atestacion y el scorecard SOLO cuando el release toca los interruptores
# de Fable — ver la nota del principio. Un despliegue ordinario no los pide.
if ($tocaFable) {
  if ($env:OPENLEN_SKIP_BUILD -eq "1") {
    npm.cmd run generation:fable-parity:build-attestation -- --verify
    if ($LASTEXITCODE -ne 0) { throw "Existing standalone build attestation is absent, stale, or substituted" }
  } else {
    npm.cmd run generation:fable-parity:build-attestation -- --write
    if ($LASTEXITCODE -ne 0) { throw "Standalone build attestation write failed" }
  }
  npm.cmd run generation:fable-parity:scorecard -- --deploy-gate
  if ($LASTEXITCODE -ne 0) { throw "Fable parity activation scorecard gate failed" }
}

$size = (Get-ChildItem -Recurse ".next/standalone" | Measure-Object -Property Length -Sum).Sum
Write-Host ("    standalone: {0} MB" -f [math]::Round($size/1MB, 1))

# Note: we used to install sharp's linux binaries client-side here, but
# Windows npm refuses to materialize platform-mismatched optionals into
# node_modules (it short-circuits the install). The fix lives on the box
# now — see step 6 below.

# --- 3b. Las dos guardas del bundle ------------------------------------
#
# ANTES de empaquetar, y no despues del swap. El smoke del paso 7 corre contra
# la caja YA cambiada: un bundle roto tira produccion y nos enteramos entonces.
# Estas dos comprobaciones son las del incidente del 2026-08-01 y viven en su
# propio fichero para que se puedan correr solas — ver comprobar-bundle.ps1.
#
# Con OPENLEN_SKIP_BUILD=1 se comprueban IGUAL: reusar un .next de antes no lo
# hace mas sano, y el bundle que tumbo prod era precisamente uno reusado.
if ($env:OPENLEN_SKIP_BUNDLE_CHECK -eq "1") {
  Step "3b" "Skipping bundle checks (OPENLEN_SKIP_BUNDLE_CHECK=1) -- RIESGO: asi se tumbo prod el 2026-08-01"
} else {
  Step "3b" "Comprobando el bundle (completitud + arranque real)..."
  & powershell -ExecutionPolicy Bypass -File "infra/scripts/comprobar-bundle.ps1"
  if ($LASTEXITCODE -ne 0) { throw "comprobar-bundle fallo (exit $LASTEXITCODE) -- NO se despliega" }
}

# --- 4. Tar locally ----------------------------------------------------
Step 4 "Creating tarball ($tarballName)..."
$sw = [System.Diagnostics.Stopwatch]::StartNew()
# bsdtar, resuelto por ruta y no por PATH: `--options` es sintaxis suya y NO
# la entiende el tar de GNU. Lanzar este script desde un shell con MSYS en el
# PATH (Git Bash) hacia que ganara /usr/bin/tar y el empaquetado muriera con
# "unrecognized option '--options'".
if ($IsLinux) {
  tar -czf $tarballName -C .next/standalone .
} else {
$bsdTar = Join-Path $env:SystemRoot (Join-Path "System32" "tar.exe")
if (-not (Test-Path $bsdTar)) { throw "bsdtar no encontrado en $bsdTar" }
& $bsdTar --options "gzip:compression-level=1" -czf $tarballName -C .next/standalone .
}
if ($LASTEXITCODE -ne 0) { throw "tar failed (exit $LASTEXITCODE)" }
$tarSize = (Get-Item $tarballName).Length
$sw.Stop()
Write-Host ("    {0} MB, {1}s" -f [math]::Round($tarSize/1MB, 1), [math]::Round($sw.Elapsed.TotalSeconds, 1))

}
if ($PackageOnly) {
  Write-Host "Packaged in $tarballName. Nothing was deployed." -ForegroundColor Green
  exit 0
}

# --- 4b. What git doesn't have ------------------------------------------
#
# Part of public/ and some of the templates' sources live only on this machine (git ignores them), so GitHub's package
# comes without them. They travel apart, and the box puts them in the new release. public/uploads and uploads/ don't
# even travel: the running release already has them, and they pass to the new one.
$extrasCmd = ""
if ($FromCI) {
  Step "4b" "Packing what only this machine has..."
  $extrasDir = Join-Path ([System.IO.Path]::GetTempPath()) "openlen-extras-$PID"
  New-Item -ItemType Directory -Force -Path $extrasDir | Out-Null
  $extras = @(& git -c core.quotepath=off ls-files --others -- public "templates/starter/*.html" |
    Where-Object { $_ -notlike "public/uploads/*" -and $_ -notlike "*.preview.html" })
  foreach ($rel in $extras) {
    $destino = Join-Path $extrasDir ($rel -replace '^templates/starter/', 'templates-starter/')
    New-Item -ItemType Directory -Force -Path (Split-Path $destino) | Out-Null
    Copy-Item -LiteralPath $rel -Destination $destino -Force
  }
  $bsdTar = Join-Path $env:SystemRoot (Join-Path "System32" "tar.exe")
  & $bsdTar -czf openlen-extras.tar.gz -C $extrasDir .
  if ($LASTEXITCODE -ne 0) { throw "extras tar failed (exit $LASTEXITCODE)" }
  Remove-Item -Recurse -Force $extrasDir
  & scp -q openlen-extras.tar.gz "${host_}:/root/"
  if ($LASTEXITCODE -ne 0) { throw "extras scp failed (exit $LASTEXITCODE)" }
  Remove-Item -Force openlen-extras.tar.gz
  Write-Host ("    {0} files" -f $extras.Count)
  $extrasCmd = @"
tar -xzf /root/openlen-extras.tar.gz -C $stagingDir
rm /root/openlen-extras.tar.gz
for d in public/uploads uploads; do
  if [ -d $remoteDir/`$d ]; then mkdir -p $stagingDir/`$d; cp -an $remoteDir/`$d/. $stagingDir/`$d/; fi
done
"@
}

# --- 5. SCP to box -----------------------------------------------------
Step 5 "Uploading to ${host_}:/root/..."
$sw = [System.Diagnostics.Stopwatch]::StartNew()
& scp -q $tarballName "${host_}:/root/"
if ($LASTEXITCODE -ne 0) { throw "scp failed (exit $LASTEXITCODE)" }
$sw.Stop()
Write-Host ("    {0}s" -f [math]::Round($sw.Elapsed.TotalSeconds, 1))

# --- 6. Extract on box + install sharp linux binaries -----------------
# After untarring the Windows-built standalone, we still need sharp's
# linux-x64 native binaries (they were never in the tarball because
# Windows npm refuses to install platform-mismatched optionals). Doing
# this on the box itself sidesteps the cross-platform npm quirk.
# PUPPETEER_SKIP_DOWNLOAD=1 prevents puppeteer's postinstall from trying
# to re-download chrome-headless-shell (its cache may be corrupted from
# prior interrupted installs).
Step 6 "Extracting to $stagingDir + installing sharp linux binaries..."
$extractCmd = @"
set -e
rm -rf $stagingDir
mkdir -p $stagingDir
tar -xzf /root/$tarballName -C $stagingDir
rm /root/$tarballName
$extrasCmd
cd $stagingDir
PUPPETEER_SKIP_DOWNLOAD=1 npm install --no-save --include=optional --os=linux --cpu=x64 "@img/sharp-linux-x64" "@img/sharp-libvips-linux-x64" --silent 2>&1 | tail -3
chown -R openlen-deploy:www-data $stagingDir
chmod -R u+rwX,go+rX,go-w $stagingDir
"@
# The chmod: Windows' tar records every file as 666 and every folder as 777, so
# until 2026-10-23 any user on the box could rewrite the app's code (measured:
# /opt/openlen-app drwxrwxrwx, server.js -rw-rw-rw-). Only the owner writes now;
# everyone still reads, which the deliverables worker and preview need (their
# own users run code from this tree).
& ssh $host_ (Sh $extractCmd)
if ($LASTEXITCODE -ne 0) { throw "Remote extract failed (exit $LASTEXITCODE)" }

# --- 6.2. Apply DB migrations ON THE BOX ------------------------------
# Contra la base de PRODUCCIÓN, no la de dev, y con el rol que puede alterar
# el esquema. Dos cosas que el paso local nunca tuvo:
#   - DATABASE_URL_DIRECT apunta a openlen_migrate, DUEÑO de las tablas.
#     openlen_app (el DATABASE_URL de la app) no lo es y un ALTER le rebota
#     con "must be owner of table" — a propósito: la app no cambia esquema.
#   - corre desde dentro del box, donde 127.0.0.1:5432 sí existe.
# Va DESPUÉS del extract (necesita los .mjs recién subidos) y ANTES del swap,
# que es la invariante: el código nuevo nunca arranca contra un esquema viejo.
# Si algo falla, el deploy aborta aquí y /opt/openlen-app sigue intacto.
if ($env:OPENLEN_SKIP_MIGRATE -ne "1") {
  Step 6 "Applying DB migrations on the box (production database)..."
  # El runner viaja en el tarball (scripts/build-migrations.mjs lo escribe con
  # saltos LF). Pasarlo como string a `& ssh` NO funciona: PowerShell le come
  # las comillas y le mete CRLF, y bash aborta con "set: -: invalid option" —
  # probado. Asi el deploy solo manda un comando corto y sin escapado.
  & ssh $host_ "bash $stagingDir/migrations/run.sh"
  if ($LASTEXITCODE -ne 0) { throw "Remote DB migrations failed (exit $LASTEXITCODE)" }
} else {
  Step 6 "Skipping DB migrations (OPENLEN_SKIP_MIGRATE=1)"
}

# --- 6.5. Verify prebuilt Linux crates on box (or emergency on-box build) ---
# Default path (enterprise zero-compile): Step 3 already injected SHA-256-verified
# linux-x64-gnu .node binaries from GitHub Releases into .next/standalone. Here we
# verify in <1s on the Hetzner staging dir that Node loads all 4 native bindings
# cleanly BEFORE the atomic swap — zero rustc / cargo CPU or RAM spike on prod.
#
# Emergency escape hatch: set $env:OPENLEN_BUILD_CRATES_ON_BOX = "1" to ship
# crates/ source and run build-crates-on-box.sh on the box instead.
if ($env:OPENLEN_BUILD_CRATES_ON_BOX -eq "1") {
  Step "6.5" "Emergency on-box Rust crate rebuild (OPENLEN_BUILD_CRATES_ON_BOX=1)..."
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $repoRoot = (Resolve-Path "$PSScriptRoot/../..").Path
  Set-Location $repoRoot
  $cratesTarball = "openlen-crates.tar.gz"
  if (Test-Path $cratesTarball) { Remove-Item -Force $cratesTarball }
  $prevPref = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try {
    $tarOutput = & tar -czf $cratesTarball --exclude=node_modules --exclude=target Cargo.toml Cargo.lock crates 2>&1
    $tarExit = $LASTEXITCODE
  } finally {
    $ErrorActionPreference = $prevPref
  }
  if ($tarExit -ne 0) {
    Write-Host "tar output (last 20 lines):"
    $tarOutput | Select-Object -Last 20 | ForEach-Object { Write-Host "  $_" }
    throw "Crates tar failed (exit $tarExit)"
  }
  Write-Host ("    bundled $((Get-Item $cratesTarball).Length / 1MB) MB")
  & scp -q $cratesTarball "${host_}:/root/"
  if ($LASTEXITCODE -ne 0) { throw "Crates scp failed (exit $LASTEXITCODE)" }
  & scp -q "infra/scripts/build-crates-on-box.sh" "${host_}:/root/"
  if ($LASTEXITCODE -ne 0) { throw "Build script scp failed (exit $LASTEXITCODE)" }
  # SIN COMILLAS INVERTIDAS EN ESTE BLOQUE (here-string con comillas dobles).
  $cratesCmd = @"
set -e
rm -rf /root/openlen-workspace
mkdir -p /root/openlen-workspace
tar -xzf /root/$cratesTarball -C /root/openlen-workspace
rm /root/$cratesTarball
chmod +x /root/build-crates-on-box.sh
bash /root/build-crates-on-box.sh $stagingDir
"@
  & ssh $host_ (Sh $cratesCmd)
  if ($LASTEXITCODE -ne 0) { throw "Crate rebuild failed (exit $LASTEXITCODE)" }
  Remove-Item -Force $cratesTarball
  $sw.Stop()
  Write-Host ("    done in {0}s" -f [math]::Round($sw.Elapsed.TotalSeconds, 1))
} elseif ($env:OPENLEN_SKIP_CRATES_REBUILD -ne "1") {
  Step "6.5" "Verifying prebuilt Linux N-API bindings in staging dir (zero rustc)..."
  # SIN COMILLAS INVERTIDAS EN ESTE BLOQUE (here-string con comillas dobles).
  # Y SIN COMILLAS DOBLES: Windows PowerShell 5.1 las quita de un argumento a ssh,
  # y el `node -e` llegaba roto (03/12, el primer deploy que corrió este paso). Los
  # nombres van como argumentos y el mensaje en un echo con comillas simples.
  $verifyNativeCmd = @"
set -e
cd /
node -e 'for (const c of process.argv.slice(2)) require(process.argv[1] + c);' $stagingDir/node_modules/@openlen/ html-engine images rate-limit bundler
echo '    all 4 native .node bindings loaded cleanly'
"@
  & ssh $host_ (Sh $verifyNativeCmd)
  if ($LASTEXITCODE -ne 0) { throw "Native prebuild verification failed on staging dir (exit $LASTEXITCODE)" }
} else {
  Step "6.5" "Skipping native crate verification (OPENLEN_SKIP_CRATES_REBUILD=1)"
  Write-Host "  WARNING: native crate prebuild & verification skipped." -ForegroundColor Yellow
  Start-Sleep -Seconds 3
}

# --- 6.6. El worker de los entregables, comprobado ANTES del swap ------
#
# `worker.mjs --verify-install` compila los fixtures con el compilador del
# paquete, arma un PPTX nativo, carga GSAP y el binario de imagenes de Linux que
# acaba de poner el 6.5: sin base, sin proveedor, sin Docker. Sobre la carpeta de
# staging, para que un paquete al que le falte algo no llegue a cambiarse. Solo
# si el worker esta habilitado en la caja: apagado, no hay nada que proteger.
$verifyCmd = @"
if systemctl is-enabled --quiet openlen-artifacts-worker 2>/dev/null; then
  cd $stagingDir && node artifacts/worker.mjs --verify-install
else
  echo '    (worker de entregables no habilitado en la caja: sin comprobar)'
fi
"@
Step "6.6" "Checking the deliverables worker install on the box (staging)..."
& ssh $host_ (Sh $verifyCmd)
if ($LASTEXITCODE -ne 0) { throw "Deliverables worker install check failed (exit $LASTEXITCODE) -- NO se cambia" }

# --- 7. Atomic swap + restart + smoke test ---------------------------
Step 7 "Atomic swap + restart..."
# El bloque que reescribe los interruptores de Fable en /etc/openlen/openlen.env
# SOLO se arma cuando el release los cambia. Sin la variable, el fichero del box
# no se toca: lo que haya puesto ahi —a mano o en otro despliegue— sobrevive,
# que es lo que un despliegue ordinario debe hacer con la configuracion ajena.
$fableEnvBlock = if ($tocaFable) { @'
test -f /etc/openlen/openlen.env
tmp_env=$(mktemp /etc/openlen/openlen.env.openlen-ai.XXXXXX)
trap 'rm -f "$tmp_env"' EXIT
awk 'BEGIN{seen_mode=0;seen_percent=0} /^OPENLEN_AI_CREATION=/{if(!seen_mode){print "OPENLEN_AI_CREATION=__TARGET_MODE__";seen_mode=1};next} /^OPENLEN_AI_CREATION_ROLLOUT_PERCENT=/{if(!seen_percent){print "OPENLEN_AI_CREATION_ROLLOUT_PERCENT=__TARGET_ROLLOUT_PERCENT__";seen_percent=1};next} {print} END{if(!seen_mode)print "OPENLEN_AI_CREATION=__TARGET_MODE__";if(!seen_percent)print "OPENLEN_AI_CREATION_ROLLOUT_PERCENT=__TARGET_ROLLOUT_PERCENT__"}' /etc/openlen/openlen.env > "$tmp_env"
chown --reference=/etc/openlen/openlen.env "$tmp_env"
chmod --reference=/etc/openlen/openlen.env "$tmp_env"
mv -f "$tmp_env" /etc/openlen/openlen.env
trap - EXIT
test "$(sed -n 's/^OPENLEN_AI_CREATION=//p' /etc/openlen/openlen.env | tail -n 1)" = "__TARGET_MODE__"
test "$(sed -n 's/^OPENLEN_AI_CREATION_ROLLOUT_PERCENT=//p' /etc/openlen/openlen.env | tail -n 1)" = "__TARGET_ROLLOUT_PERCENT__"
'@ } else { "" }

# Misma comprobacion, en el proceso ya arrancado: que lo que pediste es lo que
# de verdad ve la app. Tambien solo cuando el release lo pidio.
$fableProcCheck = if ($tocaFable) { @'
tr '\000' '\n' < "/proc/$pid/environ" | grep -Fx 'OPENLEN_AI_CREATION=__TARGET_MODE__' > /dev/null
tr '\000' '\n' < "/proc/$pid/environ" | grep -Fx 'OPENLEN_AI_CREATION_ROLLOUT_PERCENT=__TARGET_ROLLOUT_PERCENT__' > /dev/null
'@ } else { "" }

$swapCmd = @"
set -eu
systemctl stop openlen-app
$fableEnvBlock
rm -rf __BACKUP_DIR__
mv __REMOTE_DIR__ __BACKUP_DIR__
mv __STAGING_DIR__ __REMOTE_DIR__
systemctl start openlen-app
sleep 2
systemctl is-active --quiet openlen-app
pid=`$(systemctl show -p MainPID --value openlen-app)
test "`$pid" -gt 0
$fableProcCheck
curl -sI -o /dev/null -w '  smoke: HTTP %{http_code} (%{time_total}s)' http://127.0.0.1:3000/
# carril D (Len 2.5, pieza 15): el Realtime de las paginas lee su bundle de la
# carpeta que se acaba de cambiar. Solo si esta habilitado (runbook §4c).
if systemctl is-enabled --quiet openlen-realtime 2>/dev/null; then systemctl restart openlen-realtime; fi
# Los entregables de Len 3.0 (infra/artifacts/README.md): el worker y la vista
# previa leen su bundle de la carpeta recien cambiada. Solo si estan habilitados.
# El entorno de la vista previa se rehace desde openlen.env con lo justo: sin la
# clave de OpenAI ni las demas de la app (infra/app/openlen-artifacts-preview.service).
if systemctl is-enabled --quiet openlen-artifacts-preview 2>/dev/null; then
  ( umask 077; grep -E '^(DATABASE_URL|NEXT_PUBLIC_SITE_URL|OPENLEN_ARTIFACTS|OPENLEN_ARTIFACTS_DIR|OPENLEN_ARTIFACT_PREVIEW_ORIGIN|INARIWATCH_DSN)=' /etc/openlen/openlen.env > /etc/openlen/artifacts-preview.env.nuevo || true )
  mv -f /etc/openlen/artifacts-preview.env.nuevo /etc/openlen/artifacts-preview.env
  systemctl restart openlen-artifacts-preview
fi
if systemctl is-enabled --quiet openlen-artifacts-worker 2>/dev/null; then systemctl restart openlen-artifacts-worker; fi
"@
$swapCmd = $swapCmd.Replace("__TARGET_MODE__", $targetMode).Replace("__TARGET_ROLLOUT_PERCENT__", $targetRolloutPercent).Replace("__BACKUP_DIR__", $backupDir).Replace("__REMOTE_DIR__", $remoteDir).Replace("__STAGING_DIR__", $stagingDir)

# El swap viaja como ARCHIVO, no como texto por ssh. Mandado en linea, el
# escapado de PowerShell deshacia las comillas del script: el `awk` que escribe
# la bandera no llegaba a correr y el `test` que la verifica moria con
# "unary operator expected" -- DESPUES de haber parado el servicio y ANTES de
# mover los directorios. Resultado el 2026-08-17: produccion detenida con el
# release viejo intacto, arreglada arrancando el servicio a mano.
#
# Es exactamente la solucion que el paso 6.2 ya usaba para las migraciones, por
# la misma razon. LF explicito: un CR pegado apaga `set -e` en silencio.
$swapScript = Join-Path ([System.IO.Path]::GetTempPath()) "openlen-swap.sh"
[System.IO.File]::WriteAllText($swapScript, ($swapCmd -replace "`r`n", "`n"), (New-Object System.Text.UTF8Encoding($false)))
& scp -q $swapScript "${host_}:/root/openlen-swap.sh"
if ($LASTEXITCODE -ne 0) { throw "Swap script upload failed (exit $LASTEXITCODE)" }
Remove-Item -Force $swapScript -ErrorAction SilentlyContinue
& ssh $host_ "bash /root/openlen-swap.sh"
if ($LASTEXITCODE -ne 0) { throw "Swap or restart failed (exit $LASTEXITCODE)" }

# --- 8. El Caddyfile ---------------------------------------------------
#
# 🔴 HASTA EL 2026-09-16 ESTO NO ESTABA, Y ERA UNA TRAMPA. El deploy VALIDABA el
# Caddyfile (paso de arriba) y no lo SUBIA nunca: subirlo era un efecto
# secundario de `infra/scripts/apply-404.ps1`, un script aparte y con nombre de
# otra cosa. O sea que el tier web se actualizaba sólo si alguien se acordaba de
# correr el script del 404.
#
# Lo que eso costaba, con un ejemplo real: el bloque `handle /api/lienzo/*` es
# nuevo, asi que un deploy de la app sin subir el Caddyfile dejaba a Caddy sin
# esa ruta. El lienzo pedia su documento, Caddy no lo enrutaba, y TODOS los
# usuarios caian a la reserva `srcdoc` con la banda. No rompia — degradaba — que
# es la peor forma de fallar: parece que la feature no sirve.
#
# Y nada lo vigilaba: `infra:drift` no mira el Caddyfile.
#
# DESPUES DEL SWAP, no antes. El bloque nuevo enruta `/api/lienzo/*` hacia Next,
# asi que Next tiene que tener ya esa ruta cuando Caddy empiece a mandarsela. Al
# reves se abre una ventana en la que Caddy enruta a una app que aun no sabe
# responder.
#
# SE VALIDA EN LA CAJA ANTES DE PISAR EL VIVO. Va a un fichero aparte, se valida
# alli —donde los certificados SI existen, asi que `validate` corre entero— y
# solo entonces se mueve encima. `apply-404.ps1` pisa primero y valida despues;
# asi un config malo deja el fichero vivo ya reemplazado. `reload` no corta
# trafico.
if ($PreserveCaddy) {
  Write-Host "8. Caddyfile de produccion conservado (release de la app)." -ForegroundColor Cyan
} else {
Write-Host ""
Write-Host "8. Caddyfile -> /etc/caddy/Caddyfile" -ForegroundColor Cyan
& scp -q "infra/caddy/Caddyfile" "${host_}:/etc/caddy/Caddyfile.nuevo"
if ($LASTEXITCODE -ne 0) { throw "Caddyfile upload failed (exit $LASTEXITCODE) - la app YA esta desplegada; Caddy sigue con el config viejo" }
& ssh $host_ "caddy validate --config /etc/caddy/Caddyfile.nuevo && mv -f /etc/caddy/Caddyfile.nuevo /etc/caddy/Caddyfile && systemctl reload caddy"
if ($LASTEXITCODE -ne 0) {
  # LA APP YA ESTA DESPLEGADA. Se dice en vez de dejarlo adivinar: el fallo aqui
  # no tumba nada —Caddy sigue sirviendo con el config anterior— pero lo que
  # dependa del bloque nuevo se queda sin enrutar.
  & ssh $host_ "rm -f /etc/caddy/Caddyfile.nuevo" 2>$null
  throw "Caddy no acepto el config o no recargo (exit $LASTEXITCODE) - la app YA esta desplegada y Caddy sigue con el ANTERIOR (no se ha pisado). Mira el motivo arriba."
}
Write-Host "   validado en la caja y recargado (sin corte)" -ForegroundColor DarkGray
}

# --- 9. IndexNow -------------------------------------------------------
#
# Avisa a Bing (y Yandex, Seznam, Naver) de que las portadas cambiaron, en vez
# de esperar a su rastreador: ahí leen el favicon, el nombre del sitio y el
# logo. La clave la lee del sitio YA desplegado (`/indexnow.txt`, derivada del
# secreto de la caja), así que aquí no hace falta ningún secreto. NUNCA tumba
# el deploy: la app ya está fuera; si falla, se repite con `npm run seo:indexnow`.
Step 9 "IndexNow ping"
& npx tsx --tsconfig tsconfig.eval.json scripts/indexnow-ping.ts
if ($LASTEXITCODE -ne 0) {
  Write-Host "   IndexNow no acepto el aviso (la app YA esta desplegada). Repetir: npm run seo:indexnow" -ForegroundColor Yellow
}

# --- Cleanup local tarball --------------------------------------------
Remove-Item -Force $tarballName

Write-Host ""
Write-Host "OK Deploy complete." -ForegroundColor Green
Write-Host "  Rollback if needed:" -ForegroundColor DarkGray
Write-Host '    ssh openlen "systemctl stop openlen-app; rm -rf /opt/openlen-app; mv /opt/openlen-app.old /opt/openlen-app; systemctl start openlen-app"' -ForegroundColor DarkGray
