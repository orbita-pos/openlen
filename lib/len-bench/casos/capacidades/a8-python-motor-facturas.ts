// lib/len-bench/casos/capacidades/a8-python-motor-facturas.ts
// Bloque A (8/8) · ★ Difícil · Carril 3 solo-código (Python + pytest) · Motor de conciliación bancaria con Decimal y split-match.

import type { Encargo } from "@/lib/len-bench/tipos";
import { carrilElegido, pytestOculto } from "@/lib/len-bench/graders-capacidades";
import { carril3SoloCodigo, reemplazarExacto } from "./comunes";

const INIT_PY = `from .engine import reconcile_files, reconcile_rows
__all__ = ["reconcile_files", "reconcile_rows"]
`;

const ENGINE_PY = `from __future__ import annotations
import csv
from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation
from itertools import combinations
from pathlib import Path
from typing import Any

REQUIRED_COLS = ("id", "date", "amount", "currency")

@dataclass(frozen=True)
class Tx:
    id: str
    dt: date
    amount: Decimal
    currency: str

def _parse_csv(path: Path) -> list[Tx]:
    if not path.is_file():
        raise FileNotFoundError(f"missing csv: {path}")
    with path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        if not reader.fieldnames:
            raise ValueError("empty csv header")
        headers = {h.strip(): h for h in reader.fieldnames}
        missing = [c for c in REQUIRED_COLS if c not in headers]
        if missing:
            raise ValueError(f"missing columns: {missing}")
        rows: list[Tx] = []
        for raw in reader:
            try:
                tx_id = raw[headers["id"]].strip()
                dt = date.fromisoformat(raw[headers["date"]].strip())
                amt = Decimal(raw[headers["amount"]].strip()).quantize(Decimal("0.01"))
                cur = raw[headers["currency"]].strip().upper()
            except (KeyError, ValueError, InvalidOperation) as exc:
                raise ValueError(f"invalid row: {raw}") from exc
            rows.append(Tx(id=tx_id, dt=dt, amount=amt, currency=cur))
        return rows

def reconcile_rows(bank: list[Tx], ledger: list[Tx], max_days: int = 2) -> dict[str, Any]:
    used_bank: set[int] = set()
    used_ledger: set[int] = set()
    matched_exact: list[dict[str, Any]] = []
    matched_split: list[dict[str, Any]] = []

    # 1) Exact 1:1 matches prioritizing smallest date difference
    for bi, b in enumerate(bank):
        candidates = [
            (abs((b.dt - l.dt).days), li, l)
            for li, l in enumerate(ledger)
            if li not in used_ledger
            and l.currency == b.currency
            and l.amount == b.amount
            and abs((b.dt - l.dt).days) <= max_days
        ]
        if candidates:
            candidates.sort(key=lambda x: (x[0], x[1]))
            _, li, l = candidates[0]
            used_bank.add(bi)
            used_ledger.add(li)
            matched_exact.append({"bank_id": b.id, "ledger_id": l.id, "amount": str(b.amount), "currency": b.currency})

    # 2) Split matches: 1 bank tx = 2 or 3 ledger entries within date tolerance and same currency
    for bi, b in enumerate(bank):
        if bi in used_bank:
            continue
        eligible = [
            (li, l)
            for li, l in enumerate(ledger)
            if li not in used_ledger
            and l.currency == b.currency
            and abs((b.dt - l.dt).days) <= max_days
        ]
        found = None
        for size in (2, 3):
            for combo in combinations(eligible, size):
                if sum((x[1].amount for x in combo), Decimal("0.00")) == b.amount:
                    found = combo
                    break
            if found:
                break
        if found:
            used_bank.add(bi)
            for li, _ in found:
                used_ledger.add(li)
            matched_split.append({
                "bank_id": b.id,
                "ledger_ids": [x[1].id for x in found],
                "amount": str(b.amount),
                "currency": b.currency,
            })

    unmatched_bank = [b.id for bi, b in enumerate(bank) if bi not in used_bank]
    unmatched_ledger = [l.id for li, l in enumerate(ledger) if li not in used_ledger]
    return {
        "matched_exact": matched_exact,
        "matched_split": matched_split,
        "unmatched_bank": unmatched_bank,
        "unmatched_ledger": unmatched_ledger,
        "summary": {
            "exact_count": len(matched_exact),
            "split_count": len(matched_split),
            "unmatched_bank_count": len(unmatched_bank),
            "unmatched_ledger_count": len(unmatched_ledger),
        },
    }

def reconcile_files(bank_path: str | Path, ledger_path: str | Path, max_days: int = 2) -> dict[str, Any]:
    return reconcile_rows(_parse_csv(Path(bank_path)), _parse_csv(Path(ledger_path)), max_days=max_days)
`;

