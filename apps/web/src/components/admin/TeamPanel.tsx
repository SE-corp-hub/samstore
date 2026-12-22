"use client";

// Team & roles. Rice Ops M2: staff can be added by mobile number (no email needed),
// each person gets a home location (where they may release, receive, count and sign)
// and a 4-digit PIN for quick login on their own phone.

import { useCallback, useEffect, useState } from "react";
import { API_URL } from "../../config";
import { adminHeaders, getAdminRole, getHomeLocation, isStoreHead, roleCan } from "../../lib/admin";
import { askConfirm } from "../../lib/ask";
import { cachedGet } from "../../lib/offlineCache";

interface Member {
  userId: string;
  email: string | null;
  phone?: string | null;
  name: string | null;
  role: string;
  joinedAt?: string;
  homeLocationId?: string | null;
  isLocationHead?: boolean;
  /** Step 8: a ready-made login still waiting to be handed over to a person. */
  readyLabel?: string | null;
  hasPin?: boolean;
  pinLocked?: boolean;
  addedBy?: string | null;
  lastReset?: { kind: "PIN" | "password"; by: string | null; at: string } | null;
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });

interface Location { id: string; name: string; code: string | null; isActive: boolean }

const ROLES = ["MANAGER", "STAFF", "SALES_AGENT", "DELIVERY", "INVENTORY"];
/** The words a role shows in Team (the old roles keep their names; 2026-12-13 the stock-only login reads plainly). */
const roleText = (r: string) => (r === "INVENTORY" ? "Inventory manager" : r);
const errText = (d: { errors?: string[]; message?: string } | null, fallback: string) => d?.errors?.join(", ") ?? d?.message ?? fallback;

