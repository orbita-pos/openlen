import { describe, expect, it } from "vitest";

import { claudeCodeCompaction, MINI_WINDOW_TOKENS, resolveCompaction } from "./policy";

describe("la política de compactación (la de DeepSeek)", () => {
  it("con la ventana de hoy (240k) y 32k de salida: umbral 141.696, cola 33.157", () => {
    expect(resolveCompaction({ windowTokens: 240_000, maxOutputTokens: 32_768 })).toEqual({ thresholdTokens: 141_696, retainTokens: 33_157 });
  });

  it("con la ventana real de Fireworks (1.048.576): umbral al 80 %", () => {
    expect(resolveCompaction({ windowTokens: 1_048_576, maxOutputTokens: 32_768 })).toEqual({ thresholdTokens: 838_860, retainTokens: 162_529 });
  });

  it("con 65.536 de salida (Dynamis) también vale", () => {
    expect(resolveCompaction({ windowTokens: 240_000, maxOutputTokens: 65_536 })).toEqual({ thresholdTokens: 108_928, retainTokens: 27_914 });
  });

  it("BRAZO DE CONTROL: una ventana donde no cabe el margen falla al cargar, como en DeepSeek", () => {
    expect(() => resolveCompaction({ windowTokens: 80_000, maxOutputTokens: 32_768 })).toThrow(/compaction policy/);
  });
});

describe("la política de compactación de Claude Code para una ventana de 200k (Len mini)", () => {
  it("la ventana de mini es la de 200k", () => {
    expect(MINI_WINDOW_TOKENS).toBe(200_000);
  });

  it("con 200k y 32k de salida: umbral 167.000 (ventana − 20.000 − 13.000), cola 26.757 (16 % de ventana − salida)", () => {
    expect(claudeCodeCompaction({ windowTokens: 200_000, maxOutputTokens: 32_768 })).toEqual({ thresholdTokens: 167_000, retainTokens: 26_757 });
  });

  it("una salida corta (8k) descuenta lo que reserva, no los 20.000 de tope", () => {
    expect(claudeCodeCompaction({ windowTokens: 200_000, maxOutputTokens: 8_000 })).toEqual({ thresholdTokens: 179_000, retainTokens: 30_720 });
  });

  it("no descuenta más de 20.000 de salida aunque se reserven 65.536", () => {
    expect(claudeCodeCompaction({ windowTokens: 200_000, maxOutputTokens: 65_536 })).toEqual({ thresholdTokens: 167_000, retainTokens: 21_514 });
  });

  it("deja más margen que resolveCompaction en 200k (su colchón fijo de 65.536 se come un tercio de la ventana)", () => {
    expect(resolveCompaction({ windowTokens: 200_000, maxOutputTokens: 32_768 }).thresholdTokens).toBe(101_696);
    expect(resolveCompaction({ windowTokens: 200_000, maxOutputTokens: 65_536 }).thresholdTokens).toBe(68_928);
    expect(claudeCodeCompaction({ windowTokens: 200_000, maxOutputTokens: 32_768 }).thresholdTokens).toBeGreaterThan(101_696);
  });

  it("BRAZO DE CONTROL: una ventana donde no cabe el margen falla al cargar, con el mismo error que resolveCompaction", () => {
    expect(() => claudeCodeCompaction({ windowTokens: 30_000, maxOutputTokens: 32_768 })).toThrow(/compaction policy/);
  });

  it("BRAZO DE CONTROL: una salida mayor que la ventana también falla, aunque el umbral salga positivo", () => {
    expect(() => claudeCodeCompaction({ windowTokens: 100_000, maxOutputTokens: 200_000 })).toThrow(/compaction policy/);
  });
});
