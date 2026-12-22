"use client";

// Promos today: what each store's Facebook Page offers now, so the counter can answer a customer who asks. The list
// comes from SE Corp Hub (its Promos page) about once a minute; nothing is set here. They are for orders on the Page.
// The ones that work at the counter too (a promo code, the suki card) say so.

import { useCallback, useEffect, useState } from "react";
import { getAdminRole, getHomeLocation, isStoreLogin } from "../../lib/admin";
import { savedThenFresh, useOffline } from "../../lib/offlineCache";

interface Promo { name: string; gives: string; rules: string; until: string; counter?: boolean }
interface PagePromos { page: string; store: string | null; locationId: string | null; list: Promo[] }
interface Answer { on: boolean; at: string | null; pages: PagePromos[] }

export default function PromosTodayPanel() {
  const offline = useOffline();
  const [data, setData] = useState<Answer | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => {
    savedThenFresh<Answer>("/admin/hub/promos", (d) => { if (Array.isArray(d?.pages)) setData(d); })
      .then((d) => setFailed(d === null)).catch(() => setFailed(true));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, 60_000);
    return () => clearInterval(t);
  }, [load]);

  // A store login answers for its own store first; the other Pages stay below it.
  const home = isStoreLogin(getAdminRole()) ? getHomeLocation() : null;
  const pages = [...(data?.pages ?? [])].sort((a, b) => Number(b.locationId === home) - Number(a.locationId === home));

  return (
    <div className="promos-today">
      <h1 className="h4 mb-2"><i className="bi bi-tag me-2" aria-hidden="true"></i>Promos today</h1>
      <div className="alert alert-info d-flex gap-2 mb-3" role="note">
        <i className="bi bi-info-circle-fill" aria-hidden="true"></i>
        <div><b>For orders on the Facebook Page.</b> Only the ones marked <b>Counter too</b> work here. For the others, ask the customer to order on the Page.</div>
      </div>
      {offline && data && <p className="text-muted mb-2">No internet. This is the list saved on this tablet.</p>}
      {!data && !failed && <p className="text-muted" role="status"><span className="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Opening the list…</p>}
      {!data && failed && <p className="text-muted">Could not open the list. Check the internet and try again.</p>}
      {data && !data.on && <p className="text-muted">This store is not linked to SE Corp Hub, so there is no Page promo to show.</p>}
      {data?.on && !data.at && <p className="text-muted">Waiting for SE Corp Hub. The list comes in about a minute.</p>}
      {data?.on && data.at && pages.length === 0 && <p className="text-muted">No Page of this store is linked yet.</p>}
      {pages.map((p) => (
        <section key={`${p.page}${p.locationId ?? ""}`} className="card mb-3" aria-label={`Promos of ${p.page}`}>
          <h2 className="card-header h6 mb-0 d-flex flex-wrap align-items-center gap-2 py-2">
            <span><i className="bi bi-facebook me-2" aria-hidden="true"></i>{p.page}</span>
            {p.store && <span className="fw-normal text-muted">sells from {p.store}</span>}
          </h2>
          {p.list.length === 0 ? <p className="card-body text-muted mb-0">No promo today.</p> : (
            <ul className="list-group list-group-flush">
              {p.list.map((x) => (
                <li key={x.name} className="list-group-item">
                  <span className="fw-bold d-flex flex-wrap align-items-center gap-2">{x.name}{x.counter && <span className="badge text-bg-success">Counter too</span>}</span>
                  <span className="d-block fs-6">{x.gives}</span>
                  {(x.rules || x.until) && <span className="d-block text-muted">{[x.rules, x.until].filter(Boolean).join(" · ")}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
