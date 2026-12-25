"use client";

// Rice Ops M2 — "To finish": flows left half-done. Every flow saves itself on the server
// at each step, so another phone can pick it up here. Drafts older than 2 hours are
// flagged. The flows themselves (Release, Receive, Resack, Count…) arrive in later
// modules and open from here; until then a draft can be viewed or cancelled.

import { useCallback, useEffect, useState } from "react";
import { API_URL } from "../../config";
import { adminHeaders } from "../../lib/admin";
import { toast } from "../../lib/toast";
import { askConfirm } from "../../lib/ask";
import VoiceAnywhere from "./VoiceAnywhere";

interface Draft {
  id: string;
  flow: string;
  location: { code: string | null; name: string } | null;
  docNumber: string | null;
  step: number;
  updatedAt: string;
  stale: boolean;
}

const FLOW_LABEL: Record<string, string> = {
  SALE: "Sale", RELEASE: "Release", RECEIVE: "Receive", TRANSFER: "Transfer", RESACK: "Resack", COUNT: "Count",
  WRITE_OFF: "Write-off", STOCK_IN: "Manual stock in", RETURN: "Return", PAPER_SLIP: "From a paper slip", CLOSE: "Closing",
};

export default function DraftsPanel() {
  const [rows, setRows] = useState<Draft[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`${API_URL}/admin/drafts`, { headers: adminHeaders() });
      if (!res.ok) throw new Error("Could not load");
      setRows((await res.json()).drafts);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const cancel = async (d: Draft, asked = false): Promise<string | null> => {
    if (!asked && !(await askConfirm(`Cancel this ${FLOW_LABEL[d.flow] ?? d.flow}? No stock will move.`, { ok: "Yes, cancel", danger: true }))) return null;
    const res = await fetch(`${API_URL}/admin/drafts/${d.id}/close`, {
      method: "POST", headers: { "Content-Type": "application/json", ...adminHeaders() }, body: JSON.stringify({ status: "CANCELLED" }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) { setError(body?.errors?.join(", ") ?? body?.message ?? "Did not go through"); return null; }
    toast("Cancelled");
    await load();
    return "Cancelled.";
  };
  const nameOf = (d: Draft) => `${FLOW_LABEL[d.flow] ?? d.flow}${d.docNumber ? ` ${d.docNumber}` : ""}`;
  const whenOf = (d: Draft) => `${d.location ? `${d.location.name} · ` : ""}last change ${new Date(d.updatedAt).toLocaleString("en-PH")}`;

  return (
    <div style={{ fontSize: 18 }}>
      <VoiceAnywhere at="tofinish" title="To finish" command={async (c, tools) => {
        // "Ano ang hindi pa tapos?" reads this list, or what is waiting anywhere when it is empty; "cancel yung unang count" is read back and needs "Yes, cancel".
        if (c.name === "todo" && rows.length) { tools.tell("To finish", rows.map((d) => ({ title: nameOf(d), sub: whenOf(d) }))); return true; }
        if (c.name !== "cancel_saved" && c.name !== "finish") return false;
        const flow = c.target === "count" ? "COUNT" : c.target === "resack" ? "RESACK" : c.target === "stockin" ? "STOCK_IN" : c.target === "writeoff" ? "WRITE_OFF" : null;
        const list = rows.filter((d) => !flow || d.flow === flow);
        if (!list.length) return "Nothing like that is waiting here.";
        if (c.name === "finish") return "Open its own screen to finish it, for example “buksan ang Count”.";
        const id = c.nth ? list[c.nth - 1]?.id ?? null : await tools.pickOne("Cancel which one?", list.map((d) => ({ id: d.id, label: nameOf(d), sub: whenOf(d) })));
        const d = list.find((x) => x.id === id);
        if (!d) return c.nth ? `There are only ${list.length} on the list.` : true;
        if (tools.canSay) tools.confirm({ action: "cancel", title: `Cancel ${nameOf(d)}?`, say: `Cancel ${nameOf(d)}. No stock will move.`, lines: [], run: () => cancel(d, true) });
        else void cancel(d);
        return true;
      }} />
      {error && <div className="alert alert-danger py-2" role="alert">{error}</div>}
      {loading ? <p className="text-muted">Loading…</p> : rows.length === 0 ? (
        <div className="text-center text-muted py-5">
          <i className="bi bi-check2-all fs-1 d-block mb-2" aria-hidden="true"></i>
          Nothing left unfinished.
        </div>
      ) : (
        <div className="list-group">
          {rows.map((d) => (
            <div key={d.id} className="list-group-item py-3 d-flex justify-content-between align-items-center gap-2">
              <div>
                <div className="fw-semibold">{FLOW_LABEL[d.flow] ?? d.flow}{d.docNumber ? ` ${d.docNumber}` : ""}</div>
                <div className="small text-muted">
                  {d.location ? `${d.location.code ?? d.location.name} · ` : ""}Step {d.step} · last change {new Date(d.updatedAt).toLocaleString("en-PH")}
                </div>
                {d.stale && <span className="badge text-bg-warning mt-1">Over 2 hours old</span>}
              </div>
              <button className="btn btn-outline-secondary" onClick={() => void cancel(d)}>Cancel</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
