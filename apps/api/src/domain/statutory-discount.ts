// The senior citizen and PWD discount on rice and groceries (pure). The rule is Joint Administrative Order 24-02 of
// DTI, DA and DOE, in force since 25 March 2024:
//
//   * 5% of the regular price, on basic goods. All rice is one, but not imported specialty rice. VAT stays in.
//     (20% off is another law, for medicine, restaurants and transport. A rice store never gives it.)
//   * At most ₱125 a calendar week for each person, in all stores together. What is not used does not carry over.
//     The order does not say when a week starts; here it is Monday, Manila time.
//   * Never on top of a promo: the customer gets the bigger of the two.
//   * They show the ID and the purchase booklet each time. Registered BMBEs and cooperatives do not have to give it.
//
// The server and the tablet share this file: the tablet's copy, apps/web/src/lib/statutory-discount.ts, is the same
// text (a test there checks it), so it works with no internet.

export type StatutoryType = "senior" | "pwd";

export const STATUTORY_PERCENT = 5;
/** The most one person gets in a week, in centavos. */
export const STATUTORY_WEEK_MINOR = 12_500;

export const statutoryName = (type: StatutoryType): string => (type === "senior" ? "Senior Citizen discount" : "PWD discount");

/** One line of a sale, beside the item's regular price in this store. */
export interface StatutoryLine {
  totalMinor: number;
  /** The price it sells at now, and the regular one: per piece, or per kilo for loose rice. */
  unitMinor: number;
  regularUnitMinor: number;
  /** Pieces. Loose rice: grams. */
  units: number;
  loose: boolean;
}

/**
 * What the discount takes off, in centavos. `usedMinor`: what they already got this week. `promoMinor`: a discount
 * already on this sale. Prices under the regular one count as a promo too, so only what is missing up to 5% comes off.
 * 0 = the promo is as big, or the week is used up.
 */
export function statutoryOff(lines: StatutoryLine[], usedMinor: number, promoMinor = 0): number {
  let regular = 0;
  let saved = promoMinor;
  for (const l of lines) {
    const full = l.unitMinor === l.regularUnitMinor ? l.totalMinor : Math.round((l.units * l.regularUnitMinor) / (l.loose ? 1000 : 1));
    regular += full;
    saved += Math.max(0, full - l.totalMinor);
  }
  const five = Math.min(Math.floor((regular * STATUTORY_PERCENT) / 100), STATUTORY_WEEK_MINOR - Math.max(0, usedMinor));
  return Math.max(0, five - saved);
}

/** Monday 12:00 AM in Manila of the week `at` is in. */
export function statutoryWeekStart(at: Date): Date {
  const day = 86_400_000;
  const manila = Math.floor((at.getTime() + 8 * 3_600_000) / day); // days since Thursday 1 January 1970
  return new Date((manila - ((manila + 3) % 7)) * day - 8 * 3_600_000);
}

const STATUTORY_ID_RE = /^[A-Z0-9][A-Z0-9/.-]{2,31}$/;

/** Validate a statutory claim's inputs. Returns field errors (empty = valid). */
export function validateStatutoryClaim(input: {
  statutoryType?: string;
  statutoryId?: string;
  statutoryName?: string;
}): string[] {
  const errors: string[] = [];
  const type = input.statutoryType;
  if (type !== "senior" && type !== "pwd") {
    errors.push("statutoryType must be 'senior' or 'pwd'");
  }
  if (!STATUTORY_ID_RE.test(normalizeStatutoryId(input.statutoryId ?? ""))) {
    errors.push("A valid ID number is required (3–32 letters, digits, dashes)");
  }
  const name = input.statutoryName?.trim() ?? "";
  if (name.length < 3 || name.length > 80) {
    errors.push("Cardholder name is required (3–80 characters)");
  }
  return errors;
}

/** The ID as it is kept: upper case, no spaces, so the same card is the same person every time. */
export function normalizeStatutoryId(id: string): string {
  return id.replace(/\s+/g, "").toUpperCase();
}
