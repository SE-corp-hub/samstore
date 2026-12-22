import OrderOnFacebook from "../../components/OrderOnFacebook";
import Storefront from "../../components/Storefront";
import { API_URL } from "../../config";
import type { PublicStoreDTO, ProductDTO } from "../../types";

export default async function StorePage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams?: Promise<{ token?: string }> }) {
  const { slug } = await params;
  const sp = searchParams ? await searchParams : null;
  const token = sp?.token ?? "";
  // The public link is slug + high-entropy token. Missing token → 404 (identical
  // to an unknown store, so nothing leaks). The link is switched off since 2026-12-23: order on Facebook.
  const res = await fetch(`${API_URL}/public/stores/${slug}?token=${encodeURIComponent(token)}`, { cache: "no-store" });
  if (!res.ok) {
    const pages = await fetch(`${API_URL}/public/stores/${encodeURIComponent(slug)}/pages`, { cache: "no-store" })
      .then(async (r) => (r.ok ? ((await r.json()).pages as { name: string; url: string }[]) : []), () => []);
    return <OrderOnFacebook pages={pages} />;
  }
  const data: { store: PublicStoreDTO; products: ProductDTO[] } = await res.json();
  return <Storefront store={data.store} products={data.products} slug={slug} token={token} />;
}