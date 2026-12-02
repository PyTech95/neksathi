// The page the payment gateway sends the customer back to after a checkout
// that left the app. It asks the server to confirm the payment with the
// gateway and then shows the result.
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import api from "@/lib/api";
import { useAuth } from "@/context/AuthContext";
import { ShieldCheck, AlertTriangle, Loader2 } from "lucide-react";

export default function PayReturn() {
  const [params] = useSearchParams();
  const { user } = useAuth();
  const orderId = params.get("order_id") || "";
  const [state, setState] = useState({ step: "checking" });   // checking | ok | wait | fail

  const check = () => {
    if (!orderId) { setState({ step: "fail", msg: "This payment link is not complete." }); return; }
    setState({ step: "checking" });
    api.post("/payments/confirm", { provider_order_id: orderId })
      .then((r) => setState({ step: "ok", kind: r.data.kind, id: r.data.id }))
      .catch((e) => setState({ step: e?.response?.status === 409 ? "wait" : "fail", msg: e?.response?.data?.detail || "We could not confirm this payment." }));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { check(); }, [orderId]);

  const home = user?.is_dealer ? "/dealer" : "/dashboard";
  const next = state.kind === "cart" ? { to: `/paid/${state.id}`, label: "See my order" }
    : state.kind === "order" ? { to: `/orders/${state.id}`, label: "See my order" }
    : state.kind === "wallet_recharge" ? { to: "/dealer/wallet", label: "Open wallet" }
      : state.kind === "assign" ? { to: "/dealer/customers", label: "My customers" } : { to: home, label: "Go to home" };

  return (
    <div className="page" data-testid="pay-return-page">
      <div className="container-nk" style={{ maxWidth: 480 }}>
        <div className="glass card-pad" style={{ padding: 30, textAlign: "center", marginTop: 30 }}>
          {state.step === "checking" && <><Loader2 size={40} className="spin" /><h2 style={{ fontSize: 21, marginTop: 12 }}>Confirming your payment…</h2><p className="muted">Please wait. Do not close this page.</p></>}
          {state.step === "ok" && <><ShieldCheck size={52} color="#10b981" /><h2 style={{ fontSize: 23, marginTop: 12 }} data-testid="pay-return-ok">Payment successful</h2>
            <p className="muted" style={{ marginBottom: 16 }}>Thank you. Everything is active.</p><Link to={next.to} className="btn btn-primary" data-testid="pay-return-next">{next.label}</Link></>}
          {state.step === "wait" && <><Loader2 size={40} /><h2 style={{ fontSize: 21, marginTop: 12 }} data-testid="pay-return-wait">Payment not completed yet</h2>
            <p className="muted" style={{ marginBottom: 16 }}>{state.msg}</p><button className="btn btn-primary" onClick={check} data-testid="pay-return-retry">Check again</button></>}
          {state.step === "fail" && <><AlertTriangle size={48} color="#e92546" /><h2 style={{ fontSize: 21, marginTop: 12 }} data-testid="pay-return-fail">Payment not completed</h2>
            <p className="muted" style={{ marginBottom: 16 }}>{state.msg} If money was taken from your account, it comes back automatically, or contact support.</p>
            <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}><button className="btn btn-ghost" onClick={check}>Check again</button><Link to={home} className="btn btn-primary">Go to home</Link></div></>}
        </div>
      </div>
    </div>
  );
}
