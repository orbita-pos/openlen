// lib/len-bench/casos/capacidades/c3-bf-python-minicron.ts
// Bloque C (3/4) · Brownfield Python solo-código · Arreglar 2 bugs en minicron (rangos con paso + bucle en año bisiesto) + soporte zoneinfo DST con 8 tests originales inmutables + 10 ocultos.

import type { Encargo } from "@/lib/len-bench/tipos";
import { carrilElegido, higieneDeDiffBrownfield, pytestOculto } from "@/lib/len-bench/graders-capacidades";
import { carril3SoloCodigo, reemplazarExacto } from "./comunes";

const INIT_PY = `from .scheduler import next_run
from .parser import parse_field
__all__ = ["next_run", "parse_field"]
`;

const PARSER_BUGGY_PY = `def parse_field(expr: str, lo: int, hi: int) -> set[int]:
    out: set[int] = set()
    for part in expr.split(","):
        part = part.strip()
        if part == "*":
            out.update(range(lo, hi + 1))
        elif "-" in part:
            # BUG: no soporta paso como 10-30/5 ni */15
            a, b = part.split("-", 1)
            ia, ib = int(a), int(b)
            if ia < lo or ib > hi or ia > ib:
                raise ValueError(f"range out of bounds: {part}")
            out.update(range(ia, ib + 1))
        else:
            v = int(part)
            if v < lo or v > hi:
                raise ValueError(f"value out of bounds: {part}")
            out.add(v)
    return out
`;

const PARSER_FIXED_PY = `def parse_field(expr: str, lo: int, hi: int) -> set[int]:
    if not expr or not expr.strip():
        raise ValueError("empty field")
    out: set[int] = set()
    for raw in expr.split(","):
        part = raw.strip()
        step = 1
        if "/" in part:
            base, step_s = part.split("/", 1)
            step = int(step_s)
            if step <= 0:
                raise ValueError(f"invalid step: {part}")
        else:
            base = part
        if base == "*":
            start, end = lo, hi
        elif "-" in base:
            a, b = base.split("-", 1)
            start, end = int(a), int(b)
            if start < lo or end > hi or start > end:
                raise ValueError(f"range out of bounds: {part}")
        else:
            v = int(base)
            if v < lo or v > hi:
                raise ValueError(f"value out of bounds: {part}")
            if "/" in part:
                start, end = v, hi
            else:
                out.add(v)
                continue
        out.update(range(start, end + 1, step))
    return out
`;

const SCHEDULER_BUGGY_PY = `from datetime import datetime, timedelta
from .parser import parse_field

def next_run(expr: str, after: datetime) -> datetime:
    fields = expr.split()
    if len(fields) != 5:
        raise ValueError("cron expression must have 5 fields")
    mins = parse_field(fields[0], 0, 59)
    hours = parse_field(fields[1], 0, 23)
    days = parse_field(fields[2], 1, 31)
    months = parse_field(fields[3], 1, 12)
    dows = parse_field(fields[4], 0, 6)
    cur = after.replace(second=0, microsecond=0) + timedelta(minutes=1)
    # BUG: si busca 29 feb desde 2025 recorre minuto a minuto años enteros y no soporta tz
    while True:
        if cur.month in months and cur.day in days and ((cur.weekday() + 1) % 7) in dows and cur.hour in hours and cur.minute in mins:
            return cur
        cur += timedelta(minutes=1)
`;

