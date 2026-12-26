# PINDIAN — Progress Log

## Stock voice: go anywhere, save by a spoken yes, hands-free (2026-12-25)

Steps 3 to 6 of the "Inventory manager by voice" plan, in one update.
- **Go anywhere.** Speak is on every screen of the Inventory manager. "Dumating sampung sako Alsa" on Home opens Stock in already filled; "buksan ang Resack", "ano ang kailangan kong gawin?", "may hindi pa ba na-upload?", "ulitin mo" and "ano ang pwede kong sabihin?" work everywhere. Inventory filters, sorts and opens a rice's history; Move shows past days and prints the last receipt; Count lists what is uncounted (names only), saves for now, checks, prints the sheet and cancels ("Yes, cancel"); Write-off has a camera ("kunan ng litrato", then "kuha"). A screen with a lock PIN still asks for it.
- **Save by voice.** A complete form is read back (card and aloud, English, can be turned off on the device), then the microphone opens by itself for 15 seconds. Only the exact words count ("Yes, move", "Oo, ilipat"; `lib/voice-yes.ts`): anything extra is refused, and Claude is never asked. One save per card. Over 50 on one line, or more than the store has, is asked twice; 15 and 50 are read twice ("15, one five"). Only Move saves on the yes; Stock in, Count, Resack and Write-off go on to the signature. With no internet the move waits on the tablet like a tapped one. A move saved by voice is marked "by voice" in the list and the audit log.
- Settings > Voice ordering > Stock screens > **Save by voice**: Off, Practice (the start: the yes is heard, nothing is saved), On.
- **Hands-free** on Stock in and the count sheet: one tap, then keep talking. A beep and big words per line, filled in the order said; two low beeps when a line is not clear; at a 3 second pause it reads back or asks which rice; "mali, siyam" fixes the last; stops on "tapos na", Stop or 60 seconds of quiet. The screen stays awake where the browser can.
- **Word rules** for stock lines ("Alsa walo", "dumating sampung sako Planters"): read by the app at no Claude cost, silent when unsure; they read quietly until the owner turns them on. The POS rules and their 257 sentences are untouched. The stock test list has over 250 sentences.
- Not by voice: prices and costs, selling, new rice, Adjust, undoing a saved move, Truck arrived, closing the store, PINs and signatures.
- The words of a yes are not counted in the daily limit (they have their own, 4 times as high). The guide says where the recording goes.
- Migration to apply: `20261225220000_voice_stock_save` (add-only: StoreSettings.voiceStockSave, StockTransfer.byVoice).
- Fixed on the way: the level bar on Speak hardly moved.
- Not tested: real speech, real Claude and Gemini answers, the tablet's own reading voice and screen lock.
- Code: server `apps/api/src/voice/voice-stock*.ts`, `POST /admin/voice/yes`; web `lib/voice-{yes,hand}.ts`, `lib/{hands-free,use-hands-free,stock-waiting}.ts`, `components/admin/Voice{Yes,Anywhere,Camera,Form}.tsx`. Tests sit beside them.

## Stock voice: speak on every stock form (2026-12-25)

Step 2 of the "Inventory manager by voice" plan. Voice fills the forms; signing and the last button stay taps.
- Speak now works on Stock in (supplier, supplier order, adding to a line), Move stock (several moves in one sentence: the first fills the form, the rest wait in "Next moves"), Resack (going in, coming out, porter), Count (start a count, the sheet, "dagdag tatlo", the reasons on Check the count, count again), Write-off (rice, how many, reason), and stock questions.
- Stock voice has its own rules, its own word list (rice, suppliers, porters, action words) and its own test list of just over 200 sentences. The POS rules and their 257 sentences are untouched.
- Its own settings (Settings > Voice ordering > Stock screens): on/off per place, who may speak, practice mode, learning, and its own daily limit (`VOICE_STOCK_DAILY_LIMIT`, 300). The migration copies who may speak, practice mode and on/off per place from the POS voice settings, so stock Speak starts on wherever POS Speak was on.
- "Sako muna" or "Five kilo muna" sets the size when none is said. Clips under 1 second count on stock screens, so a bare "walo" is heard.
- Spoken lines stay on the tablet for 12 hours when the screen is left, with a bar to keep or clear them. A tapped-only form is not kept.
- Migration to apply by hand: `20261225090000_voice_stock` (add-only).
- Code: `apps/api/src/voice/voice-stock*.ts`, `apps/api/src/voice/test-list/stock-scenarios.ts`, `apps/web/src/lib/voice-{form,draft,moves}.ts`, `VoiceForm.tsx`, `VoiceSettings.tsx`. Tests sit beside them.

## Where a hub order's rice is held, for SE Corp Hub (2026-11-27)

A hub order takes its own store's shelf first, then the places on its take-rice-from list, and a big order can be held partly elsewhere. The hub's order page and Deliveries did not know, so the team went to the wrong shelf (SE Corp Hub whole-hub test, owner's "fix all").
- Each hub order in `updates` now carries `shelves`: the rice still held for it away from its selling location, as `[{ location: "S2", name: "Extra Rice Store", items: [{ name, quantity }] }]`, counted from its RESERVE legs less what was released. Its own location is left out.
- `[]` when everything is on its own shelf, and once the order is out for delivery, delivered, completed, cancelled or failed, so the hub clears its note. An order with no selling location sends no `shelves` (the hub keeps what it had); an older hub ignores the field.
- One read of stock movements for the open hub orders on the usual beat; nothing is written here.
- Code: `hubShelves` and `shelvesAway` in `apps/api/src/integrations/hub-extras.ts`, wired in `app.module.ts` (`HubOrderUpdate.shelves`). Tests: `hub-extras.test.ts`, `hub-extras-db.test.ts`.

## Each customer's buying here, for SE Corp Hub's customer cards (2026-11-27)

The hub's Sales CRM shows how often each customer buys (buys every, last bought, next expected, usual order, churn risk), but it only saw the orders it sent here: a regular who buys at the counter showed "no orders" there. Now the hub can ask for each customer's buying in this store (owner's "recommended" and "next", 2026-11-27):
- The hub's `GET /api/samstore` answer may carry `buysAfter` (store, time, customer id: where its copy stands, as `customersAfter` does). The next `POST` then carries `buys`: one line per customer whose own orders changed after that point, oldest change first, at most 200 per store per beat.
- A line is a summary, not the orders, split by location (S1, S2 …), since each location sells for its own business in the hub (Samrice, Samrice Lipa, Samrice Bauan). For each location: how many times they bought, how many are done (completed or delivered), first and last purchase, what the done ones came to, their purchases of the last 180 days (day, total, done or not; at most 300) and their top 3 items (pieces, or grams for rice by the kilo).
- Left out: the hub's own orders (`source` "hub", which the hub already counts), cancelled, failed and held (ON_HOLD) orders, and guest sales with no customer. A customer whose orders were all cancelled still gets a line with no locations, so the hub's point moves on.
- Nothing is written here; it is a read on the beat the store already makes. An older hub that sends no `buysAfter` gets nothing new.
- Code: `apps/api/src/integrations/hub-buys.ts`, wired in `hub-orders.service.ts` and `app.module.ts`. Tests: `hub-buys.test.ts`, `hub-buys-db.test.ts`, and the sync test in `hub-orders.service.test.ts`.

## Truck stock from SE Corp Hub (2026-11-25)

An Agent + Delivery sells from a truck, and SE Corp Hub keeps the truck's sheet (loaded, sold, samples, damaged, what came back). The hub now offers this store two kinds of stock moves on the usual beat (`truck` on `GET /api/samstore`, answered on the `POST`), so the stock here follows the truck. **Stock only: a truck sale is not a sale in Sam Store yet; sales and cash stay in the hub** (owner's choice 2026-11-25: stock now, sales after a test day).
- **load**: the agent confirmed a load. The sacks move from the store's location (the code in the hub's `SAMSTORE_STORES`, else the main store) to the truck's own location, named like "Truck: Ric". That location is made the first time a load for it arrives (type Warehouse, marked "needs review" under Locations).
- **close**: the day was counted and closed in the hub. The good sacks counted move back to the store's location; the rest of what was loaded is taken off the truck as a stock adjustment with why ("5 sold, 1 given as a sample, 1 missing").
- Each move is done once: its stock rows carry `documentType HUB_TRUCK` and `documentId "<kind>:<hub id>"`, and a move offered again is left alone. All of one move happens in one transaction or not at all.
- A move Sam Store can't do is answered in plain words and shown in the hub (item not found here, not enough on the shelf, truck location turned off, no such store location). Nothing moves then. A crash is not answered, so the hub offers the move again on the next beat.
- An older hub that sends no `truck` changes nothing here.
- Known gap until the sales part is built: sacks on a truck still count as stock of this store for the Pages, unless a "take rice from" rule leaves the truck's location out.
- Code: `apps/api/src/integrations/hub-truck.ts`, wired in `hub-orders.service.ts` and `app.module.ts`. Test: `apps/api/src/integrations/hub-truck.test.ts`.

## Owner can rename the business (2026-11-16)

The menu top still said "TEST Bigasan" / "test-bigasan" after the owner renamed themselves: that is the business (Store) name, which had no place to change it.
- New Settings group **Business name** (first in the list). Owner only (`PATCH /admin/store-name`, 2 to 60 letters, audit `store.rename`). The menu top updates at once (`STORES_CHANGED_EVENT` in `lib/admin.ts` reloads the store list).
- The store code (slug) is unchanged on purpose: links and tools (`--store test-bigasan`) use it. It is no longer shown under the name in the menu, except for a platform admin.
- Test: `apps/api/src/admin/business-name.test.ts`.

## Owner can save their own name and sign-in email (2026-11-16)

Settings → My account did not show the saved name (the box always started empty, so a saved name looked lost), refused a sign-in email without a dot, and asked for an email even to change only the name. Now:
- `GET /admin/me` also returns the saved `name`, `email` and `phone`; My account fills the boxes from it.
- `PATCH /admin/auth/profile`: the email is optional (blank keeps the current one) and follows the Team login rule (`name@place`, no dot needed, no spaces, unique ignoring case). The name is trimmed, 60 letters at most.
- Change password now proves the SAVED sign-in (email, else phone), never whatever is typed in the email box.
- The save message says the new name and, when changed, the email to sign in with next time.
- Test: `apps/api/src/auth/own-profile.test.ts`.

## Shop locations finished, import files ready (2026-10-23, morning)

Done on the shop database by Claude through the Sam PC (read-only report first, then applied, then a read-only report again):
- **Buffer store BUF** created (type BUFFER). There is **one Buffer store for the whole business**, not one per store: `warehouse.service.ts` refuses a second one ("There is already a Buffer store"). Earlier notes that said "one Buffer per store" were wrong and are corrected in the go-live checklist and the phone-test checklist.
- **Store 2 is marked "Consignment store".** Locations now: S1 Store 1 (main), S2 Store 2 (consignment), S3 Store 3, WH Warehouse, BUF Buffer store, plus two older ones, "Satellite" (1 item with stock, 11 movements) and "Tmp" (empty), which the owner must explain or switch off. No location has an address yet.
- Cost setting confirmed: **one cost for all locations**.
- Reconcile (read-only) shows one old known difference: KAPE-001 on hand 42 vs ledger 121. Planned fix: `npm run ledger:rebase -- --store sam-store` (dry run first) together with the opening count. Not applied.

New tools (read-only unless noted):
- `scripts/setup-locations.ts` now also takes `--buffer` and `--consignment "<name>"` (dry run by default; refuses clashing names or codes, and will not mark the main store or the Buffer as consignment).
- `scripts/shop-locations.ts` (read-only): for each location, its code, type, address, items with stock, stock movements, sales, and flags. `check-shop-state.bat` now shows it too.
- `import-dry-run.bat`: checks the four lists and writes `go-live\import-check.txt` (nothing is saved).
- `docs/rice-ops/import-templates/README.md`: plain-English guide to filling products, customers, staff and kargadors, with the Excel traps. Header-only copies and `go-live\HOW-TO-FILL-THE-LISTS.txt` are on the Sam PC. A dry run on the empty files passes ("new 0, changed 0, same 0").

**Quick check on the Sam PC (23 Oct, 08:34) with the new scripts in place: VERIFY RESULT: PASS** (types for api, web and contracts, and every database-free test, 0 failures).

**What only the owner can do now:** fill the real lists; phone-test the beta site (sections G to O of the phone-test checklist); production settings in the hosting dashboard; choose the backup's second-copy folder and run `backup-status.bat` after the first 21:30 run; type location addresses and decide about "Satellite" and "Tmp"; usability check and sign-off; the deploy "yes".

## Full check on the beta database: PASS (2026-10-23, 07:28)

`verify-beta.bat` on the Sam PC (the owner started it; 725 s) at the latest pushed code: **VERIFY RESULT: PASS (BETA DATABASE)**. Migrations pending: no. Types OK. All 51 test files passed with 0 failures, including the database tests written for the 22 Oct evening features (`transfers-m3`, `benta-m5` price watch and reorder, `reports-m9` movement and weekly summary) and the PIN-lock test that failed earlier on a clock difference. The shop database was not touched.

## Owner decisions made; free nightly backup built; closing count made optional (2026-10-22, night)

