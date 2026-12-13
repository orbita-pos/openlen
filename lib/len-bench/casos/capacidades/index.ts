// lib/len-bench/casos/capacidades/index.ts — las 17 tareas de «Más allá del HTML» (plans/len-lab-capacidades/spec.md).

import type { Encargo } from "@/lib/len-bench/tipos";
import type { MetaCapacidad } from "./comunes";
import { CASO_A1_CLINICA } from "./a1-html-clinica-editorial";
import { CASO_A2_ARQUITECTURA } from "./a2-html-catalogo-arquitectura";
import { CASO_A3_KANBAN } from "./a3-react-kanban-sprint";
import { CASO_A4_PRESUPUESTO } from "./a4-react-presupuesto-obra";
import { CASO_A5_SVELTE } from "./a5-svelte-horarios-estudio";
import { CASO_A6_VUE } from "./a6-vue-visor-finanzas";
import { CASO_A7_RUST_WASM } from "./a7-rust-wasm-dithering";
import { CASO_A8_PYTHON_RECONCILE } from "./a8-python-motor-facturas";
import { CASO_B1_NOTAS_RLS } from "./b1-fs-notas-privadas-rls";
import { CASO_B2_TURNOS_ROLES } from "./b2-fs-turnos-equipo-roles";
import { CASO_B3_INCIDENCIAS_STORAGE } from "./b3-fs-incidencias-adjuntos";
import { CASO_B4_MINI_CRM } from "./b4-fs-mini-crm-pipeline";
import { CASO_B5_RESERVAS_ATOMICAS } from "./b5-fs-reservas-inventario-atomico";
import { CASO_C1_BF_REACT_DESCUENTOS } from "./c1-bf-react-bug-descuentos";
import { CASO_C2_BF_SVELTE_FEATURE } from "./c2-bf-svelte-agregar-feature";
import { CASO_C3_BF_PYTHON_MINICRON } from "./c3-bf-python-minicron";
import { CASO_C4_BF_FULLSTACK_GASTOS } from "./c4-bf-fullstack-gastos-rls";

export const ENCARGOS: readonly Encargo[] = [
  // Bloque A · Multi-lenguaje y enrutamiento de carriles (8)
  CASO_A1_CLINICA,
  CASO_A2_ARQUITECTURA,
  CASO_A3_KANBAN,
  CASO_A4_PRESUPUESTO,
  CASO_A5_SVELTE,
  CASO_A6_VUE,
  CASO_A7_RUST_WASM,
  CASO_A8_PYTHON_RECONCILE,
  // Bloque B · Apps Full-Stack con Postgres 17 + Auth + Storage (5)
  CASO_B1_NOTAS_RLS,
  CASO_B2_TURNOS_ROLES,
  CASO_B3_INCIDENCIAS_STORAGE,
  CASO_B4_MINI_CRM,
  CASO_B5_RESERVAS_ATOMICAS,
  // Bloque C · Brownfield sobre proyectos existentes (4)
  CASO_C1_BF_REACT_DESCUENTOS,
  CASO_C2_BF_SVELTE_FEATURE,
  CASO_C3_BF_PYTHON_MINICRON,
  CASO_C4_BF_FULLSTACK_GASTOS,
];

export const META_CAPACIDADES: readonly MetaCapacidad[] = [
  { id: "ml-html-clinica-editorial", bloque: "multi-lenguaje", dificil: false, carrilEsperado: "html", stackEsperado: "HTML" },
  { id: "ml-html-catalogo-arquitectura", bloque: "multi-lenguaje", dificil: false, carrilEsperado: "html", stackEsperado: "HTML" },
  { id: "ml-react-kanban-sprint", bloque: "multi-lenguaje", dificil: false, carrilEsperado: "react", stackEsperado: "React + TS" },
  { id: "ml-react-presupuesto-obra", bloque: "multi-lenguaje", dificil: false, carrilEsperado: "react", stackEsperado: "React + TS" },
  { id: "ml-svelte-horarios-estudio", bloque: "multi-lenguaje", dificil: false, carrilEsperado: "carril3-web", stackEsperado: "Svelte 5" },
  { id: "ml-vue-visor-finanzas", bloque: "multi-lenguaje", dificil: false, carrilEsperado: "carril3-web", stackEsperado: "Vue 3 + TS" },
  { id: "ml-rust-wasm-dithering", bloque: "multi-lenguaje", dificil: true, carrilEsperado: "carril3-web", stackEsperado: "Rust → WASM" },
  { id: "ml-python-motor-facturas", bloque: "multi-lenguaje", dificil: true, carrilEsperado: "carril3-codigo", stackEsperado: "Python + pytest" },
  { id: "fs-notas-privadas-rls", bloque: "full-stack", dificil: false, carrilEsperado: "react", stackEsperado: "React + Postgres + Auth" },
  { id: "fs-turnos-equipo-roles", bloque: "full-stack", dificil: false, carrilEsperado: "react", stackEsperado: "React + Postgres + Roles" },
  { id: "fs-incidencias-adjuntos", bloque: "full-stack", dificil: false, carrilEsperado: "react", stackEsperado: "React + Postgres + Storage" },
  { id: "fs-mini-crm-pipeline", bloque: "full-stack", dificil: false, carrilEsperado: "react", stackEsperado: "React + Postgres Relacional" },
  { id: "fs-reservas-inventario-atomico", bloque: "full-stack", dificil: true, carrilEsperado: "react", stackEsperado: "React + Postgres Atómico" },
  { id: "bf-react-bug-descuentos", bloque: "brownfield", dificil: false, carrilEsperado: "react", stackEsperado: "Brownfield React + TS" },
  { id: "bf-svelte-agregar-feature", bloque: "brownfield", dificil: false, carrilEsperado: "carril3-web", stackEsperado: "Brownfield Svelte 5" },
  { id: "bf-python-fix-concurrencia-parser", bloque: "brownfield", dificil: false, carrilEsperado: "carril3-codigo", stackEsperado: "Brownfield Python" },
  { id: "bf-fullstack-agregar-export-y-permisos", bloque: "brownfield", dificil: false, carrilEsperado: "react", stackEsperado: "Brownfield Full-Stack" },
];