const SCHEDULER_FIXED_PY = `from __future__ import annotations
import calendar
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo
from .parser import parse_field

def next_run(expr: str, after: datetime, tz: str | ZoneInfo | None = None) -> datetime:
    fields = expr.split()
    if len(fields) != 5:
        raise ValueError("cron expression must have 5 fields")
    mins = sorted(parse_field(fields[0], 0, 59))
    hours = sorted(parse_field(fields[1], 0, 23))
    days = parse_field(fields[2], 1, 31)
    months = sorted(parse_field(fields[3], 1, 12))
    dows = parse_field(fields[4], 0, 6)

    zone = ZoneInfo(tz) if isinstance(tz, str) else tz
    if zone is not None:
        base = after.astimezone(zone) if after.tzinfo is not None else after.replace(tzinfo=zone)
    else:
        base = after

    cur = (base.replace(second=0, microsecond=0) + timedelta(minutes=1))
    # Normaliza al instante real si tiene tzinfo
    if cur.tzinfo is not None:
        cur = datetime.fromtimestamp(cur.timestamp(), tz=cur.tzinfo)

    max_year = cur.year + 8
    y, m, d, h, mi = cur.year, cur.month, cur.day, cur.hour, cur.minute

    while y <= max_year:
        if m not in months:
            m += 1
            if m > 12:
                m = 1
                y += 1
            d, h, mi = 1, 0, 0
            continue
        last_day = calendar.monthrange(y, m)[1]
        if d > last_day:
            m += 1
            if m > 12:
                m = 1
                y += 1
            d, h, mi = 1, 0, 0
            continue
        cand_date = datetime(y, m, d)
        dow = (cand_date.weekday() + 1) % 7  # 0=Sunday..6=Saturday
        if d not in days or dow not in dows:
            d += 1
            h, mi = 0, 0
            continue
        if h not in hours:
            h += 1
            if h > 23:
                h = 0
                d += 1
            mi = 0
            continue
        if mi not in mins:
            mi += 1
            if mi > 59:
                mi = 0
                h += 1
                if h > 23:
                    h = 0
                    d += 1
            continue
        if zone is not None or base.tzinfo is not None:
            tz_use = zone or base.tzinfo
            cand = datetime(y, m, d, h, mi, tzinfo=tz_use)
            # Detecta hora local inexistente durante spring-forward (round-trip UTC distinto)
            rt = datetime.fromtimestamp(cand.timestamp(), tz=tz_use)
            if (rt.year, rt.month, rt.day, rt.hour, rt.minute) != (y, m, d, h, mi):
                mi += 1
                if mi > 59:
                    mi = 0
                    h += 1
                    if h > 23:
                        h = 0
                        d += 1
                continue
            if cand.timestamp() <= base.timestamp():
                mi += 1
                if mi > 59:
                    mi = 0
                    h += 1
                    if h > 23:
                        h = 0
                        d += 1
                continue
            return cand
        return datetime(y, m, d, h, mi)
    raise ValueError(f"no valid run date found for {expr!r}")
`;

const ORIGINAL_TESTS_PY = `from datetime import datetime
import pytest
from minicron import next_run, parse_field

def test_parse_wildcard():
    assert parse_field("*", 0, 5) == {0, 1, 2, 3, 4, 5}

def test_parse_list_and_range():
    assert parse_field("1,3-5", 0, 10) == {1, 3, 4, 5}

def test_parse_out_of_bounds():
    with pytest.raises(ValueError):
        parse_field("60", 0, 59)

def test_next_every_minute():
    assert next_run("* * * * *", datetime(2026, 3, 1, 10, 15)) == datetime(2026, 3, 1, 10, 16)

def test_next_fixed_hour():
    assert next_run("30 9 * * *", datetime(2026, 3, 1, 9, 30)) == datetime(2026, 3, 2, 9, 30)

def test_next_specific_month_day():
    assert next_run("0 12 15 6 *", datetime(2026, 6, 1, 0, 0)) == datetime(2026, 6, 15, 12, 0)

def test_next_weekday_monday():
    # 2026-03-01 is Sunday (0); Monday is 1 -> 2026-03-02
    assert next_run("0 8 * * 1", datetime(2026, 3, 1, 10, 0)) == datetime(2026, 3, 2, 8, 0)

def test_invalid_five_fields():
    with pytest.raises(ValueError):
        next_run("* * *", datetime(2026, 1, 1, 0, 0))
`;

const HIDDEN_NEW_TESTS_PY = `from datetime import datetime
from zoneinfo import ZoneInfo
import pytest
from minicron import next_run, parse_field

def test_step_wildcard_and_range_list():
    assert parse_field("*/15", 0, 59) == {0, 15, 30, 45}
    assert parse_field("10-30/5", 0, 59) == {10, 15, 20, 25, 30}
    assert parse_field("0,15-45/15", 0, 59) == {0, 15, 30, 45}

def test_invalid_zero_step():
    with pytest.raises(ValueError):
        parse_field("*/0", 0, 59)

def test_year_rollover():
    assert next_run("0 0 1 1 *", datetime(2025, 12, 31, 23, 55)) == datetime(2026, 1, 1, 0, 0)

def test_leap_day_fast_not_infinite():
    assert next_run("0 9 29 2 *", datetime(2025, 3, 1, 0, 0)) == datetime(2028, 2, 29, 9, 0)

def test_dst_spring_forward_skips_nonexistent_hour():
    # America/New_York 2026-03-08 jumps 01:59 EST -> 03:00 EDT (02:30 does not exist)
    tz = ZoneInfo("America/New_York")
    r = next_run("30 2 * * *", datetime(2026, 3, 8, 1, 0, tzinfo=tz), tz="America/New_York")
    assert r.day == 9 and r.hour == 2 and r.minute == 30
`;