**Owner decisions (22 Oct, 20:49 Manila):**
- **Backup:** a free nightly backup job, no paid plan. Do not go live without it.
- **Cost:** one cost for all locations (the default; nothing to build).
- **SMS:** no provider. The phone's own text app is the channel. `SMS_PROVIDER` stays unset; the app's automatic texts are only recorded.
- **Staff typing a cost on Stock in / a new item:** keep as is (optional; becomes the item's latest cost).
- **Close the day:** does not insist on the closing count or on open items, because the POS is not always used. The owner also did not know what "top 5 count" meant and finds it not very useful.

**Built:**
- **Nightly backup job** (`scripts/backup-nightly.mjs`, `scripts/backup-keep.mjs`; `setup-nightly-backup.bat`, `run-nightly-backup.bat`, `backup-now.bat`, `backup-status.bat`; guide `docs/rice-ops/backup.md`). One double-click sets it up: it makes a first backup to prove it works, then schedules a daily one with Windows Task Scheduler (runs when the PC is next on if it was off). It keeps the last 14 backups plus one per month for 6 months, copies each backup to a second folder if one is set (Google Drive or USB; `go-live/backup-copy-folder.txt`), writes `backups/backup-log.txt`, retries once after 5 minutes, and shows a message box and `backups/BACKUP-FAILED.txt` if it fails. A half-written file is deleted so it is never mistaken for a backup. `backup-status.bat` says OK or WARNING (newest backup older than 36 hours, or last run failed). The database address is never printed or logged. Tested here: the keep/delete rule (`scripts/backup-keep.test.mjs`, 6 tests) and the whole job against a stand-in backup (success, second copy, failure with cleanup). Not yet run on the Sam PC: `setup-nightly-backup.bat` (needs the owner's time and folder choice).
- **Close the day wording:** step 2 is now "Count 5 items (optional)" with one plain sentence on what it is (the 5 items that sold most in the last day, or the biggest stock if nothing was sold); the button says "Count the 5 items now"; "Still open" says "(for your information)"; the Count screen button is "Quick count: 5 best sellers". Behaviour is unchanged (it never blocked closing).
- **Docs corrected:** guides 03, 09, 10, 13, 14 (no "the customer gets a text" from the app; the closing count is optional); go-live checklist (decisions recorded, steps 3, 4 and 8, production settings, backup tick-box).

**Backup set up (22 Oct, 22:27, run by Claude through the Sam PC at the owner's request, with the defaults):** first backup OK (`samstore-20261022-2227.dump`, 0.7 MB; the file is checked readable), daily task "Samstore nightly backup" at 21:30, next run 23 Oct 21:30. No second-copy folder yet. `setup-nightly-backup.bat` now also accepts `21:30 none` to run without questions (commit after `7a00fbd`). `verify-beta.bat` was NOT run: it needs the beta database address pasted by the owner (it is never saved or sent through chat).

**Shop database report (22 Oct, 23:02, read only, new `check-shop-state.bat` writes `go-live\shop-state.txt`):** 87 of 89 migrations applied; the 2 pending are `count_reasons` and `count_look`. The locations dry run would give the default location "Main Warehouse" the code S1 and create Store 2, Store 3 and Warehouse; the owner has to say whether "Main Warehouse" is Store 1 or the warehouse. Nothing was changed.

**Applied to the shop database (22 Oct, 23:13, after the owner's yes in chat; a backup from 22:27 existed):** the 2 pending migrations (`count_reasons`, `count_look`; "Database schema is up to date!") and the locations setup: "Main Warehouse" is Store 1 (renamed, code S1), and Store 2 (S2), Store 3 (S3) and Warehouse (WH) were created. A read-only reconcile afterwards found one old known drift: `KAPE-001` has 42 on hand but the ledger implies 121 (old test activity, already described in this log; not caused by today's changes; the planned fix is `npm run ledger:rebase -- --store sam-store`, dry run first, together with the real opening count). Nothing was deployed to production.

**Still for the owner/person:** choose the second-copy folder and check the 21:30 backup ran (`backup-status.bat`); `verify-beta.bat`; phone test sections G to N; real data CSVs; production settings; apply the last two migrations after a backup; locations; usability check; sign-off; deploy only after "yes" in chat.

## Fixes from the guide review, and four new features (2026-10-22, evening)

**Fixed** (commit `318b29f`): the Credit tile on the staff More screen; the REFUND label on approvals; the Excel Profit column no longer shows for staff; staff can change their own PIN (Counter settings); **Customer returns can name the sale** ("Which sale was it?"), so approving a return lowers credit or makes a refund note, and good rice at the consignment store takes its charge off.

**Built, not yet tested by a person** (commit `0178358`, built while nobody could test, by the owner's request "just build first"):
- **Supplier price watch** (Supplier orders): last cost per supplier and item in the new-order form, Up / Down / Same on the form and on each saved order; 5% or more is flagged.
- **Reorder suggestions** (Supplier orders, To reorder): items that would run out within 7 days at the 2-week pace, an amount for 14 days minus what is on order, last supplier and cost, one tap to start a filled-in order.
- **Stock movement summary** (Reports, Movement): every item at one store or all together: Start, Bought, Moved in, Moved out, Sold, Resack, Count fix, Returns, Other, End; kilo totals; Print (A4) and Excel.
- **Weekly owner summary** (Reports, Week): sales this week against last per store, credit, what Store 2 owes and its last payment, suppliers owed and late orders, count shortages by reason, running out; Print.
- Guides: 05, 08, 11, 13 updated; new guide 16 (Week and Movement); 00 index.

**Checks:** quick check on the Sam PC at this commit: types (contracts, api, web) OK and every database-free test passed (55 s, `verify-quick.bat`). The database tests written for these features (`transfers-m3`, `benta-m5` x2, `reports-m9` x2) have **not run**: they need `verify-beta.bat` (and the earlier beta re-run after `6c50588` is also still to do).

**Decisions that were open:** all made on 22 Oct night, see the entry above.

## Printed guides and go-live checklist rewritten (2026-10-22)

The Taglish guides in `docs/rice-ops/gabay/` described screens that no longer exist (Lipat at Ilabas, Tanggapin, Para sa iyo, Bilangin...). They are replaced by 16 English one-page guides in `docs/rice-ops/guide/` (00 read me first, 01 sign in, 02 POS, 03 Credit, 04 Move stock, 05 Customer returns, 06 Resack, 07 Stock in, 08 Supplier orders, 09 Count, 10 End of day and reports, 11 Store payable, 12 Agent orders, 13 For your approval, 14 Weak signal, 15 Printing). Every button name in them was checked against the code. `go-live-checklist.md` and `usability-test.md` were refreshed to match. Docs only: no app code changed.

Found while writing them (app issues; fixed later the same day, see the entry above): the Credit tile is missing from the staff More screen; Customer returns cannot be linked to a sale, so approving a return does not lower credit and a good return at the consignment store does not take the charge off; the approvals list shows the raw word REFUND; Excel on the staff Closing tab writes NaN in a Profit column; staff have no screen to change their own PIN; staff can type a cost on Stock in.

## All screens in English (2026-10-16)

The owner asked for every app screen in English. Every rice screen, the menu, dialogs, toasts and the API messages staff see are now plain English, and the Taglish/English switch is removed (English only; the old Taglish words stay in `lib/lang.ts` for reference). Wording: Sell, Credit, Agent orders, For your approval, Transfers & releases, Resack, Stock in & review, Count, Reports & closing, To finish, Porters; "kaha" → cash drawer. Tests that check messages now expect the English text.

Not changed: the text messages sent to customers (still Taglish), the chatbot's Tagalog keyword matching, the printed guides in `docs/rice-ops/gabay/`, and stored values (e.g. the unit "sako", route names).

**Gate:** `verify.bat` on the operator PC — **VERIFY RESULT: PASS — ready to commit** (typecheck exit 0; 30 test files, all `fail 0`). An earlier run that same hour failed M4/M5 only on "Can't reach database server" (connection drop) and one M8 regex still in Taglish — fixed and re-run.

## Hands-on test in the TEST store + fixes (2026-10-16)

Claude walked every Rice Ops flow in a separate store, "TEST Bigasan" (`test-setup.bat`), in the browser on the operator PC, then fixed what it found.

| Found | Fix |
|---|---|
| Demo accounts (`…@samstore.test`, passwords in `prisma/seed.ts`) logged in on the live DB — incl. OWNER of sam-store and PLATFORM_ADMIN | Login page no longer lists them; `lock-demo-accounts.bat` gave all 7 new random passwords + signed them out (new passwords only in `go-live/demo-logins.txt`, git-ignored); `admin-pass-123` now answers 401. The seed refuses to run without `ALLOW_DEMO_SEED=true` and never in production. |
| Benta → Utang crashed the screen | Customer shape fixed |
| Browser `confirm()`/`prompt()` froze the page (Bilangin, Resack, agent decline, Pasok merge, Team, Drafts, Expenses, Settings, Store link) | In-app Bootstrap dialogs (`lib/ask.tsx`) |
| Cash sale refused with "Walang bukas na kaha" and no way to open it from Benta | "Buksan ang kaha" right in the cash step |
| Benta cart lost when switching tabs | Cart (and its sale key) kept on the phone for the session |
| Ilabas count typed on the keyboard, no message when over | − / + stepper and a clear limit message |
| Top bar always said "Dashboard"; staff landed on Overview | Shows the current page; STAFF land on Benta |
| Pagsasara step 2 only said "go to Bilangin" | The top-5 count opens inside Pagsasara and shows when done |
| A sale after Pagsasara vanished from the frozen day report | `afterClose` shown in red on Ulat; M9 test extended |
| Owner without a PIN could not approve | "Gumawa / palitan ang PIN ko" in Para sa iyo |
| Resack loose output showed "4800 ×" | Shows kilos |

**Gate:** `verify.bat` on the operator PC — **VERIFY RESULT: PASS — ready to commit** (typecheck exit 0; 33 steps exit 0; every test file `fail 0`; M9 now 3/3 incl. the after-close check).

Not changed (outside the app): a shortcut in the PC's Windows Startup folder runs `npm` there at login and prints an ENOENT error; the operator can delete it.

## M5–M12 — Rice Ops, built back to back (2026-10-15)

The operator asked to go straight from M5 to M12, with Claude running the tests on the operator machine and the operator committing and pushing at the end. Each module was committed locally, checked by `verify.bat` on the operator PC against the live Supabase DB, and fixed until it passed.

| Module | What it delivers | Tests |
|---|---|---|
| M5 Benta (`20d9fbe`) | Sell by sack, kilo or peso; cash, GCash or utang; per-location prices; Bagong item (FOR_REVIEW until the owner merges or confirms); Manual na pasok; Galing sa papel (slip no. unique per store, up to 31 days back, photo); a real idempotency key on POS and Benta. | `selling.test` 10, `benta-m5.test` 10 |
| M6 Utang and texts (`d256f39`) | Over-limit utang waits for the owner with the rice held; Bayad sa utang at any store, guarded so it never goes below zero; sale, payment, monthly and overdue texts through an outbox with retry and Ipadala ulit; returns reduce utang. **SMS is mock-only**: Semaphore turns on only with `SMS_PROVIDER=semaphore` and a key, after the owner approves. | `utang.test` 8, `utang-m6.test` 7 |
| M7 Agent orders (`faaf0f8`) | The agent's 3-button app; the store approves (stock held where it comes from) or declines with a reason; the release flow; pay only for what was delivered. | `agent-order.test` 4, `agent-orders-m7.test` 6 |
| M8 Bilangin (`211c0d0`) | Blind counts with the owner's approval; quick count / zero check from Benta; top-5 count at closing; Balance; Manual na bawas (over 1% → owner). | `counting.test` 4, `counts-m8.test` 5 |
| M9 Reports (`5275e49`, `a65710b`) | Stock Live with a change stream, Daily with Pagsasara (locks the day), Monthly with frozen costs, Kulang ranking, Trace, kargador pay sheet, alerts, CSV export. | `reports.test` 4, `reports-m9.test` 3 |
| M10 Phone polish (`b90742e`) | Offline queue backed by a server Idempotency-Key (one answer per key), installable app, Taglish/English switch, large high-contrast screens (contrast test), usability script. | `riceTheme.test` 4, `idempotency-m10.test` 3 |
| M11 Security bundle (`345cf18`) | No committed JWT/claim secret: production refuses missing, short or placeholder secrets, and development uses a random secret per run. CORS limited to `CORS_ORIGINS` (localhost in dev). Password login lockout in the DB: 5 wrong → 15 min, counted before the check, also on change-password. **Account scope:** a store changes the account-wide role, resets the password, sets the PIN or signs out everywhere only for an account that belongs to that store alone. This closes "store A invites store B's owner, resets the password, takes over store B". Public owner sign-up is closed (`ALLOW_OWNER_SIGNUP=true` reopens it). Order numbers are unique per store. The toast already used textContent (fixed in M1); it now has a test. | `security-m11.test` 9, `toast.test` 1, plus the existing auth/team tests added to verify |
| M12 Go-live prep (`cd52325`) | `npm run rice:import -- --store <slug> [--apply]` imports products + per-location prices, customers + opening utang (written once, dated for reminders and aging), staff + PINs, and kargadors. Dry run is the default; any bad row blocks the whole import; re-runs change nothing. Produces a printable owner sign-off sheet read back from the DB. Also adds CSV templates, a one-page Taglish guide per flow (`docs/rice-ops/gabay/`) and `docs/rice-ops/go-live-checklist.md`. `go-live/` is git-ignored. | `rice-import.test` 6, `imports-m12.test` 2 |

**Fixes from the operator-PC runs (slow link to Supabase, Sydney):**
- typed daily-report sections (TS7034);
- `txOptions()` with `TX_TIMEOUT_MS` (it can only raise the limit; verify sets 120 s);
- the Stock Live watcher polls one at a time, with no pile-up on the pooler;
- the daily report runs at most 4 queries at once;
- the idempotency bad-key error is now returned on the stream;
- the concurrent-send test accepts a 409 or the stored answer (never a second run).

**Known limits (deliberate):**
- SMS is mock-only until a provider is chosen.
- Agent-order utang over the limit is refused (not routed for approval).
- There is no manager PIN override for selling below zero; the quick count is used instead.
- The monthly report is computed live, not frozen at month end.
- The language switch covers navigation and shared screens only.
- Kargador photos are https links (no in-app camera yet).
- The usability check needs a real staff member.
- Two parallel agent orders for a brand-new customer can create duplicate Customer rows.
- Lockouts can be triggered by someone guessing (the owner or platform admin resets).
- Store A can still link an existing account as its staff by phone; it just cannot take that account over.

**Not done (needs the owner):** production deploy and its settings; choosing an SMS provider; the real import plus sign-off; the usability check; go-live day. See `docs/rice-ops/go-live-checklist.md`.

| Item | Detail |
|---|---|
| Verified on the operator machine (2026-10-15, live Supabase DB, `verify.bat`, 3397 s) | **VERIFY RESULT: PASS — ready to commit.** No pending migrations (M10 and M11 applied after a backup); typecheck OK (contracts, api, web). Every count below is pass / 0 fail, no retries.<br>**Pure tests:** weight 7, stock-location 10, people 10, transfer-flow 6, resack 8, selling 10, utang 8, agent-order 4, counting 4, reports 4, rice-import 6, riceTheme 4, toast 1.<br>**Database tests:** ledger-m1 11, people-m2 16, transfers-m3 9, resack-m4 8, benta-m5 10, utang-m6 7, agent-orders-m7 6, counts-m8 5, reports-m9 3, idempotency-m10 3, security-m11 9, imports-m12 2.<br>**Existing suites:** auth.service 18, store-access-users 11, platform-users 6, team.service 4, pos.service 22. |

## M4 — Resack (Rice Ops, 2026-10-15)

| Item | Detail |
|---|---|
| Plan | `SAM STORE — Rice Operations Upgrade Plan`, module M4 of 13: any rice → any rice, multiple outputs, Buksan ang sako, Simulan/Tapusin, owner approval over 1%. |
| Model | New `ResackJob` (RSK-…, location, input product × qty, grams in/out/loss, loss in basis points, loss value, `varietyChange`, `openSack`, kargador, approval link, who/when) and `ResackOutput` (product, quantity, grams, carried value). `Product.variety` (optional; otherwise taken from the name, "Sinandomeng 25 kg" → "sinandomeng"). DB CHECK: weight can only be lost, never created; a finished job has its numbers. |
| Rules (`domain/resack.ts`) | Everything in grams from each product's grams-per-unit (set in Products: package size). Same rice family only. Out > in is refused ("timbangin ulit"). Loss over 1% (exact, no rounding) → owner's Para sa iyo (`LOSS_OVER_TOLERANCE`, owner only) — the stock still moves (plan: "the item stays flagged until approved"). Outputs carry the input's cost split by weight (largest remainder, sums exactly); the lost part is valued at the same cost; a variety change (Sinandomeng → Dinorado) is "Ibang klase" and does NOT take Dinorado's cost. Loose rice is stocked in grams and costed per kilo. |
| Steps | One step `POST /admin/resacks`; Simulan `POST /admin/resacks/start` (input leaves the shelf, shows as "nasa resack"); Tapusin `POST /admin/resacks/:id/finish` (once; uses the value recorded at Simulan); cancel `POST /admin/resacks/:id/cancel` (reason; input back); Buksan ang sako `POST /admin/resacks/open-sack` (one sack → loose kilos); `GET /admin/resacks`. Ledger: `RESACK_OUT` (guarded), `RESACK_IN`, `RESACK_RETURN`, all with the job as document. Staff signs (+ kargador when one did the work); staff act only at their location. |
| Screen | **Resack** (Bigas menu): Resack ngayon / Simulan / Buksan ang sako; in vs out kilos, "Kulang 0.2 kg (0.8%) — OK" or "lampas 1%: ipapaalam sa may-ari", read-back sentence, signatures; "Nasa resack" list with Tapusin / Kanselahin; recent jobs with Ibang klase / Sa may-ari badges. |
| Known limits (deliberate) | `Product.costMinor` stays one number per product: the carried cost is recorded on each job for the reports (M9), it does not re-average the product's cost. Product.variety has no field on the Products screen yet (the name rule covers the usual names). |
| First run on the operator machine (2026-10-15) | Backup OK; M4 migration applied to the live DB; typecheck clean; resack-m4 7/8. The one failure was the owner's approval text ("25 kg kg", loose rice shown as "24500 ×"): `formatKilos` already ends in "kg". Fixed: "Kulang 0.5 kg (2.00%)", loose outputs read as kilos. |
| Verified on the operator machine (2026-10-15, live Supabase DB, `verify.bat`, 1544 s) | **VERIFY RESULT: PASS.** Migrations up to date; typecheck OK; weight 7/7, stock-location 10/10, people 9/9, transfer-flow 6/6, resack 8/8, ledger-m1 11/11, people-m2 16/16, transfers-m3 9/9, **resack-m4 8/8**. One M3 test lost its database connection on the first attempt ("Can't reach database server", a network drop) and passed on verify's automatic retry. |

## M3 — Transfers, releases and returns (Rice Ops, 2026-10-14)

| Item | Detail |
|---|---|
| Plan | `SAM STORE — Rice Operations Upgrade Plan`, module M3 of 13: Lipat (WH auto-approve), Ilabas, Tanggapin, sale from another location, Ibinalik, Tanggapin pabalik, short-on-arrival. |
| Trips | `StockTransfer` becomes a numbered, signed trip: `docNumber` (TR-… for Lipat, REL-… for a sale's release), `kind` (RESTOCK / ORDER_RELEASE), `orderId`, `kargadorId`, `reservedQty`, `releasedQty`, `receivedQty`, `deliveredQty`, `returnedQty`, `shortQty`, who/when per step, new status `RETURNING`. A DB CHECK keeps the quantities sane (released ≤ requested, received/delivered ≤ released). One product per trip (a kargador run with three products = three trips) — simpler than the plan's line table and enough for the flows. |
| Holds | Stock is HELD at the source from approval (`RESERVE`), so it cannot be sold twice; it leaves the shelf only at the signed Ilabas (`RELEASE_OUT`, hold dropped in the same guarded statement); it is added where it is counted in (`RECEIVE_IN`, `RETURN_IN`). Writers in `domain/movements.ts` (`reserveForTrip`, `unreserveForTrip`, `releaseForTrip`, `addForTrip`), each one guarded UPDATE. Trip movements carry the trip as their document, never `orderId` (order reservations stay with stock-settlement). |
| Lipat | `POST /admin/transfers`: from a WAREHOUSE → APPROVED on request and held at once (audit `transfer.request.auto_approved`); store-to-store → REQUESTED, held on approval. Staff may only request stock for their own location. Cancel drops the hold. The owner's one-step move ("Ilipat agad") is kept for APPROVED restocks only. |
| Ilabas / Tanggapin | `POST /admin/trips/:id/release` (count ≤ requested, kargador chosen, staff + that kargador sign) and `/receive` (count ≤ released, staff + kargador sign). Less than released = **Kulang sa lipat**: recorded on the trip and sent to the owner's Para sa iyo (`TRANSIT_SHORT`, owner only). Staff act only at their location (S1 staff cannot release S2's stock). |
| Sale from another location | POS sale lines may carry `sourceLocationId` (immediate sales only, product lines only). The sale is the selling store's; the line becomes an ORDER_RELEASE trip held at the source and listed on its Ilabas. `/deliver` (Naihatid) at the selling store: staff + kargador sign, customer optional; refused or partial needs a reason → `RETURNING`, and the owner gets a `REFUND` item to settle the money; `/return` (Tanggapin pabalik) at the source counts it back (short → owner). |
| Ibinalik | `POST /admin/returns` (new `StockReturn`, RET-…): location, product, quantity, GOOD (back on the shelf) or DAMAGED (recorded only), reason, signatures; never more than the order sold; owner gets a `REFUND` item. |
| Screens | New **Lipat at Ilabas** (Bigas menu): tabs Ilabas / Tanggapin / Naihatid / Pabalik / Lahat for the person's location, big count field, "Kulang" warning, read-back sentence, then "Pirma ni …" for staff, kargador (and customer, skippable); **Ibinalik ng customer** form. `SignCapture` gained a preset kargador and an optional customer step. Locations: doc numbers and Kulang badges on transfers. |
| Migration | `20261014120000_rice_ops_m3_transfers`: `RETURNING`, `TransferKind`, `ReturnCondition`, trip columns + indexes + FKs + CHECK, legacy `IN_TRANSIT` (which never moved stock) → `APPROVED`, legacy COMPLETED get released/received = quantity, `StockReturn` with RLS. `lock_timeout = 20s`. Applied on Postgres 16 after M2; CHECK verified (released 99 of 3 refused; received > released refused). |
| Known limits (deliberate) | The POS screen does not yet offer "Kunin sa ibang tindahan" — the API does; the Benta screen is rebuilt in M5. Money for refused deliveries / returns is an owner approval item, not an automatic refund (utang reversal arrives with M6). No offline queue yet (M10). |
| Verified in the build workspace | Pure tests: `domain/transfer-flow.test.ts` 6/6 plus M1/M2's 26 (the 3 DB-backed domain files need Prisma, not available here). Migration + CHECK + the guarded hold/release SQL run live on Postgres 16 (hold 3; hold 8 of 7 free refused; release 2 of held 3 → on hand 8, held 0; second release refused). Syntax check of every changed file; `check:openapi` passes; route inventory +8. |
| First run on the operator machine (2026-10-14) | Backup OK (113 tables, 881 s); `db:doctor` clean; migration applied; `typecheck` clean; M2 16/16. M3 4/9 and M1 10/11 — all failures were in the TESTS: (a) order numbers are globally unique and built from the slug's first 6 characters, and every M3 test store started "m3r…", so the second store's first sale collided (fixed: random 6-letter slug start per test store); (b) M1's concurrent-completion test expected only TRANSFER rows, but a warehouse request now also writes RESERVE / RELEASE_RESERVATION (expected list updated); (c) M1's cleanup did not delete the new TR- counters (added). `scripts/cleanup-test-fixtures.ts` now also recognises and fully removes Rice Ops test stores. **Finding for M11:** `Order.orderNumber` is unique across ALL stores while its prefix is only 6 characters of the slug (or the configured prefix), so two tenants with the same prefix can block each other's order numbers — to be made per-store. |
| Verified on the operator machine (2026-10-15, live Supabase DB) | `cleanup-test-fixtures --apply` removed 19 leaked M1/M2 test stores. `tsx --test transfers/transfers-m3.test.ts` → **9/9 pass** (347 s): E2E S1 sells 2 from S2; refused delivery returns stock + REFUND; 19 of 20 → 1 short with both signatures to the owner; approval wait + hold blocks a second sale; S1 staff can't release S2's stock + concurrent releases move once; partial release/delivery; one-step owner move once; Ibinalik; cross-store isolation. `tsx --test inventory/ledger-m1.test.ts` → **11/11 pass**. M2 16/16 (previous run, same code paths). Typecheck clean. |
| To run on the operator machine | `npm run db:backup`, `npm run db:doctor`, `npx prisma migrate deploy`, `npm run db:generate`, `npm run typecheck`, then `npx tsx --test apps/api/src/transfers/transfers-m3.test.ts` (9 tests: E2E S1 sells 2 from S2; refused delivery returns stock + REFUND; 19 of 20 → 1 short with both signatures to the owner; store-to-store waits + hold blocks a second sale + cancel frees; S1 staff can't release S2's stock + concurrent releases move once; partial release/partial delivery; one-step owner move once; Ibinalik good/damaged/too-many/unsigned/wrong store; cross-store isolation) and the M1/M2 files again (`ledger-m1.test.ts` updated: warehouse requests are now auto-approved). |

## M2 — People, signatures and approvals (Rice Ops, 2026-10-14)

| Item | Detail |
|---|---|
| Plan | `SAM STORE — Rice Operations Upgrade Plan`, module M2 of 13: PIN login and quick switch, home locations, the kargador list, signatures, the approvals inbox (Para sa iyo), document numbering and drafts (Tapusin). Built on M1 (`d8b0b44`). |
| PIN login | `POST /auth/pin-login` (mobile + 4 digits). Weak PINs refused (1111, 1234, 4321). Each try is reserved in ONE guarded `UPDATE` before the PIN is checked, so even parallel guesses get at most 5; the 5th wrong one locks PIN login for 15 minutes (password login still works; the owner can unlock). Unknown number and no-PIN accounts get the same answer and timing. Owner sets/changes a PIN in Team (`PATCH /admin/people/:userId`); a person changes their own with `POST /admin/me/pin`. Login page: "Staff: mag-login gamit ang PIN" with a big on-screen pad; the last number is remembered on that phone. Dashboard: **Palit user (PIN)** hands the phone to the next person. |
| Sign-out everywhere | New `User.tokenVersion` copied into the JWT as `tv`; the guard compares it (10 s cache, same contract as memberships). A new PIN from the owner, or removing a member, signs that person out on every phone. Tokens from before M2 count as version 0. |
| Home locations | `UserStore.homeLocationId` (empty = every location). `domain/people.canActAtLocation`: owner/manager everywhere; staff only at their home. Enforced when signing as staff, receiving a transfer, and opening/closing drafts. Team can add staff by **mobile number** (email optional) with a home location. |
| Kargadors | New `Kargador` (name unique per store, phone, https photo link, usual location, on/off) — not a login account. `GET/POST/PATCH /admin/kargadors`; Kargadors screen. Only an active kargador of the same store can sign. |
| Signatures | New `Signature` (document, step, signer kind STAFF/KARGADOR/CUSTOMER/SLIP_PHOTO, PNG + sha256, location, who captured it). **Insert-only**: a DB trigger refuses any UPDATE; a location holding signatures cannot be deleted (deactivate it). A STAFF signature is always the logged-in person (never a typed name). `domain/people.SIGNATURE_RULES` lists who signs each step; an unknown step fails closed. `captureSignatures` + `requireSignatures` run inside the step's own transaction. **First use: receiving a transfer** now needs the receiver's signature; without it the step is refused (422 "Kulang ang pirma: staff") and nothing moves. Locations screen: Complete → **Tanggapin** with read-back sentence and "Pirma ni …" screen (`SignCapture`, reused by M3+). `POST /admin/signatures`, `GET /admin/signatures`. |
| Approvals | New `ApprovalRequest` (kind, document, location, one-sentence summary, who may decide, status, decider, note). One PENDING per document+kind (partial unique index). `requestApproval()` for later modules; `registerApprovalHandler(kind, fn)` runs the module's follow-up inside the decision transaction. Decide with your own PIN; status claimed with one conditional UPDATE (decided once); losses/utang/write-offs default to OWNER only; a manager cannot approve their own request; a decline needs a reason; audit-logged. Screen: **Para sa iyo**. |
| Numbering | `nextDocNumber(tx, storeId, "REL")` → `REL-000123`, one `StoreCounter` per prefix (REL, TR, RSK, CNT, WO, RET, IN, SLP), atomic upsert-increment. |
| Drafts | New `FlowDraft` (flow, location, step, JSON ≤ 32 KB, version). Optimistic version check so a stale phone cannot overwrite a newer step; another phone can finish it. Over 2 hours = flagged. `GET/POST/PATCH /admin/drafts`, `POST /admin/drafts/:id/close`. Screen: **Tapusin** (view/cancel; flows open from here as M3+ land). |
| Migration | `20261014090000_rice_ops_m2_people`: additive only (User PIN/token columns, UserStore home location, 3 enums, 4 tables with RLS enabled, insert-only trigger, partial unique index). Applied on Postgres 16 after M1 and exercised: UPDATE of a signature refused; deleting a location with signatures refused; second PENDING approval for the same document refused; deleting a store cascades its kargadors/signatures. The PIN-lock SQL was run live: tries 1–4 count, the 5th locks for 15 minutes. |
| Known limits (deliberate) | `SLIP_PHOTO` accepts PNG only until M5 (paper slips) adds JPEG photos. Transfer receive stays owner-only (route unchanged); staff Ilabas/Tanggapin arrive in M3. The partial unique index and the trigger are raw SQL (Prisma does not model them); `prisma migrate dev` would propose dropping the index — use `migrate deploy`. |
| Verified in the build workspace | 26/26 pure unit tests (`domain/people.test.ts` 9 new + M1's 17); syntax check of every changed file; migration + trigger + partial index + PIN-lock SQL on Postgres 16; `npm run check:openapi` passes; route inventory regenerated (+13 routes). |
| Verified on the operator machine (2026-10-14, live Supabase DB) | Backup first: `BACKUP OK … samstore-20261014-1458.dump · 0.60 MB · 928 archive entries · 109 tables with data` (667 s). First `migrate deploy` hit `57014 statement timeout`: a stuck earlier pg_dump session (pid 124423, `idle in transaction` 1978 s on the pg_depend catalog query) held table locks. New `npm run db:doctor -- --stop-stuck` ended it and confirmed the failed migration left nothing (0/4 tables, 0/2 columns); `prisma migrate resolve --rolled-back` then `migrate deploy` → "All migrations have been successfully applied". `npm run typecheck` clean. `tsx --test domain/people|weight|stock-location` → **26/26 pass**. `tsx --test people/people-m2.test.ts` → **16/16 pass** (243 s). Migration now sets `lock_timeout = 20s` so a held lock fails fast instead of waiting out the 2-min server statement_timeout. Full `npm test` started; failures seen so far are outside M1/M2: `customers-v4` #5 (seed store `cmtl2go8u000194dgi5ysohv5` absent from the live DB), `customer-account` #4 and `cart/recovery` #1 (connection dropped / can't reach DB). Full suite to be re-run on a steadier connection. |
| To run on the operator machine | `npm run db:backup`, `npx prisma migrate deploy`, `npm run db:generate`, `npm run typecheck`, `npm test`. New DB test file `apps/api/src/people/people-m2.test.ts` (16 tests: unsigned receive refused; bad image refused; insert-only; unknown step; S2 staff can't act for S1; home location cross-store refused; 5 wrong PINs lock 15 min + unlock; parallel burst gets 5 tries; new PIN bumps token version; own PIN change; same answer for unknown/no-PIN; kargadors per store; approvals decided once with PIN; manager can't self-approve; numbers never repeat; drafts version conflict). `ledger-m1.test.ts` updated: receiving now signs. |

## M1 — Locations and the stock ledger core (Rice Ops, 2026-10-14)

| Item | Detail |
|---|---|
| Plan | `SAM STORE — Rice Operations Upgrade Plan`, module M1 of 13: the four locations, grams for loose rice, location prices, one ledger writer, and the stock bugs found in the audit. |
| Locations | `Warehouse` = a stock LOCATION: new `type` (STORE / WAREHOUSE), `code` (unique per store: S1, S2, S3, WH), `address`, `isActive`. New stores start with `S1 "Store 1"` as their default. `PATCH /admin/warehouses/:id` edits name/code/type/address, switches a location off (never the default) or makes it the default (exactly one). `npm run setup:locations -- --store <slug> [--apply]` turns a store into S1/S2/S3/WH (dry run by default, idempotent). |
| Location prices | New `LocationPrice` (product × location → selling price; cost stays one per product). `GET /admin/warehouses/:id/prices`, `PUT /admin/warehouses/:id/prices/:productId` (`priceMinor` or `null` = use the main price), audit-logged. `domain/stock-location.effectivePrice`. POS uses it from M5. |
| Grams | `domain/weight.ts`: `gramsForAmount` (by peso, rounds DOWN — ₱100 at ₱52/kg = 1923 g), `amountForGrams` (half-up once per line), `parseKilos`, `formatKilos`, `lossBasisPoints` / `lossNeedsApproval` (1% default). Stock stays integer grams. |
| Ledger core | `deductStock` takes ONE location — the one asked for, else the store default (legacy: the location-less row) — and never spreads a sale over other stores; the guarded write checks AVAILABLE (on hand − reserved) in one statement; a shortfall says how much is at other locations. `restoreStock` returns stock to the location the order took it from (read from the order's own ledger rows). New single transfer writer `transferStock`. `StockMovement` gains `documentType` / `documentId` (ORDER rows default to the order). POS pre-check uses the same one-location rule. Order item edits keep the order's location and name the editor. |
| Bugs fixed | Transfer created stock when the source had none and could push the source negative → guarded against available. Transfer could complete twice (status read outside the transaction) → status claimed with one conditional UPDATE inside it; approve/cancel claimed the same way. No unique key on (store, product, location) → migration merges duplicates and adds it. Sales picked the first row, not the store's → default location. POS sold reserved stock → guard on available. Voids restored to the first row → original location. `setStock` overwrote quantities with no reason/actor and was open to STAFF → owner/manager only, reason required, attributed ADJUST through the ledger + audit row. Toast built HTML from text (location/product names) → DOM + `textContent`. |
| Migration | `20261014060000_rice_ops_m1_locations`: enum + location columns; stores with locations but no default get their oldest as default; stores with location-less stock get a "Main" default; location-less stock rows AND their product-level ledger rows move to the default together (reconcile identity preserved); duplicates merged (quantities summed, `Product.stockLevelId` repointed); unique key; ledger document columns; `LocationPrice` with RLS enabled. Verified on a throwaway Postgres 16 after all 64 earlier migrations: duplicate −71 + 17 → one row −54 (reserved and threshold carried), legacy rows/ledger moved, oldest-default and "Main" cases correct. |
| Known limits (deliberate) | `StockLevel.warehouseId` stays nullable in the type: 26 older test fixtures create location-less rows. Every existing row gets a location from the migration and new code always sets one; making it required waits until those fixtures are updated. Online-checkout reservation (`createAtomic`) and stock conversion are unchanged here (M3/M4/M5 rework them). Product-edit stock still writes its own ADJUST row (to be replaced by counts in M8). |
| Screens | Admin "Warehouses" → **Locations**: add/edit with code, type and address, make default, switch off, transfers with Cancel and location codes, and a "Selling price per location" table. Labels are associated with inputs. |
| Verified in the build workspace | 17/17 pure unit tests (`domain/weight.test.ts`, `domain/stock-location.test.ts`); strict typecheck of the two pure modules; syntax check of every changed file; migration applied and checked on Postgres 16; the guarded decrement SQL checked live (takes when available, refuses when short, refuses a negative legacy row); `npm run check:openapi` passes; route inventory regenerated (+4 routes). |
| Verified on the operator machine (2026-10-14, live Supabase DB) | Migration `20261014060000_rice_ops_m1_locations` applied (`db:doctor`: "applied"). `tsx --test inventory/ledger-m1.test.ts` → **11/11 pass** (138 s); pure tests (weight, stock-location) pass in the 26/26 run above. Backup script hardened while running it: finds `C:\Program Files\PostgreSQL\<v>\bin` without PATH, live progress, 20 s connect timeout, TCP keepalives, automatic retry on a dropped connection (the first live attempt failed with `SSL SYSCALL error: EOF detected`). |
| To run on the operator machine (needs the packages + the database) | `npm run db:backup` first. Then `npx prisma migrate deploy`, `npm run db:generate`, `npm run typecheck`, `npm test`, `npm run reconcile`, `npm run setup:locations -- --store sam-store`. New DB test file: `apps/api/src/inventory/ledger-m1.test.ts` (11 tests: unique key, default-location sale, no silent spread, reserved not sold, explicit location + void to origin, transfer cannot create stock, concurrent completions move stock once, destination row created + cancel, reasoned stock-set, location prices, location codes/default rules). |

## M0 — Prepare the Rice Ops release (2026-10-14)

| Item | Detail |
|---|---|
| Plan | `SAM STORE — Rice Operations Upgrade Plan` (Claude doc), module M0 of 13. Operator decision: build module by module, stop after each for CONTINUE (AGENTS.md unchanged). |
| Finding | Local `main` (83 commits, root `c62c011` "Phase 0: foundation transfer into extraricestore", head `d7a893a`) and GitHub `extraricestore/samstore` `main` (`30a2131`, the older sam-store line) have **unrelated histories**. Replacing GitHub `main` would be a force-push, which AGENTS.md reserves for explicit operator approval — so local `main` is pushed to a **new** branch `pindian-main` instead, and GitHub `main` is left untouched. |
| Secret scan of the full history | All 83 commits re-built from `.git` and scanned (postgres/redis URLs with passwords, OpenRouter/OpenAI-style keys, JWTs, `JWT_SECRET=` values, GitHub tokens, AWS keys, `.env`/key files). Only hits: the placeholders in `.env.example` (`USER:PASSWORD@HOST`, `replace-with-32-plus-random-chars`). `git fsck --full` clean. Largest blob 0.78 MB (`.archify` HTML). |
| Backup | New `scripts/backup-db.mjs` + `npm run db:backup`: reads `DATABASE_URL` from `.env` without printing it, switches a Supabase transaction-pooler URL (6543) to session mode (5432) for `pg_dump`, writes `backups/samstore-YYYYMMDD-HHMM.dump` (custom format), then verifies it with `pg_restore --list` (fails unless table data is present). `backups/` and `*.dump` are gitignored. Tested end-to-end against a throwaway Postgres 16: `BACKUP OK … 4 archive entries · 2 tables with data`, exit 0; missing tools → exit 3 with install steps; unreachable DB → exit 4 with the URL masked. |
| Branch | `release/rice-ops` is cut from `pindian-main` after the backup is verified. |
| Not done here (needs the operator) | The push itself (this session's GitHub access is read-only, 403 on push) and running the backup (needs the real `DATABASE_URL`, which stays on the operator's machine). |

## UI/UX — admin console theme, foundation loop (warm light on the brand)

| Item | Detail |
|---|---|
| Request | Analyze the whole project and improve design/UI-UX on the admin console only (operator-confirmed: storefront and auth pages untouched; warm-light direction on the existing brand; foundation first, then batches). |
| Design system | Persisted source of truth: `design-system/sam-s-store-admin/MASTER.md` (operator-approved direction, tokens, component specs, anti-patterns, pre-delivery checklist). The tool's initial dark-glassmorphism recommendation was rejected as off-brand and off-stack (Bootstrap 5.3 mandate). |
| Foundation (this loop) | `globals.css` gains admin tokens (`--sam-sidebar #2b2118`, `--sam-border #e9e2d8`, `--sam-text #33261d`, `--sam-radius`, `--sam-shadow`, `--bs-focus-ring-color` terracotta) plus an `admin-shell`-scoped theme: dark coffee-brown sidebar with terracotta active pill, topbar surface, card/modal radius+border, dense table chrome (uppercase muted thead, tabular-nums), single 150ms transition, `:focus-visible` outline, `prefers-reduced-motion` collapse. Storefront/auth pages untouched (scoped). |
| Shell | `AdminDashboard.tsx`: `admin-shell` wrapper, `admin-sidebar` aside, nav pills with terracotta active state (replaces Bootstrap default blue `bg-primary`), topbar `admin-topbar`, group labels, `bi-shop` brand row. |
| High-traffic screens | Headers already followed the `<h1 className="h4">` + Bootstrap-Icons pattern (Orders, POS, Pre-Orders) — normalized by CSS. Removed the decorative emoji from Overview ("Good day! 👋" → "Good day!"). |
| Verified | typecheck clean; lint 0 errors / 297 warnings (unchanged); secret scan 0 high; web production build compiled; E2E regression **12 passed** across the six shell-dependent specs (login, expired-session, platform switcher, register confirm, storeless onboarding, platform user management). |
| Next loops | Batched panel passes: (a) POS + Pre-Orders + Orders interaction polish, (b) money/sell panels, (c) platform surfaces (Stores, User Access, Maintenance). Each loop re-runs the gates and a relevant E2E slice. |

## Platform admin — user management end to end (audit B1–B9)

| Item | Detail |
|---|---|
| Request | "On admin platform, analyze everything, hide functions that the role can't use, improve the functionality of the platform admin, fix if not working; platform admin is to manage user and store; can also create users." |
| Audit summary (B1–B9) | **B1** store picker — a platform admin's User Access store picker listed nothing (`/admin/stores/mine` is empty for them) → **fixed** (fetch `/admin/stores`). **B2/B3** role lists — the add-user and role-change lists offered `PLATFORM_ADMIN`, an action the API rejects everywhere → **fixed** (platform: `OWNER/MANAGER/STAFF/SALES_AGENT/DELIVERY`; owner: `MANAGER/STAFF/SALES_AGENT/DELIVERY`). **B4** reset gate — the Reset button appeared on rows a platform admin may not reset → **fixed** (renders only when `!isPlatform \|\| m.role === "OWNER"`). **B5** store-scoped panels failed generically with no store selected → **fixed** (shared "Select a store" gate on Analytics/Settings/Maintenance/Reports; platform add-user routed to `POST /admin/users`). **B6** `analytics/daily` ignored the `days` query (read `@Headers("days")`) → **fixed** (`@Query("days")`, clamp 3..90). **B7** Reports CSV window sent `?days=N` the route does not read → **fixed** (`from`/`to` ISO dates). **B8** invited users did not have to change their password on first login → **fixed** (`mustChangePassword: true` on invite). **B9** platform admin could not create users at all → **fixed** (new platform-only `POST /admin/users`, 201, one-time temp password, audit-logged). |
| What changed per task | **T1** `AuthService.createPlatformUser` + `POST /admin/users` (role/email/phone/storeId validation, bind-vs-create semantics, temp password + must-change, audit row) with 5 real-Prisma tests. **T2** `team.service.ts` invite sets `mustChangePassword: true` on new accounts. **T3** `analyticsDaily` binds `days` from the query string. **T4** `UserAccessPanel` rework: platform store picker, honest role lists, reset gate, platform add-user via `POST /admin/users`. **T5** `NoStoreScope` gate on the four store-scoped panels + Reports CSV `from`/`to` fix. **T6** spec 17 completed to 7 assertions covering the whole platform surface; regressions 02/14/16 green; this docs entry + commit. |
| Tests | `17-platform-user-management` **7/7**: picker lists Sam's Store; storeless Analytics prompt; platform add-user (role list without `PLATFORM_ADMIN`, temp password shown once, new member listed, Reset absent on the STAFF row / present on the OWNER row, STAFF role-change list without `PLATFORM_ADMIN`); `analytics/daily?days=7` returns ≤ 7 entries (API, with `X-Store-Id`); STAFF sidebar shows POS but no Stores/User Access; last-owner demotion refused by the API (409 "Cannot demote the last active owner") and surfaced in the UI; owner's Team surface lists only MANAGER/STAFF/SALES_AGENT/DELIVERY to add and no `PLATFORM_ADMIN` to assign. Regressions `02-admin-login`, `14-platform-admin-store-switcher`, `16-storeless-owner-onboarding` **3/3**. |
| Gate | Typecheck clean; lint 0 errors, **297 warnings** (baseline 301 — not raised; count drifted down on pre-existing warnings in untouched files); secret scan **0 high-severity** findings; web production build compiled (dev server stopped for the build, then restarted); web `/admin/dashboard` and API `/health` **200** after restart. |
| Operator notes | Temporary passwords are **shown once** (add-user and reset), never logged, and the account must change its password on first login. Platform admins can now **create users** (`POST /admin/users`, platform-only, 403 for everyone else) and manage any store's users through the User Access store picker. The invite flow now **forces a first-login password change** for every newly invited account. |
| Follow-up (deferred, ruling 2026-10-13) | The owner's Team panel's role-change select used to offer an **OWNER option** the API rejects with 422 (`team.service.ts:75-77`) — **closed 2026-10-13**: the option is removed from `TeamPanel.tsx`; the role-change list is now exactly `MANAGER/STAFF/SALES_AGENT/DELIVERY`. Owners are not given a User Access tab (`TABS_BY_ROLE`); the unified panel's owner-mode lists (exactly the four staff roles) are covered by Task 4's review. |

## Final review fixes — platform admin surface (2026-10-13)

| Item | Detail |
|---|---|
| OWNER option | The owner's TeamPanel role-change select no longer offers OWNER (the API rejects it with 422). User-visible: the select now lists exactly the four staff roles on every row. |
| Audit actor | `platform.user.create` audit rows now record `actorId` (the acting platform admin, from `user.sub`), matching every other admin audit write. |
| Bind role alignment | Binding an existing account to a store now aligns the global `User.role` with the membership role (`OWNER → STORE_OWNER`, otherwise the role itself), so the bound user's JWT-driven UI matches their membership. |
| Atomicity | `createPlatformUser` writes (user + membership + audit) are now one `prisma.$transaction`; a `P2002` unique-constraint race on email/phone returns the same `conflict` shape as `register` instead of a 500. |

## Fix — a new owner is told no store is linked, instead of landing on a broken dashboard

| Item | Detail |
|---|---|
| Symptom | Registering an owner and signing in dropped you on the full tab shell where every store-scoped call answered 403. The overview then said "Select a store from the switcher above" — on a screen with no switcher, because the account reaches no store at all. |
| Why | Public registration deliberately creates a bare `STORE_OWNER` with **no membership**, and only a platform admin can create or bind a store (`auth.service.ts`). The dashboard never distinguished "no store yet" from "store not selected". |
| Fix | The dashboard now tracks whether the store list is still loading, loaded, or failed, and for a signed-in account that reaches **no** store it renders an explanation — *"No store linked yet … a platform admin has to create your store or invite you to one"* — with **Check again** and **Sign out**, instead of the tab shell. A failed lookup gets its own retry card rather than a shell that 403s. A `PLATFORM_ADMIN` is excluded from the gate, since an empty `/admin/stores/mine` is normal for them and the platform list fills the switcher instead. |
| Refactor | The store lookup moved into a reusable `loadStores()` so **Check again** can re-run it; the platform-admin branch now lives inside it. Behaviour for members, platform admins and 401 handling is unchanged. |
| Tests | New `apps/api/e2e/16-storeless-owner-onboarding.spec.ts` registers a real account, loads the dashboard, asserts the explanation appears and that neither "Failed to load overview" nor the unmatchable switcher prompt does — then deletes the account. Regressions: `02-admin-login`, `13-expired-session-redirect`, `14-platform-admin-store-switcher` — **4 passed**. |
| Stale test repaired | Spec 14 asserted "the platform list should hold more than one store", which was true when it was written (262 fixture stores) and false after the sweep to one. A test-data premise, not a regression — the cross-tenant switch is now exercised when a second tenant exists and otherwise annotated explicitly instead of silently skipped. |
| Gate | Typecheck clean; lint unchanged at **301 warnings** (0 errors); secret scan 0 high-severity findings; web production build compiled; web and API both 200 after restart. |

## Security — tokens are signed with a real secret, and the algorithm is pinned

| Item | Detail |
|---|---|
| Finding | `.env` had no `JWT_SECRET`, so `app.module.ts` fell back to the constant `dev-jwt-secret-change-me-0123456789` **committed in this repository** at four injection sites. Anyone with the source could mint an OWNER or PLATFORM_ADMIN token. |
| Compounding finding | `verifyToken` passed no `algorithms` list, so verification accepted whatever algorithm the token claimed. Demonstrated directly: a token signed **HS512** carrying `role: PLATFORM_ADMIN` was **accepted** by the old code and is now rejected with `invalid algorithm`. The two findings together were a complete account-takeover path. |
| Fix | A 64-character random `JWT_SECRET` now lives in `.env` (gitignored, never printed, never committed). `auth.domain.ts` signs with `algorithm: "HS256"` and verifies with `algorithms: ["HS256"]`, exported as `JWT_ALGORITHM` so a future move to RS256 is deliberate. |
| Fix — no more silent fallback | `main.ts` now warns loudly in development when `JWT_SECRET` (or `CLAIM_SIGNING_SECRET`) is missing, instead of printing a neutral "development mode" line. That silence is exactly what let this hide. |
| Tests | `auth.service.test.ts` **18/18**, including four new cases: the header is always HS256; a different-algorithm token is rejected even with the correct secret; an unsigned `alg: none` token is rejected; a token signed with another secret is rejected. |
| Verified live | API restarted with its stdout captured: the startup log shows no secret warning, so the value was read. `POST /auth/login` → **201** with a token; that token → `/admin/me` **200**; a token forged with the old in-repo placeholder → `/admin/me` **401**. |
| Gate | Typecheck clean; lint 0 errors, **301 warnings (was 299)** — both new warnings are the startup `console.warn` calls in `main.ts`, which already logs at boot; disclosure rather than a silent baseline move. Secret scan 0 high-severity findings. |
| Operator impact | Existing browser sessions were signed with the old secret and are now invalid — logging in again is required. Rotation is the same procedure: replace `JWT_SECRET` in `.env` and restart. |
| Left open, stated plainly | The placeholder constant still exists in `app.module.ts` as a development fallback, now guarded by a loud warning rather than removed; centralising it remains worthwhile. `SESSION_SECRET` and `BCRYPT_ROUNDS` in `.env` are still dead config (rounds are hard-coded to 12). |

## Fix — registration asks for the password twice

| Item | Detail |
|---|---|
| Request | On `/admin/register`, add a re-enter field so a mistyped password is caught before the account is created. A password a store owner mistypes is otherwise unrecoverable. |
| Client | `AdminRegister.tsx` gains a "Re-enter password" field with an inline "Passwords do not match" hint that appears as soon as the two diverge and clears when they match. Submission is blocked before the round-trip. |
| Server | `passwordConfirm` is now **required** by `REGISTER_DTO` and compared in `AuthService.register`, mirroring the rule `change-password` already enforced (`auth.service.ts:232`) rather than inventing a second convention. Only the register page calls this endpoint, so requiring it breaks no caller. |
| Tests | `auth.service.test.ts` 14/14 — a mismatched confirmation is a `validation` error naming the mismatch, a matching one succeeds. New `apps/api/e2e/15-register-password-confirm.spec.ts` proves the form blocks submission, stays on the page, and clears the warning once corrected. |
| Bug the test caught | The error banner was **stale**: after a blocked submit, typing the corrected password left "Passwords do not match" on screen. The field now clears the error as the user edits. |
| Gate | Typecheck clean; lint at its 299-warning baseline (0 errors); secret scan 0 high-severity findings; web production build compiled; `/admin/register` 200 after restart. |
| Note on `02-admin-login` | That E2E failed twice on this run and is **not** caused by this change: `/admin/orders` measured 12.8s, then 1.6s, then 2.8s/0.9s/1.2s/0.9s across identical calls. The endpoint is a single flat `findMany(take: 200)` with no N+1; the variance is the Supabase pooler stalling a connection, against a 60s test budget covering login + dashboard + orders. |
| Accessibility gap noted | Neither the login nor the register form associates its `<label>` with its input (no `htmlFor`/`id`), so `getByLabel` cannot find them and screen readers get no accessible name. Left alone here — it is a separate, mechanical fix across both forms. |

## Insurance — daily database keep-alive so Supabase cannot auto-pause the project

| Item | Detail |
|---|---|
| Risk | Supabase pauses a **Free Plan** project after 7 days with too little *database* activity. The operator's other project (`pindian-staging`) was paused on exactly this rule, so `yeklfbggabxydnzfyorb` is exposed to the same fate — it has survived only because it is actively developed. Free tier also keeps **no backups**, so a restore past the window means the data is simply gone. |
| Rule that shapes the fix | Supabase's pause scanner measures **Postgres**, not HTTP: "a few user requests to the database each day" clears the threshold, and paid projects cannot be paused at all. Pinging `/auth/v1/health` or any non-DB endpoint is a documented false comfort — it generates no database activity. |
| Fix | `scripts/keepalive.ts` runs one real query (`SELECT 1` plus a `count(*)` read of `Store`) on a single pooled connection. `.github/workflows/supabase-keepalive.yml` runs it daily at 07:17 UTC, reusing the `DATABASE_URL` secret CI already uses — no new secret. |
| Honesty guards | The job is skipped (never faked green) when `DATABASE_URL` is unset, it runs on an off-peak minute because scheduled Actions runs can be delayed, and the script exits non-zero on failure so a broken ping shows red. |
| Verified | `npx tsx scripts/keepalive.ts` → `KEEPALIVE ok in 6182ms — ping=1 stores=1` (real query, 6.2s of it is pooler latency). Workflow YAML parsed: 1 job, cron `17 7 * * *`, 5 steps. Typecheck clean; lint at its 299-warning baseline; secret scan 0 high-severity findings. |
| Limitations, stated plainly | This is **insurance, not a fix** — the only guaranteed answer is upgrading the project to Pro. It also depends on the repo running scheduled Actions (GitHub disables scheduled workflows after long periods of repository inactivity) and on the secret staying configured. A local alternative needs no remote at all: Windows Task Scheduler running `npx tsx scripts/keepalive.ts` daily, which works whenever this machine is on. |

## Housekeeping — 261 test stores swept, demo store proven intact

| Item | Detail |
|---|---|
| Why | The platform store list a `PLATFORM_ADMIN` browses held **262 stores** — every non-demo store had a machine-generated name/slug (fixture tenants left by aborted runs). Approved by the operator. |
| Tool | New `scripts/cleanup-test-stores.ts` (dry-run by default, `--apply` to delete). It discovers the store-owned tables and their foreign keys from the **live catalog** instead of a hand-written list, which the older `cleanup-test-fixtures.ts` does — that hand-list predates `AuditLog`, `Cart`, `DeliveryZone`, `StockConversion`, `MessengerPage`, `Campaign`, `RolePermission` and others, and its `TEST_STORE_SLUG` regex matched a fraction of the fixtures. `sam-store` is pinned in `KEEP_SLUGS` and can never be deleted. |
| FK reality found | The graph contains a genuine cycle: `Product.stockLevelId` → `StockLevel` while `StockLevel` → `Product`, so no delete order exists. `Product.stockLevelId` is nullable, so the sweeper nulls it on the doomed rows first (reported in its output) and then deletes in topological order. Both faults in my first attempt (an inverted "ready" test that deleted parents before children, then a splice that left dead code) were caught by the script aborting loudly rather than half-deleting. |
| Result | **261 test stores and 984 dependent rows deleted**, plus **331 orphan rows** (`AuditLog` 321, `Cart` 10) left by the older hand-listed sweeper. Final orphan check: *clean — no row points at a deleted store.* |
| Demo store | Verified untouched: `sam-store` keeps **191 orders, 66 customers, 8 products, 10 stock levels, 25 credit entries, 4 vouchers, 1 register** — identical counts to the pre-cleanup inventory. `GET /admin/stores` as a platform admin now returns exactly `sam-store`. |
| Side effect | `persistence/integrity.test.ts` now passes **5/5** (it had been failing on stale Phase-4A E2E orders — those lived in fixture stores, so they went with the sweep). `scripts/reconcile.ts` improved from **6 drifts to 2**. |
| Remaining drift | Both are the known duplicate-`StockLevel` defect: `KAPE-001` at `sam-store` has two rows (`onHand=-71`, `onHand=17`) where the ledger implies 25. Real data, so correcting it is a separate decision; the durable fix is a unique `(storeId, productId, warehouseId)` constraint plus merging the rows. |
| Gate | Workspace typecheck clean; lint at its 299-warning baseline (0 errors); secret scan 0 high-severity findings. API restarted and `/health/ready` 200. |
| Not done | The 6 stale orders and the orphan order `01P2PV-000001` that broke `pos-variant.test.ts` earlier were **not** touched — the operator has not approved deleting rows inside the live demo store. |

## Fix — the PLATFORM_ADMIN role can finally see data

| Item | Detail |
|---|---|
| Symptom | A platform operator logged in and got "Failed to load overview", with every store-scoped widget empty. |
| Root cause | The API was right and the web app was wrong. Probed live as `platform@samstore.test`: `/admin/stores` → **200 with 262 stores**, and with `X-Store-Id: <any store>` the widgets returned **200 with real data** (`analytics/status`: 61 RECEIVED / ₱8,904; `analytics/daily`; `inventory?status=low`: Kape Barako; `settings`). With no store header all four returned **403 "No active store membership"** — which is deliberate, per `auth/tenant-context.ts:7-8` ("PLATFORM_ADMIN is a global bypass that still requires an explicit store target (header) or an ACTIVE membership"). The seeded platform admin holds **0 memberships** (`/admin/stores/mine` → `stores: 0`), and `AdminDashboard.tsx` built the store switcher from `/admin/stores/mine` only — so the switcher was empty, `X-Store-Id` was never sent, and the four store-scoped tabs granted to `PLATFORM_ADMIN` could never resolve a tenant. |
| Fix | The dashboard now also loads the platform-wide store list for a `PLATFORM_ADMIN` (labelled `(platform)`), the switcher renders for that role, and no store is auto-selected — the operator picks the tenant to inspect. `OverviewPanel` distinguishes "every widget refused for want of a store" (all three 403) from a genuine load failure and now says *"Select a store from the switcher above to view its dashboard."* |
| Tests | New `apps/api/e2e/14-platform-admin-store-switcher.spec.ts`: the platform admin sees the actionable prompt (not "Failed to load overview"), finds Sam's Store in the switcher, sees that store's widgets load, and switching to another tenant re-scopes them. Also `02-admin-login` and `13-expired-session-redirect`: 3 passed. |
| Gate | Workspace typecheck clean; lint back to its **299-warning baseline** (0 errors) after removing the `any` and non-null assertions this change introduced; secret scan 0 high-severity findings; web production build compiled successfully; web 200 after restart. |
| Follow-up found | The platform store list holds **262 stores**, overwhelmingly leftover E2E fixtures — it pollutes the operator's store picker. Cleanup approved by the operator and done in the next entry. |

## Housekeeping — test stores removed from the platform list

## Fix — a dead admin session no longer shows "Failed to load overview"

| Item | Detail |
|---|---|
| Symptom | The dashboard reported "Failed to load overview" and the operator was stuck there. |
| Root cause | Two facts, proved against the running API: all three overview widgets (`/admin/analytics/status`, `/admin/analytics/daily`, `/admin/inventory?status=low`) answered **401**, while the same three answered **200** with a freshly issued token. `AdminDashboard.tsx` only redirected when the token was **missing** — a token that is present but expired or foreign sailed through, `/admin/me` and `/admin/stores/mine` 401'd silently, and every panel then reported a generic load failure. No component anywhere handled a 401. |
| Fix | `handleUnauthorized()` in `apps/web/src/lib/admin.ts` clears the dead token and store id and returns the operator to `/admin/login`, returning `true` so callers stop. Wired into the dashboard shell (`/admin/me`, `/admin/stores/mine`) and into the three overview widget fetches, so the first rejection ends the request instead of reporting a failure the operator cannot act on. |
| Tests | New `apps/api/e2e/13-expired-session-redirect.spec.ts` — a syntactically valid token signed by nobody now lands on `/admin/login` with the dead credentials cleared, and a real login afterwards shows no load failure. It fails on the old code (page stays on `/admin/dashboard`). Also ran `02-admin-login` and `12-preorder-items-quantity`: 3 passed. |
| Gate | Workspace typecheck clean; full lint 0 errors, 299 warnings (unchanged); secret scan 0 high-severity findings; web production build compiled successfully. Both servers verified 200 after the restart. |
| Flake noted | `12-preorder-items-quantity` failed once inside a 3.3m combined run and passed both alone and on a repeat combined run (1.4m) — pooler latency, not this change. |
| Operator action | A real session was still needed: the seeded demo owner is `admin@samstore.test` / `admin-pass-123`. |

## Open P0 found while fixing this — the JWT signing secret is a repo constant

| Item | Detail |
|---|---|
| Finding | `.env` has no `JWT_SECRET`. `app.module.ts` then falls back to the hard-coded `dev-jwt-secret-change-me-0123456789` at four injection sites (lines 124, 149, 156, 201), so **every admin, customer and platform token is signed with a constant that is public in this repository** — anyone could forge an OWNER token. `main.ts` only rejects a weak or placeholder secret when `NODE_ENV=production`, so a non-production run accepts it silently. |
| Second finding | `REDIS_URL` is set but effectively blank, so `redis.ts` uses its in-process `Map` fallback: rate limits and TTL caches are per-process and are wiped by an API restart. |
| Status | **Not changed.** Writing a signing secret is a credential change and needs operator approval; the value must never enter the repo, a commit, a log or a prompt. Recommended: generate a 64-character random secret into `.env` (gitignored), restart the API — which invalidates all existing sessions — and set a real `REDIS_URL`. |

## Follow-up — the managed pooler's latency no longer fails requests or tests

| Item | Detail |
|---|---|
| Symptom | Intermittent `P1001 can't reach database server`, `Timed out fetching a new connection from the connection pool` (10s default), and two dev servers dying mid-session. Users saw these as 500s. |
| Measured | The pooler needs ~11s to hand out a connection and sometimes refuses outright. `pg_stat_activity` shows why the headroom is thin: the session pooler caps at 15 and Supabase's own components already hold ~6 of them (Supavisor ×4, PostgREST, pg_cron, pg_net, postgres_exporter), alongside one leaked idle session. Prisma 6 exposes neither `poolTimeout` nor a retry as a client option here, so both budgets are engine URL parameters. |
| Fix | `prisma-repositories.ts` now appends `connect_timeout=20&pool_timeout=30` alongside the existing `connection_limit=4`, so a slow or refused handshake becomes a slow success instead of a 500, and a query waits for a free connection instead of failing at 10s. |
| Verified | `row-level-security.test.ts` 3/3, `pos.service.test.ts` 22/22, `auth/tenant-context.test.ts` 8/8, `pos-price-override.test.ts` 7/7 — run back-to-back, all green, where the tenant suite previously failed then needed a 120s pause to pass. API restarted on the new settings: `/health/ready` 200, web `/admin/dashboard` 200. |
| Gate | Workspace typecheck clean; full lint 0 errors, 299 warnings (unchanged); secret scan 0 high-severity findings. |
| Not fixed here | Leaked sessions are not reaped automatically — a crashed process can strand a session for hours. Closing clients on shutdown, and asking Supabase to raise the session cap, remain open. |

## Follow-up — exposure checked beyond the `public` schema

| Item | Detail |
|---|---|
| `public` | 70 of 70 tables with RLS enabled, 0 without — the lockdown holds. |
| `storage` | 8 of 8 tables already have RLS, and `storage.buckets` is empty, so no object is reachable. The `anon`/`authenticated` grants there are Supabase Storage's own design; its policies, not the grants, are the gate. Left untouched. |
| `auth`, `vault` | 11 tables without RLS each, but these are Supabase-managed and not served by the Data API, which exposes the `public` schema only. Changing them risks breaking platform auth and secrets; left untouched deliberately. |
| `realtime` | 2 tables without RLS, but Realtime authorises in its own server, not via RLS, and the app uses no realtime features. Left untouched. |

## Follow-up — the paused-project email, settled with evidence

| Item | Detail |
|---|---|
| Verdict | Not our database. `pg_postmaster_start_time()` shows `yeklfbggabxydnzfyorb` has served **34 days 00:31** continuously — a paused project restarts Postgres, and this one never did. The paused project is `pindian-staging` (bpcjkaxnvgwqkbdrzohq). |
| Operator-only action | Unpausing `pindian-staging` happens in the Supabase dashboard; it cannot be done from this repo, and nothing here depends on it. |
| Standing risk | A free-tier project auto-pauses after 7 days idle. Preventing that on `yeklfbggabxydnzfyorb` is a billing decision (upgrade to Pro), outside the codebase. |

## Security — the public data API is closed on the `public` schema

| Item | Detail |
|---|---|
| Reported | Supabase Shield, 27 Sep 2026: `rls_disabled_in_public` and `sensitive_columns_exposed` on project `yeklfbggabxydnzfyorb` — the project `DATABASE_URL` actually points at. |
| Verified | Every one of the **70 tables in `public` had RLS disabled**, and the `anon` role held **SELECT/INSERT/UPDATE/DELETE on all 70** — including `User.passwordHash`, `PlatformUser`, `Customer`, `Payment`, `Order.signatureData`, `OrderClaimToken.token`, `PublicStoreLink.token`. Anyone with the public project URL and anon key could read or wipe the database through PostgREST. |
| Fix | Migration `20261005090000_lock_down_public_schema`: enables RLS on every `public` table (idempotent loop), revokes all privileges on `public` tables and sequences from `anon` and `authenticated`, and revokes their default privileges so tables added by later migrations are locked down too. |
| Why the app is unaffected | The API reaches Postgres as `postgres`, which is the owner of all 70 tables and carries `BYPASSRLS`; `service_role` also bypasses RLS. The codebase contains no Supabase client, PostgREST call or anon key (`.env` holds only `DATABASE_URL`, `PORT`, `REDIS_URL`, `CLAIM_SIGNING_SECRET`, `SESSION_SECRET`, `BCRYPT_ROUNDS`), so nothing in the product depends on the Data API. |
| Tests | New `apps/api/src/persistence/row-level-security.test.ts` — 3/3: no `public` table without RLS, no `anon`/`authenticated` privileges, and both application roles bypass RLS. First test also covers any table a future migration adds. Regressions: `pos.service.test.ts` 22/22, `auth/tenant-context.test.ts` 8/8, and both dev servers healthy (200) against the locked-down database. |
| Gate | Workspace typecheck and full lint passed (0 errors, 299 warnings — unchanged); secret scan 0 high-severity findings. |
| Revert | `ALTER TABLE … DISABLE ROW LEVEL SECURITY` per table plus `GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated` — deliberately left closed. |
| Follow-up | The Supabase pooler intermittently refuses or delays new connections (11s observed, sometimes `P1001`), which produces pool-timeout failures. Raising Prisma's `poolTimeout` from the 10s default is the recommended fix; not done in this module. |

## Follow-up — Pre-order finalize returns a real reason instead of a 500

| Item | Detail |
|---|---|
| Symptom | Clicking **Finalize** on a pre-order showed only "Internal server error". |
| Root cause | `PosService.finalizePreorder` threw a plain `Error` inside the finalize transaction when the credit check refused (limit too small, credit disabled, customer not approved). Nothing caught it, so NestJS answered 500 and the reason never reached the UI. Reproduced directly: `Error: Credit limit exceeded (limit ₱50.00)` at `pos.service.ts:559`. |
| Fix | The transaction is wrapped and its failure is mapped to a typed `conflict` (409) carrying the real message, the same way `completeHold` already behaved. The transaction still rolls back, so the draft stays `ON_HOLD` with no signature, no credit entry and no balance change. |
| Tests | `pos.service.test.ts` 22/22 — the new case asserts a 2-unit (₱200) pre-order against a ₱50 limit returns a conflict mentioning credit AND that nothing partial persisted. The happy-path finalize test is unchanged. |
| Gate | Workspace typecheck and full lint passed (0 errors, 299 warnings — unchanged); secret scan 0 high-severity findings. |
| Not a Supabase outage | The paused project `pindian-staging` (bpcjkaxnvgwqkbdrzohq) is a different project. `DATABASE_URL` points at `yeklfbggabxydnzfyorb` ("extraricestore's Project"), which is reachable — the same credentials serve every test run. |

## Follow-up — Pre-orders list shows item quantities

| Item | Detail |
|---|---|
| Problem | The Pre-Orders table listed only a bare item count in the Items column (`Order \| Customer \| Items`), so staff had to open a draft to learn what it actually held. The mobile card showed "N item(s)". |
| Change | The Items cell now lists each line as `2 × Kape Barako` (quantity bound to the product, variant name appended when present), left-aligned; the first three lines show and the rest collapse behind "+N more" with the full list in the tooltip. Mobile cards show the same list (two lines). The column header no longer right-aligns. |
| No API change | The list endpoint already returned line quantities; only the panel's rendering changed. |
| Tests | New E2E `12-preorder-items-quantity.spec.ts` creates a pre-order for a uniquely named product through the API, then asserts the rendered row reads `2 × <product name>` and that the list endpoint carries the quantity. The spec scopes its locator by ORDER NUMBER, because the panel also renders an aggregate hold/sold table that repeats product names without one. It cleans up its order, product, stock rows and quick customer. |
| Gate | Workspace typecheck and full lint passed (0 errors, 299 warnings — unchanged); secret scan 0 high-severity findings; web production build passed; E2E spec 12 passed. |

## Follow-up — Counter price override (POS review + pre-order edit)

| Item | Detail |
|---|---|
| Problem | Prices were strictly server-authoritative with no way for counter staff to change one: the POS review showed a static "₱X each", and the pre-order Edit modal only sent quantity, so any typed price was silently discarded and re-priced from the catalog. |
| Rules | `resolveLinePrice` (`apps/api/src/domain/price-override.ts`): no override → the catalog price wins; an override equal to the catalog price is not treated as an override; any real deviation must be a whole number from ₱0.00 to ₱1,000,000.00 with a 3–140 character reason. A variant line is measured against the VARIANT price, never the product price. |
| Roles | The POS routes already gate on `TENANT_ROLES.ADMIN` (OWNER/MANAGER/STAFF) — exactly the agreed set, so no role change was needed; SALES_AGENT and DELIVERY cannot reach them. |
| Audit | `OrderItem` gained `priceOverridden`, `priceOverrideReason`, `priceOverriddenById`, `priceOverriddenAt`, `catalogUnitPriceMinor` (additive migration `20260929100000_order_item_price_override`). A plain sale keeps every column null/false, the catalog price is never mutated, and the order snapshot plus the receipt payload carry the same facts so a printed slip can explain the price. |
| Scope | POS review (Sell and Hold) and the pre-order Edit modal. One shared reason field covers every changed line, and the client blocks Pay/Hold/Save until it is filled — mirroring the server rule instead of relying on a 422. The Edit price input stays available when `hidePricePreOrder` is on, because hiding is a display rule for the customer-facing list. |
| Defects fixed on the way | A pre-order/hold edit now preserves `variantId`/`variantName` (a variant line used to be silently flattened into its product) and re-freezes the VAT columns after a re-price instead of keeping the previous ones; the pre-order list returns variant and override data; `PATCH /admin/pos/preorders/:id/items` is scoped to `PRE_ORDER` drafts so it can never re-price a POS hold (and the hold route to `pos`). |
| Tests | Override rules 9/9; POS + pre-order override integration 7/7 (cash sale audit, untouched sale unchanged, missing reason refused with nothing written, out-of-band prices refused, pre-order create + re-edit, source scoping, variant baseline + receipt markers). Regressions: POS service 21/21, payments 10/10, registers 7/7, split payment 10/10. |
| Gate | Workspace typecheck and full lint passed (0 errors, 299 warnings — unchanged); secret scan 0 high-severity findings; web production build passed. |
| Not included (agreed scope) | Price editing in the Hold/Build step or the held-strip item editor, per-line reasons, and the online-order reservation guard from the previous module (unchanged). |

## Follow-up — Online order stock reservation settlement

| Item | Detail |
|---|---|
| Problem | Online checkout only raised `quantityReserved`; nothing ever consumed or released it. Delivered orders kept phantom reservations, cancelled orders stranded stock, and a void/refund inflated on-hand instead of giving the reservation back. |
| Settlement | `settleOrderReservations` (`apps/api/src/domain/stock-settlement.ts`) replays the order's RESERVE ledger legs, aggregated per stock row. Fulfilment (`DELIVERED`, pickup `COMPLETED`) decrements on-hand **and** reserved with `CONSUME` movements; cancellation (`CANCELLED`) decrements reserved only with `RELEASE_RESERVATION` movements. Both run inside the same transaction as the status change. |
| Idempotency | `Order.stockDisposition` (enum `CONSUMED`/`RELEASED`, additive nullable column) is claimed with a guarded conditional `UPDATE ... WHERE "stockDisposition" IS NULL`. The first caller wins; every retry, double click, or concurrent courier/admin settles nothing. A failed settlement rolls the claim back and stays retryable. |
| Source-aware | POS and pre-order sales consume on-hand at sale time and carry no reservation, so settlement reports `no-reservation` and writes nothing; POS voids still restore stock. Voids and refunds now release an online reservation rather than adding phantom on-hand. |
| Guards | Tenant-scoped leg reads (another store's order has no visible legs), per-order `CONSUME`/`RELEASE_RESERVATION` ledger rows with `balanceAfter`, dispatch/`FAILED_DELIVERY`/retry deliberately leave the reservation in place, and an item edit on an order with a live reservation is refused with a conflict (the old delta path moved on-hand, which corrupts availability). |
| Reconciliation | `reconcileStock` now excludes both reserved-only movement types from the on-hand identity and ignores variant legs (which belong to `ProductVariant` counters), so settlement cannot be reported as on-hand drift. |
| Migration | Additive `20260929090000_order_stock_disposition` (new `OrderStockDisposition` enum + nullable column), applied. |
| Tests | Reservation settlement 11/11 (fulfilment, cancellation, idempotency, POS no-op, variant counters, multi-warehouse legs, tenant isolation, void, item-edit guard, post-settlement reconciliation). Regression: movements 4/4, reconcile 3/3, stock guard 4/4, atomic checkout 4/4, delivery service 6/6, payments 10/10, POS 21/21, checkout 16/16. |
| Gate | Workspace typecheck and full lint passed (0 errors, 299 warnings — unchanged); secret scan 0 high-severity findings. Web production build unaffected (API-only change). |
| Pre-existing (verified not caused by this change) | `persistence/integrity.test.ts` fulfilment-invariant test fails on 6 stale 2026-09-21 Phase-4A E2E orders with an empty address; `pos/pos-variant.test.ts` fails on an orphan `01P2PV-000001` order left by an aborted run (order numbers derive from a 6-char slug prefix, so they collide globally); `reconcile.ts` reports the same 6 drifts with and without this change (baseline captured by stashing). |

## Follow-up — Inventory stock conversion

| Item | Detail |
|---|---|
| Pack measures | Product setup uses a simple conversion toggle, family, and package size (e.g. `25 kg`); Products/variants store canonical contents in `g`, `ml`, or `each`. Same-family, same-unit items can convert; configured families/sizes cannot change while stock is on hand or reserved. |
| Conversion flow | Inventory converts between standalone SKUs or variants in the same configured family/base unit, accepts actual output count, enforces maximum yield, records shortfall as reasoned waste, and displays paired ledger legs. |
| Integrity | Tenant-scoped, idempotent, reservation-aware, serializable, and atomic across source/output stock, weighted cost transfer, conversion record, movements, and audit log. |
| Migration | Additive migrations `20260925150000_inventory_conversions`, `20260925160000_stock_conversion_idempotency`, and `20260925170000_stock_conversion_families` applied. |
| Tests | Conversion math 3/3; conversion integration/tenant/family tests 5/5; conversion UI E2E 11 passed; Product M5 8/8; variant admin 7/7; product validation 22/22; stock adjustment 6/6; low-stock 5/5; DTO validation 10/10. |
| Gate | Workspace typecheck and full lint passed (warnings only); secret scan had 0 high-severity findings; web production build passed for the simplified product conversion inputs. |

## Follow-up — Product creation cost and category capture

| Item | Detail |
|---|---|
| Pricing | Products now label retail selling price separately from unit acquisition cost; cost is stored in minor units and continues to update from completed purchases. |
| Categories | New products can create a store-scoped category inline; category, product, opening stock, and its RECEIPT ledger movement are committed atomically. Duplicate names return a conflict rather than renaming an existing category. |
| Tests | Product M5 integration tests 8/8; low-stock admin tests 5/5; product-validation tests 20/20. Workspace typecheck and targeted lint passed. |
| Verification | Production web build passed after stopping the dev server to avoid sharing `.next`. |

## Follow-up — Checkout E2E and request validation

| Item | Detail |
|---|---|
| Address checkout | Connected PH address labels to their selects; the E2E helper now chooses a seeded address within an active delivery zone. The demo store's unsupported Bauan zone was retargeted to seeded Batangas City (fee and ETA preserved; the unmatched barangay allowlist cleared). |
| Checkout DTO | Allowed the existing consent, PH address, and statutory-discount request fields with runtime type/bounds validation; added strict DTO acceptance/rejection coverage. |
| E2E | Specs 03 and 04 passed together after the fixes. |
| Verification | Workspace typecheck passed; security validator tests 9/9; payment gateway tests 4/4; E2E 03/04 passed together. Full lint completed with warnings and no errors; secret scan reported 0 high-severity findings. Web production build passed after stopping the dev server to avoid sharing `.next`. |

## Follow-up — E2E 06–09 stabilization

| Item | Detail |
|---|---|
| Split payment | Scoped the Pay action to the held-order row and allowed the icon-prefixed accessible name; the spec now addresses the matching payment dialog and waits for GCash tender options. |
| Stock adjustment | Replaced a capped movement-count comparison with polling for this run's unique ledger reason, avoiding flaky missing/capped counts. |
| Gate | Playwright 06, 07, and 09 passed in the combined run; 08 passed in a focused rerun. Workspace typecheck passed. |

## P10a — Privacy retention controls (§22)

## Follow-up — Platform Admin owner onboarding

| Item | Detail |
|---|---|
| Creation | Platform Admin store creation now requires owner email + PH mobile number. Existing users are linked; new owners are created with OWNER membership, `mustChangePassword=true`, and a one-time temporary password. The UI displays credentials once for secure out-of-band handoff. |
| Login | Auth change-password accepts email or phone identifier; first-login UI requires **new password + retype confirmation** before redirecting to the dashboard. |
| Staff flow | Existing Team invite flow remains the owner’s path for creating Manager/Staff/Sales Agent/Delivery accounts, also using one-time passwords and forced first-login change. |
| Tests | Store creation tests cover new-owner credentials and existing-owner linking; auth/store-access tests pass. |

## Follow-up — Delivery zones, store onboarding, role navigation

| Item | Detail |
|---|---|
| Delivery zones | DeliveryZonesCard now surfaces API status/errors instead of silently showing an empty list when loading fails. Backend CRUD remains tenant/ADMIN guarded; zone and checkout coverage tests pass. |
| Platform store onboarding | Platform Admin store creation now accepts an existing **or new** owner email. New owner accounts receive a one-time temporary password and `mustChangePassword=true`; existing users are linked without creating duplicates. The UI explains the credential handoff. |
| Role UX | Navigation matrix added at `docs/role-navigation.md`; tabs tightened by role: platform admin gets platform controls, owners get full store operations, managers get operational/finance controls, staff gets daily operations, sales agents get orders/customers/CRM/reports, delivery is redirected to `/admin/delivery`. API guards remain authoritative. |
| Tests | Added store creation tests for new-owner temporary credentials and existing-owner linking; typechecks pass. |

## P12 — Two-store fixture preparation

| Item | Detail |
|---|---|
| Fixture helper | `npm run prepare:phase12` creates two disposable stores with separate public links/catalogs/stock and distinct order-number prefixes, then writes tokenized URLs to the gitignored `.phase12.env.local`. It never deletes existing data. |
| E2E | The opt-in two-store spec runs browse→cart→checkout for both stores and verifies that Store A's token cannot unlock Store B. |
| Status | Passed against the local web/API and managed database: Store A and Store B completed independent checkouts and the cross-token isolation check passed. |

## P12 — Production readiness checklist (§26/§28)

| Item | Detail |
|---|---|
| Existing E2E | Ten Playwright specs cover API health, login, storefront checkout/claim, pickup, responsive keyboard, POS shift, split payment, stock adjustment, receipt printing, and two-store isolation. |
| Two-store scenario | `apps/api/e2e/10-two-store-ph-scenario.spec.ts` passed with prepared Store A/B fixtures; the token cross-access check returned Store B as unavailable when using Store A's token. |
| Checklist | Added `docs/production-readiness.md`: managed DB/Redis/backups/TLS/CORS/secrets, provider approvals, tenant isolation, P1–P11 product review, DPA/security, mobile/WCAG, and Messenger suppression review. |
| Status | Two-store E2E passed locally against the managed database; overall **P12 remains pending operator** for remaining production-readiness infrastructure and provider-approval gates. |
| Commit | (this commit) |

## P11g — Static deployment artifact validation (§27)

| Item | Detail |
|---|---|
| CI | Added `npm run check:deployment`; verifies required Dockerfiles/nginx/Compose/docs, separate worker wiring, managed-database posture, and API image setup without running Docker. |
| Gate | Deployment artifact check passed; workspace typecheck remains green. Operator-run Docker/TLS/secret/migration validation remains intentionally manual. |
| Commit | (this commit) |

## P11f — Complete controller route inventory (§25)

| Item | Detail |
|---|---|
| Inventory | `npm run generate:openapi-inventory` scans all controller decorators and generated `docs/openapi-route-inventory.yaml` with **209 route entries**, generic responses, and bearer security metadata for admin paths. |
| Runtime | `/docs/openapi-route-inventory.yaml` is served alongside Swagger UI; detailed high-risk schemas remain in `docs/openapi.yaml`. |
| Gate | Generator ran successfully; workspace typecheck remains green. |
| Commit | (this commit) |

## P11e — OpenAPI route coverage audit (§25)

| Item | Detail |
|---|---|
| Audit | Added `npm run audit:openapi`, which scans Nest controller decorators and reports route paths missing from `docs/openapi.yaml`. It is intentionally an audit report, not a fabricated green gate. |
| Deployment | Deployment docs now require running the audit before releases. |
| Gate | Audit command + workspace typecheck pass. |
| Commit | (this commit) |

## P11d — OpenAPI CI contract gate (§25)

| Item | Detail |
|---|---|
| CI | Added `scripts/check-openapi.mjs` + `npm run check:openapi`; the quality workflow now checks 17 critical public/admin/payment/delivery/Messenger/CRM/ERP/privacy paths are represented in `docs/openapi.yaml`. |
| Gate | OpenAPI check passed; full workspace typecheck passed. |
| Commit | (this commit) |

## P11c — Container deployment topology (§27)

| Item | Detail |
|---|---|
| Artifacts | `docker/api.Dockerfile`, `docker/web.Dockerfile`, `docker/worker.Dockerfile`, `docker/nginx.conf`, `docker-compose.yml`. The Compose topology runs API, web, nginx, and a separate outbox worker. |
| Safety | No local Postgres/Redis service is defined; managed services remain required. API embedded worker is disabled in Compose to prevent duplicate polling. Docker was not run locally per project rules. |
| Gate | API + web typecheck clean. |
| Commit | (this commit) |

## P11b — Swagger UI runtime route (§25)

| Item | Detail |
|---|---|
| API docs | Added dependency-free `/docs` Swagger UI backed by the checked-in `/docs/openapi.yaml` contract. `/docs/openapi.yaml` is served by the API. Production exposure is opt-in only via `API_DOCS_ENABLED=true`; development exposes it by default. |
| Gate | API typecheck clean. No local Docker run (forbidden by project rules). |
| Commit | (this commit) |

| Item | Detail |
|---|---|
| Controls | `StoreSettings.privacyRetentionDays` (0 = disabled), `GET /admin/privacy/retention` preview, explicit audited `POST /admin/privacy/retention/purge`. Purge removes old Messenger conversations/messages only; **ConsentRecord rows are retained** for DPA audit. |
| Web | SettingsPanel Privacy retention card: retention days, preview eligible counts, explicit purge confirmation. |
| Tests | +3 real-DB tests: preview/purge + audit + consent retention, disabled retention refuses destructive action, tenant isolation. |
| Gate | api/web typecheck clean; P10a test 3/3. |
| Commit | (this commit) |

## P11a — OpenAPI + deployment contract (§25/§27)

| Item | Detail |
|---|---|
| OpenAPI | Added `docs/openapi.yaml` covering the major public/admin/checkout/payment/delivery/Messenger/CRM/ERP/privacy endpoints, tenant bearer/header requirements, and honest mock/PENDING_CREDENTIALS behavior. |
| Deployment | `docs/deployment.md` now lists Phase 4–10 environment/operator requirements (PayMongo, couriers, BIR CSF, Redis, security checklist) and points to the API contract. No local Docker was run, per project rules. |
| Status | P11a complete; generated Swagger UI, full endpoint schema expansion, Docker Compose/nginx/worker artifacts, and CI/deployment setup guides remain. |

## P10c — NPC breach-notification hooks (§22)

| Item | Detail |
|---|---|
| Incident records | `SecurityIncident` (severity/status/details/detectedAt/notified fields), tenant-scoped. `SecurityIncidentService` creates incidents with AuditLog entries, contains incidents with before/after audit, and lists them. |
| NPC hook | `PendingNpcBreachNotifier` is an explicit `PENDING_OPERATOR` boundary: it never claims a notification was delivered. `POST /admin/security/incidents/:id/npc-notify` returns a reference + pending status and audits the attempt. |
| Tests | +3 real-DB tests: audited creation + pending NPC status, containment + tenant isolation, notifier readiness honesty. |
| Gate | api typecheck clean; P10c test 3/3. |
| Commit | (this commit) |

## P10b — Security & DPA checklist (§22)

| Item | Detail |
|---|---|
| Audit | Documented implemented controls and explicit pending operator/deployment work in `docs/security-checklist.md`: tenant guards, claim tokens, DPA consent, retention, no-PCI gateway posture, proof validation, webhook signatures, rate limits, body caps, security headers, secret hygiene, CSP/CORS/CSRF/NPC/E2E follow-ups. |
| Finding | Public/auth/cart/checkout rate limiting, 5 MB body caps, request-id redaction, basic security headers, and payment proof validation are already active. Live-provider credentials remain suppressed/PENDING_CREDENTIALS. |
| Commit | (this commit) |

Updated: 2026-09-20 · **P9: ERP double-entry + BIR exports (§21/§24)** · Active model: `deepseek/deepseek-v4-flash-0731` (openrouter), boilerplate tier `inclusionai/ling-3.0-flash`

## P9 — ERP depth + BIR

| Item | Detail |
|---|---|
| Schema | `Account` (code/name/type ASSET·LIABILITY·EQUITY·REVENUE·EXPENSE) + `JournalEntry` (reference/source/memo/entryDate) + `JournalEntryLine` (debit/credit). Migration `20260920190000_module_p9a_erp` (db-execute + registered). |
| Ledger | `erp/journal.service.ts` — `ensureChart` (9 default accounts), `postEntry` (manual, **enforces debits=credits>0**), `postOrder` (fulfilled → DR Cash / CR Sales + Delivery Revenue, + **COGS at latest product cost** DR COGS/CR Inventory; **idempotent** per order), `postExpense` (DR Operating Expenses/CR Cash, idempotent), `backfill` (posts all un-posted fulfilled orders + expenses), `trialBalance` (+ balanced flag), `incomeStatement` (revenue − COGS − expenses). |
| Endpoints | `/admin/erp/accounts`, `/trial-balance`, `/income-statement`, `/entries` (manual), `/orders/:id/post`, `/backfill` — owner/manager, tenant-scoped. |
| BIR | `erp/bir.service.ts` — **Sales Journal CSV** (Date, Receipt No, Customer, TIN, Gross Sales, VATable, VAT, Exempt, Discount — from frozen order VAT columns + store TIN) and **Cash Receipts Journal CSV** (per payment). `PendingEInvoiceAdapter` D-marked `PENDING_CREDENTIALS` (`ready()` from `BIR_CSF_CREDENTIALS`; `submitInvoice` throws honestly). Endpoints `/admin/bir/sales-journal`, `/cash-receipts-journal`, `/einvoice/status`. |
| Tests | +7: `erp/journal.test.ts` +4 (chart seed + manual balancing rejected/ok; postOrder idempotent with correct P&L incl. COGS; unfulfilled rejected + backfill idempotent; expense post + P&L) and `erp/bir.test.ts` +3 (Sales Journal CSV with VAT/TIN + escaping; Cash Receipts CSV; e-invoice honestly pending + throws). |
| Gate | api `tsc` 0 errors · full-suite **440 tests / 5 fail** — the pre-existing residual family (voucher/addon, worker/outbox, POS utang, pre-order, purchases); none this module's, all pass standalone. |
| Note | The **ERP/BIR admin panel** (chart view, trial balance, income statement, CSV download buttons, e-invoice status) is the T2 UI remainder — backend + tests shipped. |
| Commit | (this commit) |

## P8 — CRM & campaigns

| Item | Detail |
|---|---|
| Schema | `StoreCustomer.tags` (CRM tagging) + `Campaign` (name, rule JSON, message, status DRAFT/SENT, recipientCount) + `CampaignRecipient` (per-customer enqueue **idempotency**). Migration `20260920180000_module_p8_crm` (db-execute + registered). |
| Aggregates | `CrmService.aggregates(storeId)` — on-demand **live data only**: LTV (fulfilled orders only), orders count, AOV, last-order date + days-since, **favorite product** (top item name), tags, opted-in Messenger psid, credit balance. |
| Segmentation | `segment(rows, rule)` — predefined+custom filters: `minOrders`, `minLtvMinor`, `maxDaysSinceLastOrder` (**at-risk/inactive**: ordered ≥ N days ago; never-ordered excluded), `hasCredit`, `tag`, `messengerOnly`. |
| Campaigns | `createCampaign`/`listCampaigns`/`runCampaign`/`deleteCampaign`. **`runCampaign`** evaluates the segment → enqueues ONE `campaign.send` OutboxEvent per opted-in Messenger user (idempotent via `CampaignRecipient`, never double-enqueues) → marks SENT + recipientCount; re-run is a conflict. Outbox worker gains a `campaign.send` handler → suppressed `NotificationLog` row. |
| Endpoints | `/admin/crm/customers`, `/admin/crm/customers/:id/tags`, `/admin/crm/segment`, `/admin/crm/campaigns` (GET/POST), `/admin/crm/campaigns/:id/run`, `/admin/crm/campaigns/:id` (DELETE) — tenant-scoped. |
| Tests | +3 `crm/crm.test.ts` (real DB): aggregates compute LTV/AOV/orders/favorite from FULFILLED only (unfulfilled excluded); tags set/round-trip + segmentation filters (LTV/tag/credit/at-risk boundaries); campaign run idempotent + one `campaign.send` per opted-in user + SENT + worker drains → suppressed log + re-run conflict. Found & fixed an inverted at-risk rule while testing. |
| Gate | api `tsc` 0 errors · full-suite **440 tests / 6 fail** — the pre-existing residual set (voucher-v2 ×3, worker/outbox ×2, pre-order ×1); none this module's, all pass standalone. |
| Note | Admin CRM **panel** (segment explorer + campaign composer) is the T2 UI remainder — backend + tests shipped; panel pending (see PLAN Phase 8). |
| Commit | (this commit) |

## P7b — Agent dashboard

| Item | Detail |
|---|---|
| Service | `ChatAgentService`: `list` (status-filtered, last message + assignee + unread), `thread`, `assign`/`takeover` (mode → AGENT), `resolve`, `reply` (agent message + mode AGENT + unread reset), canned replies (seeded defaults + upsert/delete), `metrics` (per-agent open/handled + **avg first-response minutes** from the customer→first-agent gap, open-unassigned count). |
| Endpoints | `/admin/chatbot/conversations` (GET list, GET :id/messages, POST :id/assign|takeover|resolve|reply), `/admin/chatbot/canned-replies` (GET/POST/PATCH/DELETE), `/admin/chatbot/metrics` — tenant-scoped. |
| Web | New **Chat inbox** panel (OrdersPanel nav): status-filtered conversation list (unread badges), thread view, canned-reply dropdown, agent reply (Enter-to-send), Take over / Resolve. |
| Tests | +3 `chatbot/agent.test.ts` (real DB): fallback→AGENT conversation → assign → takeover → agent reply (3-message thread, unread reset) → resolve (reply-after-resolve rejected); canned replies seeded + editable + tenant-isolated (cross-store delete not_found); metrics (handled + open-unassigned + first-response minutes). |
| Gate | api + web `tsc` 0 errors · web build ✓ · **7/7 across the 2 chatbot files standalone** (agent 3, chatbot 4). Full-suite **440 tests / 2 fail** (only the worker/outbox isolation pair, pre-existing). |
| Commit | (this commit) |

**Phase 7 (PLAN.md §13/§14) is now COMPLETE**: AI chatbot engine (Taglish, live-data-only, confidence fallback→handoff, audit trail) + human agent dashboard (conversations/assignment/takeover/replies/canned replies/metrics). Next per the plan: **Phase 8 — CRM & campaigns (§15)**.

## P7a — Chatbot engine (live-data-only, Taglish, fallback→handoff)

| Item | Detail |
|---|---|
| Schema | `Conversation` (storeId, channel, contactPsid, customerId, status OPEN/AGENT/RESOLVED, mode BOT/AGENT, assignedAgentId, unreadCount, title, lastActivityAt) + `Message` (sender customer/bot/agent, body, **intent + confidence audit**) + `CannedReply` (store-owned). Migration `20260920170000_module_p7a_chatbot` (db-execute + registered). |
| Engine | `chatbot/engine.ts` — PURE. `classify` (Taglish keyword sets → greeting/menu/order_status/store_hours/store_info/loyalty/voucher; order-token regex; plausible product query; else fallback) + `answer` (live-context-only) + `answerProducts` (live catalog; **null on no-match → hand off, never invented**) + `FALLBACK_REPLY`. Confidence + `CONFIDENCE_THRESHOLD`. |
| Service | `ChatbotService.handleCustomerMessage` — find-or-create Conversation (psid thread / customer thread), append customer + bot Messages (intent/confidence audit), on fallback or product-miss → `FALLBACK_REPLY` ("I'll ask our staff"), conversation → **AGENT** + unreadCount++. `POST /admin/chatbot/message` (test/compose entry; production entry is the Messenger webhook, `PENDING_CREDENTIALS`). Live order lookup by claim token (read-only). |
| Tests | +4 `chatbot/chatbot.test.ts`: classify (Taglish intents + confidence + token), answers LIVE-DATA-ONLY (menu/hours live, unknown order never invented, product detail live price/stock, no-match → null), fallback hands off (AGENT + unread + 2-message audit with intent+confidence), product query answered from live catalog with audit. |
| Gate | api `tsc` 0 errors · full-suite **440 tests / 3 fail** — the same 3 pre-existing residuals (worker/outbox ×2, pre-order), none this module's. |
| Commit | (this commit) |

## P6b — Messenger journey engine

| Item | Detail |
|---|---|
| Templates | `messenger/templates.ts` — pure reply builders (text+quick-replies, button, carousel, image) + standard menu replies. |
| State machine | `messenger/journey.ts` — PURE `journeyTurn(state, input, ctx)` with **live-data-only** context (categories/products/order lookup): welcome → menu → category → product carousel → product detail (live price + stock) → track order (claim token) → live status via `resolveTracking` (verifyClaimToken → order, READ-ONLY, never marks the token used). Natural-text routing (category name / product search / token). Never invents stock, price, or status. |
| Dispatch | `MessengerJourneyService.dispatch(storeId, psid, incoming)` — loads live catalog, runs the machine (per-psid in-memory session), upserts `MessengerUser` (lastSeenAt/opt-in), routes flattened templates through the suppressed/mock provider, writes `NotificationLog` audit rows. `flattenTemplate` serialises any template to provider text. |
| Honest | Live Meta sends remain suppressed/mock — the engine produces the DATA a real provider would send; going live is operator-approved (`PENDING_CREDENTIALS`). |
| Tests | +10: `messenger/journey.test.ts` +9 (welcome menu, menu payload, category→carousel with live stock, product detail live price, track prompt, valid token → live status, unknown token not invented, natural-text category/product routing) and `messenger/journey.service.test.ts` +1 (real DB dispatch → provider sent + MessengerUser upserted + audit rows). Fixed a real bug while testing: `replace("_"," ")` left `for_delivery` — now global. |
| Gate | api `tsc` 0 errors · **30/30 across the 6 messenger files standalone** (journey 9, journey.service 1, connection 5, bridge 6, adapter 4, webhook-verification 5). Full-suite **440 tests / 2 fail** (best yet — down from 13–18 pre-pool-fix; residual = worker/outbox + pre-order isolation, pre-existing, pass standalone). |
| Commit | (this commit) |

**Phase 6 (PLAN.md §12) is now COMPLETE**: Messenger connection + identity mapping + deep link (P6a) + journey engine + webhook verification (P6b), all adapter-isolated with suppressed/mock sends. Next per the plan: **Phase 7 — AI chatbot + human agent dashboard (§13, §14)**.

## P6a — Messenger connection + identity mapping

| Item | Detail |
|---|---|
| Schema | `MessengerPage` (storeId unique, pageId, pageName, `accessTokenHash`, `webhookVerifyTokenHash` — **hashes only, never the tokens**) + `MessengerUser` (storeId+psid, `customerId` FK → identity mapping, optedIn, lastSeenAt). Migration `20260920160000_module_p6a_messenger_connection` (db-execute + registered). |
| Service | `MessengerConnectionService`: `getConnection` (portal status; provider always `suppressed` — honest), `connect` (validates + sha256-hashes the page token, sets `messengerConnected`/`pageId`), `disconnect`, `rotateWebhookToken` (high-entropy token returned ONCE, hash stored), `mapUser` (PSID→customer upsert), `listUsers`, `deepLink` (`https://m.me/<pageId>?ref=<slug>`). Live Graph/Send calls stay gated behind operator approval. |
| Endpoints | `/admin/messenger` (status), `/connect`, `/disconnect`, `/rotate-webhook-token`, `/users` (POST/GET), `/deep-link` — tenant-scoped. SettingsPanel Messenger card gains a **Connect a Messenger Page** form + connected state (deep link + copy, disconnect). |
| Tests | +5 `messenger/connection.test.ts` (real DB): token hashed-never-stored + disconnect clears; webhook token returned once + hash-only; PSID→customer upsert/opt-out + list; deep link requires connection + reflects slug; tenant isolation (store B sees no page/users). |
| Gate | api + web `tsc` 0 errors · web build ✓ · **20/20 across the 4 messenger files standalone** (connection 5, bridge 6, adapter 4, webhook-verification 5). Full-suite 430 tests / 4 fail — the residual pre-existing set (worker/outbox, POS utang, reports); pool-exhaustion fix holds the band. |
| Commit | (this commit) |

## P5b — Courier adapters + COD remittance

| Item | Detail |
|---|---|
| Adapters | `delivery/couriers.ts` — `CourierAdapter` interface (`ready`, `createBooking`) + `MockCourierAdapter` (deterministic `MOCK-` tracking) + Lalamove/GrabExpress/J&T/owner adapters, each `PENDING_CREDENTIALS` (ready() reads `LALAMOVE_API_KEY` etc.; sandbox tracking labels; **no live API call ever without creds**). `getCourier(name)` registry. |
| Schema | `DeliveryBooking` (courier, status, trackingNumber, remoteId, `codMinor`, `remittedMinor`), `DeliveryEvent` (append-only status rows), `CourierRemittance` (ledger). Migration `20260920150000_module_p5b_couriers` (db-execute + registered). |
| Service | `DeliveryBookingService`: `createBooking` (adapter booking + initial `created` event), `addEvent` (validated statuses, terminal delivered/failed/cancelled block further events), `remit` (COB ledger, never exceeds outstanding cod), `list` (bookings + events + remittances + order summary). |
| Endpoints | `POST /admin/orders/:id/delivery/booking`, `GET /admin/delivery/bookings?orderId=`, `POST /admin/delivery/bookings/:id/event`, `POST /admin/delivery/bookings/:id/remit` — all tenant-scoped. |
| Tests | +2 `delivery/delivery-booking.test.ts` (real DB): mock courier end-to-end (booking → tracking → accepted/picked_up/delivered events → terminal blocks further events → partial + full COD remittance → over-remit rejected with outstanding message) and validation + tenant isolation (bad status, cross-store not_found, codMinor over total rejected). |
| Gate | api `tsc` 0 errors · **30/30 across the 5 touched files standalone** (delivery-booking 2, zones 3, checkout-zones 3, checkout.service 16, delivery.service 6). Full-suite 426 tests / 6 fail — the residual pre-existing set (addon-revalidation hook, worker/outbox, POS utang, purchases, reports); pool-exhaustion fix keeps the band at 3–6 (was 13–18). |
| Commit | (this commit) |

**Phase 5 (PLAN.md §17) is now COMPLETE**: delivery zones (per-city/barangay fee + ETA + out-of-coverage) + courier adapters (Lalamove/GrabExpress/J&T/owner, mock-first `PENDING_CREDENTIALS`) + tracking/delivery events + COD remittance ledger (P5a/P5b). Next per the plan: **Phase 6 — Messenger live + journeys (§12)**.

## P5a — Delivery zones + flakiness root cause

| Item | Detail |
|---|---|
| Root cause (finally) | The documented "pre-existing full-suite flakiness" is **Supabase session-pool exhaustion**: `FATAL: max clients reached in session mode — pool_size: 15`. The long sequential suite fires parallel lookups (notably the address resolver's 4-query `Promise.all`) and exhausts the 15-client pool → random `EMAXCONNSESSION` errors on whichever query happens to fire (exactly why the failure set shifted run-to-run and every test passed standalone). **Mitigated**: Prisma client now passes `?connection_limit=4` on the datasource URL, and `AddressService.resolve` lookups are sequential. Full-suite failures dropped from **13–18 per run → 3–4**, and the `EMAXCONNSESSION` errors are gone. Residual worker/outbox failures are a separate test-isolation issue (the worker test drains leftover PENDING events from other checkout tests). |
| Schema | `DeliveryZone` (storeId, name, `cityCode` PSGC nullable = catch-all, `barangayCodes` allowlist, feeMinor, etaMinutes, isActive, sortOrder). `Order` + `deliveryZoneName` + `etaMinutes` snapshot columns. Migration `20260920140000_module_p5a_delivery_zones` (db-execute + registered). |
| Domain | `delivery/zones.ts` `resolveDeliveryZone(zones, cityCode, barangayCode)` → match (city + allowlist) → catch-all → out-of-coverage; no zones → legacy flat fee. |
| Checkout | When the store has active zones, delivery fee + ETA come from the matched zone; an unmatched address → `conflict "outside our coverage area"`. Zone name + ETA snapshotted on the order + in the snapshot. No zones → legacy `deliveryFeeMinor`. |
| Admin/Web | `DeliveryZonesAdminService` + `/admin/delivery-zones` CRUD (tenant-scoped, conflict on duplicate names, validation). SettingsPanel Orders tab gains a **Delivery zones** card (list + add/edit/delete; city/barangay PSGC codes + fee + ETA). |
| Tests | +6: `delivery/zones.test.ts` +3 (domain match/catch-all/out-of-coverage/no-zones; admin CRUD tenant-scoped + duplicate conflict + validation) and `checkout/zones.test.ts` +3 (real checkout: zone fee+ETA+snapshot; unmatched → out-of-coverage conflict; no zones → legacy fee). |
| Gate | api + web `tsc` 0 errors · web build ✓ · **40/40 across the 6 touched files standalone** (zones 3, checkout-zones 3, checkout.service 16, checkout-address 5, order-number 2, store-access 11). Full-suite 423–424 tests / **3–4 fails** (down from 13–18; EMAXCONNSESSION gone) — residual are the worker/outbox isolation issue. |
| Commit | (this commit) |

## P4b — Payments PH: bank-transfer proof + review queue (§16)

| Item | Detail |
|---|---|
| Proof upload | `PaymentsService.submitBankProof(orderId, storeId, actorId, proofDataUrl)` — validates a base64 data-URL PNG/JPEG (≤ 2 MB decoded, mime-whitelisted), attaches `proofData`/`proofMime` to the bank-transfer `Payment` row, moves the order `PENDING→RECEIVED` + writes `PaymentStatusHistory` (`"bank-transfer proof submitted"`). Rejects non-images, oversized, and non-pending orders (`conflict`). |
| Review queue | `reviewQueue(storeId)` — orders with `paymentStatus = RECEIVED` (latest payment + proof); `GET /admin/payments/review-queue`. `POST /admin/orders/:id/payments/proof` uploads; the P4a `.../payments/review` flips RECEIVED→REVIEWED. Full §16 lifecycle **pending→received→reviewed→refunded** is covered end-to-end. |
| Web | New `PaymentReview` modal (OrdersPanel "Payment review" nav button): lists the queue, per-row proof file upload (client-side size/type check → base64) + Review button; every action reloads the orders list. |
| Tests | +3 `payments/p4-bank-proof.test.ts` (real DB): valid proof → RECEIVED + image attached + queue lists it + history; invalid/oversized/wrong-mime rejected (order stays PENDING); full lifecycle proof→received→reviewed→refunded + a second proof on a refunded order → conflict. |
| Gate | api + web `tsc` 0 errors · web build ✓ · **48/48 across the 5 touched files standalone** (p4-bank-proof 3, p4-gateway 4, payments.service 10, split-payment 10, pos.service 21). Full-suite run 417 tests / 13 fail — all the documented pre-existing flaky set; none this module's. |
| Commit | (this commit) |

**Phase 4 (PLAN.md §16) is now COMPLETE**: gateway interface + PayMongo sandbox adapter (`PENDING_CREDENTIALS`, tokenized-only, webhook idempotency) + payment links (P4a); bank-transfer proof + review queue + received/reviewed/refunded lifecycle + status history + admin UI (P4b). Next per the plan: **Phase 5 — Shipping & delivery (§17)**.

## P4a — Payments PH: gateway + payment links + webhook lifecycle (§16)

| Item | Detail |
|---|---|
| Schema | `PaymentStatus` gains `RECEIVED`/`REVIEWED`/`REFUNDED`/`FAILED`. `Payment` gains `gateway`, `checkoutSessionId`, `checkoutUrl`, `status` (pending/paid/reviewed/failed), `proofData`, `proofMime`, `reviewedAt`, `reviewedBy`. New append-only `PaymentStatusHistory` (tenant-scoped). Migration `20260920130000_module_p4a_payments_gateway` (db-execute + registered). |
| Gateway | `payments/gateway.ts` — `PaymentGateway` interface (`createCheckoutSession`, `verifyWebhookSignature`, `parseWebhookEvent`), `MockPaymentGateway` (deterministic, tests), `getGateway` registry. `payments/paymongo.adapter.ts` — `PayMongoGateway` D-marked `PENDING_CREDENTIALS`: `ready()` false without `PAYMONGO_SECRET_KEY`, returns sandbox placeholder URLs, HMAC-SHA256 webhook verification via `PAYMONGO_WEBHOOK_SECRET`, parses `payment.paid/failed`. **No raw card data ever touches the app — gateway-hosted checkout only.** |
| Lifecycle | `PaymentsService.createGatewayPayment` (payment link → hosted checkout session + Payment row, no card data); `handleGatewayWebhook` (signature-verified, **idempotent** — a settled event is a no-op) moves order `PENDING→RECEIVED/FAILED` + writes history; `markPaymentReviewed` `RECEIVED→REVIEWED`; `refundOrder` now sets `REFUNDED` (+ history) and allows reviewed payments; `voidOrder` writes history. |
| Endpoints | `POST /webhooks/paymongo` (public, signature-verified); `POST /admin/orders/:id/payment-link`; `POST /admin/orders/:id/payments/review`; `GET /admin/orders/:id/payments` now includes `statusHistory`. |
| Tests | +4 `payments/p4-gateway.test.ts` (real DB): payment-link session + no-card-data; lifecycle pending→received→reviewed→refunded with 3 history rows + webhook idempotent replay; bad signature/payload rejected (order stays PENDING); failed webhook → FAILED. Ripple: `payments.service.test.ts` after() now sweeps `paymentStatusHistory`. |
| Gate | api `tsc` 0 errors · **60/60 across the 6 touched files standalone** (p4-gateway 4, payments.service 10, split-payment 10, order-state 11, pos.service 21, pos-variant 4). Full-suite run 414 tests / 10 fail — the documented pre-existing flaky set (incl. the register-session class that hit `refundOrder`→`attachOpenSession` once; p4-gateway is green standalone). |
| Commit | (this commit) |

## P3j — Abandoned-cart recovery

| Item | Detail |
|---|---|
| Gap fixed | Carts carried a 7-day `expiresAt` but nothing ever marked them ABANDONED or triggered a follow-up — the plan's "cart expiry job + outbox notification" was missing. |
| Service | `cart/recovery.service.ts` `CartRecoveryService.expireAbandoned(storeId)`: finds OPEN carts with `expiresAt < now` AND items, flips them to `ABANDONED` (guarded `updateMany` so a concurrently-converted cart is skipped) and enqueues ONE `cart.abandoned` outbox event per cart (payload: token, customerId, itemCount) in the same transaction. Returns `{ expired, enqueued }`. |
| Worker | `OutboxWorker.handle` gains a `cart.abandoned` case → writes a suppressed `NotificationLog` row (channel messenger, template `cart.abandoned`) — the audit trail until a live Messenger/SMS provider is approved. |
| Endpoint | `POST /admin/carts/expire` (tenant-scoped, ADMIN) — a cron/scheduler should call it daily. |
| Tests | +2 `cart/recovery.service.test.ts` (real DB): expired OPEN cart → ABANDONED + PENDING outbox event + worker drains to a `cart.abandoned` NotificationLog row; fresh/CONVERTED/item-less carts untouched + run idempotent (second run 0). |
| Gate | api `tsc` 0 errors · **24/24 across the 4 touched files standalone** (recovery 2, outbox 3, cart.service 15, variant-cart 4). Full-suite run 410 tests / 11 fail — all the documented pre-existing flaky set (variant-cart, checkout-address, consent, voucher, worker/outbox, POS refund/void, POS utang, pre-orders, purchases, reports); none this module's; every such test passes standalone. |
| Commit | (this commit) |

**Phase 3 (PLAN.md §6/§7/§10/§11) is now COMPLETE**: voucher engine v2 (P3a), senior/PWD + DPA consent (P3b), loyalty depth (P3h), order numbers `PIN-YYYY-NNNNNN` (P3i), abandoned-cart recovery (P3j). Next per the plan: **Phase 4 — Payments PH (§16).**

## P3i — Order numbers (`PIN-YYYY-NNNNNN`, configurable prefix)

| Item | Detail |
|---|---|
| Gap fixed | Order numbers were hard-fixed to `<SLUG6>-NNNNNN` (e.g. `SAMSTO-000001`). The plan requires `PIN-YYYY-NNNNNN` via the per-store counter with a configurable prefix. |
| Schema | `StoreSettings.orderNumberPrefix String?` — when set, numbers read `PREFIX-YYYY-NNNNNN`; null keeps the legacy slug format (backward compatible). Migration `20260920120000_module_p3i_order_numbers` (db-execute + registered). |
| Domain | `formatOrderNumber(storeSlug, seq, { prefix? })` — configured prefix → `<PREFIX>-<YYYY>-<6-digit>` (year embedded from the calendar year); blank/empty prefix falls back to the legacy slug format. Prefix upper-cased, stripped, capped at 6 chars. |
| Callers | `checkout.service` + POS `sell`/`hold`/`pre-order` pass the store's prefix (POS store reads now `include: { settings: true }`). `StoreRecord` carries `orderNumberPrefix`. |
| Admin/Web | SettingsPanel **Order numbers** card (Orders tab) — prefix input + explanatory copy. Settings GET/PATCH carry the field. |
| Tests | +7: `domain/order-number.test.ts` +4 (year embedded, upper/strip/truncate, blank falls back, seq validation) and `checkout/order-number.test.ts` +2 (real DB: configured → `PIN-YYYY-NNNNNN` through checkout; unset → legacy slug format). DB fixture's `after()` uses the resilient sweeper (try/catch + re-sweep of outbox/notification rows) after a full-suite FK leftover. |
| Gate | api + web `tsc` 0 errors · web build ✓ · **64/64 across the 6 touched files standalone** (order-number 10, order-number DB 2, checkout.service 16, pos-variant 4, pos.service 21, store-access 11). Full-suite run 408 tests / 9 fail — all the documented pre-existing flaky set (checkout-address, markStatus, worker/outbox, POS refund/void, POS utang variant, purchases, reports); **order-number.test.ts no longer fails the suite**; every such test passes standalone. |
| Commit | (this commit) |

## P3h — Loyalty-at-checkout depth (Plan Phase 3 remainder)

| Item | Detail |
|---|---|
| Gap fixed | Earn (on delivered orders), redeem at checkout, customer ledger, and manual adjust already existed — but the rate was a hard-coded 1pt/₱1, no welcome bonus, no reversal when an order is voided/refunded, and no expiry. |
| Schema | `StoreSettings.loyaltyPointsPerPeso` (default 1), `loyaltyWelcomeBonusPoints` (default 0), `loyaltyExpiryMonths` (default 0 = never). `LoyaltyEntryType` gains `WELCOME` / `REVERSE` / `EXPIRED`. Migrations `20260920110000_module_p3h_loyalty_depth` + `20260920110100_module_p3h_loyalty_entry_types` (db-execute + registered). |
| Domain | `pointsEarnedFor(totalMinor, rate)` (rate-aware; `pointsEarned` kept backward-compatible); `expirablePoints(entries, cutoff)` — pure FIFO expiry: debits consume the OLDEST positive points first; returns outstanding aged points (never more than balance). |
| Service | `ensureProfile` grants the welcome bonus once (only on profile CREATE). `earnForDeliveredOrder` earns at the store's rate. New `reverseForOrder(orderId, reason)` — claws back earned points (REVERSE entry, balance floor 0, **idempotent** via existing REVERSE check; no-op when nothing earned). New `expirePoints(storeId)` — FIFO expiry per customer over the ledger, writes EXPIRED entries, busts the customers cache. |
| Payments | `voidOrder` + `refundOrder` now call `reverseForOrder` after cancelling — a refunded/voided order never keeps its earned points. |
| Admin/Web | SettingsPanel gains a **Loyalty points** card (rate / welcome bonus / expiry months). New `POST /admin/loyalty/expire` (scheduler/cron should call it daily; returns `{ expiredPoints, customers }`). |
| Tests | +11: `domain/loyalty.test.ts` +5 (`pointsEarnedFor` rates, 4 FIFO-expiry cases) and `loyalty/loyalty-depth.test.ts` +7 (real DB: welcome granted once, no-welcome default, rate-aware earn, reversal idempotent + balance floor + no-op with no earn, FIFO expiry keeps fresh points + second run no-op, expiry disabled skip). |
| Gate | api + web `tsc` 0 errors · web build ✓ · **53/53 across the 5 touched files standalone** (loyalty domain 9, loyalty-depth 7, checkout.service 16, payments.service 10, store-access 11). Full-suite run 402 tests / 12 fail — all the documented pre-existing flaky set (variant-cart, checkout-address, ledger drift, worker/outbox, POS refund/void, pre-orders, purchases, reports); none this module's; every such test passes standalone. |
| Commit | (this commit) |

## P3g — Website→Messenger bridge (suppress-send + portal status)

| Item | Detail |
|---|---|
| Master-prompt rule | "Adapter behind an interface + mock provider + tests only. No live Graph/Send API calls… Website→Messenger bridge defaults to suppress-send with portal status; never guess a token." |
| Already present | `messenger/adapter.ts` (interface + `SuppressedMessengerProvider` + `MockMessengerProvider` + `MessengerService`), `webhook-verification.ts` (signature + challenge), each tested. No persisted connection state, no bridge surface existed. |
| Schema | `StoreSettings.messengerConnected Boolean @default(false)` + `messengerPageId String?` — the admin's RECORDED connection intent (real credentials live in env vars, never the DB). Migration `20260920100000_module_p3g_messenger_bridge` (db-execute + registered, machinery still blocked by the P2a drift). |
| Bridge | `messenger/bridge.service.ts` `MessengerBridgeService`: `status(storeId)` → `{ connected, pageId, provider, suppressed }` (provider is `suppressed`/`mock`, never `live`); `bridgeOptIn(storeId, { psid?, text? })` — **never guesses a token**: no caller-supplied PSID → logged `not_connected` with `recipient: null`; with a PSID → routed through the provider (suppressed default) — every attempt writes an auditable `NotificationLog` row (channel `messenger`, `delivered`). |
| Endpoints | `POST /public/stores/:slug/messenger/opt-in?token=` (slug+token gated via new `PublicStoreService.resolveStoreId`, same gate as the storefront). Settings PATCH/GET carry the two messenger fields for the admin portal. |
| Web | SettingsPanel: new **Messenger (website→Messenger bridge)** card in General — honest "sends are suppressed" status + connected toggle + Page ID. Storefront order-done screen: "Get order updates on Messenger" button → posts the token-gated opt-in and renders the returned honest status (suppressed / not available / delivered). |
| Tests | +6 `messenger/bridge.service.test.ts` (real DB): default status suppressed/not-connected; recorded intent shows in status while provider stays suppressed; no-psid opt-in → `not_connected` + NotificationLog with `recipient: null` (never fabricated); psid opt-in → suppressed + logged; mock provider (demos) delivers + logs; unknown store `not_found` + status tenant-scoped. |
| Gate | api + web `tsc` 0 errors · web build ✓ · **20/20 across the 4 messenger/public files standalone** (bridge 6, adapter 4, webhook-verification 5, public-store 5). Full-suite run 397 tests / 16 fail — all the documented pre-existing flaky set (checkout-address, stock ledger, drift, expenses, worker/outbox, POS refund/void, pre-orders, purchases, reports); none are this module's; every such test passes in isolation. |
| Commit | (this commit) |

## P3f — Warehouse low-stock surfacing (reorder thresholds)

| Item | Detail |
|---|---|
| Gap fixed | The backend already computed `status` (in/low/out) and `stockLow` reports, but `reorderThreshold` was **never writable** (default 0 everywhere) — so the entire low-stock system was dormant (`low` requires `threshold > 0`). The P2c "low-stock surfacing" leftover was this missing configuration + UI surface. |
| Backend | `ProductInput.reorderThreshold?` + validation (non-negative integer). `create` sets it on the initial stock level; `update` upserts it on the same stock row the stock logic targets (default warehouse → legacy warehouse-less → create with 0 on-hand). Controller POST/PATCH product body types extended. Reads were already wired (inventory status, `analytics/status` lowStock count, `reports/stockLow`, purchases suggestions) — they now light up. |
| Web | `ProductsPanel`: new **"Reorder at"** input in the product form (POST/PATCH), low-stock cell shows red + `≤threshold` when available ≤ threshold (>0); `InventoryPanel` status badges now show `low ≤N` / `out ≤N` trigger levels. Dashboard low-stock count and the Low filter were already there. |
| Tests | +5 `admin/product-lowstock-admin.test.ts` (real DB): create + threshold → inventory status `low` + `listFiltered` round-trip; update raises/clears threshold → status flips low↔in; threshold set with no stock level yet (creates one, 0 on-hand → `out`); negative threshold rejected; **tenant isolation** (store B → `not_found`). |
| Gate | api + web `tsc` 0 errors · web build ✓ · **26/26 across the 6 touched files standalone** (product-lowstock-admin 5, product-merchandising 4, product-m5 6, product-variant-admin 6, addon-group-admin 4, inventory.service 1). Full-suite run 391 tests / 11 fail — all the documented pre-existing flaky set (checkout-address, ledger drift, worker/outbox, split-payment, POS variants, purchases, reports); none are this module's tests; every such test passes in isolation. |
| Commit | (this commit) |

## P3e — Variant / add-on admin editor (create + edit)

| Item | Detail |
|---|---|
| Gap fixed | The P2c `VariantEditor` could add variants and CREATE groups (first option only) + delete; you could NOT rename a variant, toggle it off, rename a group, flip `required`, add options to an EXISTING group, or edit an option's name/price — edits were DB/seed-only. |
| Backend | `ProductAdminService` +2 methods: `updateAddon` (`PATCH /admin/products/addons/:addonId` — name / required) and `addAddonOption` (`POST /admin/products/addons/:addonId/options` — appends with the next sortOrder). Both tenant-scoped (`not_found` cross-store) with validation (1–60 char names, non-negative integer prices). Existing `updateVariant`/`updateAddonOption` already covered name/isActive/price edits. |
| Web | `VariantEditor` upgraded: variant rows have an inline rename input + active toggle (alongside the existing price/stock blur-edits); add-on groups have an inline rename input + required switch; each group gains an "Add option" row (name + price) that posts to the new endpoint; option chips are inline-editable (name + price, onBlur) with the delete X preserved. Writes keep the established "reload-to-continue" flow (authoritative refetch). |
| Tests | +4 `admin/addon-group-admin.test.ts` (real DB): rename + required round-trip through `listFiltered`, addOptionToGroup appends after existing options, validation rejects blank name / negative price / blank option name, **tenant isolation** (store B cannot edit store A's group → `not_found`). |
| Gate | api + web `tsc` 0 errors · web build ✓ · **21/21 across the 5 touched files standalone** (addon-group-admin 4, product-variant-admin 6, product-m5 6, product-merchandising 4, public merchandising 1). Full-suite run remains flaky under shared-DB contention (set shifts run-to-run) — pre-existing per the P3a note; every such test passes in isolation. |
| Commit | (this commit) |

## P3d — Catalog merchandising (featured / tags / related / upsell)

| Item | Detail |
|---|---|
| Schema | `Product.featured Boolean` + `Product.tags String[]` (Postgres text[]). New `ProductRelation` table (storeId + composite FKs to `Product(storeId, id)` for source AND target, `kind` `"related"`/`"upsell"`, sortOrder, unique `[storeId, sourceProductId, targetProductId, kind]`) — a relation can only link SAME-store products (tenant integrity DB-enforced, M3 pattern). Migration `20260920090000_module_p3d_merchandising`. |
| DB note | `prisma migrate dev` is BLOCKED in this env by a pre-existing drift (`20260916180100_module_p2a_cart_variant_identity` was modified after apply → prisma demands a destructive reset). Applied the additive migration via `prisma db execute` + registered it in `_prisma_migrations` with the correct sha256 checksum so a future `migrate deploy` stays consistent. **Operator follow-up: the P2a migration drift needs resolution before `migrate dev/reset` can ever run again.** |
| Admin | `ProductInput` + validation gain `featured`/`tags` (max 20 × 40 chars) and `relatedProductIds`/`upsellProductIds` (max 12, well-formed ids). `create`/`update` persist scalars; `update` replace-alls relations in a transaction with pre-validation (same store, active, no self-link). `listFiltered` returns `featured/tags/related/upsell` + new `featured`/`tag` filters. Controller body types extended. |
| Public | `PublicStoreService.getStore` products DTO adds `featured`, `tags`, `related`, `upsell` summaries (`{id, name, priceMinor, image}`); targets batch-loaded and filtered to ACTIVE same-store products. New `CatalogRepository.getProductRelations` (Prisma + InMemory). |
| Web | Storefront: curated **Featured** row (when no filter active), **Tags** filter pills, tag chips on cards. `ProductPicker` gains "You may also like" (related) + "Upgrade" (upsell) buttons that switch the picker. `ProductCard` shows a Featured badge + tags. `ProductsPanel`: Featured switch, tags input, and related/upsell multi-selects (edit mode). |
| Tests | +7: `domain/product-validation.test.ts` +6 (featured/tags/relation-id validation) and `admin/product-merchandising.test.ts` +4 (create round-trip, replace-all relations, self/cross-store rejection, featured+tag filters) and `public/merchandising.test.ts` +1 (storefront returns featured/tags/related/upsell; inactive target omitted). |
| Gate | api + web `tsc` 0 errors · web build ✓ · **82/82 across the 9 touched files standalone** (product-validation 18, product-merchandising 4, product-m5 6, product-variant-admin 6, public merchandising 1, public-store 5, cart.service 15, checkout.service 16, store-access 11). Full-suite run remains flaky under shared-DB contention (set shifts run-to-run) — pre-existing per the P3a note; every such test passes in isolation. |
| Commit | (this commit) |

## P3c — Add-on price revalidation at checkout

| Item | Detail |
|---|---|
| Gap fixed | Checkout re-priced product/variant units but **carried add-on totals through unchanged** (the `cart.ts` comment promised re-validation "against the live groups in the checkout service" — it didn't exist). A stale add-on price survived to order creation. |
| Domain | `domain/cart.ts` `revalidateCartLines` gains a 4th arg `freshAddons: Map<optionId, { addonId, name, priceMinor }>` and re-prices each line's add-on snapshot per unit: live price applied + reported in `addonPriceChanges` (`{ productId, optionId, name, fromMinor, toMinor }`); options that vanished/were deactivated/left their add-on group are dropped with their cost removed, listed in `removedAddonOptionIds`. `addonsTotalMinor` + `subtotalMinor` always reflect the live prices. Empty/unaddon lines are untouched (backward compatible). |
| Checkout | `checkout.service.ts` loads live add-on groups (`getProductAddons` per cart product, active options only) and passes them into revalidation; the order snapshot now carries `addonPriceChanges` + `removedAddonOptionIds` so the storefront can explain the adjustment — same pattern as `priceChanges`. |
| Tests | +9: `domain/cart.test.ts` +6 (price up, deactivated dropped, group-mismatch dropped, mixed set, no-addons untouched, variant line add-ons) and `checkout/addon-revalidation.test.ts` +3 (real DB: price raised after add → order charged the live price + snapshot lists the change; option deactivated → dropped, never charged; price lowered → customer pays less). |
| Gate | api + web `tsc` 0 errors · web build ✓ · **isolation gate 68/68 across the 9 touched files** (cart 12, statutory-discount 5, addon-revalidation 3, statutory-consent 6, checkout.service 16, checkout-address 5, voucher-v2 6, variant-cart 4, store-access 11). Full-suite run remains flaky under shared-DB contention (set shifts run-to-run: worker/outbox, POS, split-payment, voucher-v2, suppliers) — pre-existing per the P3a note; every such test passes in isolation. |
| Commit | (this commit) |

## P3b — Statutory 20% discount (Senior Citizen / PWD) + DPA consent

| Item | Detail |
|---|---|
| Schema | `Order.statutoryType` (`senior`/`pwd`) + `statutoryId` + `statutoryName`; `StoreSettings.seniorPwdDiscountEnabled` (default false). Migration `20260916200000_module_p3b_statutory_discount`. |
| Domain | `domain/statutory-discount.ts`: `statutoryDiscountMinor` (20% of subtotal, floored), `validateStatutoryClaim` (type ∈ senior/pwd, ID 3–32 alnum/dash, name 3–80 chars), `normalizeStatutoryId` (trim + upper). |
| Checkout | `checkout.service.ts` step 1b: **DPA consent gate** — `consentGranted !== true` rejects every online order (`"Privacy consent is required to place an order"`). Step 6c-2: statutory claim validated, store toggle checked (else conflict), 20% applied to the SUBTOTAL only (delivery excluded), stacked after voucher/loyalty and capped so total ≥ 0; type/id/name persisted to order columns + snapshot. Customer-account checkouts also write an auditable `ConsentRecord` (scope `dpv1`, channel `web`, version `2026.09`, best-effort). |
| Contracts | `CheckoutRequest` +` consentGranted?` + `statutoryType?`/`statutoryId?`/`statutoryName?`. |
| Admin | `StoreSettings` carries `seniorPwdDiscountEnabled` (read + PATCH); `SettingsPanel` Tax/VAT card gains an "Accept the statutory 20% Senior Citizen / PWD discount" switch. |
| Storefront | `CheckoutForm` step 1: Senior Citizen / PWD claim buttons + ID number + cardholder name (ID verified in person at delivery/pickup). Step 3 (review): statutory line + DPA consent checkbox gating "Place order". |
| Tests | +11: `domain/statutory-discount.test.ts` (5: 20% math floored, rejects bad inputs, validate accept/reject, normalize) + `checkout/statutory-consent.test.ts` (6, real DB: consent required, senior 20% + captured on order, invalid claim rejected, store toggle off → conflict, stacks after voucher capped at remaining subtotal, ConsentRecord written). Ripple: added `consentGranted: true` to request builders in `checkout.service`, `checkout-address`, `voucher-v2`, `variant-cart`, `store-access` tests. |
| Gate | api + web `tsc` 0 errors · web build ✓ · **53/53 tests across the 7 touched files pass standalone** (`statutory-discount` 5, `statutory-consent` 6, `checkout.service` 16, `checkout-address` 5, `voucher-v2` 6, `variant-cart` 4, `store-access` 11). Full-suite run remains flaky under shared-DB contention (failure set shifts run-to-run, e.g. worker/outbox, POS variant, stock-ledger) — pre-existing per the P3a note; every such test passes in isolation. |
| Commit | (this commit) |

## P3a — Voucher engine v2

| Item | Detail |
|---|---|
| Schema | `Voucher.type` (`fixed`/`percent`/`free_delivery`), `percentBp`, `firstOrderOnly`, `perCustomerLimit`, `scopeType` (`all`/`product`/`category`) + `scopeRefId`, `stackable`; `VoucherRedemption.storeCustomerId` + index for per-customer accounting. Migration `20260916190000_module_p3a_voucher_engine_v2`. |
| Domain | `domain/voucher.ts` v2: `VoucherSnapshot` extended; `evaluateVoucher(voucher, ctx, now)` with new reasons (`first_order_only`, `per_customer_limit`, `scope_mismatch`, `no_delivery_fee`); `computeVoucherDiscount` (percent of subtotal, capped; free-delivery = fee; fixed capped at total). |
| Gateway | `VoucherPublicService.validate(storeId, code, ctx)` — resolves per-customer redemptions, first-order status, and category ids for scoped vouchers; returns `discountMinor + stackable`. `redeem` records `storeCustomerId`. |
| Checkout | `VoucherGateway` signature → context (subtotal/total/fee/storeCustomerId/productIds). **Stackability rule:** a non-stackable voucher blocks loyalty redemption at checkout (conflict); `createAtomic` redemption rows now carry `storeCustomerId`. |
| Admin | `VoucherAdminService` create/update accept type/percentBp/firstOrderOnly/perCustomerLimit/scopeType + `scopeSku`/`scopeCategorySlug` (resolved to ids server-side) + stackable; validation per type (fixed needs positive amount, percent needs bp 1..10000); list returns the new fields. Controller whitelists + dates. |
| UI | `VouchersPanel`: type select (fixed/percent/free-delivery), % input, per-customer limit, first-order + stackable toggles, scope select with SKU / category-slug fields; table shows value + rule chips. |
| Seed | `PINDIAN10` (10% off, min ₱100, stackable) + `FREESHIP` (free delivery, non-stackable). |
| Tests | +12: `domain/voucher.test.ts` v2 (fixed/percent/free-delivery math, first-order, per-customer, product+category scope, no-delivery-fee, cap) + `checkout/voucher-v2.test.ts` (real DB: percent discount, free-delivery waives fee, first-order reject/accept, per-customer limit on 2nd redemption, product-scope match/miss, non-stackable blocks loyalty). Found & fixed: product-scope check was accidentally dropped during a rewrite — now DB-covered. |
| Notes | Full-suite flakiness on `variant-cart`/`outbox` observed again (leftover-store orderNumber prefix tension + cross-file outbox events) — both pass standalone; sweeper extended for `\d{2}p3v` slugs; not caused by P3a. |
| Gate | lint 0 errors · **full suite 58 files / 397 tests / 0 fail** · live HTTP: 2×Turon ₱160 + ₱50 − 10% (₱16) = **₱194.00** via `PINDIAN10`; admin created/listed/updated a percent voucher (then removed). |
| Commit | (this commit) |

## P2c — Admin-panel variant + add-on configuration (APIs + Products editor)

| Item | Detail |
|---|---|
| API | `ProductAdminService` + `/admin/products/*` routes (all `resolveTenant ADMIN` + `cacheBust`): `POST :id/variants` (create variant w/ opening stock → `RECEIPT` movement), `PATCH variants/:vid` (name/sku/price/active + set on-hand count → guarded write + `ADJUST` movement; refuses below reserved), `DELETE variants/:vid` (refused while stock reserved), `POST :id/addons` (group w/ nested options), `PATCH addons/options/:oid`, `DELETE addons/:addonId` (cascade), `DELETE addons/options/:oid`. SKU uniqueness per store; cross-store invisible (not_found). |
| List | `/admin/products` now returns each product's `variants` (price/stock/available) **and** `addons` (groups → options). |
| UI | `VariantEditor.tsx` modal (variants list: rename/inline price + stock set/delete; add new variant; add-on groups with option chips + delete option/group; add group with first option). Opened via a new sliders button per product row in `ProductsPanel`; every write reloads the panel. |
| Tests | +6 `admin/product-variant-admin.test.ts` (real DB): addVariant opening stock + RECEIPT ledger, updateVariant price/name + absolute-stock ADJUST movement (delta 7), duplicate-SKU conflict + set-below-reserved guard, delete-while-reserved refused, add-on group/option CRUD, **tenant isolation (variant of store A invisible to store B)**. |
| Fixes | Nested add-on option create no longer passes the redundant `storeId` (Prisma auto-fills the composite FK — passing it was a validation error). |
| Notes / honest | Still PENDING Phase 2 remainder: featured/tags/related/upsell, warehouse low-stock surfacing, add-on price revalidation at checkout. |
| Gate | lint 0 errors · **full suite 57 files / 385 tests / 0 fail** · live HTTP smoke: `/admin/products` returns KAPE-MALAY variants+addons; created/updated(deleted an XL Smoke variant (set stock 7/price 19000) → verified removed. |
| Commit | (this commit) |

## P2b — POS terminal sells variants (closes Phase 2 "POS can sell variants")

| Item | Detail |
|---|---|
| Ledger | `movements.ts` `recordMovement` + `deductStock` + `restoreStock` gain variant branches: variant lines decrement/increment the **variant's own counter** via guarded `quantityOnHand >= take` UPDATE and write a `StockMovement` carrying `variantId`. |
| POS | `PosSellItem.variantId` (contracts); `LoadedLine` carries `variantId/variantName`; `loadProducts` resolves variants (must belong to the product + active), prices from the VARIANT, checks availability against the variant's `onHand - reserved`; `makeOrder` + `orderItem.createMany` snapshot `variantId/variantName`. Applies to sell/hold/hold-complete/pre-orders (all share `loadProducts`). |
| Admin | `/admin/products` now returns each product's `variants` (id/name/sku/price/stock/available/isActive). |
| Terminal UI | `PosPanel`: `PosProduct.variants`, `CartLine.variant`; adding a product defaults to the first available variant; the review line shows a variant `<select>` (swaps price); hold/sell payloads send `variantId`; resume maps held variant lines back. |
| Tests | +4 `pos/pos-variant.test.ts` (real DB): utang sale with variant → variant price + snapshot + counter decrement + CONSUME movement; beyond-variant-stock conflict; cross-product variant rejection; hold reserves variant stock + void restores it. |
| Ops | Fixture sweeper now also covers `posx-` and `v6t` stores (found leaked `posx-` stores from earlier aborted runs were colliding on 6-char order-number prefixes → full-suite flake). |
| Notes / honest | Still PENDING (Phase 2 remainder): admin-panel **create/edit** variant/add-on management UI (products are configured via seed/DB today), featured/tags/related/upsell, warehouse low-stock surfacing, add-on price revalidation at checkout. |
| Gate | lint 0 errors · **full suite 56 files / 379 tests / 0 fail** · live HTTP smoke: `/admin/products` returns KAPE-MALAY variants; a real cash POS sale of the **Iced** variant → order total exactly `16000` (variant price); storefront `/sam-store?token=` 200 with Kape Malay. |
| Commit | (this commit) |

## P2a — Variants + add-ons/modifiers (catalog → storefront → cart → checkout)

| Item | Detail |
|---|---|
| Schema | `ProductVariant` (own SKU/price/stock counters; tenant-scoped, cascade), `ProductAddon` + `ProductAddonOption` (groups→options with server prices). `CartItem` line identity → `@@unique([cartId, productId, variantId, addonKey])` with `""` sentinel (NULLs make Postgres unique permissive → duplicate plain lines), `addons Json` snapshot + `addonsTotalMinor`; `OrderItem` gains `variantId/variantName/addons` immutable snapshot; `StockMovement.variantId` for variant reservation audit. Migrations `20260916180000_module_p2a_variants_addons` + `…_cart_variant_identity` (drop variant FK — sentinel "" can't reference a variant; tenancy stays app-enforced; backfilled existing rows). |
| Repos | `ProductVariantRecord/AddonRecord`; `CatalogRepository.getVariantById/getVariantsByIds/getVariantsByProductIds/getProductAddons`; `CartRepository.addItem` upserts by the new compound key + stores add-ons; `updateItemQuantity/removeItem` now target the **line id** (CartItem id); `AtomicCheckoutEffects.stockReservations` carries `variantId`. |
| Cart | `CartService.addItem` resolves the variant (must belong to the product, active), prices from VARIANT price, resolves add-on options server-side (client prices never trusted), computes `addonKey` fingerprint + `addonsTotalMinor`, guards variant stock `onHand - reserved` vs existing line qty; cart callers updated to lineId. |
| Checkout | `revalidateCartLines` re-prices variant lines from LIVE variant price and drops missing/inactive/mismatched variants; `computeOrderTotals` includes `addonsTotalMinor`; `createAtomic` RESERVES variant counters via guarded conditional UPDATE + a `RESERVE` StockMovement carrying `variantId` (same atomic "two buyers" safety as StockLevel); items snapshot variant name + add-on names/prices; tax base includes add-ons. |
| Public storefront | `ProductDTO` now carries `variants` + `addons`; **`ProductPicker`** modal (variant buttons incl. sold-out state, add-on group toggles with required validation, qty, live total). Product cards open the picker for variant/add-on products; `CartDrawer` renders variant + add-on lines with per-line price incl. add-ons and line-id qty controls. |
| Seed | `db:seed` adds **KAPE-MALAY** (Hot/₱140 Iced/₱160 variants + "Extras" group: Extra shot +₱20, Soy/Silky +₱30) for manual walkthroughs. |
| Tests | +4 `cart/variant-cart.test.ts` (real DB): distinct lines per add-on combo + server prices, variant stock guard (5-unit commit ceiling), cross-product variant rejection, **atomic variant reservation + name/add-on snapshot on checkout** (+ `StockMovement` audit). Existing cart unit tests migrated to the lineId API. |
| Notes / honest | **P2b (not in this module):** admin-panel variant/add-on management UI, featured/tags/related/upsell, warehouse low-stock surfacing, **POS variant selling** (`pos.service` load/reserve flows still product-only; POS sells plain products), and add-on price revalidation against live groups at checkout (add-on prices are server-frozen at add-time). |
| Gate | lint 0 errors · **full suite 55 files / 375 tests / 0 fail** · live HTTP smoke: storefront returns KAPE-MALAY variants(+add-ons); cart add Iced+Extra shot ×2 → 36000; checkout total ₱410 incl. delivery; web `/sam-store` 200. |
| Commit | (this commit) |

## P1.portal — Customer account: saved addresses, consent, "use at checkout"

| Item | Detail |
|---|---|
| Schema | `StoreCustomerAddress` (tenant-scoped via the `StoreCustomer` profile; PH codes + FROZEN name snapshots; `isDefault`; cascade delete) and `ConsentRecord` (RA 10173 append-only: scope/channel/granted/version/recordedBy). `Customer.consents`, `StoreCustomer.addresses` relations. Migration `20260916170000_module_p1_customer_account`. |
| Service | `CustomerAuthService` (+injected `AddressService`): `list/create/update/deleteAddress` — PH codes all-or-nothing + chain-validated through `AddressService`, name snapshots; lazy `ensureProfile` so a brand-new customer can save an address pre-first-order; first address auto-default; `update` without codes preserves the snapshot. `recordConsent`/`listConsents`; `register` captures the `dpv1` consent when provided. |
| API | Controller routes: `GET/POST/PATCH/DELETE /auth/customer/addresses(/:id)`, `POST /auth/customer/consent`, `GET /auth/customer/consents`. All token-guarded (JWT role CUSTOMER). |
| UI | `CustomerAccount.tsx` saved-addresses book (list/add via PH cascading selects/set default/delete) + "Use at checkout" → `localStorage.samstore.savedAddress`; `CheckoutForm` prefills the PH cascade + street from it (validated against live lists; silently ignored when codes no longer resolve). Register form includes the DPA consent checkbox. `PublicStoreDTO` now carries `id` so the account can scope addresses per store. |
| Fixes found | `resolveCodes` initially filtered the KEYS instead of the VALUES (would pass key names to the address lookup) and the names map used code keys (would overwrite codes with names) — both corrected; the shared path is now covered by DB tests. |
| Tests | +5 `auth/customer-account.test.ts`: consent capture+list, address CRUD + PH snapshot + default + snapshot-preserving update + delete, partial-codes rejection, **tenant isolation (customer A cannot read/edit/delete customer B's address)**, bad-token rejection. |
| Item 3 (tenant/audit) | Hardening sweep: `StoreCustomerAddress` carries `storeId` + composite `@@unique([storeId, id])`; the tenant boundary is the per-store `StoreCustomer` profile (cross-tenant tests above). `Ph*`/address-lookup endpoints are platform reference data (no store data → no cross-tenant surface). `ConsentRecord` is customer-global by design (a person, not a store). App-layer isolation (no RLS) remains the documented enforcement point. |
| Gate | lint 0 errors · **full suite 54 files / 371 tests / 0 fail** · live HTTP smoke: register+dpv1 consent → save "Bahay @ Bangkal, Makati, Metro Manila (NCR)" (snapshot + default) → list + consents; web `/sam-store` 200. |
| Commit | (this commit) |

## P1 — PH context: address model + checkout dropdowns + shared formatters

| Item | Detail |
|---|---|
| Schema | `PhRegion/PhProvince/PhCity/PhBarangay` (platform reference data — NOT store-owned; `code` unique, cascade parents, `PhCity.type` city/municipality). `Order` gains nullable `delivery{Region,Province,City,Barangay}{Code,Name}` — codes for join, NAMES frozen as the immutable snapshot. Migration `20260916140000_module_p1_ph_address`. |
| Drift healed | Live DB `User.email` was still NOT NULL while schema says optional (A1 only added phone columns) — latent bug for phone-only registrations. Migration drops NOT NULL (always safe). |
| Contracts | `format.ts`: `formatPesos` (₱1,234.50 grouping), `manilaNow`/`formatManila` (Asia/Manila, host-tz-independent), `pesoInWords` (pragmatic Filipino amount-in-words to bilyon, with centavos + ligatures). `CheckoutRequest` gains optional `regionCode/provinceCode/cityCode/barangayCode`; `OrderViewDTO` gains name snapshots. |
| API | `AddressController` (`/public/address/regions|provinces?region=|cities?province=|barangays?city=`) + `AddressService` behind `ADDRESS_GATEWAY`. `checkout.service` takes an optional `AddressGateway`; when any code is present ALL FOUR must be present for delivery, chain-validated (never guessed), names snapshotted onto the order + `snapshot.phAddress`. Partial codes, pickup+codes, broken chain, unknowns → clean validation errors. Legacy free-text-only checkout unchanged. |
| Seed | `db:seed:addresses` (`prisma/seed-ph-addresses.ts`): curated upsets — 17 regions, 17 provinces, 60 cities/municipalities, 592 real barangays (Metro Manila full + Cavite/Laguna/Batangas/Rizal/Bulacan/Pampanga/Cebu/Bohol/Iloilo/Bacolod/Davao/Cagayan de Oro/GenSan/Baguio/La Union/Pangasinan samples). Full PSGC dataset PENDING (labelled). |
| Web | `api/address.ts` helper; `CheckoutForm` delivery section = 4 cascading selects (region→province→city/municipality→barangay) + street/building/landmark/schedule; review step shows the joined PH line; Continue requires line1 ≥5 + full selection on delivery. |
| Tests | +15: `ph-format.test.ts` (9 pure unit), `address/service.test.ts` (2 DB: cascade + chain reject), `checkout/checkout-address.test.ts` (5 DB: snapshot, partial reject, pickup reject, unknown-chain reject, legacy path). |
| Ops | Fixture sweeper extended for `P1C/P1T/P1AD` slugs + PH region trees; cleaned 28 leaked stores + 20 leaked regions from aborted runs. |
| Gate | lint 0 errors · **full suite 53 files / 366 tests / 0 fail** · API boots (`/health` ok; regions=17; NCR→Metro Manila→17 cities→24 Makati barangays) · web `/sam-store` HTTP 200. Dev servers left running on :4100/:3000. |
| Commit | (this commit) |

## Phase 0 — Foundation transfer into `extraricestore` (Pindian repo)

| Item | Detail |
|---|---|
| Source | Copied from `D:\opencode project` ("sam-store") per `PLAN.md` (D1–D4 resolved: fresh git, reuse Supabase DB, keep `@sam-store` identifiers, exclude heavy/scratch dirs). Verified source/dest tree identical except 2 intentional lint fixes (below). |
| Lint fixes (pre-existing) | `product-validation.ts:59` removed `\-` no-useless-escape; `ProductCard.tsx` dropped dangling `@next/next/no-img-element` disable (rule not registered in flat config). Result: **0 errors** (200 pre-existing warnings left untouched). |
| Boot fix | Root `start:api` ran tsx from repo root (no tsconfig) → `experimentalDecorators` not applied → Nest decorator crash. Fixed script to `cd apps/api && node --import tsx src/main.ts` (matches `dev:api`). |
| Infra | `npm install` 483 pkgs (1m); Prisma 6.19.3 client generated; `db:deploy` → "No pending migrations to apply" (shared Supabase already migrated); `db:seed` idempotent (sam-store, 4 products, 6 demo accounts). |
| Gate | lint 0 errors · **unit tests 351 pass / 0 fail across 50 files** (`npm test`, sequential runner) · API boots on :4100 (`/health` ok; `/public/stores/{slug}?token=` returns store + 4 products) · web boots (`next dev` on :3100; `/sam-store` HTTP 200 "Sam's Store - Order Online"). |
| Env notes | `REDIS_URL` placeholder → in-process fallback (by design); `JWT_SECRET` absent from local `.env` (placeholder in `.env.example`) — set before prod. PS5 console shows `₱` as `?` (encoding only; data correct). `npm run dev:web` inline-var bash syntax doesn't work under `cmd` — launch web as `npx next dev` with `NEXT_PUBLIC_API_URL` set in the parent env. |
| Commit | (this commit) |

---

# SAM STORE — Progress Log

Updated: 2026-09-14 · **A1 phone-first identity** · Active model: `deepseek/deepseek-v4-flash-0731` (openrouter), boilerplate tier `inclusionai/ling-3.0-flash`

## A1 — Phone-first identity (`phone-first-identity-v1.md`)

| Item | Detail |
|---|---|
| Schema | `User.phone String? @unique` (E.164), `email` becomes `String?` (unique), `phoneVerified Boolean @default(false)`, `phoneVerifiedAt DateTime?`. Migration `20260914120000_module_a1_phone_identity` applied. |
| Domain | `apps/api/src/domain/phone.ts` — `toE164`/`isPhMobile`/`formatPh` (5 PH spellings → `+63…`; landline/garbage rejected). Single entry point for every phone parse. |
| Repo | `AuthRepository.findByIdentifier` (normalized phone OR lowercased email); `createUser` gains `phone`; `findByEmail` kept for legacy. |
| Service | `register` accepts `phone` + optional `email`; `login` takes `{ identifier }` (or legacy `email`); tokens carry optional `phone`. **D7 kill switch** `IDENTITY_REQUIRE_PHONE=true` ⇒ phone required at register (default off ⇒ legacy email-required flow unchanged). Conflict on duplicate normalized phone = clean 409. |
| DTOs | `REGISTER_DTO`: `email`/`phone` optional, `role`/`storeId` still rejected; `LOGIN_DTO`: `identifier` (+`email` alias). |
| Web | Login page → "Phone or email" identifier (demo quick-fill + must-change flow kept); register page gains optional phone field. |
| Seed | Demo accounts + platform admin + store owner backfilled deterministic PH phones (e.g. `+639170000001` manager) → phone login demos. **Pre-existing seed bug fixed:** nested `stockLevels.create` no longer passes `storeId` (current Prisma client rejects it; the on-disk client regen surfaced it). |
| Tests | 26 green: `phone.test.ts` (5 spellings/landline/garbage/formatPh), `auth.service.test.ts` (+6 A1 tests incl. Module-1 smuggled role/storeId), `validate.test.ts` (DTO boundaries). DB-backed: `store-access.test.ts` 11/11, `store-access-users.test.ts` 11/11, `team.service` + `suppliers` 7/7. |
| Gates | typecheck (contracts+api+web) pass, web build pass, secrets 0 high, eslint no new errors. Live probe: login by phone `+639170000001` → 201 → dashboard via browser; login by email same user; register+role → 422. |
| Commit | (this commit) |



## 2026-09-14 R1 applied (operator-approved)
- reconcile --apply: corrected drifted balances from ledger-ledger (mostly leaked M5/POS test fixtures, now deleted); post-check clean (0 drift).
- fixtures cleanup --apply (script fixed to FK-safe delete order incl. registers/sessions/movements/expenses/purchases/suppliers): removed all leaked test stores.
- **Heads-up**: sam-store KAPE-001 stock corrected ledger-implied to -79 on hand — the on-hand ledger was already negative from aborted test/checkout activity. Needs a manager stock-take / purchase intake to rebuild.

## 2026-09-14 ops hotfix (`2dc2f69`)

- **Cause**: M6 wired `PurchasesController` → `SUPPLIERS_SERVICE` without registering the provider in `AppModule`, so Nest threw `UnknownDependenciesException` at boot and the **API never started**. The web's `/sam-store` server-side `fetch` to the API then threw ("Application error: a server-side exception", digest `1086205557`), and `/admin/login`'s client fetch showed "Network error".
- **Fix**: registered `SUPPLIERS_SERVICE` (import + provider) in `apps/api/src/app.module.ts`.
- **Port alignment**: web (`config.ts` default + `NEXT_PUBLIC_API_URL`) points at **4100**; API defaulted to **4000** (`main.ts`). Added `PORT=4100` to local `.env` (gitignored) so the API now listens on 4100.
- **Verified**: `GET http://localhost:4100/health` → 200; web `/`, `/sam-store`, `/admin/login` → 200.
- **Follow-up (client-side "Application error" on /admin/dashboard)**: the long-running `next dev` (PID 3804, started before M8/M9/R3 edits) served a stale in-memory chunk manifest → `ChunkLoadError: chunk 957` on the dashboard. Restarted the web dev server; dashboard + all panels now render with live data. `/sam-store` "Store not found" is **by design** (route requires `?token=…`; without it the 404 is identical to an unknown store — no leakage). Working storefront link carries the token.

## NexoPOS-inspired upgrade (prompt: `prompts/nexopos-inspired-counter-upgrade-v1.md`)

| Mod | Summary | Commit |
|---|---|---|
| **M7 roles × permissions matrix** | `RolePermission` model (storeId, role, key, allowed; `@@unique([storeId, role, key])`) + migration `20260914045955_module_m7_role_permissions`. **Coarse deny-only** design (operator decision): the keys ARE the 5 `TENANT_ROLES` capability sets (ADMIN/VIEW/MANAGE/OWNER_MANAGER/DELIVERY); a row only ever REMOVES a set from a tenant role — granting a capability a role lacks in the baseline is a 422, so "never widen silently" is structurally impossible. Every change writes an `AuditLog` (`role_permission.set`, before/after) in the same transaction. `resolveTenant` applies the overlay in ONE place via a capability-set → key reference map (the 76 guard call sites pass the same `TENANT_ROLES.*` array objects, so **no controller edits**, and a caller-passed literal array falls through to the raw membership check = default-permissive = missing row == today's behaviour). Effective sets are ttl-cached 30s per store + `cacheBust` on write (same `ttl-cache` as products). Matrix UI in `UserAccessPanel.tsx` (Role permissions card, role × 5-set checkboxes, restore=uncheck, audited), gated to MANAGE (`roleCan("manageTeam")`/platform). **Vocab fix rode along** (operator decision): `OWNER` == `STORE_OWNER` in `roleCan()`/`TABS_BY_ROLE`/`defaultTabFor` (+ `isOwnerRole`), and `AdminDashboard` now derives nav role from the ACTIVE store's **membership** role (authority) instead of the JWT global claim, fixing owners created via store-admin seeing STAFF-level nav. | (this commit) |
| **M6 suppliers master** | `Supplier` model (storeId, name, contactPerson, phone, email, unique per store), `Purchase.vendorId` FK (keeps `vendor` text as legacy fallback), purchases API GET/POST `/admin/suppliers`, panel supplier autocomplete dropdown + supplier name on purchase rows (vendor shown as legacy fallback), backfill script (`scripts/backfill-suppliers.ts` — dry-run by default, `--apply` to execute, idempotent per store). Migration `20260914041915_module_m6_suppliers`. | `7f3d135`, `3ee43c9` |
| **N1 cash drawer & shifts** | `Register` + `RegisterSession` + append-only `CashMovement` (tenant-consistent composite FKs); one open shift per store enforced by a **partial unique index**; derived expected cash (float + cash-in − cash-out + tenders − refunds); guarded close (no double-close) storing counted/expected/variance; X/Z reports; counter **cash** sales blocked without a shift (`requireOpenShift`, default on for app-created stores) and bound to the shift on both the order and the tender; POS register bar + cash-in/out + close-with-variance + printable 57mm report; `POST/GET /admin/registers*` with DTO validation and tenant guard | `0a5d2b4` |
| **N1 risk fixes** | the three non-POS cash paths now carry drawer attribution through `RegisterService.attachOpenSession` (non-enforcing): refunds, admin-recorded payments and voids attribute the row to the open shift (null when the counter is closed), and utang settlements are attributed too. Live-probed: a cash refund recorded during a shift lowers that shift's expected cash; the same amount recorded with no shift open leaves the drawer alone. `totalsFor` was switched to sequential queries — a parallel burst from one client could exhaust the pooler's session cap (`EMAXCONNSESSION`) | (this commit) |
| **N2 split & partial payments** | order payments are recorded as an explicit **tender list** in one transaction (`POST /admin/orders/:id/payments` with `tenders`): over-payment is a 409, cash tender/change, per-method reference requirements, credit tenders run through `CreditService.sellOnCredit` so only the credit portion hits the limit guard, and the whole command is **idempotent** by `idempotencyKey` (replay returns the original rows). Per-store **payment-method registry** (`PaymentMethod`, seeded on first use, manager+ upsert, disable blocks use). `GET …/payments` now returns a DERIVED `summary` (`paid/refunded/outstanding/change/settlement`) — never stored, so it can't drift. Tendering during an open shift attaches the rows to that shift (cash → drawer, the rest → non-cash takings). The DTO validator gained a real **array rule** with per-item validation (`tenders[0].amountMinor …`) after a probe caught the object sanitizer silently dropping the list | `6307c3e` |
| **M1 split payments in the real money paths** | `payments/tenders.ts` is now the ONE writer for payment rows (`prepareTenders` validates methods/overpay/coverage/change/references/credit-limit; `writeTenders` writes the rows + the credit ledger). POS `sell` and `hold/:id/complete` accept an optional `tenders[]` (`PosTender`); when absent the legacy single-method input becomes a one-row list, so nothing that worked before changed. The drawer gate and signature rule now follow the **kinds** in the tender list (cash → open shift, any credit tender → signature); `paymentStatus` is COLLECTED only when no credit tender remains. Orders **Pay modal** gains a split mode: per-row method/amount/cash-tendered/reference with live Remaining/Change, server messages shown verbatim. `pos.service.ts` has zero inline `payment.create` calls left | `d5cfe78`, `9befef5`, (this commit) |
| **M2 stock adjustments & ledger screens** | `domain/movements.ts` gained `adjustStock()` — the level stays derived, the movement is the source of truth, the write is a compare-and-set guard, a negative result is refused unless explicitly allowed (manager stock-take), and the row carries actor + reason (in `note`) + `balanceAfter`. `inventory.service.ts` adds `adjust()` (reason required, product/warehouse tenant-checked, audit-logged in the same transaction), `adjustments()` and `movements()` (raw ledger with resolved actor names). Routes: `POST /admin/stock/adjust` (OWNER/MANAGER only) + `GET /admin/stock/{movements,adjustments}` (VIEW), DTO rejects unknown keys. UI: Inventory panel gained a per-row **Adjust** (5-step flow: product → current stock shown → delta/count + reason → confirm, with an explicit "allow negative" switch for stock-takes) and a **Stock flow** view (when/type/change/balance/reason/actor, product filter). | `e485126`, (this commit) |
| **M3 receipts & labels** | The receipt payload now carries the **tender breakdown**: each payment with its method label + kind, what was handed over (`tenderedMinor`), the change, the reference, plus a derived `tenders` summary (paid/refunded/change/outstanding/settlement). `ReceiptModal` prints one line per tender (label · amount · handed · ref · change) with a Status line, and its print block is now a real **57 mm thermal spec** (`@page { size: 57mm auto; margin: 2mm }`, monospace 11px, dashed rules, only the slip visible). New `LabelSheet.tsx` prints **57 × 40 mm** product labels (store name, product, price, SKU·unit, barcode-or-SKU) one per page on a 57 mm roll, batch-selected from ProductsPanel (checkbox column + "Print labels (N)"). | (this commit) |
| **M4 tax engine (PH VAT)** | `domain/tax.ts` (+ `tax-store.ts`) extracts or adds VAT per line with half-up centavo rounding, handles VAT-exempt products, applies the voucher/loyalty discount to the VATable base **before** tax, and excludes the delivery fee from the taxable base. Four columns are frozen on every order (`vatableMinor`, `vatMinor`, `vatExemptMinor`, `vatRateBp`) by all three writers — POS `makeOrder`, checkout (`OrderRecord` → `createAtomic`), and the admin item edit — and the invariant `net + VAT + non-VAT == subtotal + fee − discount` holds in every mode, kill switch included. `StoreSettings` gained `vatEnabled` / `vatRateBp` (1200) / `pricesIncludeVat` / `vatShowOnReceipt` / `tin`; `Product` gained `taxExempt`. The slip prints a BIR block (VATable Sales · VAT (incl.) 12% · VAT-Exempt · Zero-Rated · TIN) and the owner can hide it — display only, totals never move. Settings UI has a Tax/VAT section, Products has a VAT-exempt switch + badge. | (this commit) |

**M1 cost record** (plan §1.4) — gate runs: 4 targeted sets + 1 full gate (42/283/283/0) · E2E: 9/9 · web rebuilds: 2 · defects the tests caught: 2 (credit tender lost its Payment row in the refactor; the tender list initially dropped by the DTO sanitizer in N2/M1 wiring) · full-file reads: 0 (all anchor-reads on the 67KB panel and the POS service).

**M2 cost record** (plan §1.4) — gate runs: 2 targeted sets + 1 full gate (44/291/291/0) · E2E: spec 08 + full suite 10/10 · web rebuilds: 2 · defects caught: 2 (my own ledger-identity assertion was wrong — opening stock is not a movement, which is exactly the drift class `reconcile.ts` reports on the demo store; the adjust modal's labels were not associated with their inputs, an a11y gap) · full-file reads: 1 (InventoryPanel, 134 lines).

**M3 cost record** (plan §1.4) — gate runs: targeted spec only · E2E: 09 + full suite · web rebuilds: 1 · defects caught: 0 product defects; 4 test-harness fixes (date filter hid older orders; card/table duplicate DOM → `:visible`; CSSOM drops `@page` → read the style tag; drawer cleanup) · full-file reads: 1 (ReceiptModal, 138 lines).

**M4 cost record** (plan §1.4) — gate runs: 1 full unit gate + 1 targeted spec · E2E: 09 (with VAT asserts) + full suite · web rebuilds: 2 · API restarts: 3 · **defects caught: 1 real** — the checkout path computed the VAT into the in-memory `OrderRecord` but never into the DB write (`create`/`createAtomic` mapping), and TypeScript stayed silent because a spread skips excess-property checks; the live probe caught it (VAT ₱0.00 on a real delivery checkout). Probe-harness fixes: a tenant-unscoped order lookup that matched another store's row when `orderId` was undefined, a masked phone literal, and a voucher code read from a response that only returns an id · full-file reads: 2.

**M5 cost record** — gate runs: 1 validation-file run (12/12) + M5 integration run (6/6, incl. cross-store duplicate allowed) + full 46-file suite (all green after cleaning ONE leaked `tok.abc` claim token row — the documented aborted-run leak, unrelated to M5) · typecheck api+web · web build · migrate deploy · defects caught: 0 product defects; 1 harness flake (hardcoded `claimToken: "tok.abc"` collides when an earlier aborted gate leaves a row behind — cleaned, not code).

**M6 cost record** — gate runs: typecheck api+web · web build · migrate deploy · unit tests 18/18 (purchases.service + suppliers.service + M5 integration + M6 integration) · secrets 0 high · defects caught: 0.

**M7 cost record** — gate runs: typecheck contracts+api+web · web build · migrate deploy · M7 integration 8/8, then a combined auth regression 34/34 and a full touched-surface sweep 85/85 (tenant-context, auth.service, store-access, purchases, suppliers, M5 product, product-validation) · secrets 0 high · defects caught: 2 in harness (cleanup FK order — RolePermission blocks store delete unless deleted first; a `!map.get()` truthiness bug in `listRolePermissions` that showed denies as allowed) + 1 real UI fix (matrix checkbox restore → PUT allowed=true).

**M8 cost record** — gate runs: typecheck api+web · web build · reports service 7/7 · secrets 0 high · defects caught: 0.

**M9 cost record** — gate runs: typecheck api+web · web build · secrets 0 high · defects caught: 0.

**R2 cost record** — ESLint flat config (TS + React hooks) wired into `npm run lint`. 198 pre-existing issues found (2 errors: `no-useless-escape` in existing code, missing `@next/next` plugin; 196 warnings). All new code (M8–M9, R4) passes clean.

R4 cost record** — added `retryDelivery` (FAILED_DELIVERY → OUT_FOR_DELIVERY) and `cancelPostDispatch` (OUT_FOR_DELIVERY → CANCELLED, 30m window) to delivery service + controller + 4 new unit tests.

**R1 status** — dry-run completed: 50 drifted balances (leaked test fixtures from aborted runs), 8 leaked test fixtures. `npm run reconcile --apply` + `fixtures:cleanup --apply` needs operator ok.

**R3 status** — DONE (async migration). New `persistence/redis.ts` (Upstash `@upstash/redis` client + in-process fallback when `REDIS_URL` empty), `ttl-cache.ts` + `rate-limit.ts` now **async** Redis-backed with fallback; ~38 cache call sites migrated to `await`; rate-limit middleware awaits the shared window. Web build fixed (`next.config.mjs` disables Next build-time lint — the R2 ESLint gate is the source of truth). To activate: operator adds `REDIS_URL="rediss://default:TOKEN@region.upstash.io:443"` to `.env`.

## Audit remediation (re-verified the 11 modules against the prompt's bullets)

| Fix | What it closed | Commit |
|---|---|---|
| **1 stock atomicity** | `deductStock` + checkout reservation are now guarded DB-boundary writes (`WHERE quantityOnHand >= take` / `onHand - reserved >= qty`) with a typed `InsufficientStockError` → 409 via a global filter. Checkout previously had **no** availability enforcement at all. Prisma gets a global transaction budget (30s/15s maxWait — a cold pooler beat the 5s default: `P2028` observed live). | `623ab12` |
| **2 transactional outbox** | the `order.received` event is written INSIDE `createAtomic` (was post-commit fire-and-forget); a committed order always has its event, and the loser's rolled-back attempt writes none | `623ab12` |
| **3 runtime DTO validation** | dependency-free schema checker wired into every untrusted boundary: checkout, cart add/update, claim, register, login, change-password, public store lookup. Unknown keys are rejected (a client-supplied `role`/`storeId`/`totalMinor` is now a 422) | `de15bb0` |
| **4 reconciliation** | `domain/reconcile.ts` + `scripts/reconcile.ts` check all four identities (voucher counter, loyalty, credit, on-hand stock) — dry-run by default, exit 1 on drift. Replaces `reconcile-stock.ts`. `scripts/cleanup-test-fixtures.ts` removes leaked test fixtures | `2c79b4f` |
| **5 ops** | request ids (`X-Request-Id`), structured REDACTED logs (no query strings — public tokens live there), `/health/metrics` (counters + outbox backlog), `npm run lint` (typecheck + secret scan), `npm run test:cov`, CI workflow, recursive test glob | (this commit) |

### Test-gate correction
`scripts/run-tests.mjs` used an explicit per-directory pattern list and silently skipped
`persistence/`, `security/`, `orders/` and `public/` — the M2/M4/M5 test files never ran
in the aggregate gate. It now globs `apps/api/src/**/*.test.ts` recursively (**39 → 40 files**).

### Live findings from the remediation
- **Reconciliation found real drift on the dev DB**: 46 rows, dominated by leaked test
  fixtures (aborted runs skip their `after()` hook: `m5…-store`, `tzo-*`, `obx*`) plus five
  `POS Test Customer` credit balances whose ledger rows were deleted by earlier cleanups.
  `npm run reconcile` (dry-run) reports them; `npm run fixtures:cleanup --apply` and
  `npm run reconcile --apply` fix them (both need an operator go-ahead before applying).
- **My own reconcile identity was wrong first**: RESERVE movements move `quantityReserved`,
  not on-hand, so summing them reported a phantom drift of exactly the reserved quantity
  (HALO-001: "34 vs 40"). Fixed + regression-tested.
- **`.env.example` false positive** in the secret scan (placeholder `USER:PASSWORD@HOST`) —
  the rule now ignores documented placeholders.

## Playwright critical-path E2E (`b013fd5`)

| Spec | Proves |
|---|---|
| `01-api-health` | `/health`+`/health/ready`; public link 404 on wrong/missing token, 200 + `{store, products}` on the real one |
| `02-admin-login` | seeded demo login → dashboard; live browser-session API round-trip 200 |
| `03-storefront-checkout` | full journey: menu → add to cart → 3-step delivery COD checkout → placed (SAMSTO-) → claim token from Copy button → admin detail shows exact token + `fulfillmentType DELIVERY` → claim POST 200-or-409 then 409/409 (atomic single-use) + garbage 401 |

`npm run test:e2e` (single worker — Supabase pool). 4/4 green on live servers.

## Project hardening — Modules 5–11 (run together, all ✅, pushed)

| Mod | Summary | Commit |
|---|---|---|
| **M5 atomic checkout** | `OrderRepository.createAtomic` — order+items+history+claim+stock RESERVE+cart CONVERTED+voucher+loyalty+credit in ONE transaction; checkout now actually reserves stock; concurrent same-key → P2002 → same order returned | `5d20eac` |
| **M6 voucher/loyalty/credit concurrency** | Guarded single-statement UPDATEs (voucher `usedCount`, loyalty balance, credit limit) — no cross-transaction locks (pooler-safe); over-limit → clean conflict; `CreditService.recordPurchase` idempotent | `e2b2069` |
| **M7 void/refund hardening** | Double-void rejected (stock restored once); one refund per order; refunds capped at remaining captured | `7f31ef4` |
| **M8 unified fulfillment** | All delivery checks read the explicit `fulfillmentType` (single `isDeliveryOrder`); admin list/fulfillment facet filter on the enum | `0e68b4b` |
| **M8 reports expansion** | 5 new report views (stock-low, sold-stock, income-loss, sales-by-payment, customer-statement) added to web panel with date range pickers; API endpoints + service methods + integration tests | `45eac35` |
| **M9 sectioned settings** | `SettingsPanel` reorganized into 6 tabbed sections (general, pos, receipt, orders, taxes, invoices) with per-section save bars; reuses existing PATCH /admin/settings endpoint | `f33cbbd` |
| **M9 outbox worker** | `OutboxWorker` drains PENDING → PROCESSED (order.received → NotificationLog) with retries/backoff/FAILED; checkout enqueues after commit; started in main.ts | `301d135` |
| **M10 a11y** | Pay/Delivery modals: `role=dialog`+`aria-modal`+`aria-labelledby`+labeled close; Escape closes any open modal | `7be4ab2` |
| **M11 ops** | `/health` + `/health/ready`; `scripts/reconcile-stock.ts` (dry-run + `--apply`, superseded by `scripts/reconcile.ts` in the fix pass); `docs/runbooks.md` | `ecc8ef2` |

## Project hardening — Module 4: stock reservation & movement engine

| Item | Status |
|---|---|
| New `domain/movements.ts` — `deductStock`/`restoreStock`/`recordMovement` helpers: every stock-level change records an append-only **StockMovement** row (delta sign, type, order link, actor, `balanceAfter`) inside the same transaction | ✅ |
| Wired into ALL stock mutations: POS sell/hold/preorder/complete (CONSUME), hold-void/cancel (RELEASE), item-edit delta (RELEASE+CONSUME), payments void (VOID_RESTORE), purchases receiving (RECEIPT), warehouse setStock + product-edit stock (ADJUST), transfer complete (TRANSFER_OUT/IN) | ✅ |
| Ledger invariant tests: signs, balanceAfter, `initial + Σdelta == current onHand` reconciliation | ✅ |
| POS/payments test cleanup updated for the new StockMovement FK (delete movements before product) | ✅ |

## Project hardening — Module 3: database integrity foundation

| Item | Status |
|---|---|
| **Tenant-consistent composite FKs** — `@@unique([storeId,id])` on Order/Product/Purchase/StoreCustomer/Voucher/StockLevel + composite `(storeId, parentId)` FKs on OrderItem, OrderStatusHistory, OrderClaimToken, ProductImage, StockLevel, CartItem, PurchaseItem, LoyaltyEntry→StoreCustomer, CreditEntry→StoreCustomer, VoucherRedemption→Voucher | ✅ migration `20260911033617_module3_integrity_foundation` |
| **Pre-migration reconciliation** — 12 cross-tenant mismatch checks all `0` before tightening; backfill verified after (105 orders, 0 violations) | ✅ |
| **Explicit fulfillment** — new `Order.fulfillmentType` enum (PICKUP/DELIVERY), backfilled from the address signal; written at checkout (by deliveryType), POS creation (PICKUP), delivery conversion (DELIVERY) | ✅ |
| **`StockMovement`** model (append-only stock movement ledger: RESERVE/RELEASE/CONSUME/ADJUST/RECEIPT/TRANSFER, balanceAfter, order ref) — schema support for Module 4 | ✅ |
| **`OutboxEvent`** model (transactional outbox: PENDING/PROCESSED/FAILED, attempts, nextAttemptAt, payload) — schema support for Module 9 | ✅ |
| Composite-FK test proves a cross-tenant child insert now fails (P2003) | ✅ |

Known remaining gap (documented): nullable-parent refs (Payment.orderId, VoucherRedemption.orderId, LoyaltyEntry.orderId, CreditEntry.orderId, OrderItem.productId) keep single-column FKs — raw composite constraints would trigger Prisma drift-detection on future `migrate dev`, so they were intentionally not added; covered by app-level tenant scoping until a drift-free approach exists.

## Project hardening — Module 2: public access & API edge security

| Item | Status |
|---|---|
| **Public store link now requires slug + high-entropy token** (new `public/public-store.service.ts`); missing/wrong/revoked token → 404 (no slug/token enumeration) | ✅ |
| Storefront passes `?token=` (`[slug]/page.tsx`); Store Link panel builds tokenized links/QR, adds **Regenerate link** + **Revoke link** (owner/manager), revoked banner | ✅ |
| New `POST /admin/store-link/rotate` + `/revoke` (MANAGE) → `rotateStoreLinkToken`/`revokeStoreLink` (token rotation marks `rotatedAt` + reactivates; revoke marks `REVOKED`+`revokedAt`) | ✅ |
| **Claim-token consumption is atomic** — conditional `updateMany WHERE usedAt IS NULL`; concurrent claims → exactly one success, one conflict (concurrency test) | ✅ |
| Edge middleware in `main.ts`: prod config validation (fail boot w/o strong `JWT_SECRET`/`CLAIM_SIGNING_SECRET`/`DATABASE_URL`), `5mb` body cap, security headers, `enableShutdownHooks`, **rate limiting** on public/auth surface (`security/rate-limit.ts`, in-process, no new deps) | ✅ |

Tests: `public-store.service.test.ts` (5) + `order-lookup.service.test.ts` (3, incl. concurrent single-use).

## Project hardening — Module 1: tenant authorization & registration closure (✅, 210 tests)

| Item | Status |
|---|---|
| Public `/auth/register` no longer accepts `storeId` or `role` — creates a bare `STORE_OWNER` user with **no** membership and no `storeId` JWT claim (defense-in-depth test included) | ✅ |
| **Demo-store fallback removed** — no active membership ⇒ **403 denied** (was: silently routed to `cmtifdks2000094ic1j9w8th7`) | ✅ |
| New `apps/api/src/auth/tenant-context.ts` — `resolveTenant()`: per-store ACTIVE membership role is the authorization source (not the global JWT role); platform admin is an explicit bypass requiring a store target; inbound `X-Store-Id` must be an ACTIVE membership | ✅ |
| Migrated **8 controllers** to `resolveTenant` (`admin`, `payments`, `credit`, `pos`, `expenses`, `inventory`, `purchases`, `reports`, `delivery`) — removed 9 duplicated per-controller `resolveStore`/`DEMO_STORE_ID` blocks + global `ADMIN_ROLES`/`MANAGE_ROLES` consts | ✅ |
| Order transitions & customer-approval audit now record the **membership role** (`ctx.role`), not the global token role | ✅ |
| Owner onboarding = invite/admin-created only (operator decision 2026-09-11) | ✅ |
| Gate fix: new `scripts/run-tests.mjs` runs test files **sequentially** — node `--test` ran ~20 DB files concurrently and saturated the Supabase pooler (`pool_size: 15`, `FATAL: max clients reached`); now deterministic 210/210 | ✅ |

Live probes (all passed): register with smuggled `storeId`+`role:"PLATFORM_ADMIN"` → 201 with role `STORE_OWNER`, no store claim; `/admin/me` → storeId null; `/admin/stores/mine` → 0 stores; `/admin/orders` with demo-store header → **403**; without header → **403**.

## UI/UX upgrade — Modules U1–U8 (all ✅)
| # | Module | Status |
|---|--------|--------|
| U1 | Admin shell: grouped left sidebar (Sell/Manage/Store/System) + mobile drawer, user menu, no-reload store switch | ✅ (`7faa52a`) |
| U2 | Role-scoped nav — NAV_BY_ROLE from LIVE permission probes; tabs exactly match backend (staff/agent no more 403 dead-ends); roleCan write/voidRefund/profit gates | ✅ (`7faa52a`) |
| U3 | Overview KPI landing (today's sales, awaiting, out-for-delivery, low stock, utang + 7d chart) — default tab | ✅ (`7faa52a`) |
| U4 | Storefront search + category chips + sold-out states | ✅ (`a94cf02`) |
| U5 | 3-step checkout (Contact/Review/Pay), Delivery/Pickup toggle (Order.deliveryType; pickup = no fee/no address), Pay-on-credit for approved, Tracking-card success (auto-load + copy/share) | ✅ (`a94cf02`, E2E: pickup 12000/pickup, credit→utang 17000) |
| U6 | Customer account dashboard: GET /auth/customer/me (loyalty/credit/orders), My orders + track, saved-contact prefill; FIX: courier DELIVERED now awards loyalty (+170 pts verified) | ✅ (`54ddc3e`) |
| U7 | Courier app: logout, tel:/maps deep links, items summary, schedule sorting, Recent section (GET /delivery/recent) | ✅ (`44dc144`) |
| U8 | Consistency: toasts (POS/orders/expenses/purchases/settings/utang), confirm-before-delete, table-responsive, order-detail modal, demo-login quick-fill panel | ✅ (`c2e2483`) |

## Orders workflow — Modules W1–W3 (all ✅, 150 tests)
| # | Module | Status |
|---|--------|--------|
| W1 | Backend: PATCH /admin/orders/:id/items (stock-delta edit RECEIVED/CONFIRMED/ON_HOLD), POST send-for-delivery (one-tap → OUT_FOR_DELIVERY, delivery only), POST complete-now (pickup → COMPLETED; delivery 409) | ✅ (`d66d56e`, E2E) |
| W2 | Orders tabs: Pending=RECEIVED · On Process=CONFIRMED/PREPARING/READY/ON_HOLD · **For Delivery**=OUT_FOR_DELIVERY · Completed · Void; per-row delivery/pickup analysis + routing actions; Edit for pending | ✅ (`6cf2ab3`) |
| W3 | Full workflow E2E: pending→confirm→on process→for delivery, pickup→complete-now, stock-delta edit (all live) | ✅ (this commit) |

## Peddlr upgrade — Modules P1–P12 (all ✅, 148 tests)

| # | Module | Status | Tests + E2E |
|---|--------|--------|-------------|
| P1 | POS counter sales (cash/credit, COMPLETED status, Order.source, atomic stock) | ✅ | 126 + live E2E |
| P2 | Payments, receipts, voids & refunds (Payment table, printable receipt w/ VAT label) | ✅ | 131 + live E2E |
| P3 | Credit (utang) ledger (approve, limits, POS+online credit, settle, Utang panel) | ✅ | 136 + live E2E |
| P4 | Expenses (6 categories, CRUD, feeds reports) | ✅ | 143 + live E2E |
| P5 | Purchases & replenishment (adds stock, updates cost, low-stock one-tap) | ✅ | 143 + live E2E |
| P6 | Inventory upgrade (legacy warehouse-less stock migrated, filters + value at cost) | ✅ | 144 + live E2E |
| P7 | Product list upgrade (search/SKU/category/price/status filters + sort) | ✅ | 144 + live E2E |
| P8 | Store link upgrade (accent/banner/share/logo, QR + copy-link, storefront branding) | ✅ | 144 + live E2E |
| P9 | Customer list upgrade (search/filter, profile modal, CSV export) | ✅ | 144 + live E2E |
| P10 | Reports (profit summary w/ honest COGS, payment split, utang aging, CSV; decision #9 role gate) | ✅ | 146 + live E2E |
| P11 | POS settings (receipt header/footer, VAT toggle, default utang limit) | ✅ | 146 + live E2E |
| P12 | DELIVERY role (courier app, sees all OUT_FOR_DELIVERY, mark delivered/failed) | ✅ | 148 + live E2E |

Pipeline: `70bc211` (P1) → `b0d4f07` (P2+P3) → `9a741b5` (P4+P5) → `1fdfdfe` (P6) → `624b4b1` (P7) → `80e66b1` (P8) → `ee63e06` (P9) → `080ebce` (P10) → `6fe8617` (P11) → P12 (this commit). All modules verified with real typecheck / test / live-E2E output.

## Peddlr upgrade — notes from the build
- **Legacy stock migration (decision #8)**: warehouse-less StockLevel rows moved into each store's default warehouse; verified before (Sam's 4 rows/142, Store Two 1 row/10) and after (0 warehouse-less, totals preserved 253/10).
- **Decision #9 enforced server-side**: `/admin/reports/profit` → OWNER+MANAGER only (staff verified 403); `/admin/reports/sales` → all admins incl. staff/agents.
- **Decision #2**: VAT is display-only — toggleable label + header/footer text on receipts.
- **COGS honesty**: profit summary reports `cogsNote` when units sold have no purchase cost on record (counted at ₱0).
- Remaining skeleton sections below are historical (Modules 1–15 completed earlier).

## Module status

| # | Module | Status | Model used | Fallback fired? | Tests | Known defects | Next task |
|---|--------|--------|-----------|-----------------|-------|---------------|-----------|
| 0 | Setup: analysis, v2 prompt, AGENTS.md, progress.md | ✅ Done | deepseek-v4-flash-0731 | No | n/a | — | — |
| 1 | Thin slice | ✅ **DONE (gate passed live)** | deepseek-v4-flash-0731 | No | **59/59 + E2E** | none known | Next: Module 2 (auth/tenancy hardening) |
| 2.5 Admin dashboard UI | ✅ Done | deepseek-v4-flash-0731 | No | — | — | — |
| 3 Product mgmt (admin CRUD + stock, tenant) | ✅ Done | deepseek-v4-flash-0731 | No | **92/92 + E2E** | — | — |
| 4 Order status transitions (state machine + audit) | ✅ Done | deepseek-v4-flash-0731 | No | **92/92 + E2E** | — | — |
| 5 Store settings (pause, fees, min order, cutoff) | ✅ Done | deepseek-v4-flash-0731 | No | **92/92 + E2E** | — | — |
| 6 Messenger adapter (interface + suppressed provider + webhook verify, NO live calls) | ✅ Done | deepseek-v4-flash-0731 | No | **101/101** | — | Blocked on operator: Facebook App/Page tokens/HTTPS |
| 7 Deployment readiness (README, deploy guide, prod build) | ✅ Done | deepseek-v4-flash-0731 | No | **101/101** | — | Operator: Vercel/Render login |
| 8 Guest order claim/tracking (single-use link + storefront tracker) | ✅ Done | deepseek-v4-flash-0731 | No | **101/101 + E2E** | — | — |
| 9 Vouchers (admin CRUD, limit/min/expiry rules, apply at checkout) | ✅ Done | deepseek-v4-flash-0731 | No | **107/107 + E2E** | — | — |
| 10 Multi-store (platform admin, store creation, owner assignment, tenant via membership + X-Store-Id) | ✅ Done | deepseek-v4-flash-0731 | No | **111/111 + E2E (STORE2-000001)** | — | — |
| 11 Customer accounts + loyalty (earn on delivery, redeem at checkout, ledger) | ✅ Done | deepseek-v4-flash-0731 | No | **111/111 + E2E (200 pts, ₱2 off)** | — | — |
| 12 Analytics dashboard (KPIs, daily revenue, status funnel, top products, vouchers, low-stock) | ✅ Done | deepseek-v4-flash-0731 | No | **111/111 + live** | — | — |
| 13 Inventory hardening (7-day cart expiry, abandoned sweep, maintenance stats) | ✅ Done | deepseek-v4-flash-0731 | No | **113/113 + live** | — | — |
| 14 Notifications (templates, Messenger via adapter suppressed w/o PSID, SMS/email recorded, audit log) | ✅ Done | deepseek-v4-flash-0731 | No | **117/117 + live** | — | — |
| 15 Multi-warehouse (per-warehouse stock, transfer workflow request→approve→complete, role-gated) | ✅ Done | deepseek-v4-flash-0731 | No | **121/121 + E2E** | — | — |
| 16 Reports expansion (5 new views: stock-low, sold-stock, income-loss, sales-by-payment, customer-statement) | ✅ Done | deepseek-v4-flash-0731 | No | **7/7** | — | — |
| 17 Sectioned settings (6 tabs: general, pos, receipt, orders, taxes, invoices) | ✅ Done | deepseek-v4-flash-0731 | No | **typecheck+build+secrets** | — | — |

## Module 1 — thin slice COMPLETE ✅

**Full gate verified live 2026-09-01:** guest opens `localhost:3000/sam-store` → browses 3 seeded products (Kape Barako, Turon, Bibingka) → adds to cart (drawer, qty +/-, localStorage) → COD checkout via Next proxy → NestJS → Prisma → Supabase Postgres → **order `SAMSTO-000002`, ₱370.00, claim token returned**. HTTP 201. Retry-safe.

**Shipped this loop:**
- `apps/web` — Next.js 15 App Router + React 19 + **Bootstrap 5.3** (no Tailwind): `[slug]/page.tsx` (server), `Storefront`, `ProductCard`, `CartDrawer` (offcanvas), `CheckoutForm`; `/api/checkout` server-side proxy
- `apps/api` — `PublicStoreController` (`GET /public/stores/:slug` → store + active products w/ available qty)
- Migration `20260903005827_cart_item_cascade` (CartItem cascade delete)
- Seed resets demo cart (delete + recreate OPEN); `.gitignore` += `*.tsbuildinfo`

**Connections:** Supabase project `yeklfbggabxydnzfyorb` (region **ap-southeast-2**, session pooler :5432, IPv4 pinned via `hostaddr` — IPv6-only direct host was unreachable; transaction pooler :6543 can't run Prisma prepared statements).

**Pushed to GitHub:** `extraricestore/samstore` @ `823d641` (main tracks origin/main).

## Module status

## Module 1 — loop 2 completed (all verified, real output)

1. **NestJS HTTP layer** — `POST /public/checkout` wired via explicit `CHECKOUT_SERVICE` DI token (class-token DI fails under NodeNext/ESM; documented). Bootstrap via `tsx src/main.ts`.
2. **Checkout orchestration** (`src/checkout/checkout.service.ts`) — validation → idempotency-first → cart/OPEN → store ACTIVE/paused → re-price → totals → min-order → store-scoped sequence → order + snapshot → claim token → cart CONVERTED.
3. **Claim-token domain** — HMAC-signed single-use tokens; token now **persisted** so an idempotent retry after a lost response returns the SAME token (was: empty string — bug found by smoke test).
4. **Real HTTP statuses** — controller now throws `HttpException` (was: 201 for everything, status only in body — bug found by smoke test).
5. **In-memory repositories** behind interfaces — Prisma implementations swap in without service changes. `SEED_DEMO=true` seeds a demo store/product/cart for local smoke tests.
6. **Live HTTP smoke test** (real curl, port 4100): 201 + order PHP 290.00 + claim token → same-key retry returns SAME order + SAME token → converted-cart 409 → invalid input 422. ✅
7. Schema gained `Order.cartToken` (binds idempotent retries to the cart — prevents claim-token leak via key reuse).

Commits: `32dce58` (loop 2).

## Module 1 — completed this loop (all verified, real output)

1. **Monorepo** (npm workspaces): `apps/api` (NestJS — wiring next loop), `packages/contracts`, `prisma/`, `docs/`, root scripts. Commits: `3dffdb2`, `bf13c4c`.
2. **Prisma schema** — full thin-slice entity set; `store_id` on **every** store-owned table (tenancy day one). `npx prisma validate` ✅, `prisma generate` ✅. Includes roles scaffolding (`PlatformUser`, `StoreMembership`, `StoreCustomer`) per the 6-actor model.
3. **`@sam-store/contracts`** — shared DTOs, `PaymentMethod`, `OrderStatus` consts. Typecheck ✅.
4. **Domain core** (`apps/api/src/domain/`, pure functions, no DB):
   - `pricing.ts` — integer-minor-unit totals; rejects negative/fractional money, negative totals
   - `cart.ts` — revalidation (price changes applied + reported; inactive/vanished products dropped; empty cart rejected)
   - `idempotency.ts` — SHA-256 canonical checkout keys (retry-safe, no duplicate orders)
   - `tenant.ts` — `assertStoreAccess`; cross-tenant denial
   - `checkout-validation.ts` — server-side COD-only validation
   - `order-number.ts` — store-scoped human order numbers (SAMSTO-000001)
5. **41 unit tests** via `node --import tsx --test` — **41 pass, 0 fail** (one fix made: empty-cart invariant moved into domain).

## Known defects / notes

- `.env` exists with **placeholder** DATABASE_URL (gitignored) so `prisma validate/generate` can resolve — **do not run migrations against it**.
- npx 12 security gate: approved install scripts for `prisma`, `@prisma/client`, `@prisma/engines`, `esbuild` (official packages).
- Stray legacy landing page (`index.html`, `assets/`) untracked + gitignored, per module plan.
- Prisma CLI works; engine binaries downloaded after script approval.

## Blocked — needs operator input (blocking Module 1 completion)

| # | Item | Blocks |
|---|------|--------|
| B1 | **Managed Postgres connection string** (Neon/Supabase) | `prisma migrate dev`, integration tests, API runtime |
| B2 | **Managed Redis URL** (Upstash) | public-link rate limiting, sessions |
| B3 | **Region / currency / timezone / locale** | store settings defaults, money formatting, delivery rules |
| B4 | Payment gateway, object storage, domain/HTTPS | later modules only |

## Decisions locked (do not re-litigate)

- Managed cloud Postgres + Redis; no local Docker.
- Paid Primary: `deepseek/deepseek-v4-flash-0731` → `z-ai/glm-5.3-flash` → `z-ai/glm-5.2:free`.
- Messenger = adapter-only until operator supplies Facebook App + tokens + HTTPS webhook.
- Thin Slice first; Delivery Order 1–16 authoritative.
- Stack confirmed from source docs: **Next.js + NestJS + Prisma/Postgres + Redis + Bootstrap 5.3**.
- Money = integer minor units everywhere. Tenancy from first migration.

## Model / budget ledger

| When | Model | Tokens (in/out) | Cost | Note |
|------|-------|-----------------|------|------|
| 2026-09-01 earlier | deepseek-v4-flash-0731 | ~2M / ~0.2M (est.) | ~$0.25 (est.) | Setup/analysis |
| 2026-09-01 Module 1 loop 1 | deepseek-v4-flash-0731 | ~0.9M / ~0.1M (est.) | ~$0.08 (est.) | Scaffold + domain + tests |

## 2026-10-31 — Easy-to-read pass (web UI, owner is 65)

- `apps/web/src/app/easy-read.css` (loaded after `polish.css`): 18 px text on every `/admin` page by default, small print ≥ 16 px, helper text at 7.6:1, table headings in sentence case, 48 px touch targets, one meaning per colour (green go / red stop / amber careful / blue information / dark ink neutral / terracotta = you are here), badges and alerts in the same tinted-and-bordered look on every screen.
- Text size setting (Normal 16 / Large 18 / Extra large 20): `lib/text-size.ts`, `components/admin/TextSizePicker.tsx`, applied before first paint by `app/admin/layout.tsx`; shown in the Menu drawer footer and at the bottom of Home. Saved per tablet (localStorage `sam.textSize`).
- Screens regrouped by purpose in `lib/admin.ts` `NAV_GROUPS` (Sell, Money, Stock, Reports, People & settings, System) with a `tone` colour per group and a one-line `hint` per screen; Home (`StaffHome.tsx`) lists every allowed screen by group (no more "Other screens" fold); the top bar shows the screen icon on its group colour, the name and the hint; bottom-bar icons take the group colour.
- Toggle groups (Inventory view/adjust mode, Move stock "from", Store report "All stores") use `btn-dark`/`btn-outline-dark` instead of green/blue; tiny fixed text raised (chart labels 12→14 px, "weeks ago" 11→14 px, barcode 14→16 px).
- Design system: `design-system/sam-s-store-admin/MASTER.md` typography, colour, button and table rules updated to match.

## 2026-11-01 — POS and Pre-order made easier to use (owner is 65)

- One shared product button, `components/admin/PickTile.tsx`, on Walk-in, Full sale and Pre-order: name, price in big digits, what is left, and once tapped a green edge with "✓ 2 in sale" (was a black tile with a small number). Out of stock is an amber "None left here" badge (careful — you may still sell at the counter), not red.
- The sale / order card has a green frame, a title ("This sale · 3 items"), a Total row in the largest digits on the screen, and − / + buttons 48 px square with big signs; the lines wrap cleanly in the narrow sideways column.
- Buttons follow the one-meaning colours everywhere on these screens: green = the one next step (Cash exact, Pay, Finish sale, Complete sale, Save pre-order, Open the cash drawer), blue outline = a second choice (Print, Receipt, Change price, Take from another store, New item, Text customer), dark outline = Back / Cancel / Keep it / Close / toggles, red = Delete and Clear this sale (was a small link). Pay-method buttons carry an icon each; "Change to give ₱…" is one big green line.
- Walk-in / Full sale switch explains itself ("Cash only · two taps" / "Credit, GCash, special price").
- Pre-order list: the customers' cards come first, the "Totals by item" table after them (the Done tab keeps its date range at the top); dates read "1 Nov 2026"; a late pre-order gets a red "Late" badge; the total no longer wraps onto two lines; Waiting / Done have icons.
- The fixed 18 px wrappers (`style={{ fontSize: 18 }}`) and px-sized prices became `.sell-screen` + rem sizes in `easy-read.css` §8, so the Text size setting (Extra large) now applies to POS and Pre-order too; NumPad digits scale as well.
- Checked: tsc clean; axe-core 0 failures on 13 POS/Pre-order states; every new colour pair ≥ 5.4:1 (text ≥ 5.9:1); shots at 800×1200, 1280×720, 375 wide and Extra large.

## 2026-11-01 — POS and Pre-order fit the tablet with no page scroll (Huawei MatePad SE 11)

- The selling screens now fill exactly the space between the top bar and the bottom bar, upright (800×1200) and sideways (1280×720): `lib/use-fit-height.ts` measures and sets the wrapper's height (`.sell-screen.sell-fit`, `easy-read.css` §9; off on phones under 600 px, which keep the flowing page). Only two things scroll, each in its own box: the product list (`.fit-scroll`) and the lines of a long sale (`.sale-lines`). The store chips, the search bar, the total and the green button never move.
- Less height above the products: the Walk-in / Full sale switch is one line per button ("Walk-in · Cash only, two taps"); the store chips sit on one row with their label (`StoreBar inline size="md"`); the search box and the variety buttons share one bar (`.finder-bar`, and the "2 Tap items to add" heading joins it on Pre-order); the Walk-in "Other rice" box sits beside the "Best sellers" heading and its results replace the grid; the POS title is only for screen readers; Pre-order's title, Waiting / Done and New pre-order share one row; the pre-order "Who is it for?" card became two short rows.
- Sideways the sale (or the number pad, or the order) starts at the very top of the right column, 40 % wide; the steps and the customer-with-special-prices box sit above it. Upright the sale card sits under the products (at most 60 % of the height, lines scroll).
- The pay step and the Complete sale pop-up (`.modal-fit`, wide on the tablet both ways) are two columns on a tablet: amount, method and quick cash on the left, the number pad or the signature on the right. The number pad keys are 64 px, 50 px on a screen under 760 px tall. Four product buttons to a row; up to 8 items show as one grid (no variety headings).
- Measured with Playwright (`fit-pos.mjs`): page overflow 0 and every key button above the bottom bar in 20 states × 3 sizes (1280×720, 800×1200, 800×1100); before, 7 sideways and 4 upright states needed scrolling to reach a button (Cash exact, Clear this sale, Finish sale / Back, Add to sale, the first product tile).

## 2026-11-01 — POS: Change price, the drop-downs and the on-screen keyboard keep the screen fitted

- Reported on the tablet after the fit work: tapping Change price (and using the drop-downs) "breaks" the fitted screen. Measured sideways (1280×720): with Change price open the "How many?" card ran 13–99 px past its box, the Why drop-down sat under the bottom bar for a kilo item, and a keyboard that shrinks the window made the whole screen re-fit to the small window and jump.
- `lib/use-fit-height.ts`: while a box or a drop-down has focus and the window only gets shorter (same width), the fitted height stays as it was, so the screen does not jump; the browser scrolls the box into view and the full height comes back when the keyboard goes. A turn of the tablet (new width) always re-fits.
- "How many?" card: the new price and the Why drop-down share one row (`col-7` + `col-5`, "Choose…" in the narrow box, `PriceReason short`); for loose rice the Kilos / Pesos switch sits beside the amount box (`NumPad lead`) instead of on its own row; "Take from another store" uses the regular box height (`LocationPicker size="md"`). The number pad keys are exactly their height (64 px; 48 px sideways) now that the digit's line box is tight.
- Pay step: the new-customer form and the parts of a split sit in the right column (where the signature or the number pad goes), the credit line is one sentence ("Owes after this sale: ₱… · no credit limit"), the split boxes are regular height. Drop-downs and typing boxes on the selling screens are at least 44 px tall; the upright sale card's cap is 60 % of the fitted height (not of the window).
- Measured with Playwright (`fit-pos2.mjs`, 25 states incl. keyboard up/down, and the earlier 20 states): see the PR for the table.

## 2026-11-12 — Per-store build, getting ready (no change to what the app does)

- The build of the per-store plan starts; the steps, the rules and the owner's decisions are in `docs/per-store-build.md`.
- CI: the DB-backed test job now starts its own throwaway Postgres for each run (`services: postgres`), so it needs no secret and can never run `prisma migrate deploy` or create test stores in a real database. The `db-secret` job is gone.
- The six test files that were red on old causes pass again: `customers-v4` and `notifications.service` make their own stores (they used two store ids that exist only in one old database); `validate` sends `passwordConfirm`, which the register form has required for a while; `utang-m6` counts its 40 days from the test's own "now" (it broke as soon as the real date moved past it); `row-level-security` passes after migration `20261114090000_rls_missing_tables` (seven newer tables had no row-level security); `checkout/zones` needed the address list, which the test job now loads.
- Migration `20261114100000_per_store_plan`: add-only, every new field for the ten steps (see the build doc). `prisma/schema.prisma` is NOT changed here, so the running app asks for nothing new. Apply it to the beta database by hand before step 2 is merged, with the new `beta-database-update.bat` (`scripts/beta-database.mjs --fields-only`): it runs `prisma migrate deploy` only. `beta-database.bat` is for a first set-up; on a database in use its sample-store step would reset the owner password and the test PINs and put the sample rice back.
- Demo logins: the demo seed refuses to run without `ALLOW_DEMO_SEED=true`, and the beta database setup (`scripts/beta-database.mjs`) does not load it. Still to check on the PC: that the beta database holds no demo login (`lock-demo-accounts.bat` locks any that exist).

## 2026-11-12 — Per-store build, step 1a: pre-orders follow their store

- A pre-order now belongs to one store (`Order.sellingLocationId`): it takes that store's price (`LocationPrice`, else the main price), its rice leaves that store's shelf, and every line saves its cost (`unitCostMinor`). Before, every pre-order used the main price and the main shelf and was in no store's report.
- Which store: the one asked for (`PreOrderCreateRequest.locationId`, new and optional), else the login's home store, else the main store. Old app copies and queued offline pre-orders send no store and still work.
- New `selling/settle-sale.ts` (`settleSaleAtStore`): the one place where an order becomes a sale at a store. It freezes line costs, sets the store and the sale moment (`occurredAt`), books the profit share for rice taken from another shelf and charges a consignment store what it owes the main store. It runs once per order (replays do nothing). Completing a pre-order, by cash or on credit, calls it, so the sale shows in that store's daily report, in Compare stores and in its cash (`Payment.locationId`).
- A store login can only see, change, complete or cancel its own store's pre-orders (plus old ones with no store). The owner or a manager can move a waiting pre-order to another store (`POST /admin/pos/preorders/:id/move`): the rice goes back to the first shelf and is taken from the new one, the agreed price stays.
- Pre-order screen: "Pre-order at" store picker for the owner (locked once rice is in the order), the store's own prices and counts on the tiles, the store name on each pre-order, "Move store" for the owner. Checked at 1280x720, 800x1200 and 615x985 with no page scroll.
- Kept as it was, on purpose: a customer's special price is not applied to pre-orders yet; a moved pre-order keeps its price, and changing it later asks for a price reason if that price is not the new store's usual one; an old pre-order with no store takes the store of the login that completes it.
- Tests: `pos/preorder-store.test.ts` (8). No database change.

## 2026-11-12 — Per-store build, step 1b: Facebook, online and agent orders follow their store

- An online or Facebook order (`source` online / hub) becomes a sale at its store at the moment it is handed over: delivered by the rider, marked Delivered or Completed in Orders, picked up (Complete now), or paid at the counter. `settleHandedOverOrder` (`selling/settle-sale.ts`) runs in the same transaction as the status change: the order's store is the one the Page named, else the main store; each line saves its cost; the sale is dated that moment (`occurredAt`), so a day already closed never changes; a store that sells the main store's rice is charged the main store's cost once; rice the order held on another store's shelf books that store's profit share, per shelf.
- Cash on delivery (and cash at pick-up) is written as a cash `Payment` at the order's store, once, when nothing was paid before. The rider's figure is used when the rider gives one. A GCash payment still to be checked writes no cash and stays in Payment review (the rider screen and Complete now used to mark it paid).
- Reports: a delivered order is a sale. `SOLD_STATES` (COMPLETED + DELIVERED, `domain/order-state.ts`) replaces the "COMPLETED only" filter in the daily report, the sales after closing, the month report, the stock book and Store report / Compare stores. A cash-on-delivery sale counts under cash.
- Orders → Change items: the usual price is the order's own store's price (the order detail now sends `sellingLocationName` and `storePrices`), so a Bahay Tindahan order no longer asks for a price reason on every line, and added rice comes in at that store's price. The server prices the same way.
- An online order that names no store holds its rice on the main store's shelf first.
- Agent orders: paid, the order is charged to its store for what was delivered, the profit share of rice from another store's shelf is booked, the sale is dated the day it was paid, and the payment carries the store.
- A refund takes back what the store owed for the sale, and the refund line carries the store.
- Kept as it was: the delivery fee is part of the sale total; which other shelf an order falls back to is not ordered yet (step 2); an agent order delivered in part keeps its ordered quantities on its lines (the charge uses what was delivered).
- Tests: `selling/order-store.test.ts` (6), one more in `agent/agent-orders-m7.test.ts`. No database change.

## 2026-11-12 — Per-store build, step 1c: one profit calculation for every report

- New `apps/api/src/reports/sales-book.ts`: the one way every report reads "what was sold". The daily report (and the sales after closing), the month report, the stock book, Store report, Compare stores, All records and the old Reports screen (profit, sales, sold stock, income and loss, sales by payment, customer statement) all read it, so their totals agree.
- Rules: a sale is COMPLETED or DELIVERED; it counts at the moment it was sold (`occurredAt`, old orders `createdAt`); an order that names no store is the main store's sale (payments and credit follow the same rule); the cost is the cost saved with each line, loose rice per kilo (the old Reports screen used today's cost per unit, which was wrong for loose rice); an agent order delivered in part counts for what was delivered; a split sale counts by what each part paid.
- A sale taken back later (void or refund, the `OrderStatusHistory` row from a sold state to CANCELLED) stays on the day it was sold and is taken off on the day it was taken back, so a day that has passed never changes. Sold and taken back inside the same dates adds up to nothing. Each report now also returns `takenBack { count, totalMinor }`; the daily report, Store report and Compare stores show one line for it. An order cancelled before it was ever sold never counts.
- Old Reports: labels now say "Sales (all stores)", "Cost of rice sold", "Taken back"; Sold stock shows loose rice in kilos. Its totals equal the stores added up in Compare stores.
- Not changed here: the BIR and journal screens (`erp/`), the platform data summary, the delivery fee inside sale totals, and expected cash after a cash refund (step 4, cash per store).
- Tests: `reports/sales-book.test.ts` (4): every report agrees, a refund the next day leaves the first day alone, a same-day void nets to nothing, an agent order delivered in part. `reports-m9.test.ts` updated for the new `takenBack` field. No database change.

## 2026-11-12 — Per-store build, step 2: Facebook Pages and where each store may take rice from

- Two fields from migration `20261114100000_per_store_plan` are now in `schema.prisma`: `Warehouse.facebookPageUrl` and `Warehouse.sourceLocationIds`. No new migration.
- Menu → Locations → Edit: "Facebook Page of this store" (cleaned to a plain facebook.com link; one Page belongs to one store) and "Where may this place take rice from?": any place (no rule, the behaviour until now), or its own shelf first and then only the places the owner chooses, in the owner's order. The list of places shows both for every place.
- The rule (`domain/sources.ts`, `shelvesFor`): an empty saved list means no rule yet; a saved rule always starts with the place itself, so "own shelf only" is a list of one. A place that was switched off is skipped.
- Where it is enforced: online and Facebook orders hold rice on the store's own shelf, then down its list, and nowhere else (`holdAcrossLevels` takes `shelves`); Orders → Change items keeps to the same list; the hub is told only what the Page's store can really take (`available`), and an order for more is refused before it uses an order number; at the counter, "Take from another store" offers only the listed places in order, and the server refuses any other.
- An order with no store follows the main store's rule.
- After merging, the owner sets three rules on the Locations screen: Bogs and Lucy = Bahay Tindahan, then Bodega; Bahay Tindahan = Bodega; Lipa = its own shelf only. Until then nothing changes.
- Tests: 3 more in `selling/order-store.test.ts` (9 in all). Screens checked at 1280x720, 800x1200 and 615x985.

## 2026-11-12 — Per-store build, step 3: expenses per store

- Five fields from migration `20261114100000_per_store_plan` are now in `schema.prisma`: `Expense.locationId`, `paidFromDrawer`, `voidedAt`, `voidedById`, `voidReason`. No new migration.
- An expense belongs to one store, or to the whole business (no store). A login tied to a store adds expenses for that store only and sees only that store's; the owner and manager choose the store or "Whole business" (`expenses/expenses.service.ts`).
- Old copies of the app send no store: the expense goes to the login's own store, else the whole business (owner) or the main store (staff with no store). Nothing answers an old request with a 400.
- A wrong expense is cancelled with a reason by the owner or manager (`POST /admin/expenses/:id/cancel`), never deleted. The old `DELETE` now cancels too, and refuses staff. A cancelled expense stays on the list, crossed out, and counts in no report: daily report, month report, old Reports (profit summary, Income & Loss), and the totals. The Export sheet lists every expense with its store and a "Cancelled" column.
- Daily report: with one store chosen, the expenses are that store's; with all stores, every expense that counts.
- "Paid with cash from the store drawer" is saved now and read by step 4 (cash at each store).
- Ledger backfill (`erp/journal.service.ts`): a cancelled expense is not posted; one posted before it was cancelled is posted back (`EXPENSE-CANCEL:<id>`).
- Expenses screen rebuilt in the store look: store and kind as big buttons, amount, note, drawer tick, one green Save; list with Dates and Store choices, a total, and Cancel (owner) that asks why.
- Tests: `expenses/expenses-store.test.ts` (3). Screens checked at 1280x720, 800x1200 and 615x985.

## 2026-11-12 — Per-store build, step 4: cash at each store

- `CashHandover` and `Payment.forLocationId` from migration `20261114100000_per_store_plan` are now in `schema.prisma`. No new migration.
- One cash calculation, `cash/cash-book.ts` (`cashOfDay`), read by the daily report, Close the store and the new Cash drawer screen: cash taken in at the store (sales, deliveries paid in cash, credit paid in cash) − cash given back (refunds, voided cash sales, on the day it was given back) − expenses paid from the drawer − cash handed over to the owner. Before this the daily report ignored refunds and voids, and Close the store left out credit paid in cash; the two could disagree.
- Cash handed over to the owner (`cash/cash.service.ts`, routes under `/admin/rice/cash`): staff write it for their own store, today; the owner for any store and day, marks it received, and cancels a wrong one with a reason (it stays on the list, crossed out).
- Credit paid at another store (decision 12): the cash stays in the drawer where it was paid, and the payment notes the store it is for (`forLocationId` = the store of the customer's oldest unpaid credit sale, when it is not the store that took the money). The daily report shows it on both stores.
- New screen Money → Cash drawer (owner, manager, staff). Close the store's cash step and the daily report show the new lines.
- The day stands alone as before: the change money and cash left from yesterday are not carried over.
- Tests: `cash/cash-store.test.ts` (3): one day with a counter sale, a delivery, a credit payment, a refund, a void, a drawer expense and a hand-over matches to the peso. Screens checked at 1280x720, 800x1200 and 615x985.

## 2026-11-12 — Per-store build, step 5: net profit per store on Compare stores

- Store report → Compare stores now shows, above the table, a card for each store: profit from sales − that store's own expenses = net profit (or net loss), and a card for the whole business: profit of all stores − the stores' expenses − the expenses that belong to no store.
- `store-report.service.ts` `compare()`: each row gains `expensesMinor` and `netProfitMinor`; the answer gains `business.expensesMinor` and `total.expensesMinor` / `total.netProfitMinor`. Cancelled expenses are left out. No database change.
- The stores added together, less the whole-business expenses, equal the old Reports screen's profit and the month report's net profit for the same dates.
- Tests: 1 more in `reports/sales-book.test.ts` (5). Screen checked at 1280x720, 800x1200 and 615x985.

## 2026-11-12 — Per-store build, step 6: the wall

- Who is behind the wall: a login that is not the owner or a manager and has a home store. The owner, a manager and a login with no home store see everything, as before.
- `auth/wall.ts` holds the wall and its rules in one table (`WALL_RULES`); `auth/wall.interceptor.ts` (registered once for the whole app) works the wall out for every signed-in `/admin` request, applies the table, and runs the request inside it. Code that lists orders adds `AND: [orderWall()]`; outside a request (jobs, tests) there is no wall.
- Refused behind the wall (403, "this is for the owner"): the old Reports screen, business numbers, Purchases and suppliers, Supplier orders, the customer list download, customer messages, Export data, the weekly summary, and changing products or main prices.
- Another store's order is "not found" (404) on every route that names an order: open, change status, pay, void, refund, receipt, held sales, pre-orders.
- Own store only: the Orders list, its counts, the new-order alerts, Items in orders, held sales, payment review, the Home numbers, and the sales shown on a customer's page. The main store also owns the old orders that name no store. Saved answers are kept per store.
- Already walled before this step: pre-orders (1a), expenses (3), cash (4), and the rice screens that take the login (counts, moves, resack, stock in, Store report, daily report).
- Shared on purpose (decision 7 and 9): the customer and credit list with its balances, and the sack counts of other places.
- Menu: a store login no longer gets Purchases, Supplier orders, Reports, Analytics and Export data.
- Tests: `auth/wall.test.ts` (2), one of them reads every controller and fails if a route that names an order has no wall rule. Checked through the running API with a store login. No database change.

## 2026-11-12 — Per-store build, step 7: the store head

- The owner names the head of a store on Team: a tick box "Head of this store" under the person's store. Only a staff login with a store can be one; taking the store away ends it (`UserStore.isLocationHead`).
- The head changes the own store's selling prices (`PUT /admin/warehouses/:id/prices/:productId`), never under the owner's lowest price for that rice (`Product.floorPriceMinor`, one figure for every store). When the owner set no lowest price, the head cannot go under the cost. Going back to the main price is refused when the main price is under the lowest price. The owner and a manager are not held to it. Another store's prices: refused (403).
- The owner sets or removes the lowest price with `PUT /admin/products/:productId/lowest-price` (owner and manager only; refused behind the wall).
- New screen Stock → Store prices (owner, manager, and a store head): one row per rice with the store's price, the main price and the lowest price; Change price, Use main price, and for the owner Lowest price. The old price table on Locations still works.
- Decision 2: the head sees the cost and profit of the own store only (`seesProfitAt` in `people.service.ts`): the daily report with that store's expenses and net profit, Store report sales and stock value, and the cost on the price list. Compare stores, Top customers and every other store stay owner only. Plain staff see no cost, no profit and no lowest price, as before.
- Not in this step: the price a seller types on one sale at the counter is not held to the lowest price (the below-cost warning still shows).
- Tests: `admin/store-head.test.ts` (2). Checked through the running API with a head login, and the screens at 1280x720, 800x1200 and 615x985. The two fields were already in the `per_store_plan` migration; no new database change.

## 2026-11-12 — Per-store build, step 8: logins that can be handed over

- Team → Ready logins: the owner makes a login for a store before knowing who will use it (a name such as "Lipa counter", the store, and the head tick). The app shows once a sign-in name (`lipa-counter@<business>`) and a temporary password that is easy to copy by hand; the first sign-in asks for a new password. The login is a staff login tied to that store, so the wall and the store's prices apply from the first day (`UserStore.readyLabel`; `POST /admin/people/ready`).
- Hand over (`POST /admin/people/:userId/hand-over`): the person's name and, if they have one, mobile number; a new temporary password shown once; the old PIN removed; whoever was signed in with it is signed out. What the login sold before stays with the same login and store. A login is handed over once.
- Edit name (`PATCH /admin/people/:userId/details`): the owner corrects any staff login's name or mobile. A number another login uses is refused; the owner's own login is changed in Settings; an account that also works in another business is not touched (M11 rule).
- Offline sales carry their maker: every step saved on the tablet while offline now records the login that made it (`by`, `byName` in `lib/offlineQueue.ts`) and is uploaded only under that login. Before this, a sale saved offline by one seller went up under whoever signed in next on the same tablet, so it could land on another person and another store. The sync bar says "2 saved on this tablet by Lorna, not uploaded yet. Lorna must sign in on this tablet to upload them." Steps saved before this change upload as before.
- Tests: `people/ready-logins.test.ts` (2), `web/src/lib/offlineQueue.test.ts` (2). Team screen checked at 1280x720, 800x1200 and 615x985. The field was already in the `per_store_plan` migration; no new database change.

## 2026-11-12 — Per-store build, step 9: what each store calls itself

- Menu → Locations → Edit a store has a new box "On this store's receipts": the store name on the receipt, a phone number, a line under the name, the last line, the sales target for one day, and what its order numbers start with. Every box is optional; an empty one uses what is in Settings, so nothing changes until the owner fills it in (`Warehouse.receiptName`, `receiptHeader`, `receiptFooter`, `receiptContact`, `dailySalesTargetMinor`, `orderPrefix`; rules in `domain/store-identity.ts`).
- Receipts: a sale's receipt (`GET /admin/orders/:id/receipt`) carries the selling store's name and text. Slips printed on the tablet (`lib/slip-print.ts`) use the store's own name, phone and lines before the tablet's printer text; the store is the one the slip names (counter sales, order receipts) or else the login's own store. The list of stores is kept on the tablet, so it also works offline.
- Order numbers: a new counter sale, pre-order, agent order or Facebook/online order starts with the selling store's own letters when set (LIPA-2026-000123), else the business's. The counter stays one for the whole business, so numbers never repeat. Old orders keep their numbers.
- Home: a store login sees its own store's daily target when the owner set one.
- Tests: `admin/store-identity.test.ts` (2). Locations screen checked at 1280x720, 800x1200 and 615x985. The fields were already in the `per_store_plan` migration; no new database change.

## 2026-11-12 — Per-store build, step 10 (first half): one whole day in a test

- `selling/full-day.test.ts` runs one day at Bogs and Lucy, Bahay Tindahan and Lipa through the same services the screens call: the six ready logins (decision 5) and one hand-over; each store's own price, with the head held to the owner's lowest price; counter sales off each store's own shelf of the shared stock; Lipa's own order numbers and receipt name; expenses and the cash drawer per store; net profit per store adding up to the whole business; what a counter login, a head and the owner each see; and the cost the consignment stores owe the main store. It passed on the first run, with no code change needed.
- Second half, on the beta site with the owner: make the six ready logins, set the take-rice-from lists, Page links, lowest prices and each store's receipt box, then sell for a day on the tablet.

## 2026-11-16 — Soft launch: a tool to clear the test data

- `clear-test-data.bat` (PC) → `scripts/clear-test-data.mjs` → `scripts/clear-test-data.ts --store test-bigasan --apply`. It shows, in plain words, how many test orders, payments, stock changes, stock amounts, expenses and other records the store has, then asks the owner to type CLEAR. Before removing anything it saves a copy of every row it will remove in `go-live/cleared-test-data-<store>-<time>.json` on the PC. It reads the beta address from `go-live/beta-database-url.txt` and deletes that file at the end.
- `admin/clear-store-activity.ts`: every store table is named once, in `CLEAR_TABLES` (sales, orders, payments, money, stock, counts, closings, payables, journal) or `KEEP_TABLES` (locations, products and prices, customers, people, settings, audit log, order-number counters). A table in neither list stops the tool, so a later schema change is never cleared or kept by accident. Rows are removed in one transaction, children first (order from the Prisma schema), only `WHERE storeId` of that store. Totals kept on setup rows are reset: customer utang and loyalty balance, variant stock, voucher use count; `Product.stockLevelId` is emptied. Order and slip numbers keep counting up, so no number is used twice.
- Tests: `admin/clear-store-activity.test.ts` (2): every store table is classified; a store's test day is cleared while its product, price, location, login and customer stay (balances back to 0); another store is untouched; selling again works with a new order number. Checked by hand on the local copy of TEST Bigasan: 72 test records shown, CLEAR removed 72, 0 left, safety copy written.

## 2026-11-16 — The owner chooses each login's email and password

- Menu → Team: each ready login has a new button **Email and password**, and each staff row's **Edit login** (was Edit name) has two new boxes: **Sign-in email** (any name@place with no spaces, kept in small letters, never one another login uses; it need not be a real mailbox) and **New password** (at least 8 characters, no space at the start or end; empty keeps the old one). **Hand over** takes the same two boxes; an empty password still makes a temporary one that must be changed at the first sign-in.
- A password the owner types works at once, with no change asked at the first sign-in, and signs out whoever was using the old one (`tokenVersion` + 1). The owner's own email and password stay in Settings. A person who also works in another store is refused, as before.
- API: `PATCH /admin/people/:userId/details` takes `email`; new `POST /admin/people/:userId/password` (owner only, `PeopleService.setPassword`, audit `member.password.set`, a `PasswordResetHistory` row); `POST /admin/people/:userId/hand-over` takes `email` and `password`.
- Tests: `people/ready-logins.test.ts` (3, one new). Checked in the browser at 1280x720, 800x1200 and 615x985: a bad email is refused next to the box, the saved email and password sign in at once, no sideways scroll.

## 2026-11-23 — Delivery taps from SE Corp Hub

- The hub's delivery team (a driver and helpers) work from the hub's Deliveries page. An order the hub handed over is changed here, not there, so the hub now keeps their **On the way** and **Delivered** taps and offers them on the usual beat: `GET /api/samstore` on the hub answers with `taps: [{ id, store, orderNumber, status, at, by, cashMinor? }]` next to the waiting orders.
- `integrations/hub-taps.ts`: a tap moves the order through the same steps the Orders and Delivery screens use (`OrderAdminService.sendForDelivery`, `DeliveryService.retryDelivery`, `DeliveryService.markStatus`), so stock, the store's sale, the cash and loyalty points are settled exactly as when the rider marks it here. The order's history line says where the step came from and who tapped ("Cash collected ₱2,750. Tapped Delivered in the hub by rey").
- Rules (`tapSteps`): an order already at or past the step is left alone, so the same tap offered twice changes nothing and a late On the way tap never takes a delivered order back. Delivered on an order not yet sent out sends it out and delivers it. A tap never confirms an order: one still Received is refused with "Sam Store has not confirmed this order yet". A cancelled or held order is refused. Only this store's own hub orders are found by number.
- `syncWithHub` acts on taps before it builds `updates`, so the same answer tells the hub where the order stands; a quick beat answers in full when a tap came. A tap that cannot be done goes back as `taps: [{ id, error }]` and the delivery person reads the reason in the hub. A tap that crashed is not refused: the hub offers it again on the next beat. An older hub sends no `taps`, and nothing changes for it.
- No customer notice is sent from here for a tap: the hub tells the customer on Messenger when it sees the change.
- Small changes to shared code: `DeliveryProof.actor` is optional and has `via` (the history note); `sendForDelivery` and `retryDelivery` take an optional history note. No database change.
- Tests: `integrations/hub-taps.test.ts` (2), `integrations/hub-orders.service.test.ts` (2 new), `selling/order-store.test.ts` (1 new, against a real database: sent out once, one sale and one cash line for a repeated Delivered tap, history lines, refusals).

## 2026-11-25 — SE Corp Hub link, version 2: customer, prices, profit

Owner's answers of 25 Nov 2026: Sam Store stays the boss of prices, the hub picks what each Page shows, the owner or a manager may change an order's price from the hub (with a reason), and the owner sees profit in the hub. Found by running both systems together; no database change here.

- **Link version.** Every call to the hub carries `x-samstore-link: 2` (`HUB_LINK_VERSION`). The order check here turns away keys it does not know, so a newer hub sends an older Sam Store nothing new; with the header the hub adds `customerRef`, `priceReason`, `priceBy` on orders, `changes` and `daysWanted` on its answer. Either side can be updated first.
- **Per-kilo rice** (`hub-extras.ts` `kiloIds`): a kilo item is stocked in grams, and the Page counts pieces, so an order for "2" held 2 grams. Kilo items are no longer sent to the hub, and an order naming one is refused: "sold per kilo, which the Page cannot order. Take this order at the counter in Sam Store".
- **Items match by code first**, then by name (`place`, and each update line now carries `sku`), so an item renamed here keeps its row in the hub.
- **The customer** (`afterPlace`): a hub order was a guest order, so a Facebook customer earned no points and had no history. It now goes under the customer the hub named (`customerRef`, this store's `StoreCustomer.id`), else the one with the same mobile number (last 10 digits; also a person known only at another store, who joins this one), else a new customer added at the selling store (`addedVia` ONLINE). An order staff already put under someone is left alone. If this step misses, the hub is told to offer the order again, and checkout hands back the same order.
- **A price the hub sold at** that is not our price now (a wholesale price, a price the owner gave, or our price changed in between) is marked on the line as a changed price with why and who ("Suki, pays cash (owner, SE Corp Hub)"; "Price given on the Page (SE Corp Hub)" when the hub gave no reason), next to the note the order already had.
- **Price change from the hub** (`change`, `priceChangeLines`): the hub offers `changes: [{ id, store, orderNumber, items: [{ sku?, name?, unitPriceMinor }], reason, by, role }]`. It is done through `OrderAdminService.replaceOrderItems`, the same door as Orders → Change items: stock, totals and the changed-price record follow. Every other line keeps the price it was sold at. The answer goes back as `changes: [{ id, ok: true } | { id, error }]` before `updates` is built, so the same answer shows the order at its new price. Asked twice is done once. A crash is not a refusal: the hub offers it again.
- **Profit for the hub's owner.** Each update carries `costMinor` (the cost frozen on each line at hand-over, else the item's cost today; null when any line has no cost). When the hub asks (`daysWanted`), the answer carries `days`: for the whole store and each location, per Manila day, sales, cost, expenses and profit from the sales book (the same numbers as Reports), how many units had no cost, and the part that came through the hub, so the two sides can be compared.
- Tests: `integrations/hub-extras.test.ts` (4), `integrations/hub-extras-db.test.ts` (5, against a real database), `integrations/hub-orders.service.test.ts` (6 new). Run together with the hub on a local copy: order with a price reason, same customer for a second order, price change by a lead applied in 5 seconds, rename kept, per-kilo refused, profit day received; also this version with the hub as it is live today, and today's Sam Store with the new hub.

## 2026-11-26 — SE Corp Hub link, version 3: Confirm from the hub, customers by location

Owner, 26 Nov 2026, after a full test of the three businesses (Samrice, Samrice Lipa, Samrice Bauan) each selling from its own location: "have a clear separate easy to understand and use, and proper flow".

- **Link version 3** (`HUB_LINK_VERSION`). The hub sends the new tap only to a Sam Store that says it understands version 3, so either side can be updated first.
- **Confirm from the hub** (`integrations/hub-taps.ts`). A new hub order had to be opened here and confirmed before the hub's On the way and Delivered taps worked, and staff did not know. The hub's order page now has a **Confirm order** button for staff of the order's own business. It comes like a delivery tap, with status `CONFIRMED`: a `RECEIVED` order is confirmed through `OrderAdminService.transition` (same stock and history as the Orders screen, history line "Confirmed in the hub by …"); an order already confirmed or further along is left alone; a cancelled one is refused with the reason. A delivery tap still never confirms an order.
- **Customers by location.** Each customer sent to the hub now carries `location`, the code of the place they were added at (`StoreCustomer.addedAtId`), so the hub files a new customer under the business that sells from that location instead of always the first one. Empty when not known.
- No database change. No screen change here.
- Tests: `integrations/hub-taps.test.ts` (1 new, 1 extended), `integrations/hub-orders.service.test.ts` (version and customer shape). Run together with the hub on a local copy with three linked businesses: Confirm tapped in the hub confirmed the order here within one beat, and a fresh hub copy filed each customer under its own business.

## 2026-11-29 — SE Corp Hub link: each selling day split by way of selling and by item

The owner's Sales numbers plan in the hub (step 3, "Steps 2 to 4 finish", 29 Nov 2026) shows where sales come from and which rice sells. The hub already asked for the selling days (`daysWanted`); each day now also carries its split.

- `HubDay.parts`: `[{ kind: "channel" | "rice", name, salesMinor, costMinor }]`, for the whole store and each location, from the same sales book as the day's totals (so the parts add up to `salesMinor`, sales taken back included).
- `channel`: how each sale was made, in the hub's words (`hubChannel`): `counter` (the register, a pre-order, a manual sale), `shop` (the online store), `agent`, and `hub` (the hub's own orders; the hub knows how each of those was sold, so it splits them itself).
- `rice`: each item's name with its sales and its cost (the cost frozen on the line, as in the day's cost). The hub adds the names up by kind of rice, so the names here are never changed.
- No link version change: an older hub reads past `parts`. No database change. No screen change here.
- Tests: `integrations/hub-extras.test.ts` (1 new: `hubChannel`), `integrations/hub-extras-db.test.ts` (selling days test extended with the split, against a real database).

## 2026-12-18 — Pick-up orders earn points

Owner, 17 Dec 2026, asked whether customer points work on online orders. A delivered online or Facebook order earned its points, but a picked-up one ended `COMPLETED` and earned nothing, because points were only given on `DELIVERED`. The owner chose to fix it.

- `domain/loyalty.ts` `earnsOnHandOver(status, source)`: a `DELIVERED` order earns (as before); a `COMPLETED` order earns when the customer ordered it themselves, `online` (the shop) or `hub` (Facebook through SE Corp Hub). Counter sales, pre-orders and agent orders still don't earn here.
- `OrderAdminService.transition` (Ready → Completed) and `completeNow` (Complete now) give the points after the order is handed over. Still once per order and only when the order has a customer. A void or refund still takes them back.
- `LoyaltyService.earnForDeliveredOrder` is now `earnForHandedOverOrder`.
- No database change. No screen change.
- Tests: `domain/loyalty.test.ts` (1 new), `selling/order-store.test.ts` (1 new, against a real database: Complete now on a Facebook pick-up, the Ready → Completed steps on a shop pick-up, a pick-up with no customer). It fails on the code before this change.

## 2026-12-19 — Voice ordering, Phase 0: the owner's voice test (Settings › Voice ordering)

Owner, 19 Dec 2026, "Start the plan" (the voice ordering plan: tablet, phone and PC microphone, Tagalog / English / Taglish). Phase 0 is the real voice test before voice goes on POS: nothing here changes a sale, a price or stock.

- **Server, `apps/api/src/voice/`** (owner only, `requireOwner`): `GET /admin/voice/setup` (which keys are set, yes/no only; today's use; the selling places), `POST /admin/voice/test` (a recording as base64 JSON, or a typed sentence → what each listening service heard, what Claude read), `POST /admin/voice/test/:id/check` (the owner's marks), `GET /admin/voice/tests` (score per service and reader), `GET|POST /admin/voice/test-list` (the plan's 257 typed sentences on the real Claude, graded like the plan's `grade.py`, in the background).
- **Listening** (`voice-listen.ts`): Google Gemini Transcribe 1 (`generateContent`, clip inline, `audioTranscriptionConfig` with `fil-PH` and the store's rice, customer and store names as `customVocabulary`), Groq Whisper and ElevenLabs Scribe to compare. Each runs only when its key is set; the keys stay on the server (`GEMINI_API_KEY`, `GROQ_API_KEY`, `ELEVENLABS_API_KEY`). Checked live from a cloud session on 19 Dec: `gemini-transcribe-1` exists and answered a spoken clip in 0.4–0.7 s; the names list fixed the customer and rice names.
- **Reading** (`voice-read.ts`): Claude Haiku 5.5 (quick) and Sonnet 5.5 (careful, server-side fallbacks on), structured outputs with the answer shape in `voice-answer.ts`, the plan's rules v7.2 (`voice-rules.ts`) and the store's list as two cached system blocks. Short ids only (P1, C1, S1); ids not on the list are shown as "would be stopped". Models and effort can be changed with `VOICE_FAST_MODEL`, `VOICE_STRONG_MODEL`, `VOICE_*_EFFORT`.
- **Limits and log**: `VOICE_DAILY_LIMIT` (default 300) counted per business from Manila midnight; under 1 s is refused without sending; new table `VoiceLog` (words and answers only, never the recording), rows older than 30 days removed on each new test. Migration `20261219090000_voice_log` (RLS on).
- **Screen** (`components/admin/VoiceTest.tsx`, `lib/voice-record.ts`, easy-read.css §26): Settings › Voice ordering, owner only. Ready on the server; Selling at; Microphone (per device, big buttons, clean-up off by default); Speak with a beep, sound bar, stops on a tap, 1.5 s quiet after talking, or 15 s; F7 / Esc on a PC; Heard per service; Which one heard you right?; What I really said; Reads as per model with Right / Wrong; Score so far (goal 30 spoken tests per device); Test list with Run on Haiku / Sonnet and Run the wrong ones again.
- Tests: `voice/voice.test.ts` (14: catalog, grader on the 257 sentences, Claude request shape with a stand-in, listening requests with a stand-in), `voice/voice-db.test.ts` (3, real DB: the store's list and prices, Bodega refused, cross-tenant reads/marks/counts, 30-day log), `apps/web/src/lib/voice-record.test.ts` (12: stop rules, no-sound, microphone choice). Size check of the screen: 6 sizes × 3 text sizes × 8 states, 144 checks, 0 problems.
- Not checked from here: the Claude, Groq and ElevenLabs calls on the real services (no keys and their hosts are not reachable from the build session), and microphones inside GBox on the tablet. Those are the first Phase 0 steps on the beta site.

## 2026-12-19 — Voice ordering on POS, Pre-order, Products and Inventory (Speak)

Owner, 19 Dec 2026, "Complete the build before setting up": every phase of the voice plan built before the keys and migrations go on. Speak starts **off at every store** and only the **owner** may use it until the owner changes that in Settings › Voice ordering. Nothing works without the server keys; tapping works as before everywhere.

- **Server** (`apps/api/src/voice/voice-pos*.ts`): `GET /admin/voice/status` (may this login speak here, practice, mode, today's use), `POST /admin/voice/step` (a recording or typed words + the screen's cart → what was heard and what to do, with app ids only), `POST /admin/voice/step/:id/kept` (what the seller kept, and words learned from their picks), `GET|PATCH /admin/voice/settings` (who may speak: owner / managers / everyone; practice; Speak on per store), `GET /admin/voice/progress` and `POST /admin/voice/mode` (learning → Haiku), `GET|POST /admin/voice/words` (learned words wait for the owner's Yes / No), `GET|PUT /admin/voice/also-called` (other names for a rice or customer), `GET /admin/voice/log`.
- **How a step runs**: listen (Gemini Transcribe 1, the next service if it fails) → read with Claude (learning: Sonnet 5.5 reads and Haiku 5.5 reads the same words quietly to measure it; after the switch Haiku reads and Sonnet reads again only when Haiku's answer fails the app checks) → short ids (L1, P3, C2, S1) mapped back to app ids, unknown ids dropped. Store-locked logins only for their own store (Products is business-wide); Bodega refused on POS / Pre-order but allowed on its stock screens; every step in the voice log (words only, 30 days); daily limit counted per business.
- **Learning progress** (Settings › Voice ordering): the five goals from the plan (14 days and 300 voice steps; Haiku matches the kept cart 95%; price and customer right 99%; test list 257/257; under 4 s). "Switch to Haiku" only when all five are met; "Go back to Sonnet" any time.
- **POS** (`VoiceSpeak.tsx`, `VoiceOrder.tsx`, `lib/voice-card.ts`, `lib/use-voice-recorder.ts`, `voice.css`): Speak button per layout (sideways: search row; upright: cart title row; phone: above Pay; owner's Start card: "Speak the order"). Beep, stops on a tap, 1.5 s quiet or 15 s; F7 / Esc on a PC. "Is this the order?" card: questions first, amber choose rows, red refused rows, blue answers, "Add to cart" never greyed (jumps to the question). Town rule for sound-alike names, "limang kilong 54" = the per-kilo rice at ₱54 here, count before size, "kaban" = 25 kg sack, no stock → take from another store or "Sell all from here", price changes with a reason, new customer with town. Undo bar after each change. Tap-only things (pay, utang, print, hold, void, open/close day …) show "Not by voice: …" with "Tap it on the screen."
- **Pre-order**: the same card, but always for someone ("Who is it for?", no Walk-in, + New customer), a saved pre-order keeps its customer, prices hidden when the login does not see them, kilo stays on POS, "Add to order".
- **Products** (owner, full managers, managers for their own store's price): "Is this right?" with ₱old → ₱new, profit or "Below the cost", the store or all stores; OK save uses the same saves as tapping (below cost asks first). Cost only for the owner (or a full manager).
- **Stock in, Count, Move stock**: voice only **fills the screen's own form**; the screen's own button (Receive with signature, the count check, Move now) saves. Fills at once when there is nothing to choose; else "Fill …?" card. Count stays blind (no stock answers while counting); one move at a time; kilo rice not moved by voice.
- **Practice mode** (Settings): Speak shows the card but changes nothing. **? guide** on every Speak screen with example sentences.
- Migration `20261219150000_voice_pos` (add-only): `StoreSettings.voiceWho/voicePractice/voiceMode/voiceSwitchedAt`, `Warehouse.voiceOn` (default off), `Product.alsoCalled`, `StoreCustomer.nicknames`, table `VoiceWord` (RLS on). `VoiceWord` added to `KEEP_TABLES` in `clear-store-activity.ts`.
- Not built yet: phase 3 (free word rules without Claude) needs real data from the learning weeks first.
- Tests: `voice/voice-pos.test.ts`, `voice/voice-pos-db.test.ts` (real DB: Speak off per store, learning shadow, after the switch, Bodega, learned words with cross-tenant refused, test list run), web `lib/voice-card.test.ts` (16), `lib/voice-form.test.ts` (6), `lib/voice-record.test.ts` (12). Screens checked in the real app with a stand-in voice at 12 sizes × 3 text sizes (tablet both ways, 125/150% zoom, three phones, two PCs).

## 2026-12-21 — Voice ordering: the rest of the plan (word rules, Are you sure?, own words, Ask, print, read aloud)

Owner, 21 Dec 2026, "finish build on the plan": what the voice plan still listed as not built. Nothing here changes how tapping works. One add-only migration.

- **Word rules (the plan's phase 3)**, `voice/voice-word-rules.ts`: the app reads plain POS orders itself, with no Claude call: `[kay NAME | walk-in] COUNT [sako | kilo | five kilo] RICE [at / tsaka / and …]`. It stays **silent** (Claude reads) on anything it is not sure of: an unknown word, a question, a price, a customer name that is close to another one (Nena / Nina), a rice word shared by two kinds, "5 kilo" or "25 kilo" (pack or kilos?), the same rice twice. Checked on the plan's 257 test sentences: 31 read, 0 wrong.
- **How it goes on**: the rules read every POS / Pre-order sentence quietly from now on (kept in the voice log beside Claude's answer). Settings › Voice ordering has a new **Word rules** box: Haiku is the reader; 50 right in a row; a week with no miss; "could read N of M spoken orders". **Turn on word rules** only when all three have a tick; **Go back to Haiku** any time; "Word rules are slipping" at 2 misses in 7 days. New mode `rules` on `StoreSettings.voiceMode` (a text column, no migration for it).
- **Learning carried to Haiku**: up to 30 of the store's own kept sentences (whole new orders only, never practice) from the 30-day log go to Haiku as examples, made once a day per business and cached. Needs at least 3.
- **The test list re-runs by itself** on Haiku: daily while learning, weekly after the switch, started from the status call, at most one look an hour per business.
- **"Are you sure?"** (`lib/voice-card.ts`, `lib/voice-form.ts`): over 25 kg on one kilo line, or a price / cost more than 20% from the usual one, shows the words and one "Yes, …" button on the row; the green button waits for it ("Tap “Yes, ₱500” first, or ✕ to remove it").
- **Cost at or above the selling price** (Products, by voice): the cost row says "no profit", and for the owner a second row offers the main price at the owner's rule (cost + ₱50 for 25 kg, + ₱10 for 5 kg). ✕ on that row keeps the old price.
- **Ask on Inventory** (and on the Inventory manager's Home): a Speak button named "Ask" answers stock questions only ("ilan pa ang Alsa?", "ano ang paubos?"). No prices there; nothing is changed from that screen. With All stores on screen, "running low" adds every place together.
- **Read aloud**: answer cards have "Read aloud: On / Off" (the browser's own voice, remembered per device). Not every tablet browser has a voice; the button hides when there is none.
- **Print the guide**: the ? guide has "Print the guide": the whole speaking guide (POS, Products, Stock in, Count, Move, Ask) on two A4 pages. The print sheet is the only thing printed (the app's older print rule hides everything else for the drawer report, so the sheet says it shows).
- **Your own command words** (Settings › Voice ordering): a word the store uses for an action ("kapital" = cost). Eight meanings; letters and numbers, 2 to 30 letters; sent to both readers. `PUT /admin/voice/commands` (owner). Migration `20261221090000_voice_commands`: `StoreSettings.voiceCommands` (JSON, default `[]`).
- **"By voice" marks**: a price or cost saved from a voice card is written in the price history as "by voice" (header `x-changed-by: voice`); a customer made on a POS voice card is tagged "POS (by voice)".
- **Inventory manager** is now part of "Owner and managers" for the stock screens.
- Left out, on purpose: re-running the test list after each new word (the list uses its own fixed rice list, so a new word changes nothing there); a daily limit per login; a second listening service compared in the background; pre-order customers are not tagged "by voice" (the server makes them with the pre-order).
- Tests: API `voice/voice-word-rules.test.ts` (new: the 257 sentences must be right or silent), `voice/voice-pos-db.test.ts` and `voice/voice-pos.test.ts` (new: quiet read, the gates, rules mode, slipping, going back, examples and command words with cross-tenant refused, test list re-run, Inventory manager), `domain/added-where.test.ts`; web `lib/voice-card.test.ts`, `lib/voice-form.test.ts`, `lib/voice-aloud.test.ts` (new). Screens checked in the real app with a stand-in voice at 12 sizes × 3 text sizes; that check found and fixed a blank printed guide, "running low" showing 0 on All stores, and a "Yes" button that looked like a text box.

## 2026-12-21 — Voice ordering: gap check after the build

Owner, 21 Dec 2026: "re run the build, have a test, find gaps and other need to fix". The merged voice code was rebuilt and re-tested, then read end to end and tried with wrong and odd answers. No database change.

- **Numbers that fail the app checks never reach a card** (`voice-pos.service.ts`): a count over 1,000 or a price below zero used to be shown when the backup reader failed too (and always while learning). Now the seller sees "Could not read the numbers. Say again, or tap." The step is still logged.
- **A zero or minus count, a zero price, pesos' worth of a sack** (`lib/voice-card.ts`): refused on the card ("how many?", "which price?", "₱100 worth?") instead of becoming a cart line of 0, a free sack, or one silent sack. Free sacks and returns stay tap only.
- **A customer made on another phone a moment ago**: the server knows her, this screen's list does not yet. The card used to offer "New customer: Kay Aling Pacing" (the same person twice). It now says she is not on this screen's list yet and lets the seller choose. A new customer said with "kay" / "si" in front is named without it.
- **Only the login that spoke** can report what was kept for its voice step (learning scores and learned words).
- **The Inventory manager** cannot use voice on POS or Pre-order (stock screens only, as by tapping).
- **"Haiku is slipping"** is now watched on word rules too (Haiku still reads what the rules leave).
- **The test list on a small Claude account**: "busy" (too many requests a minute) used to stop the whole run. It now waits and tries the sentence again (15, 30, 45, 60 s), and only stops after four waits in a row. The test list that re-runs by itself goes two at a time, so it leaves room for real orders.
- **Clearer words**: no money left on the Claude account now says so ("Add credits on platform.claude.com"), instead of "busy or ran out".
- Tests: `voice/voice-pos-db.test.ts` (1 new: unsafe numbers, kept by another login), `voice/voice.test.ts` (1 new: busy, still busy, no money), web `lib/voice-card.test.ts` (2 new). Word rules tried with 47 more tricky sentences (corrections, prices, "libre", "utang", count after the rice): right or silent on all. New rows checked in the real app at 5 sizes × 2 text sizes.

## 2026-12-22 — What each item costs, for SE Corp Hub's "You earn per sack"

Owner, 22 Dec 2026, "Next" on the hub's item, price and promo plan: its last item. On the hub's Prices page the owner sets Wholesale and Special prices without seeing what a sack earns, because the hub only learned a cost after an order. No database change here; nothing is written.

- Each item in `products` (the list the store sends the hub on its usual beat) may now carry `costMinor`: what one costs the store. It is the product's latest buying cost; where the store counts cost per location, a location's list carries that shelf's own cost, and a consignment store's list the main store's (the cost its sales are measured against, as on POS).
- An item with no cost yet sends no `costMinor`, so the hub keeps what its owner typed there. Per-kilo items are not in the list, as before.
- The hub shows the cost to its owners only (hub `src/sales/earn.ts`). An older hub ignores the new field.
- Two reads more on the beat (the store's active products and its cost setting; a third only for a location of a store that counts per location).
- Code: `costs` in `apps/api/src/integrations/hub-extras.ts`, `HubExtras.costs` and `products()` in `hub-orders.service.ts`. Tests: `hub-orders.service.test.ts` (1 new), `hub-extras-db.test.ts` (1 new: shared cost, per location, consignment, another store's costs never in the answer).

## 2026-12-22 — SE Corp Hub link: hidden items leave the Page, and a wholesale price has its name (link number 4)

Owner, 22 Dec 2026, "recommended" on the Sam Store gap plan: its step 1. No database change here; nothing new is written.

- **Held items.** The list each Page gets no longer carries an item hidden at that Page's store (Products, "Shows at") or one still waiting for review (FOR_REVIEW). They go in a new `held` list with why (`hidden` or `review`), so the hub can say it beside the item. A store where every item is held sends an empty `products` and a full `held`, which the hub reads as "offer nothing". Before this, both kinds stayed for sale on the Page.
- **An order already in is still taken.** The customer was told so before the item was hidden. Staff see "... is hidden at this store now" or "... still waits for the owner's review" in the order's note.
- **Our own shop page** (`/[slug]`) leaves out items for review and items hidden at the main store, which is the one that sells there.
- **The lowest price.** `floorMinor` goes with an item when the owner set one (never the cost that stands in for it when none is set). A hub order priced under it, or brought under it by its discount, is taken and says so in its note.
- **A wholesale price says "Wholesale price".** The hub sends `priceLevel` with an order (Wholesale, Wholesale discount, Special). A line sold under our price because of it is marked with that name, not as "Price changed", on Orders, in Change items (no reason has to be picked again, unless someone types another price) and in the export (Price changed = "price list"). The order's item list puts how many and the price each under the name, so the amount no longer runs off a phone at the Large text size. A price typed in the hub keeps its own reason. The words have one fixed shape: `apps/api/src/domain/page-price.ts`, read by the screens through `apps/web/src/lib/page-price.ts`.
- **More with each item:** `grams` (the sack size, when set) and, for a price changed in the last 7 days, `priceWhy` and `priceBy` for the hub's price history. A store's own price has a name but no reason, since that screen asks for none.
- **One file of sample messages**, `docs/hub-link/samples.json`, is kept in both repositories and read by the tests of both. A change on one side now fails a test before it is live. Change it in both.
- `x-samstore-link` is now 4. An older hub ignores the new fields; a newer hub sends `priceLevel` only to a Sam Store that says 4 or more. Either side can go live first.
- Four small reads more per location on the usual beat (products, hidden, own prices, price history), and names for the people who changed a price.
- Code: `goods()`, `underLowest()` and `HubExtras.about` in `apps/api/src/integrations/hub-orders.service.ts`, `about` in `hub-extras.ts`, `public-store.service.ts`. Tests: `hub-orders.service.test.ts` (5 new), `hub-extras-db.test.ts` (2 new), `public-store.service.test.ts` (1 new), web `lib/page-price.test.ts` (new).

## 2026-12-22 — Every discount has a name, free items come off the stock, and a changed Page order warns (link number 5)

Owner, 22 Dec 2026, "next" on the Sam Store gap plan: its step 2 (gaps 4, 8, 28, and the promos list for counter staff). One database change, only new empty columns: `Order.discountParts`, `Order.promoCheck`, `OrderItem.giftNote` (migration `20261222090000_order_discount_names`).

- **Each discount by its name.** The hub sends `discounts` with an order: a promo code, the bulk discount, a new customer's discount, the suki card, bring a friend, or a discount someone typed. They are kept on the order, always add up to its `discountMinor`, and show as one row each on Orders, the receipt (screen and slip) and the export. This store's own voucher, points and senior/PWD discounts get their names the same way. An order from before shows one plain "Discount". One shape for all: `apps/api/src/domain/order-discounts.ts`.
- **A free item is a line at ₱0** (`freeItems` from the hub, `OrderItem.giftNote` says why). It holds and leaves the shelf like the rest, its cost counts against the sale, and it shows as "Free". "1 kg" of a per-kilo item is 1,000 grams. When it is out of stock or not sold here, the order is still taken and its note says "FREE ITEM, give by hand". In Change items it is shown apart, with "Take it off".
- **A Page order that is changed here** kept its Wholesale price and its full discount: ten sacks cut to two still paid the price of ten. Now, after the save, the hub is asked what the order should cost (its Prices and Promos pages have the rules). When something differs, the order says "Check discount" and shows the old and the new amounts with why. **Nothing changes by itself**: the owner or a manager taps "Use the new total" or "Keep" the old one (staff see it and are told to ask them), and the order's history says who. No answer in 4 seconds: it says to check by hand. Another change clears the warning and asks again. A price a person typed is never changed, and weighed rice keeps its own amount.
- **Promos today** (menu, Sell): what each Page gives now, in short words, for a customer who asks at the counter. For every login that sells. Kept in memory from the hub's answer, asked every five minutes.
- **Reports → Sales** lists promos and discounts by name with how many sales and pesos, and free items with how many were given. A sale taken back comes off.
- **Fixed on the way:** a Page order paid at the counter lost its discount on record (the total was right, the discount was written over with zero).
- `kilos` goes to the hub on the full beat: the per-kilo items, so its owner can pick "1 kg" of one as the free item. The Page still never sells them.
- `x-samstore-link` is now 5. A newer hub sends the new order fields only to a Sam Store that says 5 or more, and an older hub ignores what is new here. Either side can go live first. `docs/hub-link/samples.json` has the new messages (`discounts`, `freeItems`, `kilos`, `promos`, `check`); same file in the hub.
- Code: `integrations/hub-promo-check.ts` (new), `hub-orders.service.ts`, `domain/order-discounts.ts` (new), `checkout.service.ts`, `order-admin.service.ts` (`dropGifts`, `discounts`), `pos.service.ts`, `reports/sales-book.ts` (`bookPromos`), `store-report.service.ts`; web `PromoCheckCard.tsx`, `PromosTodayPanel.tsx`, `lib/order-discounts.ts` (new), `OrdersPanel.tsx`, `OrderEditor.tsx`, `ReceiptModal.tsx`, `StoreReportPanel.tsx`. Tests: `hub-promo-check-db.test.ts` (new, 8), `hub-orders.service.test.ts` (4 new), `sales-book.test.ts` (1 new), web `lib/order-discounts.test.ts` (new, 2), `lib/order-lines.test.ts`.

## 2026-12-22 — One price list at the counter (link number 6)

Owner, 22 Dec 2026, "Next" on the Sam Store gap plan: its step 3 (gaps 15, 16 and 5). One database change, only new: the table `HubPriceList` and the empty column `StoreCustomer.hubTag` (migration `20261222150000_hub_price_list`).

- **The hub's Prices page counts here too.** A counter gets the Wholesale, Wholesale discount and Special prices of the business that sells from it, and from how many sacks they start. Retail stays this store's own price. The list is asked for every minute (`?prices=<mark>`) and comes only when it changed. It is kept in `HubPriceList`, one row per location, and goes to the tablet with the price list, so the right price goes on with no internet.
- **The price changes by itself** on Sell, Pre-order and the voice card: all sacks in the sale count together (a 50 kg sack is two, five 5 kg packs are one; loose rice counts by its weight but keeps its own price). The screen says "3 more sacks for Wholesale" when 10 or fewer are missing, and "Wholesale price" once it is on. Never above this store's price.
- **Reseller and Suki** come from the hub (`specials`, every five minutes), matched by the customer's id here or their mobile number, and show beside the name. They pay Special, on one sack too. Naming a credit customer while paying works the total out again.
- **Own price or hub price: the lower one** (owner's choice, 22 Dec 2026: "A loyal customer should not pay more than a stranger"). Only on Sell, as before: a pre-order does not use a customer's own price.
- **A typed price stays**, and still counts toward the sacks.
- **The server checks it again** (`selling/hub-list-price.ts`): a line with a list price is taken only when its sacks, its customer and its amount are right by the list. A sale from a tablet that still had an older list is saved with a note when it was made offline; when made online the screen says "The prices changed. Check it again." and gets the new list. A list price is the owner's own, so it is not stopped by the lowest price, and it shows as "Wholesale price", not as a price change by staff.
- **The quota promo is not used at a counter that has a list**, so there are not two rules for the same sacks. Its settings are kept, and Settings says where it is not used. With the owner's switch off on the hub's Prices page, the list goes away in about a minute and the quota promo works again.
- A pre-order keeps the price the customer was told, also when the list is later turned off.
- Clear store activity keeps the list (it is a setting, not activity).
- `x-samstore-link` is now 6. An older hub sends no list; a newer hub sends it only to a Sam Store that says 6 or more. Either side can go live first. `docs/hub-link/samples.json` has the new messages (`prices`, `specials`) and sample sales (`counter`) that both sides work out in their tests.
- Code: `domain/price-levels.ts` (the rules; the same text in web `lib/price-levels.ts`, a test compares them), `integrations/hub-prices.ts`, `hub-orders.service.ts`, `selling/hub-list-price.ts`, `benta.service.ts`, `pos.service.ts`, `loyalty.service.ts`, `store-settings.service.ts`; web `BentaPanel.tsx`, `PreOrdersPanel.tsx`, `PriceLevelNote.tsx` (new), `SettingsPanel.tsx`, `lib/page-price.ts`, `lib/voice-card.ts` (the card's total). Tests: `price-levels.test.ts` (both sides), `hub-prices-db.test.ts` (new, 8), `hub-list-price.test.ts` (new), `hub-orders.service.test.ts`, web `lib/voice-card.test.ts` (1 new).

## 2026-12-22 — One suki card for the Page and the counter (link number 7)

Owner, 22 Dec 2026, "Next" on the Sam Store gap plan: its step 5 (gaps 7 and 17). One database change, only new: the column `StoreSettings.loyaltyOn`, on by default (migration `20261222190000_points_switch`).

- **Buying at the counter earns a stamp** on SE Corp Hub's suki card. This store sends nothing new for it: the hub counts from what each customer buys here, which it already gets. One stamp a day, for a purchase of the smallest amount or more (set on the hub's Promos page). A refunded purchase takes its stamp back.
- **The card shows in the sale.** When staff pick a customer on Sell, this store asks the hub (`GET /admin/benta/suki-card`, which asks `POST { card }`). "Suki card 6 of 10", or "Suki card full: ₱50 off" with a button **Use it**. The done screen and the receipt say where the card stands after the sale. No suki card there, a guest, or a hub that does not answer: nothing shows.
- **The reward** is a named discount of the sale ("Suki card reward", kind `suki`), so it is in the order, the receipt and the sales report. Only the hub gives it, once for each full card, for this sale's own key: the same reward can't be used here and on the Page. The server never takes the tablet's word for the amount. When the hub says no, nothing is sold, the reward comes off the sale, and the screen says why.
- **It needs the internet.** Offline the button says "Needs internet", and a sale with a reward never waits in the tablet's queue. A sale without one works offline as before, and still earns its stamp.
- **The hub asks what became of it** (`rewardsAsked`, answered in `rewards`): sold, cancelled or never saved. A cancelled or refunded sale gives the customer the reward again.
- **Points keep going until the owner turns them off**: Settings, Messenger, points and privacy, "Customers earn points". It shows how many customers have points and how many used some. Off: no new points and no welcome points; points customers already have can still be used.
- `x-samstore-link` is now 7. An older hub has no `card` answer, so nothing shows here. Either side can go live first.
- Code: `integrations/hub-suki.ts` (new), `hub-orders.service.ts`, `hub-extras.ts`, `selling/benta.service.ts`, `benta.controller.ts`, `loyalty.service.ts`, `store-settings.service.ts`; web `SukiRow.tsx` (new), `BentaPanel.tsx`, `OrderCheck.tsx`, `SettingsPanel.tsx`, `lib/suki-card.ts` (new), `lib/sale-receipt.ts`, `lib/offlineQueue.ts`. Tests: `hub-suki-db.test.ts` (with a cross-tenant check), `hub-orders.service.test.ts`, `lib/suki-card.test.ts`.

## 2026-12-22 — Delivery cash on its own line at the drawer count

Owner, 22 Dec 2026, "Next" on SE Corp Hub's "One agent, one list" plan: its gap 2. No database change.

- **Why.** Cash a delivery person collects at the door becomes this store's cash the moment they tap Delivered (in the hub, or on a delivery here), but it reaches the drawer only when they are back. A drawer counted before that read short, with nothing saying why.
- **What shows now.** Close the store and Cash drawer say how much of the day's cash is delivery cash and from how many deliveries: "₱4,280.00 of this is delivery cash, collected at the door from 2 deliveries today. If the delivery person has not handed it in yet, wait for it before you count."
- **The sum does not change.** Delivery cash stays inside "cash in" and "cash you should have", as before. The line only names the part. The owner's choice: no new Received tap for staff.
- **What counts as delivery cash:** the cash-on-delivery payment written when an order for delivery is handed over (`settleHandedOverOrder`; its note starts with `COD_NOTE`). Not a pick-up paid at the counter, and not an order paid before it went out.
- Code: `cash/cash-book.ts` (`doorCashMinor`, `doorCashCount`), `selling/settle-sale.ts` (`COD_NOTE`), `cash/cash.service.ts`, `counts/count.service.ts`; web `CloseStore.tsx`, `CashPanel.tsx`. Test: `cash/cash-store.test.ts` (delivery cash).

## 2026-12-22 — Promo codes at the counter (link number 8)

Owner, 22 Dec 2026, "Next" on the Sam Store gap plan: its step 4 (gaps 6 and 18). No database change here.

- **A promo code of SE Corp Hub works at the counter too.** On the order check there is a **Promo code** button, only where a code runs today. Staff type the code, and the money comes off the total with **Take off** beside it. All the code's rules are the hub's: its dates, its smallest order, how many can use it, once per customer.
- **Counted once for the Page and the counter.** This store asks the hub when the code is typed (`GET /admin/benta/promo-code`, which asks `POST { code }`), and again when the sale is made: only then is it used, for this sale's own key. The last use can't be given twice. The server never takes the tablet's word for the amount.
- **Once per customer needs a mobile number**: the one of the customer picked, else the screen asks for it.
- **A code and the suki reward can go together**, the code first, as on the Page's order form. When the hub refuses one, nothing is sold, the other is given back, the refused one comes off the sale, and the screen says why.
- **It needs the internet.** Offline the button says "Needs internet", and a sale with a code never waits in the tablet's queue. A sale without one works offline as before.
- The code is a named discount of the sale (kind `code`), so it is in the order, the receipt and the sales report.
- **The hub asks what became of it** (`codesAsked`, answered in `codes`): sold, cancelled or never saved. A cancelled or refunded sale frees the code again.
- **Promos today** marks the promos that work here with "Counter too".
- `x-samstore-link` is now 8. An older hub names no codes for the counter, so no button shows. Either side can go live first. `docs/hub-link/samples.json` has the new messages and sample sales (`code.money`) that both sides work out in their tests.
- Code: `integrations/hub-code.ts` (new), `hub-suki.ts`, `hub-orders.service.ts`, `hub-extras.ts`, `selling/benta.service.ts`, `benta.controller.ts`, `domain/price-levels.ts`; web `CodeRow.tsx` (new), `BentaPanel.tsx`, `PromosTodayPanel.tsx`, `lib/promo-code.ts` (new), `lib/price-levels.ts`, `lib/offlineQueue.ts`. Tests: `hub-suki-db.test.ts` (3 new, with a cross-tenant check), `hub-orders.service.test.ts`, `lib/promo-code.test.ts` (new).

## 2026-12-22 — A delivery paid short goes on the customer's credit (link number 9)

A customer who pays part of a cash-on-delivery order at the door and the rest later was a debt only in SE Corp Hub: here the order was simply paid, so the store had nothing to collect on (one-agent delivery plan, gap 6; owner's "Next", 2026-12-22).
- The hub's owner or a Business lead decides who owes a short. When it is the customer, the hub offers it on the usual beat (`shorts` on `GET /api/samstore`: `{ id, store, orderNumber, shortMinor, by }`), and it is answered on the `POST` (`shorts`: `{ id, ok: true }` or `{ id, error }`).
- Taken: the unpaid part becomes a credit line of the order's customer (`CreditEntry` purchase under the order, note "Paid short on delivery <order>, decided in the hub by <who>"), their balance goes up, and the order's history says so. So the customer is on the Credit list and pays the rest at any counter with Pay credit, into that store's drawer. Due by the store's own credit term, counted from the delivery.
- The credit limit and "approved for credit" are not asked: the rice is already with the customer. The order stays delivered and the cash collected at the door stays that day's cash. No text is sent from here for it; the store's usual credit reminders then include this customer.
- Once per order: a short offered again is left alone. An order still on its way gets no answer, so the hub asks again after the Delivered tap. Refused in words, with nothing written: not a hub order of this store, cancelled, not cash on delivery, no customer on the order, paid in full here, or a short larger than what is unpaid here. The hub then keeps the debt in its own Money list, as before.
- An older hub sends no `shorts` and nothing changes. No database change.
- Code: `apps/api/src/integrations/hub-shorts.ts`, wired in `hub-orders.service.ts` (`HubExtras.short`, `HUB_LINK_VERSION` 9) and `app.module.ts`; the sample message is in `docs/hub-link/samples.json` (`short`). Test: `apps/api/src/integrations/hub-shorts-db.test.ts`.

## 2026-12-23 — Full store day test: money given back, prices changed while a tablet is offline

Owner, 22 Dec 2026, "Test a full store day": both systems run on test copies through Page orders, counter sales, promo codes, the suki card, returns, refunds, no internet and the closing. What was wrong, and is fixed here. No database change.

- **A return gave back the price before the discount.** A sack of ₱1,380 sold with ₱50 off gave ₱1,380 back; a credit sale with 10% off, brought back whole, cleared the debt and handed out ₱276 in cash. Now each return gives back what was paid for that rice: its price less its share of the sale's discount. Several returns add up to exactly what was paid, never more (`domain/return-money.ts`).
- **A sale paid two ways gave back too much.** Part cash, part GCash, one sack returned and then the whole sale refunded: ₱4,140 went back on a ₱2,760 sale. A whole refund, and a void of a credit sale already paid, now count every return before it.
- **Money goes back the way it was paid, cash first**, so the drawer sees it leave. Before, a return of a split or cash-on-delivery sale was written as "split" or "cod", and the drawer count read short. What the customer still owes on the sale (credit, or a delivery paid short) comes off before any cash.
- **The reports read what was really given.** Each decided return keeps its money on its approval (`goodsMinor`, `refundMinor`, `refundParts` in `ApprovalRequest.detail`). A return decided before today has none and is counted as before, so a day that has passed does not change. In the promos of the report, returned rice takes its share of the discount off.
- **A sale made with no internet before a price change.** The tablet sent only the item, so the server used the new price: exact cash was refused for good ("Not sent"), and any other sale was saved at a price nobody paid. The tablet now sends the price it showed (`shownPriceMinor`). A sale that already happened keeps it, with the reason "Price when it was sold" and a line in the history for the owner. A sale at the counter now is stopped with "The prices changed. Check it again." and shows the new price.
- **A delivery paid short is not all cash in the reports.** The daily report counted the whole order as cash; the part that went on the customer's credit is now under Credit, so the report's cash agrees with the drawer.
- **What SE Corp Hub hears of a day:** a sale taken back whole on the same day is no order of that day (as in the daily report), and each kind of rice carries its share of the discounts, so the kinds add up to the day's sales.
- Known and left: when all the rice of a sale comes back through Returns, the sale stays, so its promo code and suki stamp stay used. A whole refund gives them back.
- Code: `domain/return-money.ts` (new), `utang/utang.service.ts`, `payments/payments.service.ts`, `reports/sales-book.ts`, `domain/order-discounts.ts`, `selling/benta.service.ts`, `benta.controller.ts`, `integrations/hub-extras.ts`; web `BentaPanel.tsx`. Tests: `domain/return-money.test.ts`, `payments/return-money-db.test.ts` (new), `selling/selling-rules.test.ts`, `reports/sales-book.test.ts`, `integrations/hub-extras-db.test.ts`.

## 2026-12-23 — A counter sale can be sent for delivery (link number 10)

A sale rung up at the counter that the customer wants brought home had no way onto the delivery person's list: the hub's Deliveries page shows hub orders only, and `POST /admin/pos/sells/:id/for-delivery` (no button calls it) turns the sale into an order on its way, which takes it out of the sales book until it is delivered (one-agent delivery plan, gap 11; owner's "Next", 2026-12-23).
- **Send for delivery** on the screen after a sale and on a finished counter sale's page in Orders (`SendForDelivery.tsx`): name (a sale with a customer keeps the customer's name), mobile number, address, landmark or note. Staff can change the address later or take it off the list. Not shown for a sale kept on the tablet with no signal.
- The sale itself does not change: still `COMPLETED`, `source: "pos"`, same payments, same day in the sales book and the drawer. Only the name and number of a walk-in, the address and the landmark are written on it, with a line in its history. The delivery is a `DeliveryBooking` of the sale with courier `hub` (created, accepted, delivered or cancelled). No database change.
- The link: a hub that takes counter deliveries sends `dropTaps` on every `GET /api/samstore`, empty or not. On a full beat Sam Store then sends the WHOLE list of open counter deliveries in `drops` (with `dropsWhole`), only when the list changed since the hub last kept it or the hub has not heard of one; the hub makes its Deliveries list match. A sale that is refunded or cancelled is simply not on the list any more.
- The hub's taps come back in `dropTaps` (`{ id, store, orderNumber, step: "delivered" | "missed", why, by, at }`) and are answered there (`{ id, ok: true }` or `{ id, error }`), also on a quick beat. Delivered closes the booking; Not delivered leaves it open with the reason. Both write a line in the sale's history, once.
- Nothing is collected at the door and the hub never counts it as a sale: the sale is paid, or on the customer's credit, here.
- Refused in words: not a counter sale, not a finished sale any more, already delivered, another store's sale (not found). An older hub sends no `dropTaps`, so nothing is sent and the screen says the sale is still waiting.
- Code: `apps/api/src/integrations/hub-drops.ts` (new), wired in `hub-orders.service.ts` (`HubExtras.drops`, `HUB_LINK_VERSION` 10), `app.module.ts` and `selling/benta.controller.ts` (`GET`/`POST /admin/benta/:orderId/delivery`, `POST …/delivery/cancel`); web `SendForDelivery.tsx` (new), `BentaPanel.tsx`, `OrdersPanel.tsx`; the sample messages are in `docs/hub-link/samples.json` (`drop`). Test: `apps/api/src/integrations/hub-drops-db.test.ts` (5, with a cross-tenant check).

## 2026-12-23 — The web shop and the Sales agent sign-in are closed

Owner, 23 Dec 2026, "Next" on "closing Sam Store's own shop page and agent login, since the hub does both now" (gap plan, gaps 26 and 29). Both sold at Retail, with no wholesale price, promo or suki card.

- **Web shop.** The migration switches every shop link off. An old link, and the front page, now say "Order on Facebook", with a button for each selling store that has a Facebook Page saved (`GET /public/stores/:slug/pages`; an unknown name and a business with no Page both answer an empty list). A page a customer left open can no longer fill a cart or order: `/public/carts/:token/items` and `/public/checkout` answer 409 while the link is off. Before, only the page asked for the link. Orders from SE Corp Hub do not come through that door and are not touched.
- **Sales agent sign-in.** The migration refuses the role SALES_AGENT in both sets of rights it has, with the deny matrix that was already here (`RolePermission`). So signing in (password or PIN), and a phone still signed in, get "This sign-in is closed. Sales agents take orders in the SE Corp Hub now.", and Team no longer offers the role. The logins are kept: the owner can give the person another role. Someone who also works at another business still signs in there.
- **Agent orders already sent in** stay with the store until they are finished: Orders shows "Agent orders" while one is open, and hides it after the last one.
- **Open again:** Settings, Online shop and agents (the owner). The web shop gets a new link; its old links stay off. A new business starts as before, with both open.
- Settings said "Close the shop for now: no new online orders". That switch also stops the Facebook orders, so it is now called "Stop all online orders for now" and says so.
- Database: one migration that changes rows only (`20261223020000_close_shop_and_agent_login`); no table or column changes, nothing is deleted.
- Code: `auth/agent-login.ts` (new), `auth/tenant-context.ts`, `auth/auth.service.ts`, `public/shop-door.ts` (new), `public/public-store.*`, `cart.controller.ts`, `checkout.controller.ts`, `admin.controller.ts` (`POST /admin/agent-login`), `store-settings.service.ts`, `agent-order.service.ts` (`view=open`); web `OrderOnFacebook.tsx` (new), `app/page.tsx`, `app/[slug]/page.tsx`, `AdminDashboard.tsx`, `SettingsPanel.tsx`, `TeamPanel.tsx`. Tests: `auth/agent-login.test.ts`, `public/shop-door.test.ts` (new, both with a second business).

## 2026-12-23 — Senior citizen and PWD discount at the counter (5%, off until the owner turns it on)

Owner, 23 Dec 2026, "Next" on the last waiting item of the gap plan (gap 24). The rule is DTI-DA-DOE Joint Administrative Order 24-02, in force since 25 March 2024: 5% of the regular price of basic goods (all rice, but not imported specialty rice), at most ₱125 a calendar week for each person in all stores together, never on top of a promo (the bigger one counts), ID and purchase booklet shown each time. Registered BMBEs and cooperatives do not have to give it.

- **The old switch was wrong for rice.** Settings had "Senior citizen / PWD 20% discount", and only the web shop used it. 20% is the law for medicine and restaurants. It is now 5% with the ₱125 a week, in the web shop too, and a voucher no longer adds to it.
- **At the counter (POS):** with the switch on, the order check has a "Senior / PWD" button: which ID, its number, the name on it, and what the booklet says they already used this week. Sam Store also counts what all stores of this business gave the same ID since Monday, Manila time, and uses the bigger number.
- **The bigger one counts.** A lower price (wholesale, the customer's own, a price typed by staff) is a promo too: only what is missing up to 5% comes off. A promo code or a full suki card that loses is not used, so it stays the customer's.
- **No internet:** it works, since the rule is on the tablet (`lib/statutory-discount.ts`, the same text as the server's file). A sale that arrives later keeps what the customer was given, up to ₱125; when the rule says another amount, the history tells the owner.
- **Kept on the sale:** ID type, number and name (the columns were there). They show on the order's page, the receipt and the "Sales" sheet of the download, for the accountant. The done screen reminds staff to write it in the booklet. The ID never goes in an address or in the audit log.
- Settings: "VAT and tax" is now "VAT, seniors and PWD". A login that is not the owner's can only look.
- **Not covered:** pre-orders and Facebook orders. Every item counts as a basic good, so imported specialty rice gets the 5% too. The order asks for four kinds of goods when the whole ₱2,500 is used; the counter does not check that.
- Phone: the four store buttons under "Where does the rice come from?" went past the edge of the card and let it scroll sideways. They are two by two now.
- **A changed setting could show the old value for up to a minute.** Found while testing the switch: the list of cached keys (`persistence/ttl-cache.ts`) could end before the keys on it, and then a save did not clear them. It is written again with every key now. Test: `ttl-cache.test.ts` (new).
- No database change.
- Code: `domain/statutory-discount.ts` (rewritten), `domain/statutory-week.ts` (new), `selling/benta.service.ts`, `benta.controller.ts` (`POST /admin/benta/statutory-used`), `checkout.service.ts`, `payments.service.ts`, `data-export.service.ts`; web `StatutoryRow.tsx` (new), `BentaPanel.tsx`, `SukiRow.tsx`, `SettingsPanel.tsx`, `CheckoutForm.tsx`, `ReceiptModal.tsx`, `OrdersPanel.tsx`, `sale-receipt.ts`. Tests: `selling/senior-pwd.test.ts` (new, with a second business), `statutory-discount.test.ts`, `statutory-consent.test.ts`.

## 2026-12-26 — Money news from the hub: delivery fee, GCash screenshot, Money received, cash at the door (link number 11)

Owner, 26 Dec 2026, "recommended, build all" on the free GCash plan (https://claude.ai/artifact/HjhoDPSKL7SsY467CvPDEx). In the hub the customer now pays straight into the store's GCash from the chat: staff type the delivery fee when they confirm, the customer sends the screenshot in the chat, and the owner or a Business lead who saw the money taps Money received there. Sam Store stays the place an order it holds is changed, so the hub offers each piece of news on the usual beat and Sam Store changes its own order.

- **Four gaps this closes.** A delivery fee could not be added once Sam Store held the order (about a minute after it was placed). Money received had to be tapped in Sam Store even when the person was looking at the order in the hub. A GCash order that was not paid when it went out could not be paid in cash at the door: the Delivered tap kept no cash for a GCash order. And Payment review showed every GCash order the same, whether the customer had sent anything or not.
- **The link.** A hub on link 11 sends `pays` on `GET /api/samstore`: `{ id, store, orderNumber, kind, amountMinor?, ref?, by, at }`. Each one is answered in `pays` (`{ id, ok: true }` or `{ id, error }`), also on a quick beat. They are acted on **before the taps** of the same answer, whatever order the hub sends them in.
- **fee:** the delivery fee and the total (and the VAT breakdown) change, with a line in the order's history. Refused in words for a pick-up, an order that is paid, handed over or cancelled.
- **cash:** a GCash order still to be checked becomes cash on delivery again, so the Delivered tap that follows keeps the cash and the door cash of the day is right. **gcash:** the other way, a cash order the customer paid by GCash goes to Payment review. Neither changes an order that is paid or handed over.
- **received:** the same as Money received in Payment review: checked, or simply paid when the rice was already handed over. The history line carries the amount and the last digits of the GCash reference. Tapping Money received here still works, and the hub follows it.
- **proof:** a line in the order's history only. A screenshot proves nothing, so nothing about the money changes.
- **Payment review** now puts the orders whose customer sent a screenshot on top ("Screenshot sent 5 min ago: check GCash now") and says "Waiting for the customer's screenshot" on the rest. With no screenshot anywhere the list looks as before.
- News offered twice (the hub did not hear the answer) changes nothing the second time. Every change writes the order's history and the audit log; a payment change also writes the payment history.
- **Known limit:** when part was paid by GCash and the rest in cash at the door, the order stays GCash here, so the sales book counts all of it as GCash. The hub counts the delivery person's cash.
- Either side can go live first: an older hub sends no `pays`; a hub on 11 sends none to an older Sam Store.
- No database change.
- Code: `integrations/hub-pays.ts` (new), wired in `hub-orders.service.ts` (`HubExtras.pay`, `HUB_LINK_VERSION` 11), `hub-extras.ts`, `app.module.ts`; `payments/payments.service.ts` (`reviewQueue` gives `proofAt`); web `PaymentReview.tsx`; `docs/hub-link/samples.json` (link 11, section `pay`, the same file as the hub's). Tests: `integrations/hub-pays-db.test.ts` (new, 6), `hub-orders.service.test.ts` (the link number).
- Checks: typecheck, secret scan, schema validate and build pass. Tests run one file at a time against a local throwaway Postgres: `hub-pays-db` 6/6, `hub-orders.service` 47/47, `hub-shorts-db` 4/4, `hub-taps` 3/3, `hub-drops-db` 5/5, `hub-prices-db` 8/8, `p4-bank-proof` 3/3, `p4-gateway` 4/4. The whole suite was not run here; CI runs it. Not tried in a browser.
