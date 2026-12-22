// A promo code of SE Corp Hub at the counter (POS). The hub says if a code is good, when staff type it and again when
// the sale is made (apps/api/src/integrations/hub-code.ts), and counts it with the ones used on the Page. The tablet
// only works its money out again when the sale changes; the sample sales in docs/hub-link/samples.json ("code") keep
// that sum the same as the hub's. It needs the internet.

import { peso } from "./number-format";

export interface HubCode {
  code: string;
  /** "Payday (PAYDAY)". */
  name: string;
  gives: string;
  /** Pesos off, or a percent: one of the two, the other is 0. */
  offMinor: number;
  percent: number;
  /** offMinor comes off every sack. */
  perSack: boolean;
  /** The smallest sale it works on. */
  minMinor: number;
}

/** What a code takes off items worth `sumMinor` in a sale of so many 25 kg sacks. Never more than the items. */
export function codeAmount(c: Pick<HubCode, "offMinor" | "percent" | "perSack">, sumMinor: number, sacks: number): number {
  const off = c.percent ? Math.floor((sumMinor * c.percent) / 100) : c.perSack ? Math.round(c.offMinor * sacks) : c.offMinor;
  return Math.max(0, Math.min(off, sumMinor));
}

/** Why a good code takes nothing off the sale as it is now; null = it does. */
export function codeWhyNot(c: HubCode, sumMinor: number, sacks: number, offline: boolean): string | null {
  if (offline) return "Needs internet";
  if (sumMinor < c.minMinor) return `For ${peso(c.minMinor).replace(/\.00$/, "")} or more`;
  const off = codeAmount(c, sumMinor, sacks);
  return off > 0 && off < sumMinor ? null : "For a bigger sale";
}

/** The money a code takes off this sale; 0 = no code, or it can't be used now. */
export const codeOff = (c: HubCode | null, sumMinor: number, sacks: number, offline: boolean): number =>
  c && !codeWhyNot(c, sumMinor, sacks, offline) ? codeAmount(c, sumMinor, sacks) : 0;