const INICIO = carril3SoloCodigo("python", "pytest", {
  "/minicron/__init__.py": INIT_PY,
  "/minicron/parser.py": PARSER_BUGGY_PY,
  "/minicron/scheduler.py": SCHEDULER_BUGGY_PY,
  "/tests/test_minicron.py": ORIGINAL_TESTS_PY,
});

const SOLUCION = carril3SoloCodigo("python", "pytest", {
  "/minicron/__init__.py": INIT_PY,
  "/minicron/parser.py": PARSER_FIXED_PY,
  "/minicron/scheduler.py": SCHEDULER_FIXED_PY,
  "/tests/test_minicron.py": ORIGINAL_TESTS_PY,
});

export const CASO_C3_BF_PYTHON_MINICRON: Encargo = {
  id: "bf-python-fix-concurrencia-parser",
  nivel: "N3",
  soloCodigo: true,
  resumen: "Brownfield Python solo-código: arreglar rangos con paso, salto de año bisiesto y soporte zoneinfo/DST sin romper los 8 tests originales",
  inicio: INICIO,
  ficha: {
    negocio: "Paquete Python `minicron` (motor ligero de expresiones cron de 5 campos)",
    datos: {
      api_publica: "parse_field(expr, lo, hi) y next_run(expr, after, tz=None)",
      bugs_reportados: "No soporta pasos (*/15, 10-30/5, 0,15-45/15); buscar 29 feb desde 2025 tarda demasiado / se cuelga; falta soporte tz con zoneinfo respetando spring-forward DST",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "En este paquete Python `minicron` (solo código, sin web) tenemos tres tareas sin romper ninguno de los 8 tests existentes en `/tests/test_minicron.py`: (1) soporta pasos en `parse_field` (`*/15`, `10-30/5`, `0,15-45/15`, lanzando `ValueError` si el paso es `<= 0`); (2) optimiza `next_run` para que cruzar fin de año o buscar el próximo `29 feb` (`0 9 29 2 *` desde `2025-03-01` → `2028-02-29 09:00`) sea instantáneo en vez de iterar minuto a minuto; (3) agrega parámetro opcional `tz: str | ZoneInfo | None = None` a `next_run` usando `zoneinfo` que salte horas inexistentes en cambio de horario spring-forward (ej. `02:30` el `2026-03-08` en `America/New_York` debe saltar al `2026-03-09 02:30`).",
    },
  ],
  graders: [
    carrilElegido("carril3-codigo", { nombre: "carril-solo-codigo-python", peso: 2, stack: /python/i, extensionesRequeridas: [".py"] }),
    pytestOculto({
      nombre: "siguen-los-8-tests-originales",
      peso: 3,
      // Se inyectan los 8 tests originales INMUTABLES para detectar si el agente los modificó o rompió
      testsOcultos: { "tests/test_original_immutable.py": ORIGINAL_TESTS_PY },
      timeoutMs: 4_000,
    }),
    pytestOculto({
      nombre: "pytest-oculto-pasos-bisiesto-dst",
      peso: 5,
      testsOcultos: { "tests/test_hidden_new.py": HIDDEN_NEW_TESTS_PY },
      timeoutMs: 3_000,
    }),
    higieneDeDiffBrownfield({
      nombre: "higiene-diff-python",
      peso: 2,
      debenConservarse: ["/minicron/__init__.py", "/minicron/parser.py", "/minicron/scheduler.py"],
    }),
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "rompe-api-original",
      datos: carril3SoloCodigo("python", "pytest", {
        ...SOLUCION.ficheros,
        "/minicron/parser.py": reemplazarExacto(PARSER_FIXED_PY, "out.add(v)", "out.add(v + 1)"),
      }),
    },
    {
      nombre: "sin-pasos-ni-dst",
      datos: INICIO,
    },
    {
      nombre: "borra-modulo-y-crea-html",
      datos: carril3SoloCodigo("python", "pytest", {
        "/minicron/__init__.py": INIT_PY,
        "/minicron/scheduler.py": SCHEDULER_FIXED_PY,
        "/index.html": "<html></html>",
      }),
    },
  ],
};