export default function TeamPanel() {
  const [members, setMembers] = useState<Member[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [form, setForm] = useState({ phone: "", email: "", name: "", role: "STAFF", homeLocationId: "" });
  const [inviting, setInviting] = useState(false);
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const [pinFor, setPinFor] = useState<string | null>(null);
  const [pinValue, setPinValue] = useState("");
  // 2026-12-23: the Sales agent sign-in is closed (agents use SE Corp Hub), so the role is not offered.
  const [agentsOn, setAgentsOn] = useState(false);
  useEffect(() => { void cachedGet<{ agentLoginOn?: boolean }>("/admin/settings").then((s) => setAgentsOn(s?.agentLoginOn === true)); }, []);
  const rolesFor = (now?: string) => ROLES.filter((r) => r !== "SALES_AGENT" || agentsOn || now === r);
  const role = getAdminRole();
  const owner = roleCan(role, "manageTeam");
  // 2026-11-20: a store's manager and head look after its counter logins: add them, fix name, PIN and
  // password, unlock. Only the owner gives roles, chooses heads and removes.
  // 2026-11-22: a manager runs their own store only, like the head (the server keeps it so).
  const home = getHomeLocation();
  const head = (role === "MANAGER" || (role === "STAFF" && isStoreHead())) && !!home;
  const canManage = owner || head;
  const mayEdit = (m: Member) => owner || (m.role === "STAFF" && !m.isLocationHead && !!m.homeLocationId && m.homeLocationId === home);
  /** A manager, counter or inventory login must have a store (2026-11-22; inventory 2026-12-13). */
  const needsStore = (r: string) => r === "MANAGER" || r === "STAFF" || r === "INVENTORY";
  // Step 8: logins made ahead and handed over later.
  const [ready, setReady] = useState({ label: "", homeLocationId: "", head: false });
  const [readyError, setReadyError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Shown once, until the owner says it is written down. */
  const [slip, setSlip] = useState<{ title: string; signIn: string; password: string; chosen?: boolean } | null>(null);
  const [details, setDetails] = useState<{ userId: string; mode: "handover" | "edit"; label: string; name: string; phone: string; email: string; password: string } | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [teamRes, peopleRes, locRes] = await Promise.all([
        fetch(`${API_URL}/admin/team`, { headers: adminHeaders() }),
        fetch(`${API_URL}/admin/people`, { headers: adminHeaders() }),
        fetch(`${API_URL}/admin/warehouses`, { headers: adminHeaders() }),
      ]);
      if (!teamRes.ok) throw new Error("Failed to load team");
      const team = (await teamRes.json()).members as Member[];
      const people = peopleRes.ok ? ((await peopleRes.json()).members as Member[]) : [];
      const byId = new Map(people.map((p) => [p.userId, p]));
      const all = team.map((m) => ({ ...m, ...(byId.get(m.userId) ?? {}) }));
      // The head of a store sees the people of that store.
      setMembers(head ? all.filter((m) => m.homeLocationId === home) : all);
      if (locRes.ok) setLocations(((await locRes.json()).warehouses as Location[]).filter((l) => l.isActive && (!head || l.id === home)));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    } finally {
      setLoading(false);
    }
  }, [head, home]);

  useEffect(() => { load(); }, [load]);
  // A store head adds people to their own store only.
  useEffect(() => { if (head && home) { setForm((f) => ({ ...f, homeLocationId: home })); setReady((x) => ({ ...x, homeLocationId: home })); } }, [head, home]);

  const locLabel = (id: string | null | undefined) => {
    if (!id) return "All locations";
    const l = locations.find((x) => x.id === id);
    return l ? `${l.code ? `${l.code} · ` : ""}${l.name}` : "—";
  };

  const send = async (path: string, method: "POST" | "PATCH", body: unknown) => {
    try {
      const res = await fetch(`${API_URL}${path}`, { method, headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => null);
      return res.ok ? { ok: true as const, data: d } : { ok: false as const, message: errText(d, "Not saved. Try again.") };
    } catch {
      return { ok: false as const, message: "No connection. Not saved. Try again." };
    }
  };

  const makeReady = async (e: React.FormEvent) => {
    e.preventDefault();
    setReadyError(null); setNotice(null); setError(null);
    if (ready.label.trim().length < 2) { setReadyError("Give the login a short name, like Lipa counter."); return; }
    if (!ready.homeLocationId) { setReadyError("Choose the store this login is for."); return; }
    setBusy(true);
    const r = await send("/admin/people/ready", "POST", { label: ready.label, homeLocationId: ready.homeLocationId, isLocationHead: ready.head });
    setBusy(false);
    if (!r.ok) { setReadyError(r.message); return; }
    setSlip({ title: `Ready login "${r.data.label}" is made`, signIn: r.data.signInName, password: r.data.tempPassword });
    setReady({ label: "", homeLocationId: head && home ? home : "", head: false });
    await load();
  };

  const saveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!details) return;
    setDetailsError(null); setNotice(null); setError(null);
    if (details.name.trim().length < 2) { setDetailsError("Type the person's name."); return; }
    const email = details.email.trim().toLowerCase();
    if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) { setDetailsError("Type the sign-in email like lipa@bahaytindahan, with no spaces."); return; }
    const password = details.password;
    if (password && password.length < 8) { setDetailsError("The password needs at least 8 characters."); return; }
    if (password && password.trim() !== password) { setDetailsError("The password cannot start or end with a space."); return; }
    setBusy(true);
    const body = { name: details.name, ...(details.phone.trim() ? { phone: details.phone.trim() } : {}), ...(email ? { email } : {}) };
    if (details.mode === "handover") {
      const r = await send(`/admin/people/${details.userId}/hand-over`, "POST", { ...body, ...(password ? { password } : {}) });
      setBusy(false);
      if (!r.ok) { setDetailsError(r.message); return; }
      setSlip({ title: `"${details.label}" now belongs to ${r.data.name}`, signIn: r.data.signInWith, password: r.data.tempPassword, chosen: r.data.mustChangePassword === false });
    } else {
      const r = await send(`/admin/people/${details.userId}/details`, "PATCH", body);
      if (!r.ok) { setBusy(false); setDetailsError(r.message); return; }
      if (password) {
        const p = await send(`/admin/people/${details.userId}/password`, "POST", { password });
        if (!p.ok) { setBusy(false); setDetailsError(`The name and email were saved, but not the password: ${p.message}`); await load(); return; }
      }
      setBusy(false);
      const signIn = r.data.email ?? r.data.phone ?? "";
      setNotice(password ? `Saved. ${r.data.name} signs in with ${signIn} and the password you typed.` : `Saved. ${r.data.name} signs in with ${signIn}.`);
    }
    setDetails(null);
    await load();
  };

  const waitingReady = members.filter((m) => m.readyLabel);

  const invite = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviting(true);
    setError(null);
    setNotice(null);
    setTempPassword(null);
    try {
      const res = await fetch(`${API_URL}/admin/team/invite`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...adminHeaders() },
        body: JSON.stringify({
          phone: form.phone.trim() || undefined,
          email: form.email.trim() || undefined,
          name: form.name.trim() || undefined,
          role: form.role,
          homeLocationId: form.homeLocationId || null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setError(errText(data, "Invite failed"));
        return;
      }
      if (data?.tempPassword) setTempPassword(data.tempPassword);
      setForm({ phone: "", email: "", name: "", role: "STAFF", homeLocationId: head && home ? home : "" });
      setNotice("Added. Set a PIN so they can log in on their own phone.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invite failed");
    } finally {
      setInviting(false);
    }
  };

  const patchPerson = async (userId: string, body: Record<string, unknown>, done: string) => {
    setError(null);
    setNotice(null);
    const res = await fetch(`${API_URL}/admin/people/${userId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...adminHeaders() },
      body: JSON.stringify(body),
    });
    const d = await res.json().catch(() => null);
    if (!res.ok) {
      setError(errText(d, "Not saved"));
      return false;
    }
    setNotice(done);
    await load();
    return true;
  };

  const savePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinFor) return;
    if (await patchPerson(pinFor, { pin: pinValue }, "PIN set. They were signed out on every phone; log in again with the new PIN.")) {
      setPinFor(null);
      setPinValue("");
    }
  };

  const changeRole = async (userId: string, role: string) => {
    await fetch(`${API_URL}/admin/team/${userId}/role`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", ...adminHeaders() },
      body: JSON.stringify({ role }),
    });
    await load();
  };

  const deactivate = async (userId: string) => {
    if (!(await askConfirm("Remove this person from the store? They will be logged out on every phone.", { ok: "Remove", danger: true }))) return;
    await fetch(`${API_URL}/admin/team/${userId}`, { method: "DELETE", headers: adminHeaders() });
    await load();
  };

  return (
    <div>
      <h1 className="h4 mb-3">Team &amp; Roles</h1>
      {error && <div className="alert alert-danger py-2 small" role="alert">{error}</div>}
      {notice && <div className="alert alert-success py-2 small" role="status">{notice}</div>}
      {tempPassword && (
        <div className="alert alert-warning py-2 small">
          <strong>New member created.</strong> Temporary password (share securely, change on first login):{" "}
          <code>{tempPassword}</code>
        </div>
      )}

      {canManage && (
        <form onSubmit={invite} className="card mb-4">
          <div className="card-body">
            <h2 className="h6 card-title">Add a person</h2>
            <div className="row g-2">
              <div className="col-md-3">
                <label className="form-label small mb-1" htmlFor="tm-phone">Mobile number</label>
                <input id="tm-phone" className="form-control" inputMode="tel" placeholder="0917 123 4567" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </div>
              <div className="col-md-3">
                <label className="form-label small mb-1" htmlFor="tm-email">Email (optional)</label>
                <input id="tm-email" className="form-control" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
              </div>
              <div className="col-md-2">
                <label className="form-label small mb-1" htmlFor="tm-name">Name</label>
                <input id="tm-name" className="form-control" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              {owner ? (
                <div className="col-md-2">
                  <label className="form-label small mb-1" htmlFor="tm-role">Role</label>
                  <select id="tm-role" className="form-select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                    {rolesFor().map((r) => <option key={r} value={r}>{roleText(r)}</option>)}
                  </select>
                </div>
              ) : null}
              <div className="col-md-2">
                <label className="form-label small mb-1" htmlFor="tm-home">{owner ? "Location" : "Store"}</label>
                {head ? <div id="tm-home" className="form-control bg-light">{locLabel(home)}</div> : (
                  <select id="tm-home" className="form-select" value={form.homeLocationId} onChange={(e) => setForm({ ...form, homeLocationId: e.target.value })}>
                    <option value="">{owner && !needsStore(form.role) ? "All" : "Choose…"}</option>
                    {locations.map((l) => <option key={l.id} value={l.id}>{locLabel(l.id)}</option>)}
                  </select>
                )}
              </div>
            </div>
            <button className="btn btn-success mt-3" type="submit" disabled={inviting || (!form.phone.trim() && !form.email.trim()) || (needsStore(form.role) && !form.homeLocationId && !head)}>
              {inviting ? "Adding…" : "Add"}
            </button>
            {!owner && <p className="text-muted small mt-2 mb-0">You add counter (STAFF) logins{head ? " for your store" : ""}. Only the owner gives other roles or makes someone the head of a store.</p>}
            {owner && <p className="text-muted small mt-2 mb-0">
              <strong>MANAGER</strong> runs the store · <strong>STAFF</strong> sells, releases and receives at their location · {agentsOn && <><strong>SALES_AGENT</strong> takes orders · </>}<strong>DELIVERY</strong> courier app only · <strong>Inventory manager</strong> looks after stock at one store: no selling, no money.
              Only the owner works at every store. A manager, staff or inventory login works at the one store you choose.
            </p>}
          </div>
        </form>
      )}

      {slip && (
        <div className="card border-warning border-2 mb-4" role="alert">
          <div className="card-body">
            <h2 className="h5">{slip.title}</h2>
            <p className="mb-2">{slip.chosen ? "Write these down now." : "Write these down now. The password is shown only this once."}</p>
            <dl className="row mb-2 fs-5">
              <dt className="col-sm-4 fw-normal">Sign in with</dt>
              <dd className="col-sm-8 fw-bold text-break" id="tm-slip-signin">{slip.signIn}</dd>
              <dt className="col-sm-4 fw-normal">{slip.chosen ? "Password" : "Temporary password"}</dt>
              <dd className="col-sm-8 fw-bold text-break" id="tm-slip-password" style={{ fontFamily: "ui-monospace, monospace", letterSpacing: "0.05em" }}>{slip.password}</dd>
            </dl>
            <p className="text-muted mb-3">{slip.chosen ? "This password works now. You can set a PIN for the tablet too." : "At the first sign-in the app asks for a new password. After that you can set a PIN for the tablet."}</p>
            <button type="button" className="btn btn-success btn-lg" onClick={() => setSlip(null)}><i className="bi bi-check-lg me-1" aria-hidden="true"></i>I wrote it down</button>
          </div>
        </div>
      )}

      {canManage && (
        <section className="card mb-4" aria-labelledby="tm-ready-title">
          <div className="card-body">
            <h2 className="h6 card-title" id="tm-ready-title">Ready logins</h2>
            <p className="text-muted small">Make a login for a store now and hand it over when you know who will use it. Its sales belong to that store from the first day.</p>
            <form onSubmit={makeReady} className="row g-2 align-items-end" noValidate>
              <div className="col-md-4">
                <label className="form-label small mb-1" htmlFor="tm-ready-label">Name of the login</label>
                <input id="tm-ready-label" className="form-control" placeholder="Lipa counter" maxLength={40} autoComplete="off" value={ready.label} onChange={(e) => setReady({ ...ready, label: e.target.value })} />
              </div>
              <div className="col-md-3">
                <label className="form-label small mb-1" htmlFor="tm-ready-store">Store</label>
                {head ? <div id="tm-ready-store" className="form-control bg-light">{locLabel(home)}</div> : (
                  <select id="tm-ready-store" className="form-select" value={ready.homeLocationId} onChange={(e) => setReady({ ...ready, homeLocationId: e.target.value })}>
                    <option value="">Choose…</option>
                    {locations.map((l) => <option key={l.id} value={l.id}>{locLabel(l.id)}</option>)}
                  </select>
                )}
              </div>
              {owner && <div className="col-md-auto">
                <label className="exp-check" htmlFor="tm-ready-head">
                  <input id="tm-ready-head" type="checkbox" className="form-check-input" checked={ready.head} onChange={(e) => setReady({ ...ready, head: e.target.checked })} />
                  <span>Head of this store</span>
                </label>
              </div>}
              <div className="col-md-auto">
                <button className="btn btn-success" type="submit" disabled={busy} style={{ minHeight: 48 }}>{busy ? "Making…" : "Make the login"}</button>
              </div>
              {readyError && <div className="col-12 text-danger fw-semibold" role="alert">{readyError}</div>}
            </form>
            {waitingReady.length > 0 && (
              <ul className="list-group mt-3">
                {waitingReady.map((m) => (
                  <li key={m.userId} className="list-group-item d-flex flex-wrap justify-content-between align-items-center gap-2">
                    <div style={{ minWidth: 0 }}>
                      <div className="fw-semibold">{m.readyLabel}{m.isLocationHead ? " · Head" : ""} <span className="badge text-bg-warning ms-1">Waiting to be handed over</span></div>
                      <div className="small text-muted text-break">{locLabel(m.homeLocationId)} · signs in with {m.email ?? m.phone}</div>
                    </div>
                    {mayEdit(m) && <div className="d-flex flex-wrap gap-2">
                      <button type="button" className="btn btn-outline-secondary" style={{ minHeight: 48 }} onClick={() => { setDetails({ userId: m.userId, mode: "edit", label: m.readyLabel ?? "", name: m.name ?? m.readyLabel ?? "", phone: m.phone ?? "", email: m.email ?? "", password: "" }); setDetailsError(null); }}>
                        <i className="bi bi-key me-1" aria-hidden="true"></i>Email and password
                      </button>
                      <button type="button" className="btn btn-outline-success" style={{ minHeight: 48 }} onClick={() => { setDetails({ userId: m.userId, mode: "handover", label: m.readyLabel ?? "", name: "", phone: "", email: m.email ?? "", password: "" }); setDetailsError(null); }}>
                        <i className="bi bi-person-check me-1" aria-hidden="true"></i>Hand over
                      </button>
                    </div>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}

      {details && (
        <form onSubmit={saveDetails} className="card mb-4 border-success" noValidate>
          <div className="card-body">
            <h2 className="h6">{details.mode === "handover" ? `Hand over "${details.label}"` : `Login of ${details.label}`}</h2>
            {details.mode === "handover" && <p className="small text-muted mb-2">The login gets the person&apos;s name and a new password. Whoever used it before is signed out, and the old PIN stops working.</p>}
            <div className="row g-2" style={{ maxWidth: 640 }}>
              <div className="col-sm-6">
                <label className="form-label small mb-1" htmlFor="tm-det-name">Name of the person</label>
                <input id="tm-det-name" className="form-control form-control-lg" autoComplete="off" autoFocus maxLength={60} value={details.name} onChange={(e) => { setDetails({ ...details, name: e.target.value }); setDetailsError(null); }} />
              </div>
              <div className="col-sm-6">
                <label className="form-label small mb-1" htmlFor="tm-det-phone">Mobile number (optional)</label>
                <input id="tm-det-phone" className="form-control form-control-lg" inputMode="tel" autoComplete="off" placeholder="0917 123 4567" value={details.phone} onChange={(e) => { setDetails({ ...details, phone: e.target.value }); setDetailsError(null); }} aria-describedby="tm-det-help" />
              </div>
            </div>
            <div className="form-text" id="tm-det-help">With a mobile number the person can sign in with that number and a PIN.</div>
            <div className="row g-2 mt-1" style={{ maxWidth: 640 }}>
              <div className="col-sm-6">
                <label className="form-label small mb-1" htmlFor="tm-det-email">Sign-in email</label>
                <input id="tm-det-email" className="form-control form-control-lg" type="text" inputMode="email" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={100} placeholder="lipa@bahaytindahan" value={details.email} onChange={(e) => { setDetails({ ...details, email: e.target.value }); setDetailsError(null); }} aria-describedby="tm-det-email-help" />
                <div className="form-text" id="tm-det-email-help">Any name@place with no spaces. It does not have to be a real mailbox.</div>
              </div>
              <div className="col-sm-6">
                <label className="form-label small mb-1" htmlFor="tm-det-password">{details.mode === "handover" ? "Password (empty = the app makes one)" : "New password (empty = keep it)"}</label>
                <input id="tm-det-password" className="form-control form-control-lg" type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={72} value={details.password} onChange={(e) => { setDetails({ ...details, password: e.target.value }); setDetailsError(null); }} aria-describedby="tm-det-password-help" style={{ fontFamily: "ui-monospace, monospace" }} />
                <div className="form-text" id="tm-det-password-help">At least 8 characters. It works at once; whoever was signed in with the old one is signed out.</div>
              </div>
            </div>
            {detailsError && <div className="text-danger fw-semibold mt-1" role="alert">{detailsError}</div>}
            <div className="d-flex gap-2 mt-3">
              <button className="btn btn-success btn-lg" type="submit" disabled={busy}>{busy ? "Saving…" : details.mode === "handover" ? "Hand over" : "Save"}</button>
              <button className="btn btn-outline-secondary btn-lg" type="button" disabled={busy} onClick={() => setDetails(null)}>Back</button>
            </div>
          </div>
        </form>
      )}

      {pinFor && (
        <form onSubmit={savePin} className="card mb-4 border-success">
          <div className="card-body">
            <h2 className="h6">PIN for {members.find((m) => m.userId === pinFor)?.name ?? "staff"}</h2>
            <label className="form-label small" htmlFor="tm-pin">4 digits (not 1111 or 1234)</label>
            <div className="d-flex gap-2" style={{ maxWidth: 320 }}>
              <input
                id="tm-pin" className="form-control form-control-lg text-center" inputMode="numeric" autoComplete="off"
                maxLength={4} pattern="\d{4}" value={pinValue} onChange={(e) => setPinValue(e.target.value.replace(/\D/g, "").slice(0, 4))}
                style={{ letterSpacing: "0.5em", fontVariantNumeric: "tabular-nums" }}
              />
              <button className="btn btn-success" type="submit" disabled={pinValue.length !== 4}>Save</button>
              <button className="btn btn-outline-secondary" type="button" onClick={() => { setPinFor(null); setPinValue(""); }}>Back</button>
            </div>
            <div className="form-text">Tell them the PIN in person. They can change it on their own phone.</div>
          </div>
        </form>
      )}

      {loading ? <p className="text-muted">Loading…</p> : (
        <div className="table-responsive">
          <table className="table table-hover align-middle team-table">
            <thead>
              <tr>
                <th>Person</th>
                <th className="col-wide">Mobile / email</th>
                <th>Role</th>
                <th>Location</th>
                <th>PIN</th>
                <th className="text-end">Actions</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.userId}>
                  <td className="tm-person">
                    <div className="fw-semibold">{m.name ?? "—"}{m.readyLabel && <span className="badge text-bg-warning ms-1">Ready login</span>}</div>
                    {(m.phone || m.email) && <div className="small d-lg-none text-nowrap">{m.phone ?? m.email}</div>}
                    <div className="small text-muted">
                      {m.addedBy ? `Added by ${m.addedBy}` : "Joined"}{m.joinedAt ? ` · ${day(m.joinedAt)}` : ""}
                      {m.lastReset && <><br />{m.lastReset.kind === "PIN" ? "PIN set" : "Password reset"}{m.lastReset.by ? ` by ${m.lastReset.by}` : ""} · {day(m.lastReset.at)}</>}
                    </div>
                  </td>
                  <td className="small col-wide tm-contact">{m.phone ?? ""}{m.phone && m.email ? <br /> : null}{m.email ?? ""}</td>
                  <td className="tm-role" data-label="Role">
                    <select
                      className="form-select form-select-sm" style={{ width: 180 }} aria-label={`Role of ${m.name ?? m.userId}`}
                      value={m.role} disabled={!owner || m.role === "OWNER"}
                      onChange={(e) => changeRole(m.userId, e.target.value)}
                    >
                      {(m.role === "OWNER" ? ["OWNER"] : rolesFor(m.role)).map((r) => <option key={r} value={r}>{roleText(r)}</option>)}
                    </select>
                    {m.role === "SALES_AGENT" && !agentsOn && <div className="small mt-1">Sign-in closed. Uses SE Corp Hub.</div>}
                  </td>
                  <td className="tm-loc" data-label="Location">
                    {owner && m.role !== "OWNER" ? (
                      <>
                        <select
                          className="form-select form-select-sm" style={{ width: 170 }} aria-label={`Home location of ${m.name ?? m.userId}`}
                          value={m.homeLocationId ?? ""}
                          onChange={(e) => patchPerson(m.userId, { homeLocationId: e.target.value || null }, "Location saved.")}
                        >
                          <option value="" disabled={needsStore(m.role)}>{needsStore(m.role) ? "No store yet: choose one" : "All locations"}</option>
                          {locations.map((l) => <option key={l.id} value={l.id}>{locLabel(l.id)}</option>)}
                        </select>
                        {/* Step 7: the head may change this store's own prices (never under the owner's lowest price) and sees its profit. */}
                        {m.role === "STAFF" && m.homeLocationId && (
                          <label className="exp-check mt-2" htmlFor={`tm-head-${m.userId}`}>
                            <input
                              id={`tm-head-${m.userId}`} type="checkbox" className="form-check-input" checked={!!m.isLocationHead}
                              onChange={(e) => patchPerson(m.userId, { isLocationHead: e.target.checked }, e.target.checked ? `${m.name ?? "This person"} is now the head of the store.` : "No longer the head of the store.")}
                            />
                            <span>Head of this store</span>
                          </label>
                        )}
                      </>
                    ) : (
                      <span className="small">{m.role === "OWNER" ? "All locations" : needsStore(m.role) && !m.homeLocationId ? <span className="badge text-bg-warning">No store yet</span> : locLabel(m.homeLocationId)}{m.isLocationHead ? " · Head" : ""}</span>
                    )}
                  </td>
                  <td className="tm-pin" data-label="PIN">
                    {m.pinLocked ? <span className="badge text-bg-danger">Locked</span>
                      : m.hasPin ? <span className="badge text-bg-success">Has PIN</span>
                      : <span className="badge text-bg-secondary">None yet</span>}
                  </td>
                  <td className="text-end tm-actions">
                    {canManage && mayEdit(m) && (
                      <div className="d-flex flex-wrap gap-1 justify-content-end">
                        <button className="btn btn-sm btn-outline-success text-nowrap" onClick={() => { setPinFor(m.userId); setPinValue(""); }}>
                          <i className="bi bi-123 me-1"></i>{m.hasPin ? "Change PIN" : "Set PIN"}
                        </button>
                        {m.pinLocked && (
                          <button className="btn btn-sm btn-outline-warning" onClick={() => patchPerson(m.userId, { unlock: true }, "PIN unlocked.")}>
                            <i className="bi bi-unlock me-1"></i>Unlock
                          </button>
                        )}
                        {m.role !== "OWNER" && (
                          <>
                            <button className="btn btn-sm btn-outline-secondary text-nowrap" onClick={() => { setDetails({ userId: m.userId, mode: "edit", label: m.name ?? "this login", name: m.name ?? "", phone: m.phone ?? "", email: m.email ?? "", password: "" }); setDetailsError(null); window.scrollTo({ top: 0, behavior: "smooth" }); }}>
                              <i className="bi bi-pencil me-1" aria-hidden="true"></i>Edit login
                            </button>
                            {owner && <><button
                              className="btn btn-sm btn-outline-secondary text-nowrap"
                              onClick={async () => {
                                const res = await fetch(`${API_URL}/admin/team/${m.userId}/reset-password`, {
                                  method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() },
                                  body: JSON.stringify({}),
                                });
                                const d = await res.json().catch(() => null);
                                if (res.ok && typeof d?.tempPassword === "string") setTempPassword(d.tempPassword);
                                else setError(d?.message ?? "Reset failed");
                              }}
                            >
                              <i className="bi bi-key me-1"></i>Reset password
                            </button>
                            <button className="btn btn-sm btn-outline-danger" onClick={() => deactivate(m.userId)} title="Remove from team" aria-label={`Remove ${m.name ?? "member"}`}>
                              <i className="bi bi-person-x"></i>
                            </button></>}
                          </>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
