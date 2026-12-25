"use client";

// Speak on the stock screens that have no form of their own (To finish, the count Report, My PIN, What I can do),
// 2026-12-25: open a screen, ask about stock, or say what arrived: the right screen opens already filled.

import { useEffect, useState } from "react";
import { cachedGet } from "../../lib/offlineCache";
import { isLooseItem } from "../../lib/stock-units";
import type { VLoc } from "../../lib/voice-card";
import type { VoicePlace } from "../../lib/voice-hand";
import { useStockQuestions, type VoiceFormOptions } from "./VoiceForm";

export interface StockRow {
  id?: string; name?: string; trackStock?: boolean; stockBaseUnit?: string | null; stockBaseQuantity?: number | null;
  stockLevels?: { warehouseId: string | null; quantityOnHand: number; quantityReserved: number }[];
}
/** The rice of a stock list, as the voice card needs it. */
export const voiceItems = (rows: StockRow[]) => rows.filter((r) => r.id && r.name).map((r) => ({
  id: r.id!, name: r.name!, loose: isLooseItem({ stockBaseUnit: r.stockBaseUnit ?? null, stockBaseQuantity: r.stockBaseQuantity ?? null }), priceMinor: 0, costMinor: null, tracked: r.trackStock !== false,
  stock: Object.fromEntries((r.stockLevels ?? []).filter((l) => l.warehouseId).map((l) => [l.warehouseId!, Math.max(0, l.quantityOnHand - l.quantityReserved)])),
}));

export default function VoiceAnywhere({ at, title, command }: { at: VoicePlace; title?: string; command?: VoiceFormOptions<null>["command"] }) {
  const [here, setHere] = useState<VLoc | null>(null);
  const [rows, setRows] = useState<StockRow[]>([]);
  useEffect(() => {
    let live = true;
    void (async () => {
      const [me, w] = await Promise.all([
        cachedGet<{ homeLocationId?: string | null }>("/admin/me/rice"),
        cachedGet<{ warehouses?: { id: string; name: string; code?: string | null; type?: string; isActive?: boolean; isDefault?: boolean }[] }>("/admin/warehouses"),
      ]);
      const all = (w?.warehouses ?? []).filter((x) => x.isActive !== false);
      const l = all.find((x) => x.id === me?.homeLocationId) ?? (me?.homeLocationId ? undefined : all.find((x) => x.isDefault) ?? all[0]);
      if (!live || !l) return;
      setHere({ id: l.id, name: l.name, code: l.code ?? null, type: l.type ?? "STORE" });
      const inv = await cachedGet<{ items?: StockRow[] }>(`/admin/inventory?warehouseId=${encodeURIComponent(l.id)}`);
      if (live) setRows(inv?.items ?? []);
    })().catch(() => undefined);
    return () => { live = false; };
  }, []);
  const voice = useStockQuestions({
    at, command, locationId: here?.id ?? "", placeName: here?.name ?? "", here: here?.id ?? "", hidden: !here, locations: here ? [here] : [], items: () => voiceItems(rows),
  });
  return (
    <>
      {(title || voice.can) && (
        <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
          {title ? <h1 className="h4 mb-0">{title}</h1> : <span />}
          {voice.speak("inline")}
        </div>
      )}
      {voice.overlays}
      {voice.floating}
    </>
  );
}
