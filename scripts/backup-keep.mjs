// Which old backup files the nightly job may delete. Pure (no disk access) so it can be tested.
//
// Keeps: the newest `keepNewest` backups, plus the newest backup of each of the last
// `keepMonths` calendar months. Files that are not named samstore-YYYYMMDD-HHMM.dump are
// never listed, so nothing else in the folder can be deleted by mistake.

export const BACKUP_NAME = /^samstore-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})\.dump$/;

/** @param {string[]} names @param {{keepNewest?: number, keepMonths?: number}} [opts] @returns {string[]} names to delete */
export function pickToDelete(names, opts = {}) {
  const keepNewest = opts.keepNewest ?? 14;
  const keepMonths = opts.keepMonths ?? 6;
  const backups = names.filter((n) => BACKUP_NAME.test(n)).sort().reverse(); // newest first (the stamp sorts as time)
  const keep = new Set(backups.slice(0, keepNewest));
  const seenMonths = [];
  for (const n of backups) {
    const month = n.slice("samstore-".length, "samstore-".length + 6);
    if (seenMonths.includes(month)) continue; // not the newest of its month
    if (seenMonths.length >= keepMonths) break;
    seenMonths.push(month);
    keep.add(n);
  }
  return backups.filter((n) => !keep.has(n));
}

/** Photos of paper (scripts/backup-photos.mjs): photos-20261226-2130.copy holds the photos taken up to that time. */
export const PHOTO_BACKUP_NAME = /^photos-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})\.copy$/;
export const PHOTO_EVERY_DAYS = 7;
/** The app deletes a photo after 6 months; its copy goes a little later. */
export const PHOTO_KEEP_DAYS = 200;

const photoTime = (name) => { const m = PHOTO_BACKUP_NAME.exec(name); return m ? new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null; };

/** Is a photo copy due, from when, and which old copies may go? Pure, like pickToDelete. @param {string[]} names @param {Date} now */
export function photoPlan(names, now) {
  const had = names.filter((n) => PHOTO_BACKUP_NAME.test(n)).sort();
  const last = had.length ? photoTime(had[had.length - 1]) : null;
  const days = (d) => (now.getTime() - d.getTime()) / 86_400_000;
  // An hour of slack, so a job that starts a little earlier than last week still runs the same evening.
  return { due: !last || days(last) >= PHOTO_EVERY_DAYS - 1 / 24, since: last, old: had.filter((n) => days(photoTime(n)) > PHOTO_KEEP_DAYS) };
}

/** "2026-10-22 21:30" from the file name, or null. */
export function backupTime(name) {
  const m = BACKUP_NAME.exec(name);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : null;
}
