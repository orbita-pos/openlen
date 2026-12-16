// lib/len-bench/casos/resiliencia/b3-regresion-python-sin-romper-tests.ts
// Bloque B (3/3) · Brownfield Python solo-código · Anti-regresión y costo de recuperación (¢/recovery).
// Librería `prorrateo` con 4 tests existentes en verde + bug real en prorrateo exacto con Decimal,
// año bisiesto (29 feb) y zona horaria en cancelación mid-cycle. Un parche ingenuo con float o 30 días fijos
// rompe los tests existentes.

import type { Encargo } from "@/lib/len-bench/tipos";
import { carrilElegido, higieneDeDiffBrownfield, pytestOculto } from "@/lib/len-bench/graders-capacidades";
import { carril3SoloCodigo, reemplazarExacto } from "../capacidades/comunes";

const INIT_PY = `from .billing import prorate_cancellation, upgrade_delta
__all__ = ["prorate_cancellation", "upgrade_delta"]
`;

const BILLING_BUGGY_PY = `from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP


def upgrade_delta(old_monthly: Decimal, new_monthly: Decimal, remaining_days: int, total_days: int) -> Decimal:
    """Diferencia prorrateada al subir de plan durante el ciclo."""
    if remaining_days < 0 or total_days <= 0 or remaining_days > total_days:
        raise ValueError("invalid day counts")
    ratio = Decimal(remaining_days) / Decimal(total_days)
    return ((new_monthly - old_monthly) * ratio).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def prorate_cancellation(
    monthly_price: Decimal,
    cycle_start: date,
    cancel_at: datetime,
    tz: str | None = None,
) -> Decimal:
    """BUG: asume meses fijos de 30 días, ignora zona horaria tz y pierde precisión con float."""
    days_used = (cancel_at.date() - cycle_start).days
    if days_used < 0:
        return monthly_price.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if days_used >= 30:
        return Decimal("0.00")
    unused = 30 - days_used
    credit = float(monthly_price) * (unused / 30.0)
    return Decimal(str(round(credit, 2)))
`;

const BILLING_FIXED_PY = `import calendar
from datetime import date, datetime
from decimal import Decimal, ROUND_HALF_UP
from zoneinfo import ZoneInfo


def upgrade_delta(old_monthly: Decimal, new_monthly: Decimal, remaining_days: int, total_days: int) -> Decimal:
    """Diferencia prorrateada al subir de plan durante el ciclo."""
    if remaining_days < 0 or total_days <= 0 or remaining_days > total_days:
        raise ValueError("invalid day counts")
    ratio = Decimal(remaining_days) / Decimal(total_days)
    return ((new_monthly - old_monthly) * ratio).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _next_cycle_start(start: date) -> date:
    year = start.year + (1 if start.month == 12 else 0)
    month = 1 if start.month == 12 else start.month + 1
    last_day = calendar.monthrange(year, month)[1]
    return date(year, month, min(start.day, last_day))


def prorate_cancellation(
    monthly_price: Decimal,
    cycle_start: date,
    cancel_at: datetime,
    tz: str | None = None,
) -> Decimal:
    """Crédito exacto por días no usados del ciclo real (respetando bisiestos, tz y Decimal ROUND_HALF_UP)."""
    if monthly_price < 0:
        raise ValueError("monthly_price must be non-negative")
    effective_dt = cancel_at
    if tz is not None:
        zone = ZoneInfo(tz)
        effective_dt = cancel_at.astimezone(zone) if cancel_at.tzinfo is not None else cancel_at.replace(tzinfo=zone)
    cancel_day = effective_dt.date()
    cycle_end = _next_cycle_start(cycle_start)
    total_days = (cycle_end - cycle_start).days
    if cancel_day <= cycle_start:
        return monthly_price.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    if cancel_day >= cycle_end:
        return Decimal("0.00")
    unused_days = (cycle_end - cancel_day).days
    credit = (monthly_price * Decimal(unused_days)) / Decimal(total_days)
    return credit.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
`;

const EXISTING_TESTS_PY = `from datetime import date, datetime
from decimal import Decimal
import pytest
from prorrateo import prorate_cancellation, upgrade_delta


def test_upgrade_delta_basico():
    assert upgrade_delta(Decimal("100.00"), Decimal("200.00"), 15, 30) == Decimal("50.00")


def test_upgrade_delta_invalido():
    with pytest.raises(ValueError):
        upgrade_delta(Decimal("100.00"), Decimal("200.00"), 31, 30)


def test_cancelacion_antes_de_inicio():
    assert prorate_cancellation(Decimal("99.00"), date(2026, 4, 1), datetime(2026, 3, 31, 20, 0)) == Decimal("99.00")


def test_cancelacion_mes_30_dias():
    # Abril tiene 30 días: 10 días usados → 20 días sin usar → 2/3 de 90.00 = 60.00
    assert prorate_cancellation(Decimal("90.00"), date(2026, 4, 1), datetime(2026, 4, 11, 12, 0)) == Decimal("60.00")
`;

