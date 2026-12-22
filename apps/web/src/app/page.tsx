import Link from "next/link";
import OrderOnFacebook from "../components/OrderOnFacebook";

// 2026-12-23: the web shop is closed (orders come from the Facebook Pages), so the front page no longer sells.
export default function Home() {
  return (
    <OrderOnFacebook pages={[]}>
      <Link href="/admin/login" className="btn btn-outline-dark btn-lg">Staff sign in</Link>
    </OrderOnFacebook>
  );
}
