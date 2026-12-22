import type { ReactNode } from "react";

/** What a customer sees where the web shop was: order on Facebook. Few words, one button for each store's Page. */
export default function OrderOnFacebook({ pages, children }: { pages: { name: string; url: string }[]; children?: ReactNode }) {
  return (
    <main className="container d-flex align-items-center justify-content-center py-5" style={{ minHeight: "100vh" }}>
      <div className="w-100 text-center" style={{ maxWidth: 420 }}>
        <i className="bi bi-facebook d-block mb-3 text-primary" style={{ fontSize: "3rem" }} aria-hidden="true"></i>
        <h1 className="h3 mb-2">Order on Facebook</h1>
        <p className="mb-4">Message our Page to order.</p>
        {pages.length > 0 && (
          <div className="d-grid gap-3">
            {pages.map((p) => <a key={p.url} className="btn btn-primary btn-lg" href={p.url} rel="noopener">{p.name}</a>)}
          </div>
        )}
        {children}
      </div>
    </main>
  );
}
