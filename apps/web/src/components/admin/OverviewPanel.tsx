"use client";

// Overview — KPI landing (U3): today's sales, pending, out-for-delivery, low stock, utang.
// Numbers come from the live API (analytics/status, analytics/daily, inventory, credit/utang).

import { placeIdentity } from "../../lib/store-identity";
import { useCallback, useEffect, useRef, useState } from "react";
import { API_URL } from "../../config";
import { adminHeaders, getAdminRole, isOwnerRole } from "../../lib/admin";
import { connectionState } from "../../lib/offlineCache";
import { getWidget, overviewNotice, RETRY_EVERY_MS, type Notice } from "../../lib/overview-load";
import BarChart from "./BarChart";
import { peso } from "../../lib/number-format";
import CountReminder from "./CountReminder";
import PaperWaitingCard from "./PaperWaitingCard";

const toPesos = (m: number) => peso(m);

interface OverviewProps {
  onNavigate: (tab: string) => void;
  storeName?: string;
}

interface StatusRow { status: string; count: number; revenueMinor: number }
interface DayRow { date: string; count: number; revenueMinor: number }

export default function OverviewPanel({ onNavigate, storeName }: OverviewProps) {
  const [status, setStatus] = useState<StatusRow[]>([]);
  const [daily, setDaily] = useState<DayRow[]>([]);
  const [lowStockCount, setLowStockCount] = useState<number | null>(null);
  const [lowItems, setLowItems] = useState<{ name: string; availableQuantity: number }[]>([]);
  const [utangMinor, setUtangMinor] = useState<number | null>(null);
  const [utangOverdue, setUtangOverdue] = useState<number | null>(null);
  const [dailyTargetMinor, setDailyTargetMinor] = useState<number | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [top, setTop] = useState<{ byVisits: { id: string; name: string; visits: number; totalMinor: number }[]; byAmount: { id: string; name: string; visits: number; totalMinor: number }[] } | null>(null);
  const [topBy, setTopBy] = useState<"amount" | "visits">("amount");
  const [notice, setNotice] = useState<Notice | null>(null);
  const [loading, setLoading] = useState(true);

  const tries = useRef(0);
  const [liveRound, setLiveRound] = useState(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // quiet: a background ask while the server wakes keeps the cards on screen (no spinner).
  const load = useCallback(async (quiet = false) => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    if (!quiet) { setLoading(true); tries.current = 0; }
    // Each widget fetches independently — one failure never blanks the whole page.
    const [s, d, i] = await Promise.all([
      getWidget<{ rows?: StatusRow[] }>("/admin/analytics/status"),
      getWidget<{ days?: DayRow[] }>("/admin/analytics/daily?days=7"),
      getWidget<{ items?: any[] }>("/admin/inventory?status=low"),
    ]);
    // A dead session explains every widget failing at once — getWidget already sent the operator to login.
    if ([s, d, i].some((w) => w.kind === "unauthorized")) return;
    if (s.kind === "live" || s.kind === "saved") setStatus(s.data.rows ?? []);
    if (d.kind === "live" || d.kind === "saved") setDaily(d.data.days ?? []);
    if (i.kind === "live" || i.kind === "saved") {
      const items = i.data.items ?? [];
      setLowStockCount(items.length);
      setLowItems(items.slice(0, 5).map((x: any) => ({ name: x.name ?? x.productName ?? "Item", availableQuantity: x.availableQuantity ?? 0 })));
    }
    const n = overviewNotice([s, d, i], { offline: connectionState() === "offline", tries: tries.current });
    setNotice(n);
    // The free server is still waking (or no internet): ask again by itself until the numbers are live.
    if (n?.askAgain) {
      tries.current++;
      retryTimer.current = setTimeout(() => { void load(true); }, RETRY_EVERY_MS);
    } else if (tries.current > 0) {
      // Awake now: the cards below (credit, top customers, target) asked while it slept, so ask again.
      tries.current = 0;
      setLiveRound((r) => r + 1);
    }
    setLoading(false);
  }, []);

  useEffect(() => () => { if (retryTimer.current) clearTimeout(retryTimer.current); }, []);
  useEffect(() => { load(); }, [load]);

  // Utang owed (owner/manager surface — silently skip on 403)
  useEffect(() => {
    fetch(`${API_URL}/admin/credit/utang`, { headers: adminHeaders() })
      .then((r) => (r.ok ? r.json() : null) as Promise<{ customers?: { balanceMinor: number; daysOverdue: number }[] } | null>)
      .then((d) => {
        const custs = d?.customers ?? [];
        setUtangMinor(custs.reduce((s, c) => s + (c.balanceMinor ?? 0), 0));
        setUtangOverdue(custs.filter((c) => (c.daysOverdue ?? 0) > 0).length);
      })
      .catch(() => setUtangMinor(null));
  }, [liveRound]);

  // Top 10 customers, last 30 days (owner only — silently skipped for other roles)
  useEffect(() => {
    if (!isOwnerRole(getAdminRole())) return; // the server refuses every other login, so do not ask
    fetch(`${API_URL}/admin/rice/top-customers`, { headers: adminHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setTop(d && d.byAmount ? d : null))
      .catch(() => setTop(null));
  }, [liveRound]);

  // Daily sales target (from store settings) — 0/absent = off.
  useEffect(() => {
    fetch(`${API_URL}/admin/settings`, { headers: adminHeaders() })
      .then((r) => (r.ok ? r.json() : null) as Promise<{ settings?: { dailySalesTargetMinor?: number } } | null>)
      // Step 9: a store login is measured against its own store's target when the owner set one.
      .then((d) => setDailyTargetMinor(placeIdentity()?.dailySalesTargetMinor || d?.settings?.dailySalesTargetMinor || 0))
      .catch(() => setDailyTargetMinor(0));
  }, [liveRound]);

  // Auto-refresh toggle (30s) — persisted per browser.
  useEffect(() => {
    try { setAutoRefresh(localStorage.getItem("ovw.autoRefresh") === "1"); } catch { /* ignore */ }
  }, []);
  useEffect(() => {
    if (!autoRefresh) return;
    const id = setInterval(() => { void load(true); }, 30_000);
    return () => clearInterval(id);
  }, [autoRefresh, load]);

  const countOf = (s: string) => status.find((r) => r.status === s)?.count ?? 0;
  const today = daily.length > 0 ? daily[daily.length - 1] : null;
  const awaiting = countOf("RECEIVED") + countOf("CONFIRMED");
  const outForDelivery = countOf("OUT_FOR_DELIVERY");
  // Dates read "Nov 6", not "11-06" (which many read as 11 June).
  const chartData = daily.map((d) => ({ label: new Date(`${d.date}T00:00:00+08:00`).toLocaleDateString("en-PH", { month: "short", day: "numeric", timeZone: "Asia/Manila" }), value: d.revenueMinor }));

  if (loading) {
    return (
      <div className="d-flex justify-content-center py-5">
        <div className="spinner-border text-primary" role="status"></div>
        <span className="ms-2 text-muted">Loading overview…</span>
      </div>
    );
  }

  return (
    <div>
      <CountReminder onNavigate={onNavigate} />
      <PaperWaitingCard onNavigate={onNavigate} />
      <div className="d-flex justify-content-between align-items-center flex-wrap mb-3">
        <div>
          <h1 className="h4 mb-0">Good day!</h1>
          {storeName && <small className="text-muted">Here&apos;s how {storeName} is doing today.</small>}
        </div>
        <div className="d-flex gap-2 align-items-center">
          <button className="btn btn-sm btn-outline-secondary" onClick={() => load()} title="Refresh" aria-label="Refresh" disabled={loading}>
            <i className="bi bi-arrow-clockwise"></i>
          </button>
          <div className="form-check form-switch form-check-sm ms-1" title="Auto-refresh every 30s">
            <input className="form-check-input" type="checkbox" id="ovwAuto" checked={autoRefresh} onChange={(e) => { setAutoRefresh(e.target.checked); try { localStorage.setItem("ovw.autoRefresh", e.target.checked ? "1" : "0"); } catch { /* ignore */ } }} />
            <label className="form-check-label small" htmlFor="ovwAuto">Auto</label>
          </div>
        </div>
      </div>

      {notice && (
        <div className={`alert alert-${notice.tone} py-2 small d-flex justify-content-between align-items-center mb-2`} role="status">
          <span>{notice.tone === "info" && <span className="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>}{notice.text}</span>
          <button className="btn btn-sm btn-outline-secondary ms-2" onClick={() => load()} disabled={loading}><i className="bi bi-arrow-clockwise me-1"></i>Retry</button>
        </div>
      )}

      <div className="row g-3 mb-3">
        <div className="col-6 col-md-3">
          <button className="btn card text-start h-100 w-100 p-3 shadow-sm" onClick={() => onNavigate("orders")}>
            <div className="small text-muted">Today&apos;s sales</div>
            <div className="h4 mb-0">{toPesos(today?.revenueMinor ?? 0)}</div>
            <small className="text-muted">{today?.count ?? 0} orders</small>
            {dailyTargetMinor != null && dailyTargetMinor > 0 && (
              <div className="progress mt-1" style={{ height: 6 }}>
                <div className="progress-bar" style={{ width: `${Math.min(100, Math.round(((today?.revenueMinor ?? 0) / dailyTargetMinor) * 100))}%` }}></div>
              </div>
            )}
            {dailyTargetMinor != null && dailyTargetMinor > 0 && (
              <small className="text-muted">{Math.round(((today?.revenueMinor ?? 0) / dailyTargetMinor) * 100)}% of {toPesos(dailyTargetMinor)}</small>
            )}
          </button>
        </div>
        <div className="col-6 col-md-3">
          <button className="btn card text-start h-100 w-100 p-3 shadow-sm" onClick={() => onNavigate("orders")}>
            <div className="small text-muted">Awaiting action</div>
            <div className={`h4 mb-0 ${awaiting > 0 ? "text-warning" : ""}`}>{awaiting}</div>
            <small className="text-muted">received + confirmed</small>
          </button>
        </div>
        <div className="col-6 col-md-3">
          <button className="btn card text-start h-100 w-100 p-3 shadow-sm" onClick={() => onNavigate("orders")}>
            <div className="small text-muted">Out for delivery</div>
            <div className={`h4 mb-0 ${outForDelivery > 0 ? "text-primary" : ""}`}>{outForDelivery}</div>
            <small className="text-muted">couriers on the road</small>
          </button>
        </div>
        <div className="col-6 col-md-3">
          <button className="btn card text-start h-100 w-100 p-3 shadow-sm" onClick={() => onNavigate("inventory")}>
            <div className="small text-muted">Low stock</div>
            <div className={`h4 mb-0 ${(lowStockCount ?? 0) > 0 ? "text-danger" : ""}`}>{lowStockCount ?? "—"}</div>
            <small className="text-muted">at or below reorder</small>
          </button>
        </div>
      </div>

      {/* Order funnel — where orders sit right now */}
      <div className="card mb-3 shadow-sm">
        <div className="card-body py-2">
          <h6 className="card-title small fw-bold mb-1"><i className="bi bi-bezier2 me-1"></i>Order pipeline</h6>
          <div className="d-flex align-items-center gap-2 flex-wrap small">
            {[
              ["New", countOf("RECEIVED"), "text-bg-info"],
              ["Confirmed", countOf("CONFIRMED"), "text-bg-primary"],
              ["Prepping", countOf("PREPARING"), "text-bg-warning"],
              ["Ready", countOf("READY"), "text-bg-success"],
              ["Out for delivery", countOf("OUT_FOR_DELIVERY"), "text-bg-dark"],
              ["Delivered", countOf("DELIVERED"), "text-bg-secondary"],
              ["Completed", countOf("COMPLETED"), "text-bg-success"],
            ].map(([stage, cnt, tone], i) => (
              <div key={stage} className="d-flex align-items-center">
                {i > 0 && <i className="bi bi-caret-right-fill text-muted ms-1 me-1"></i>}
                <span className={`badge ${tone}`}>{cnt}</span>
                <span className="ms-1">{stage}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="row g-3">
        <div className="col-md-8">
          <div className="card h-100">
            <div className="card-body">
              <h6 className="card-title small fw-bold">Revenue — last 7 days</h6>
              <BarChart data={chartData} />
            </div>
          </div>
        </div>
        <div className="col-md-4">
          <div className="card h-100">
            <div className="card-body">
              <h6 className="card-title small fw-bold"><i className="bi bi-cone-striped me-1"></i>Credit — at risk</h6>
              {utangMinor === null ? (
                <p className="text-muted small mb-0">Not available for this role.</p>
              ) : utangMinor === 0 ? (
                <p className="text-success mb-0"><i className="bi bi-check-lg me-1"></i>No outstanding balances.</p>
              ) : (
                <>
                  <div className="h4 text-danger">{toPesos(utangMinor)}</div>
                  <span className={`badge ${(utangOverdue ?? 0) > 0 ? "text-bg-danger" : "text-bg-success"}`}>
                    {utangOverdue ?? 0} overdue
                  </span>
                </>
              )}
              <button className="btn btn-sm btn-outline-warning mt-2" onClick={() => onNavigate("utang")}>
                <i className="bi bi-journal-text me-1"></i>Credit list
              </button>
            </div>
          </div>
        </div>
      </div>

      {top && top.byAmount.length > 0 && (
        <div className="card mt-3">
          <div className="card-body">
            <div className="d-flex align-items-center mb-2">
              <h6 className="card-title small fw-bold mb-0 me-auto"><i className="bi bi-trophy me-1"></i>Top 10 customers — last 30 days</h6>
              <div className="btn-group btn-group-sm" role="group" aria-label="Rank by">
                <button type="button" className={`btn ${topBy === "amount" ? "btn-dark" : "btn-outline-dark"}`} onClick={() => setTopBy("amount")}>By amount</button>
                <button type="button" className={`btn ${topBy === "visits" ? "btn-dark" : "btn-outline-dark"}`} onClick={() => setTopBy("visits")}>By visits</button>
              </div>
            </div>
            <ol className="list-group list-group-numbered list-group-flush small">
              {(topBy === "amount" ? top.byAmount : top.byVisits).map((c) => (
                <li key={c.id} className="list-group-item d-flex justify-content-between align-items-center">
                  <span className="me-auto ms-2">{c.name}</span>
                  <span className="text-muted me-3">{c.visits} {c.visits === 1 ? "visit" : "visits"}</span>
                  <strong>{toPesos(c.totalMinor)}</strong>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}

      {/* Low-stock quick list */}
      {lowItems.length > 0 && (
        <div className="card mt-3">
          <div className="card-body">
            <h6 className="card-title small fw-bold"><i className="bi bi-exclamation-triangle me-1"></i>Low stock — fix soon</h6>
            <ul className="list-group list-group-flush small">
              {lowItems.map((it) => (
                <li key={it.name} className="list-group-item d-flex justify-content-between align-items-center">
                  <span>{it.name}</span>
                  <span className={`badge ${it.availableQuantity <= 0 ? "text-bg-danger" : "text-bg-warning"}`}>{it.availableQuantity} left</span>
                </li>
              ))}
            </ul>
            <button className="btn btn-sm btn-outline-secondary mt-2" onClick={() => onNavigate("inventory")}>
              View all {lowStockCount ?? 0} low items
            </button>
          </div>
        </div>
      )}
    </div>
  );
}