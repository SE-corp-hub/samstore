// The customer's suki card at the counter (POS). The card is in SE Corp Hub; the server asks for it when a customer is
// picked (apps/api/src/integrations/hub-suki.ts). No card = nothing is shown: no suki card there, or the hub did not
// answer. The reward needs the internet, since the hub gives it once; a stamp does not.

import { peso } from "./number-format";

export interface SukiCard {
  have: number;
  every: number;
  offMinor: number;
  /** The card is full: the reward can come off this sale. */
  ready: boolean;
  /** The smallest purchase that earns a stamp. */
  minMinor: number;
  /** They already earned today's stamp here. */
  today: boolean;
}

const off = (minor: number) => peso(minor).replace(/\.00$/, "");

/** Why a full card can't be used on this sale; null = it can. */
export function sukiWhyNot(card: SukiCard, itemsMinor: number, offline: boolean): string | null {
  if (offline) return "Needs internet";
  return itemsMinor > card.offMinor ? null : `For a sale over ${off(card.offMinor)}`;
}

/** The money off this sale: only a full card someone chose to use. */
export const sukiOff = (card: SukiCard | null, use: boolean, itemsMinor: number, offline: boolean): number =>
  use && card?.ready && !sukiWhyNot(card, itemsMinor, offline) ? card.offMinor : 0;

/** The card after this sale, for the done screen (with a note when it earned no stamp) and the receipt. */
export function sukiAfter(card: SukiCard | null, totalMinor: number, usedMinor: number): { card: string; note?: string } | null {
  if (!card || usedMinor > 0) return null; // used: the sale already shows the reward, and the hub starts the next card
  const full = `Full, ${off(card.offMinor)} off next time`;
  if (card.ready) return { card: full };
  const now = `${card.have} of ${card.every}`;
  if (totalMinor < card.minMinor) return { card: now, note: `A stamp is for ${off(card.minMinor)} or more` };
  if (card.today) return { card: now, note: "One stamp a day" };
  return { card: card.have + 1 >= card.every ? full : `${card.have + 1} of ${card.every}` };
}
