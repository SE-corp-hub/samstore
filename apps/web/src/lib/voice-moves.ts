// Several moves said on Move stock (2026-12-25): the form shows one, the rest wait and fill it one by one after each
// "Move now". Nothing moves by itself. Pure, so it is tested on its own.

export interface MoveLine { productId: string; qty: number; from: string; to: string }
interface Said { productId: string; qty: number | null; from: string; to: string | null }

/** The form (no rice = empty) and the waiting moves after a sentence. */
export function addMoves(form: MoveLine, next: MoveLine[], said: { moves: Said[]; removes: string[]; clear: boolean }): { form: MoveLine; next: MoveLine[] } {
  let now: MoveLine = said.clear ? { ...form, productId: "", qty: 1 } : form;
  let wait = said.clear ? [] : [...next];
  for (const id of said.removes) {
    wait = wait.filter((m) => m.productId !== id);
    if (now.productId === id) now = { ...now, productId: "", qty: 1 };
  }
  for (const m of said.moves) {
    const fits = (x: MoveLine) => x.productId === m.productId && x.from === m.from && (!m.to || !x.to || x.to === m.to);
    const put = (x: MoveLine): MoveLine => ({ ...x, to: m.to ?? x.to, qty: m.qty ?? x.qty });
    // No place said: where the last one goes ("limang Alsa sa Lipa, tatlong Planters").
    const line: MoveLine = { productId: m.productId, qty: m.qty ?? 1, from: m.from, to: m.to ?? (now.to !== m.from ? now.to : "") };
    const at = wait.findIndex(fits);
    if (now.productId && fits(now)) now = put(now);
    else if (at >= 0) wait[at] = put(wait[at]!);
    else if (!now.productId) now = line;
    else wait.push(line);
  }
  if (!now.productId && wait.length) now = wait.shift()!;
  return { form: now, next: wait };
}
