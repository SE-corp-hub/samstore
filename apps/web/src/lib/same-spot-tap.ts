// Two quick taps on the same spot mean "one more of the same rice" (2026-12-01).
// On the upright POS the first tap hides the rows above the price list, so the list moves up and
// the second tap lands on the rice BELOW the one meant: Alsa twice became Alsa + another rice.
// The guard: a tap that comes within SAME_SPOT_MS of the last one, at the same place on the
// glass, but on a different item, counts as the item tapped first. Fingers do not move; lists do.

export const SAME_SPOT_MS = 700;
export const SAME_SPOT_PX = 16;

export interface Tap { id: string; x: number; y: number; at: number }

/** Which item a tap means: `id` unless it is a quick second tap on the spot of `prev`. */
export function tapMeans(prev: Tap | null, id: string, x: number, y: number, at: number): string {
  if (!prev || prev.id === id) return id;
  if (at - prev.at > SAME_SPOT_MS) return id;
  // A key press has no place (NaN): never the same spot.
  return Math.hypot(x - prev.x, y - prev.y) <= SAME_SPOT_PX ? prev.id : id;
}

let point = { x: NaN, y: NaN };
let listening = false;
function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  window.addEventListener("pointerdown", (e) => { point = { x: e.clientX, y: e.clientY }; }, true);
  window.addEventListener("keydown", () => { point = { x: NaN, y: NaN }; }, true);
}

/** One guard per price list. Call it with the tapped item's id; it answers the id the tap means. */
export function tapGuard(): (id: string) => string {
  listen();
  let prev: Tap | null = null;
  return (id) => {
    const at = Date.now();
    const means = tapMeans(prev, id, point.x, point.y, at);
    prev = { id: means, x: point.x, y: point.y, at };
    return means;
  };
}
