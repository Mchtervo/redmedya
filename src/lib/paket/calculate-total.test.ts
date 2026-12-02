/**
 * calculateTotal birim testleri.
 *
 * Fiyat modeli — 2027 fiyat listesi (normal → kampanya):
 *   P1 Fotoğraf + klip            ₺12.600 →  9.000 (kazanç 3.600)
 *   P2 Fotoğraf + klip + albüm    ₺19.600 → 14.000 (kazanç 5.600)
 *   P3 Full prodüksiyon           ₺33.600 → 22.000 (kazanç 11.600; drone 4.000 hediye dahil)
 * Anlaşmalı plato yok: plato seçimi fiyatı DEĞİŞTİRMEZ, mekân indirimi yoktur.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { initialState, type PackageBuilderState } from "@/lib/paket/state";
import { calculateTotal } from "@/lib/paket/calculate-total";

function make(partial: Partial<PackageBuilderState>): PackageBuilderState {
  return { ...initialState, ...partial };
}

test("Paket 1 — ₺9.000 / kazanç 3.600", () => {
  const r = calculateTotal(make({ packageId: 1, plato: "no25" }));
  assert.equal(r.total, 9000);
  assert.equal(r.savings, 3600);
  assert.equal(r.valueTotal, 12600);
});

test("Paket 2 plato seçilmeden — ₺14.000 / kazanç 5.600", () => {
  const r = calculateTotal(make({ packageId: 2, plato: null }));
  assert.equal(r.total, 14000);
  assert.equal(r.savings, 5600);
  assert.equal(r.valueTotal, 19600);
});

test("Paket 3 — ₺22.000 / kazanç 11.600 (indirim + hediye drone)", () => {
  const r = calculateTotal(make({ packageId: 3, plato: "baska" }));
  assert.equal(r.total, 22000);
  assert.equal(r.savings, 11600);
  assert.equal(r.valueTotal, 33600);
});

test("Çekim yeri seçimi fiyatı değiştirmez (plato / açık alan / seçilmemiş aynı)", () => {
  for (const [id, total, savings] of [[1, 9000, 3600], [2, 14000, 5600], [3, 22000, 11600]] as const) {
    for (const plato of ["own", "no25", "anka", "baska", null] as const) {
      const r = calculateTotal(make({ packageId: id, plato }));
      assert.equal(r.total, total);
      assert.equal(r.savings, savings);
    }
  }
});

test("Özet satırında plato 'ücretsiz' diye geçmez; indirim satırı yok", () => {
  const plato = calculateTotal(make({ packageId: 1, plato: "no25" }));
  const line = plato.lineItems.find((l) => l.kind === "plato");
  assert.ok(line);
  assert.equal(line.amount, 0);
  assert.doesNotMatch(line.rightLabel ?? "", /ücretsiz/i);
  const own = calculateTotal(make({ packageId: 1, plato: "own" }));
  assert.equal(own.lineItems.some((l) => l.kind === "venue-discount"), false);
});

test("Kampanyalı klip eklenince +₺4.000 fiyat, +₺1.000 kazanç", () => {
  const r = calculateTotal(
    make({ packageId: 1, plato: "no25", addons: [{ id: "klip-gelin-alma", quantity: 1 }] })
  );
  assert.equal(r.total, 13000);
  assert.equal(r.savings, 4600); // 3.600 + 1.000
});

test("Büyük albüm ekleme kampanya farkını kazanca yansıtır (4.500→2.500)", () => {
  const r = calculateTotal(
    make({ packageId: 1, plato: "no25", addons: [{ id: "buyuk-album", quantity: 1 }] })
  );
  assert.equal(r.total, 11500); // 9.000 + 2.500
  assert.equal(r.savings, 5600); // 3.600 + (4.500 − 2.500)
});

test("Salon Full HER pakette ₺8.000 (üstü çizili 10.000 → +2.000 kazanç) — P3", () => {
  const r = calculateTotal(
    make({ packageId: 3, plato: "no25", addons: [{ id: "salon-full", quantity: 1 }] })
  );
  assert.equal(r.total, 30000); // 22.000 + 8.000
  assert.equal(r.savings, 13600); // 11.600 + 2.000
});

test("Salon Full P1'de de ₺8.000 / +₺2.000 kazanç", () => {
  const r = calculateTotal(
    make({ packageId: 1, plato: "no25", addons: [{ id: "salon-full", quantity: 1 }] })
  );
  assert.equal(r.total, 17000); // 9.000 + 8.000
  assert.equal(r.savings, 5600); // 3.600 + 2.000
});

test("Omuz kamera ₺6.000 (üstü çizili 7.500 → +1.500 kazanç)", () => {
  const r = calculateTotal(
    make({ packageId: 1, plato: "no25", addons: [{ id: "omuz", quantity: 1 }] })
  );
  assert.equal(r.total, 15000); // 9.000 + 6.000
  assert.equal(r.savings, 5100); // 3.600 + 1.500
});

test("Drone addon fiyatı ₺4.000", () => {
  const r = calculateTotal(
    make({ packageId: 1, plato: "no25", addons: [{ id: "drone", quantity: 1 }] })
  );
  assert.equal(r.total, 13000); // 9.000 + 4.000
});

test("P3'te gelin alma ve salon girişi klipleri dahil (ayrıca ücretlenmez)", () => {
  const r = calculateTotal(
    make({ packageId: 3, plato: "no25", addons: [{ id: "klip-gelin-alma", quantity: 1 }, { id: "klip-salon-giris", quantity: 1 }] })
  );
  assert.equal(r.total, 22000);
});

test("P2'den 2 aile albümü çıkarılınca −₺2.000", () => {
  const r = calculateTotal(
    make({ packageId: 2, plato: "anka", removals: ["p-aile-album"] })
  );
  assert.equal(r.total, 12000);
});