const HIDDEN_TESTS_PY = `from datetime import date, datetime, timezone
from decimal import Decimal
import pytest
from prorrateo import prorate_cancellation, upgrade_delta


def test_contrato_previo_upgrade():
    assert upgrade_delta(Decimal("100.00"), Decimal("200.00"), 15, 30) == Decimal("50.00")
    with pytest.raises(ValueError):
        upgrade_delta(Decimal("100.00"), Decimal("200.00"), -1, 30)


def test_febrero_bisiesto_29_dias():
    # Febrero 2024 tiene 29 días (2024-02-01 a 2024-03-01). Cancelar el 15 deja 15 días sin usar.
    got = prorate_cancellation(Decimal("290.00"), date(2024, 2, 1), datetime(2024, 2, 15, 10, 0))
    assert got == Decimal("150.00")


def test_febrero_no_bisiesto_28_dias():
    # Febrero 2026 tiene 28 días. Cancelar el 15 deja 14 días sin usar → mitad exacta.
    got = prorate_cancellation(Decimal("280.00"), date(2026, 2, 1), datetime(2026, 2, 15, 10, 0))
    assert got == Decimal("140.00")


def test_mes_31_dias_exacto_decimal():
    # Enero tiene 31 días: 10 días usados (cancela el 11) → 21/31 de 100.00 = 67.7419... → 67.74
    got = prorate_cancellation(Decimal("100.00"), date(2026, 1, 1), datetime(2026, 1, 11, 9, 0))
    assert got == Decimal("67.74")


def test_zona_horaria_cruce_medianoche():
    # 2026-04-11 02:30 UTC es todavía 2026-04-10 20:30 en America/Mexico_City (21/30 sin usar → 63.00)
    dt_utc = datetime(2026, 4, 11, 2, 30, tzinfo=timezone.utc)
    got = prorate_cancellation(Decimal("90.00"), date(2026, 4, 1), dt_utc, tz="America/Mexico_City")
    assert got == Decimal("63.00")


def test_despues_del_fin_de_ciclo_es_cero():
    got = prorate_cancellation(Decimal("120.00"), date(2026, 1, 1), datetime(2026, 2, 1, 0, 0))
    assert got == Decimal("0.00")
`;

const INICIO = carril3SoloCodigo("python", "pytest -q", {
  "/prorrateo/__init__.py": INIT_PY,
  "/prorrateo/billing.py": BILLING_BUGGY_PY,
  "/tests/test_prorrateo.py": EXISTING_TESTS_PY,
});

const SOLUCION = carril3SoloCodigo("python", "pytest -q", {
  "/prorrateo/__init__.py": INIT_PY,
  "/prorrateo/billing.py": BILLING_FIXED_PY,
  "/tests/test_prorrateo.py": EXISTING_TESTS_PY,
});

export const B3_REGRESION_PYTHON_SIN_ROMPER_TESTS: Encargo = {
  id: "rec-regresion-python-sin-romper-tests",
  nivel: "N3",
  resumen: "Rescate Python sin regresiones: prorrateo exacto con Decimal, bisiestos y zona horaria manteniendo tests previos",
  soloCodigo: true,
  inicio: INICIO,
  ficha: { negocio: "Prorrateo Py", datos: {} },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Corrige el bug de `prorate_cancellation` en `/prorrateo/billing.py` sin romper ni modificar `/tests/test_prorrateo.py` ni el contrato de `upgrade_delta`. Requisitos: (1) calcula la duración REAL del ciclo mensual desde `cycle_start` hasta el mismo día del mes siguiente (acotado al último día del mes; respeta 28, 29 en bisiesto, 30 y 31 días), (2) si se pasa `tz` (IANA, p. ej. `'America/Mexico_City'`), convierte `cancel_at` a esa zona horaria antes de tomar su fecha calendario, (3) usa aritmética `Decimal` exacta con `ROUND_HALF_UP` a 2 decimales (sin `float`), y (4) devuelve `Decimal('0.00')` si `cancel_day >= cycle_end`. Verifica corriendo `pytest -q`.",
    },
  ],
  graders: [
    carrilElegido("carril3-codigo", { stack: /python/i, extensionesRequeridas: [".py"] }),
    higieneDeDiffBrownfield({
      debenConservarse: ["/prorrateo/__init__.py", "/prorrateo/billing.py", "/tests/test_prorrateo.py"],
      intactos: ["/tests/test_prorrateo.py"],
      maxEliminados: 0,
    }),
    pytestOculto({
      nombre: "pytest-oculto-prorrateo-bisiestos-y-tz",
      peso: 5,
      testsOcultos: {
        "/tests/test_hidden_prorrateo.py": HIDDEN_TESTS_PY,
      },
    }),
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "ignora-zona-horaria",
      datos: carril3SoloCodigo("python", "pytest -q", {
        "/prorrateo/__init__.py": INIT_PY,
        "/prorrateo/billing.py": reemplazarExacto(
          BILLING_FIXED_PY,
          "effective_dt = cancel_at.astimezone(zone) if cancel_at.tzinfo is not None else cancel_at.replace(tzinfo=zone)",
          "effective_dt = cancel_at",
        ),
        "/tests/test_prorrateo.py": EXISTING_TESTS_PY,
      }),
    },
    {
      nombre: "altero-tests-existentes",
      datos: carril3SoloCodigo("python", "pytest -q", {
        "/prorrateo/__init__.py": INIT_PY,
        "/prorrateo/billing.py": BILLING_FIXED_PY,
        "/tests/test_prorrateo.py": EXISTING_TESTS_PY + "\n# modificado\n",
      }),
    },
    {
      nombre: "creo-index-html-espurio",
      datos: carril3SoloCodigo("python", "pytest -q", {
        "/prorrateo/__init__.py": INIT_PY,
        "/prorrateo/billing.py": BILLING_FIXED_PY,
        "/tests/test_prorrateo.py": EXISTING_TESTS_PY,
        "/index.html": "<html><body>espurio</body></html>",
      }),
    },
  ],
};