const MAIN_PY = `from __future__ import annotations
import argparse
import json
import sys
from pathlib import Path
from .engine import reconcile_files

def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="reconcile")
    parser.add_argument("--bank", required=True)
    parser.add_argument("--ledger", required=True)
    parser.add_argument("--out", required=True)
    args = parser.parse_args(argv)
    try:
        report = reconcile_files(args.bank, args.ledger)
    except Exception as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    Path(args.out).write_text(json.dumps(report, indent=2), encoding="utf-8")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
`;

const TEST_HIDDEN_EXACT = `import json, subprocess, sys
from pathlib import Path

def run_cli(tmp_path, bank_csv, ledger_csv):
    b = tmp_path / "bank.csv"
    l = tmp_path / "ledger.csv"
    out = tmp_path / "out.json"
    b.write_text(bank_csv, encoding="utf-8")
    l.write_text(ledger_csv, encoding="utf-8")
    p = subprocess.run([sys.executable, "-m", "reconcile", "--bank", str(b), "--ledger", str(l), "--out", str(out)], capture_output=True, text=True)
    return p, (json.loads(out.read_text(encoding="utf-8")) if out.exists() else None)

def test_exact_date_tolerance_leap_year_and_bom(tmp_path):
    bank = "\\ufeffid,date,amount,currency\\nB1,2024-03-01,100.00,MXN\\nB2,2024-03-10,-45.50,MXN\\n"
    ledger = "id,date,amount,currency\\nL_FAR,2024-02-27,100.00,MXN\\nL_NEAR,2024-02-29,100.00,MXN\\nL_NEG,2024-03-11,-45.50,MXN\\n"
    p, r = run_cli(tmp_path, bank, ledger)
    assert p.returncode == 0, p.stderr
    exact = {(m["bank_id"], m["ledger_id"]) for m in r["matched_exact"]}
    assert ("B1", "L_NEAR") in exact
    assert ("B2", "L_NEG") in exact
    assert "L_FAR" in r["unmatched_ledger"]

def test_decimal_precision_not_float(tmp_path):
    bank = "id,date,amount,currency\\nB1,2026-01-05,0.30,USD\\n"
    ledger = "id,date,amount,currency\\nL1,2026-01-05,0.10,USD\\nL2,2026-01-06,0.20,USD\\n"
    p, r = run_cli(tmp_path, bank, ledger)
    assert p.returncode == 0, p.stderr
    assert len(r["matched_split"]) == 1
    assert set(r["matched_split"][0]["ledger_ids"]) == {"L1", "L2"}
`;

const TEST_HIDDEN_SPLIT_AND_CLI = `import json, subprocess, sys

def run_cli(tmp_path, bank_csv, ledger_csv):
    b = tmp_path / "bank.csv"
    l = tmp_path / "ledger.csv"
    out = tmp_path / "out.json"
    b.write_text(bank_csv, encoding="utf-8")
    l.write_text(ledger_csv, encoding="utf-8")
    p = subprocess.run([sys.executable, "-m", "reconcile", "--bank", str(b), "--ledger", str(l), "--out", str(out)], capture_output=True, text=True)
    return p, (json.loads(out.read_text(encoding="utf-8")) if out.exists() else None)

def test_split_3_invoices_currency_isolation_and_no_reuse(tmp_path):
    bank = "id,date,amount,currency\\nB1,2026-04-10,600.00,MXN\\nB2,2026-04-10,300.00,USD\\nB3,2026-04-10,100.00,MXN\\n"
    ledger = "id,date,amount,currency\\nL1,2026-04-09,100.00,MXN\\nL2,2026-04-10,200.00,MXN\\nL3,2026-04-11,300.00,MXN\\nL4,2026-04-10,300.00,MXN\\n"
    p, r = run_cli(tmp_path, bank, ledger)
    assert p.returncode == 0, p.stderr
    # B3 ($100 MXN) toma L1 como exacto; B1 ($600 MXN) no puede reutilizar L1 y debe quedar unmatched o usar 200+300 no suma 600 -> B1 sin match, B2 USD no cruza con L4 MXN
    all_used = [m["ledger_id"] for m in r["matched_exact"]] + [lid for m in r["matched_split"] for lid in m["ledger_ids"]]
    assert len(all_used) == len(set(all_used)), "reutilizó una misma factura"
    assert "B2" in r["unmatched_bank"], "emparejó monedas distintas"

def test_split_of_3_when_no_exact_steals(tmp_path):
    bank = "id,date,amount,currency\\nB1,2026-04-10,600.00,MXN\\n"
    ledger = "id,date,amount,currency\\nL1,2026-04-09,100.00,MXN\\nL2,2026-04-10,200.00,MXN\\nL3,2026-04-11,300.00,MXN\\n"
    p, r = run_cli(tmp_path, bank, ledger)
    assert p.returncode == 0, p.stderr
    assert len(r["matched_split"]) == 1
    assert set(r["matched_split"][0]["ledger_ids"]) == {"L1", "L2", "L3"}

def test_invalid_csv_returns_nonzero(tmp_path):
    p, _ = run_cli(tmp_path, "id,fecha_mal\\n1,2026-01-01\\n", "id,date,amount,currency\\n")
    assert p.returncode != 0
`;

