/* ─────────────────────────────────────────────────────────────────────────
   app.js — Mocks fieles a OpenLen + infografías editoriales:
   · Hero: Len + desfile WebGL2 de 12 asistentes abajo
   · Acto I (OpenLen): Workspace V2 real, Modo Diseño en apps, riel de herramientas,
     escena WebGL con hoja de contacto y ventana /desktop + móvil real
   · Acto II (Len): Lupa de píxeles 9.4:1, diff real de turno, diagrama E2B/Git
     y puerta de seguridad Borrador → Producción
   · Acto III (Asistentes): Carrusel 100vw pastel con /assistant/lucia real,
     app Android con lenreq y anatomía viva JSON → SVG → Tinte WCAG
   ───────────────────────────────────────────────────────────────────────── */
(function () {
  "use strict";

  const COPY = {
    es: {
      docTitle: "Los asistentes de OpenLen — Jesús",
      nav: { label: "Navegación", brand: "Los asistentes", how: "Cómo son", cta: "Crea la tuya" },
      hero: {
        pokeLen: "Tocar a Len",
        title: "Los asistentes",
        sub: "Tu propia asistente, con el nombre, el color y la figura que elijas. Tiene su propio lugar en OpenLen y contesta en la burbuja de tu página, sobre el motor de Len.",
        ctaOpen: "Crea la tuya en OpenLen",
        ctaLen: "Conocer a Len",
        ctaWrite: "Escribirme",
      },
      bar: {
        pause: "Pausar movimiento",
        resume: "Reanudar movimiento",
        reading: "Parte de OpenLen · código abierto",
        share: "Compartir",
        copied: "Enlace copiado ✓",
      },
      intro: {
        italic:
          "Soy Jesús. Dibujé las figuras con un motor propio en WebGL2 y le di a cada asistente el motor de Len: así nace la tuya, con tu nombre y tu color.",
      },
      s3: {
        title: "Los asistentes son una extensión tuya",
        lead: "Con el nombre, el color y la figura que elijas, corren sobre el mismo motor de Len en modo de solo lectura segura: en su propio lugar en OpenLen y en la burbuja de tu página. Pronto, también en tu teléfono:",
        surprise: "Sorpréndeme ✦",
        shape: "Forma",
        eyewear: "Gafas",
        accessory: "Accesorio",
        activity: "Gesto",
      },
      car: {
        s0Status: "Tu asistente",
        s0M1: "Tres clientes preguntaron hoy por envíos nacionales y esa nota no estaba en la portada.",
        s0M2: "Dile a Len que agregue envíos a todo México arriba del pie.",
        s0Handed: "Listo, se lo pasé a Len. Lo verás en el chat del proyecto, marcado «De Lucía».",
        beforeNow: "Antes / Ahora",
        publishPlain: "Publicar",
        writeLucia: "Escríbele a Lucía…",
        s1Tag: "APP ANDROID · EN PRUEBAS",
        s1Title: "En el teléfono, la app entera es de tu asistente",
        s1Desc: "Cero agobio entre dos chats: la interfaz se tiñe de su color, hablas solo con tu asistente y los turnos de Len aparecen integrados con enlaces directos para comparar «Antes / Ahora» y publicar. Todavía no se puede descargar: la estamos probando.",
        beforeLabel: "ANTES",
        nowLabel: "AHORA",
        satOld: "Sáb · 11:00 – 18:00",
        satNew: "Sáb · 09:00 – 19:00",
        s1PhoneSub: "Café Sol · En línea",
        s1U1: "Mateo, abre el horario del sábado desde las 9:00 hasta las 19:00.",
        s1H1: "Listo, se lo encargué a Len:",
        s1LenDone: "Len terminó · Café Sol",
        s1LenSaid: "Actualicé el horario de sábado en portada y pie de página.",
        writeMateo: "Pedir un cambio a Mateo…",
        s2Badge: "Solo lectura en servidor",
        s2StoreTitle: "Gres torneado a mano para mesa y restaurante.",
        s2StoreSub: "Lotes cortos horneados a 1240 °C con esmaltes de ceniza natural.",
        s2BubbleSub: "Cerámica Brava",
        s2Q: "¿Hacen vajilla a medida para un restaurante de 40 mesas?",
        s2A: "Sí, horneamos pedidos especiales en 4 semanas. Dejé tu pedido anotado para que el taller te confirme hoy mismo.",
        s2Safe: "Guardado en Pedidos → 1 toque para pasarlo a Len",
        s3Tag: "LA FIGURA ES DATO · NUNCA UNA IMAGEN",
        s3Title: "Un objeto diminuto, tres salidas vivas",
        out1: "① SVG plano",
        out2: "② Tinte accesible",
      },
      footer: { note: "Hecho en abierto · 2026" },
    },

    en: {
      docTitle: "OpenLen Assistants — Jesús",
      nav: { label: "Navigation", brand: "The assistants", how: "Meet them", cta: "Make yours" },
      hero: {
        pokeLen: "Tap Len",
        title: "The assistants",
        sub: "Your own assistant, with the name, color, and figure you choose. It has its own place on OpenLen and answers in your page's bubble, running on Len's engine.",
        ctaOpen: "Make yours on OpenLen",
        ctaLen: "Meet Len",
        ctaWrite: "Write to me",
      },
      bar: {
        pause: "Pause motion",
        resume: "Resume motion",
        reading: "Part of OpenLen · open source",
        share: "Share",
        copied: "Link copied ✓",
      },
      intro: {
        italic:
          "I'm Jesús. I drew the figures with an engine of my own in WebGL2 and gave each assistant Len's engine: that's how yours is born, with your name and your color.",
      },
      s3: {
        title: "Assistants are an extension of you",
        lead: "With the name, color, and figure you choose, they run on Len's own engine in server-enforced read-only mode: in their own home on OpenLen and in your published site's bubble — and soon on your phone:",
        surprise: "Surprise me ✦",
        shape: "Shape",
        eyewear: "Eyewear",
        accessory: "Accessory",
        activity: "Gesture",
      },
      car: {
        s0Status: "Your assistant",
        s0M1: "Three visitors asked about nationwide shipping today and that note was missing on the home page.",
        s0M2: "Ask Len to add insured nationwide shipping right above the footer.",
        s0Handed: "Done, I passed it to Len. You'll see it in the project's chat, marked “From Lucía”.",
        beforeNow: "Before / Now",
        publishPlain: "Publish",
        writeLucia: "Message Lucía…",
        s1Tag: "ANDROID APP · IN TESTING",
        s1Title: "On your phone, the entire app belongs to your assistant",
        s1Desc: "Zero juggling between two chats: the app takes on your assistant's color, you talk only to them, and Len's turns appear inline with links to compare Before / Now and publish. Not downloadable yet: we're still testing it.",
        beforeLabel: "BEFORE",
        nowLabel: "NOW",
        satOld: "Sat · 11:00 – 18:00",
        satNew: "Sat · 09:00 – 19:00",
        s1PhoneSub: "Café Sol · Online",
        s1U1: "Mateo, open Saturday hours from 9:00 to 19:00.",
        s1H1: "On it — handed off to Len:",
        s1LenDone: "Len finished · Café Sol",
        s1LenSaid: "Updated Saturday hours on the hero and footer.",
        writeMateo: "Ask Mateo for a change…",
        s2Badge: "Server-enforced read-only",
        s2StoreTitle: "Wheel-thrown stoneware for home & dining rooms.",
        s2StoreSub: "Small-batch ceramics fired at 1240 °C with natural ash glazes.",
        s2BubbleSub: "Cerámica Brava",
        s2Q: "Do you craft custom tableware for a 40-table restaurant?",
        s2A: "Yes, we fire custom orders on a 4-week lead time. I've logged your request so the studio confirms today.",
        s2Safe: "Saved in Requests → 1 tap to hand to Len",
        s3Tag: "A FIGURE IS DATA · NEVER A STATIC IMAGE",
        s3Title: "One tiny record, three live outputs",
        out1: "① Flat SVG",
        out2: "② WCAG tint",
      },
      footer: { note: "Built in the open · 2026" },
    },
  };

  /* ── Parade Cast ─────────────────────────────────────────────────────── */
  const PARADE_CAST = [
    { name: "Cora", look: { v: 1, shape: "heart", color: "#e82c92", eyes: "oval", eyewear: "shades", accessory: "none" }, activity: "ready" },
    { name: "Lucía", look: { v: 1, shape: "ears", color: "#ff5fa8", eyes: "sleepy", eyewear: "none", accessory: "headphones" }, activity: "talking" },
    { name: "Mateo", look: { v: 1, shape: "round", color: "#2f8bff", eyes: "calm", eyewear: "none", accessory: "beret" }, activity: "listening" },
    { name: "Oliva", look: { v: 1, shape: "clover", color: "#7ed321", eyes: "cheerful", eyewear: "none", accessory: "sprout" }, activity: "ready" },
    { name: "Sol", look: { v: 1, shape: "star", color: "#ffc21a", eyes: "wink", eyewear: "none", accessory: "crown" }, activity: "working" },
    { name: "Nora", look: { v: 1, shape: "cloud", color: "#9b6cff", eyes: "smile", eyewear: "round", accessory: "wizard" }, activity: "thinking" },
    { name: "Bruno", look: { v: 1, shape: "cat", color: "#ff7a45", eyes: "round", eyewear: "none", accessory: "cap" }, activity: "ready" },
    { name: "Iris", look: { v: 1, shape: "flower", color: "#19c3b1", eyes: "lash", eyewear: "catEye", accessory: "bow" }, activity: "talking" },
    { name: "Teo", look: { v: 1, shape: "drop", color: "#ff4d5e", eyes: "dot", eyewear: "visor", accessory: "antenna" }, activity: "working" },
    { name: "Alba", look: { v: 1, shape: "bean", color: "#5db2ff", eyes: "calm", eyewear: "none", accessory: "halo" }, activity: "ready" },
    { name: "Mila", look: { v: 1, shape: "diamond", color: "#ff9238", eyes: "cheerful", eyewear: "none", accessory: "chef" }, activity: "listening" },
    { name: "Vera", look: { v: 1, shape: "round", color: "#c084fc", eyes: "sparkle", eyewear: "heart", accessory: "party" }, activity: "talking" },
  ];

  /* ── Runtime State ───────────────────────────────────────────────────── */
  let lang = "es";
  let motionPaused = false;
  let activeSlide = 1; // Blush Rose (/assistant/lucia) centered on load!
  let s1After = true;

  let parade = null;
  let soloFigure = null;

  let soloName = "Cora";
  let soloLook = { v: 1, shape: "heart", color: "#e82c92", eyes: "oval", eyewear: "shades", accessory: "none" };
  let soloActivity = "ready";
  let surpriseSeed = 20261127;

  const ACTIVITIES = ["ready", "listening", "thinking", "working", "talking", "asleep"];
  const getPath = (obj, path) => path.split(".").reduce((a, k) => (a && a[k] != null ? a[k] : null), obj);

  /* ── Hero + Parade ───────────────────────────────────────────────────── */
  function initHero() {
    const paradeCanvas = document.getElementById("parade-canvas");
    const tooltip = document.getElementById("parade-tooltip");
    if (window.OpenLenFigure?.createParade && paradeCanvas) {
      parade = window.OpenLenFigure.createParade(paradeCanvas, PARADE_CAST, {
        cellSize: 136,
        gap: 26,
        speed: 32,
        onHover(info) {
          if (!tooltip) return;
          if (!info) {
            tooltip.hidden = true;
            return;
          }
          tooltip.hidden = false;
          const stageW = paradeCanvas.clientWidth || window.innerWidth;
          tooltip.style.left = `${Math.max(90, Math.min(stageW - 90, info.x))}px`;
          tooltip.innerHTML = `<i style="background:${info.item.look.color}"></i><span>${info.item.name} · ${lang === "es" ? "personalizar ↓" : "customize ↓"}</span>`;
        },
        onSelect(item) {
          soloName = item.name;
          soloLook = { ...item.look };
          soloActivity = item.activity || "ready";
          renderAtelier();
          document.getElementById("asistentes")?.scrollIntoView({ behavior: "smooth", block: "start" });
          setTimeout(() => goToSlide(3), 350);
        },
      });
    }
  }

  function bakeCarouselStickers() {
    const F = window.OpenLenFigure;
    if (!F) return;

    const luciaLook = { v: 1, shape: "ears", color: "#ff5fa8", eyes: "sleepy", eyewear: "none", accessory: "headphones" };
    const mateoLook = { v: 1, shape: "round", color: "#2f8bff", eyes: "calm", eyewear: "none", accessory: "beret" };
    const coraLook = { v: 1, shape: "heart", color: "#e82c92", eyes: "oval", eyewear: "shades", accessory: "none" };

    if (F.renderFurrySticker) {
      const sLucia = document.getElementById("sticker-lucia");
      const sMateo = document.getElementById("sticker-mateo");
      const sCora = document.getElementById("sticker-cora");
      if (sLucia) sLucia.src = F.renderFurrySticker(luciaLook, { yaw: 0.22, pitch: -0.06, roll: -0.08, gaze: [0.25, 0.05] });
      if (sMateo) sMateo.src = F.renderFurrySticker(mateoLook, { yaw: 0.2, pitch: -0.06, roll: -0.05, gaze: [0.22, 0.1] });
      if (sCora) sCora.src = F.renderFurrySticker(coraLook, { yaw: -0.18, pitch: -0.04, roll: 0.05, gaze: [-0.2, 0] });
    }

    const mLucia = document.getElementById("mini-lucia");
    const mMateo = document.getElementById("mini-mateo");
    const mCora = document.getElementById("mini-cora");
    if (mLucia) mLucia.innerHTML = F.flatFigureSvg(luciaLook, 50);
    if (mMateo) mMateo.innerHTML = F.flatFigureSvg(mateoLook, 48);
    if (mCora) mCora.innerHTML = F.flatFigureSvg(coraLook, 30);
  }

  function goToSlide(idx) {
    const viewport = document.getElementById("pastel-viewport");
    const slides = document.querySelectorAll(".pastel-slide");
    if (!viewport || !slides.length) return;
    activeSlide = (idx + slides.length) % slides.length;
    const target = slides[activeSlide];
    const left = target.offsetLeft - (viewport.clientWidth - target.offsetWidth) / 2;
    viewport.scrollTo({ left, behavior: "smooth" });
    syncCarouselDots();
  }

  function syncCarouselDots() {
    document.querySelectorAll("#car-dots .car-dot").forEach((d, i) => {
      d.setAttribute("aria-selected", String(i === activeSlide));
    });
  }

  function renderSlide2Diff() {
    const badge = document.getElementById("s1-diff-badge");
    const oldBox = document.getElementById("mdp-old");
    const newBox = document.getElementById("mdp-new");
    if (badge) {
      badge.textContent = s1After
        ? lang === "es" ? "Viendo: Ahora (09:00–19:00)" : "Viewing: Now (09:00–19:00)"
        : lang === "es" ? "Viendo: Antes (11:00–18:00)" : "Viewing: Before (11:00–18:00)";
    }
    oldBox?.classList.toggle("is-selected", !s1After);
    newBox?.classList.toggle("is-selected", s1After);
  }

  function initCarousel() {
    const viewport = document.getElementById("pastel-viewport");
    const slides = document.querySelectorAll(".pastel-slide");
    const dotsHost = document.getElementById("car-dots");

    if (dotsHost) {
      dotsHost.innerHTML = "";
      slides.forEach((_, i) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "car-dot";
        b.setAttribute("aria-label", `Slide ${i + 1}`);
        b.setAttribute("aria-selected", String(i === activeSlide));
        b.addEventListener("click", () => goToSlide(i));
        dotsHost.appendChild(b);
      });
    }

    document.getElementById("car-prev")?.addEventListener("click", () => goToSlide(activeSlide - 1));
    document.getElementById("car-next")?.addEventListener("click", () => goToSlide(activeSlide + 1));

    slides.forEach((sl, i) => {
      sl.addEventListener("click", (e) => {
        if (i !== activeSlide && !e.target.closest("button, a")) goToSlide(i);
      });
    });

    let scrollTimer = 0;
    viewport?.addEventListener("scroll", () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        const center = viewport.scrollLeft + viewport.clientWidth / 2;
        let best = 0;
        let bestDist = Infinity;
        slides.forEach((sl, i) => {
          const d = Math.abs(sl.offsetLeft + sl.offsetWidth / 2 - center);
          if (d < bestDist) { bestDist = d; best = i; }
        });
        activeSlide = best;
        syncCarouselDots();
      }, 60);
    });

    requestAnimationFrame(() => {
      if (!viewport || !slides[1]) return;
      const target = slides[1];
      viewport.scrollLeft = target.offsetLeft - (viewport.clientWidth - target.offsetWidth) / 2;
      syncCarouselDots();
    });

    document.getElementById("s1-diff-toggle")?.addEventListener("click", () => {
      s1After = !s1After;
      renderSlide2Diff();
    });
    renderSlide2Diff();
  }

  /* ── Slide 3 · Live Atelier + FigureLook Data Anatomy ────────────────── */
  function renderAtelier() {
    const F = window.OpenLenFigure;
    if (!F) return;

    if (soloFigure) {
      soloFigure.setLook(soloLook);
      soloFigure.setActivity(soloActivity);
    }
    const fb = document.getElementById("solo-figure-fallback");
    if (fb && !fb.hidden) fb.innerHTML = F.flatFigureSvg(soloLook, 190);

    document.getElementById("solo-name").textContent = soloName;
    document.getElementById("solo-recipe").textContent = `${soloLook.shape} · ${soloActivity} · ${soloLook.color}`;

    const jsonEl = document.getElementById("fac-json");
    if (jsonEl) {
      jsonEl.textContent = JSON.stringify(
        {
          v: 1,
          shape: soloLook.shape,
          color: soloLook.color,
          eyes: soloLook.eyes,
          eyewear: soloLook.eyewear,
          accessory: soloLook.accessory,
        },
        null,
        2
      );
    }

    const tint = F.tintOf(soloLook.color);
    const slide3 = document.getElementById("live-atelier-slide");
    const msg = document.getElementById("tp-user-msg");
    if (tint) {
      if (slide3) slide3.style.setProperty("--card-bg", tint.soft);
      if (msg) {
        msg.style.background = tint.tint;
        msg.style.color = tint.ink;
        msg.textContent = `${tint.tint} · ≥4.5:1 AA ✓`;
      }
    }

    const av = document.getElementById("tp-avatar");
    if (av) av.innerHTML = F.flatFigureSvg(soloLook, 34);

    const colorsHost = document.getElementById("solo-colors");
    if (colorsHost) {
      const palette = ["#e82c92", ...F.FIGURE_COLORS.filter((c) => c !== "#e82c92")];
      colorsHost.innerHTML = "";
      palette.forEach((col) => {
        const d = document.createElement("button");
        d.type = "button";
        d.className = "color-dot";
        d.style.background = col;
        d.setAttribute("aria-label", col);
        d.setAttribute("aria-pressed", String(soloLook.color.toLowerCase() === col.toLowerCase()));
        d.addEventListener("click", () => {
          soloLook = { ...soloLook, color: col };
          renderAtelier();
        });
        colorsHost.appendChild(d);
      });
    }

  }

  function cycleOption(cat) {
    const F = window.OpenLenFigure;
    if (!F) return;
    const list = F.offered(cat);
    soloLook = { ...soloLook, [cat]: list[(list.indexOf(soloLook[cat]) + 1) % list.length] };
    renderAtelier();
  }

  function initAtelier() {
    const F = window.OpenLenFigure;
    const canvas = document.getElementById("solo-figure-canvas");
    const fb = document.getElementById("solo-figure-fallback");

    if (F && canvas) {
      const showFlat = () => {
        canvas.hidden = true;
        if (fb) {
          fb.hidden = false;
          fb.innerHTML = F.flatFigureSvg(soloLook, 190);
        }
      };
      soloFigure = F.createFigure(canvas, soloLook, { activity: soloActivity, onLost: showFlat });
      if (!soloFigure) showFlat();

      const spot = document.getElementById("assistant-spotlight");
      spot?.addEventListener("pointermove", (e) => {
        if (!soloFigure) return;
        const r = canvas.getBoundingClientRect();
        soloFigure.lookAt(
          Math.max(0, Math.min(1, (e.clientX - r.left) / (r.width || 1))),
          Math.max(0, Math.min(1, (e.clientY - r.top) / (r.height || 1)))
        );
      });
      spot?.addEventListener("pointerleave", () => soloFigure?.clearLookAt());
      canvas.addEventListener("click", () => {
        soloActivity = ACTIVITIES[(ACTIVITIES.indexOf(soloActivity) + 1) % ACTIVITIES.length];
        renderAtelier();
      });
    }

    document.getElementById("btn-surprise")?.addEventListener("click", () => {
      if (!F) return;
      surpriseSeed = (surpriseSeed * 1664525 + 1013904223) >>> 0;
      soloLook = F.curatedLook(surpriseSeed);
      const names = ["Cora", "Lucía", "Mateo", "Oliva", "Sol", "Nora", "Bruno", "Iris", "Alba", "Vera"];
      soloName = names[surpriseSeed % names.length];
      renderAtelier();
    });

    document.getElementById("btn-next-shape")?.addEventListener("click", () => cycleOption("shape"));
    document.getElementById("btn-next-eyewear")?.addEventListener("click", () => cycleOption("eyewear"));
    document.getElementById("btn-next-acc")?.addEventListener("click", () => cycleOption("accessory"));
    document.getElementById("btn-next-act")?.addEventListener("click", () => {
      soloActivity = ACTIVITIES[(ACTIVITIES.indexOf(soloActivity) + 1) % ACTIVITIES.length];
      renderAtelier();
    });

    renderAtelier();
  }

  /* ── Motion & Language Controls ──────────────────────────────────────── */
  function updateMotionUI() {
    const btn = document.getElementById("toggle-motion-btn");
    const icon = document.getElementById("toggle-motion-icon");
    const label = document.getElementById("toggle-motion-label");
    if (btn) btn.setAttribute("aria-pressed", String(motionPaused));
    if (icon) icon.textContent = motionPaused ? "▶" : "❚❚";
    if (label) label.textContent = motionPaused ? COPY[lang].bar.resume : COPY[lang].bar.pause;
  }

  function initBarControls() {
    document.getElementById("toggle-motion-btn")?.addEventListener("click", () => {
      motionPaused = !motionPaused;
      soloFigure?.setReducedMotion(motionPaused);
      parade?.setPaused(motionPaused);
      updateMotionUI();
    });

    const copyBtn = document.getElementById("copy-link-btn");
    copyBtn?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(window.location.href);
        copyBtn.textContent = COPY[lang].bar.copied;
        setTimeout(() => { copyBtn.textContent = COPY[lang].bar.share; }, 1800);
      } catch {}
    });
  }

  function setLanguage(next) {
    if (!COPY[next]) return;
    lang = next;
    const dict = COPY[lang];
    document.documentElement.lang = lang;
    document.title = dict.docTitle;

    document.querySelectorAll("[data-lang]").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.lang === lang));
    });
    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const val = getPath(dict, el.dataset.i18n);
      if (typeof val === "string") el.textContent = val;
    });
    document.querySelectorAll("[data-i18n-aria]").forEach((el) => {
      const val = getPath(dict, el.dataset.i18nAria);
      if (typeof val === "string") el.setAttribute("aria-label", val);
    });
    document.querySelectorAll("[data-len-link]").forEach((el) => {
      el.setAttribute("href", `https://len.openlen.com/${lang}/`);
    });

    updateMotionUI();
    renderSlide2Diff();
    renderAtelier();
  }

  function initLanguage() {
    document.querySelectorAll("[data-lang]").forEach((b) => {
      b.addEventListener("click", () => {
        setLanguage(b.dataset.lang);
        try { localStorage.setItem("lang", lang); } catch {}
        // A click wins over the link's ?lang=, also on reload and in what Share copies.
        const url = new URL(location.href);
        if (url.searchParams.has("lang")) {
          url.searchParams.set("lang", lang);
          history.replaceState(null, "", url);
        }
      });
    });
    setLanguage(firstLanguage());
  }

  // The link's ?lang=, then what this visitor chose before, then their browser (as len.openlen.com does).
  function firstLanguage() {
    const asked = new URLSearchParams(location.search).get("lang");
    if (asked === "es" || asked === "en") return asked;
    let saved = null;
    try { saved = localStorage.getItem("lang"); } catch {}
    if (saved === "es" || saved === "en") return saved;
    return /^es\b/i.test(navigator.language || "") ? "es" : "en";
  }

  /* ── Top bar: glass once the page scrolls ───────────────────────────── */
  function initTopbar() {
    const bar = document.getElementById("top");
    if (!bar) return;
    const sync = () => bar.classList.toggle("is-scrolled", window.scrollY > 8);
    window.addEventListener("scroll", sync, { passive: true });
    sync();
  }

  /* ── Boot ────────────────────────────────────────────────────────────── */
  initHero();
  bakeCarouselStickers();
  initCarousel();
  initAtelier();
  initBarControls();
  initLanguage();
  initTopbar();
})();
