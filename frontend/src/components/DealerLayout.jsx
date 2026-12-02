// Distributor portal frame: the same left menu as the admin console, with the
// distributor's own pages. A sub-distributor does not see "Sub-distributors".
import { useEffect, useMemo, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import api from "@/lib/api";
import PanelShell from "@/components/PanelShell";
import { Home, Smartphone, Users, Wallet, Network, User } from "lucide-react";

export default function DealerLayout() {
  const loc = useLocation();
  const [w, setW] = useState(null);
  useEffect(() => { api.get("/dealer/wallet").then((r) => setW(r.data)).catch(() => {}); }, [loc.pathname]);

  const groups = useMemo(() => {
    const g = [
      { title: "My shop", items: [
        { to: "/dealer", label: "Home", icon: Home, end: true },
        { to: "/dealer/assign", label: "Activate a QR", icon: Smartphone },
        { to: "/dealer/customers", label: "My customers", icon: Users },
      ] },
      { title: "Money", items: [{ to: "/dealer/wallet", label: "Wallet", icon: Wallet }] },
    ];
    if (!w?.is_sub) g.push({ title: "Team", items: [{ to: "/dealer/subs", label: "Sub-distributors", icon: Network }] });
    g.push({ title: "Account", items: [{ to: "/dealer/profile", label: "Settings", icon: User }] });
    return g;
  }, [w?.is_sub]);

  return (
    <PanelShell title={w?.is_sub ? "Sub-distributor" : "Distributor"} groups={groups} storageKey="nk_dealer_side" testid="dealer">
      <Outlet context={{ wallet: w }} />
    </PanelShell>
  );
}