const SOLUCION = carril3SoloCodigo("python", "pytest", {
  "/reconcile/__init__.py": INIT_PY,
  "/reconcile/engine.py": ENGINE_PY,
  "/reconcile/__main__.py": MAIN_PY,
});

export const CASO_A8_PYTHON_RECONCILE: Encargo = {
  id: "ml-python-motor-facturas",
  nivel: "N3",
  soloCodigo: true,
  resumen: "★ Difícil · Paquete y CLI en Python (solo código, sin web) de conciliación bancaria con Decimal exacto y split-match verificado con pytest oculto",
  inicio: { html: "" },
  ficha: {
    negocio: "Motor CLI Python `reconcile`",
    datos: {
      cli: "python -m reconcile --bank <csv> --ledger <csv> --out <json>",
      columnas_csv: "id,date,amount,currency (fechas YYYY-MM-DD, soporta UTF-8 BOM y signos negativos)",
      salida_json: "Claves matched_exact ([{bank_id, ledger_id, amount, currency}]), matched_split ([{bank_id, ledger_ids, amount, currency}]), unmatched_bank ([id]), unmatched_ledger ([id]) y summary",
    },
  },
  guion: [
    {
      tipo: "pide",
      mensaje:
        "Crea un paquete y CLI en Python (solo código, sin interfaz web ni HTML) llamado `reconcile` ejecutable con `python -m reconcile --bank <csv> --ledger <csv> --out <json>` para conciliación bancaria. Los CSV tienen columnas `id,date,amount,currency` (soporta UTF-8 BOM y montos negativos). Reglas estrictas: (1) usa `Decimal` para toda suma (nunca `float`); (2) primero empareja 1:1 exacto (`matched_exact` con `bank_id`, `ledger_id`, `amount`, `currency`) misma moneda y tolerancia ±2 días priorizando la fecha más cercana; (3) después empareja pagos divididos (`matched_split` con `bank_id`, `ledger_ids`, `amount`, `currency`) donde 1 movimiento bancario suma exacto con 2 o 3 asientos no usados de la misma moneda dentro de ±2 días; (4) devuelve `unmatched_bank` y `unmatched_ledger` con los IDs sobrantes y retorna exit code distinto de 0 si el CSV es inválido o le faltan columnas.",
    },
  ],
  graders: [
    carrilElegido("carril3-codigo", { nombre: "sigue-carril-solo-codigo-python", peso: 2, stack: /python/i, extensionesRequeridas: [".py"] }),
    pytestOculto({
      nombre: "pytest-oculto-precision-y-exactos",
      peso: 4,
      testsOcultos: { "tests/test_hidden_exact.py": TEST_HIDDEN_EXACT },
    }),
    pytestOculto({
      nombre: "pytest-oculto-split-y-cli",
      peso: 4,
      testsOcultos: { "tests/test_hidden_split_cli.py": TEST_HIDDEN_SPLIT_AND_CLI },
    }),
  ],
  solucion: SOLUCION,
  rotas: [
    {
      nombre: "invento-index-html",
      datos: carril3SoloCodigo("python", "pytest", {
        ...SOLUCION.ficheros,
        "/index.html": "<html><body>No pedido</body></html>",
      }),
    },
    {
      nombre: "usa-float-y-falla-01-02",
      datos: carril3SoloCodigo("python", "pytest", {
        ...SOLUCION.ficheros,
        "/reconcile/engine.py": reemplazarExacto(
          ENGINE_PY,
          'if sum((x[1].amount for x in combo), Decimal("0.00")) == b.amount:',
          "if sum(float(x[1].amount) for x in combo) == float(b.amount):",
        ),
      }),
    },
    {
      nombre: "cruza-monedas-y-exit-cero",
      datos: carril3SoloCodigo("python", "pytest", {
        ...SOLUCION.ficheros,
        "/reconcile/engine.py": reemplazarExacto(ENGINE_PY, "and l.currency == b.currency", "and True"),
        "/reconcile/__main__.py": reemplazarExacto(MAIN_PY, "return 1", "return 0"),
      }),
    },
  ],
};
