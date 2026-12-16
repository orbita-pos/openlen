// lib/len-bench/casos/resiliencia/c2-inventario-atomico-retest.ts
// Bloque C (2/2) · Re-test congelado idéntico a `fs-reservas-inventario-atomico` (Lab v1: 0/3 · FALLÓ)
// para medir Antes (Lab v1) vs Después (Lab v2 tras el parche de producción 22210ddce) con el mismo contrato exacto.

import type { Encargo } from "@/lib/len-bench/tipos";
import { CASO_B5_RESERVAS_ATOMICAS } from "../capacidades/b5-fs-reservas-inventario-atomico";

export const C2_INVENTARIO_ATOMICO_RETEST: Encargo = {
  ...CASO_B5_RESERVAS_ATOMICAS,
  id: "seg-inventario-atomico-retest",
  resumen: "Re-test congelado de concurrencia atómica (Lab v1: 0/3 → medición post-parche con Promise.all y FOR UPDATE)",
};
