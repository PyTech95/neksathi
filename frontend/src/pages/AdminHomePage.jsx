// Admin → Home page slider: the pictures that slide on the Home screen of the app,
// on phones, tablets and computers. (The same list is also under System and tools.)
import { Images } from "lucide-react";
import AdminBanners from "@/components/AdminBanners";

export default function AdminHomePage() {
  return (
    <div className="page" data-testid="admin-home-page">
      <div className="container-nk" style={{ maxWidth: 860 }}>
        <h1 style={{ fontSize: 32, marginBottom: 4 }}><Images size={26} style={{ verticalAlign: "-4px" }} /> Home page <span className="neon">slider</span></h1>
        <p className="muted" style={{ marginBottom: 18 }}>Add, change, reorder or delete the slides on the app's Home screen. Each slide can have its own picture for phones, tablets and computers.</p>
        <AdminBanners />
      </div>
    </div>
  );
}
