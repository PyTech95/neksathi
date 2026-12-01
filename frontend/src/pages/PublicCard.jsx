import { useEffect, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import api, { API } from "@/lib/api";
import "@/styles/card.css";
import { Phone, MapPin, UserPlus, Send, CheckCircle2 } from "lucide-react";

const WA = (v) => {
  const n = (v || "").replace(/[^\d]/g, "");
  if (!n) return "";
  return n.length === 10 ? "91" + n : n;
};
const socialUrl = (k, v) => {
  if (!v) return "";
  if (/^https?:\/\//i.test(v)) return v;
  const u = v.replace(/^@/, "").replace(/^.*\//, "");
  return {
    linkedin: `https://linkedin.com/in/${u}`,
    facebook: `https://facebook.com/${u}`,
    instagram: `https://instagram.com/${u}`,
  }[k] || (v.includes(".") ? `https://${v}` : v);
};

const SVG = {
  linkedin: <svg width="18" height="18" viewBox="0 0 24 24" fill="#fff"><path d="M4.98 3.5A2.5 2.5 0 1 0 5 8.5a2.5 2.5 0 0 0-.02-5ZM3 9h4v12H3V9Zm6 0h3.8v1.7h.05c.53-1 1.82-2.05 3.75-2.05C20.4 8.65 21 11 21 14.1V21h-4v-6.1c0-1.45-.03-3.3-2-3.3-2 0-2.3 1.57-2.3 3.2V21H9V9Z" /></svg>,
  facebook: <svg width="18" height="18" viewBox="0 0 24 24" fill="#fff"><path d="M14 9h3l.4-3H14V4.3c0-.85.3-1.3 1.5-1.3H17V.2C16.6.15 15.6 0 14.5 0 11.9 0 10 1.57 10 4v2H7v3h3v9h4V9Z" /></svg>,
  instagram: <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2"><rect x="3" y="3" width="18" height="18" rx="5" /><circle cx="12" cy="12" r="3.6" /><circle cx="17.3" cy="6.7" r="1.1" fill="#fff" stroke="none" /></svg>,
  whatsapp: <svg width="19" height="19" viewBox="0 0 24 24" fill="#fff"><path d="M12 2a10 10 0 0 0-8.6 15.05L2 22l5.1-1.33A10 10 0 1 0 12 2Z" /></svg>,
};
const WA_ICON = <svg width="21" height="21" viewBox="0 0 24 24" fill="#25D366"><path d="M12 2a10 10 0 0 0-8.6 15.05L2 22l5.1-1.33A10 10 0 1 0 12 2Zm5.3 14.1c-.22.63-1.28 1.2-1.77 1.24-.47.05-.9.23-3.04-.63-2.57-1-4.2-3.63-4.32-3.8-.13-.17-1.04-1.38-1.04-2.63s.65-1.87.88-2.12c.23-.25.5-.31.67-.31l.48.01c.16.01.37-.06.58.44.22.52.74 1.8.8 1.93.07.13.11.28.02.45-.26.52-.53.74-.66 1-.13.17-.27.37-.12.63.16.26.7 1.14 1.5 1.85 1.03.92 1.9 1.2 2.16 1.34.26.13.42.11.57-.07.16-.17.67-.77.84-1.04.17-.26.35-.22.58-.13.24.09 1.5.71 1.76.84.26.13.43.19.5.3.06.12.06.66-.16 1.29Z" /></svg>;

export default function PublicCard() {
  const { qrId } = useParams();
  const [c, setC] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [msg, setMsg] = useState({ from_name: "", from_phone: "", body: "" });
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [slide, setSlide] = useState(0);

  useEffect(() => {
    api.get(`/public/card/${qrId}`).then((r) => setC(r.data)).catch(() => setNotFound(true)).finally(() => setLoading(false));
  }, [qrId]);

  const slides = c?.slider_images || [];
  useEffect(() => {
    if (slides.length < 2) return;
    const t = setInterval(() => setSlide((p) => (p + 1) % slides.length), 3000);
    return () => clearInterval(t);
  }, [slides.length]);

  const send = async (e) => {
    e.preventDefault(); setBusy(true);
    try { await api.post(`/public/card/${qrId}/message`, { ...msg }); setSent(true); }
    catch (e) { alert(e?.response?.data?.detail || "Could not send"); } finally { setBusy(false); }
  };

  if (loading) return <div className="nkc nkc-public"><div className="nkc-site"><div className="nkc-center"><div className="nkc-spin" /></div></div></div>;
  if (notFound || !c) return <div className="nkc nkc-public"><div className="nkc-site"><div className="nkc-center" data-testid="card-not-found"><div><h1 style={{ fontSize: 26 }}>Card not found</h1><p style={{ color: "#71717F", marginTop: 8 }}>Ye link kaam nahi kar raha.</p></div></div></div></div>;

  const biz = c.business_name || c.company || c.display_name || "Card";
  const logo = c.logo_base64 || c.photo_base64;
  const waNum = WA(c.whatsapp || c.phone);
  const waHref = waNum ? `https://wa.me/${waNum}?text=${encodeURIComponent("Hello " + biz)}` : "";
  const mapHref = c.map_link || (c.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(c.address)}` : "");
  const vcfUrl = `${API}/public/card/${qrId}/vcf?dl=1`;
  const socials = [
    ["linkedin", socialUrl("linkedin", c.socials?.linkedin), "s-li"],
    ["facebook", socialUrl("facebook", c.socials?.facebook), "s-fb"],
    ["instagram", socialUrl("instagram", c.socials?.instagram), "s-ig"],
    waHref ? ["whatsapp", waHref, "s-wa"] : null,
  ].filter((x) => x && x[1]);
  const products = (c.products || []).filter((p) => p.image_base64);
  const blocks = (c.content_blocks || []).filter((b) => b.image_base64 || b.text || b.heading);

  return (
    <div className="nkc nkc-public">
      <div className="nkc-site" data-testid="public-card-page">
        {/* hero */}
        <div className="nkc-cover" style={c.cover_base64 ? { backgroundImage: `url(${c.cover_base64})` } : undefined}>
          <div className="nkc-wlogo">{logo ? <img src={logo} alt="logo" /> : <span className="ph">{(biz[0] || "?").toUpperCase()}</span>}</div>
        </div>
        <div className="nkc-whead">
          <h1 data-testid="card-public-name">{biz}</h1>
          <div className="own">{[c.display_name, c.role || c.title].filter(Boolean).join(" · ")}</div>
          {(c.tagline || c.since_year) && <div className="tag">{[c.tagline, c.since_year ? `Since ${c.since_year}` : null].filter(Boolean).join(" · ")}</div>}

          <div className="nkc-wbtns">
            {c.phone && <a className="nkc-wb" href={`tel:${c.phone}`} data-testid="card-call"><span className="ic"><Phone size={20} color="#D81E40" /></span>Call</a>}
            {waHref && <a className="nkc-wb wa" href={waHref} target="_blank" rel="noreferrer" data-testid="card-whatsapp"><span className="ic">{WA_ICON}</span>WhatsApp</a>}
            {mapHref && <a className="nkc-wb" href={mapHref} target="_blank" rel="noreferrer" data-testid="card-directions"><span className="ic"><MapPin size={20} color="#D81E40" /></span>Directions</a>}
            <a className="nkc-wb" href={vcfUrl} data-testid="save-contact-btn"><span className="ic"><UserPlus size={20} color="#D81E40" /></span>Save</a>
          </div>

          {socials.length > 0 && (
            <div className="nkc-wsoc">
              {socials.map(([k, href, cls]) => <a key={k} className={cls} href={href} target="_blank" rel="noreferrer" data-testid={`card-social-${k}`}>{SVG[k]}</a>)}
            </div>
          )}
        </div>

        {/* slider */}
        {slides.length > 0 && (
          <div className="nkc-carousel" data-testid="card-slider">
            {slides.map((s, i) => <div key={i} className={`slide${i === slide ? " on" : ""}`} style={{ backgroundImage: `url(${s})` }} />)}
            {slides.length > 1 && <div className="dots">{slides.map((_, i) => <i key={i} className={i === slide ? "on" : ""} />)}</div>}
          </div>
        )}

        {/* about / mission / vision */}
        {c.about_us && <div className="nkc-wsec band"><div className="nkc-kick">Who we are</div><h2>About Us</h2><div className="nkc-ul" /><p>{c.about_us}</p></div>}
        {c.mission && <div className="nkc-wsec"><div className="nkc-kick">Our Mission</div><h2>Mission</h2><div className="nkc-ul" /><p>{c.mission}</p></div>}
        {c.vision && <div className="nkc-wsec"><div className="nkc-kick">Our Vision</div><h2>Vision</h2><div className="nkc-ul" /><p>{c.vision}</p></div>}

        {/* products */}
        {products.length > 0 && (
          <>
            <div className="nkc-wsec"><div className="nkc-kick">What we offer</div><h2>Our Products</h2><div className="nkc-ul" /></div>
            <div className="nkc-wgal">
              {products.map((p, i) => <div className="nkc-wgi" key={i}><img src={p.image_base64} alt={p.name || ""} />{p.name && <span>{p.name}</span>}</div>)}
            </div>
          </>
        )}

        {/* content blocks */}
        {blocks.map((b, i) => (
          <div className="nkc-wcblk" key={i}>
            {b.image_base64 && <div className="img"><img src={b.image_base64} alt={b.heading || ""} /></div>}
            {b.heading && <h3>{b.heading}</h3>}
            {b.text && <p>{b.text}</p>}
          </div>
        ))}

        {/* contact */}
        {(c.address || mapHref) && (
          <>
            <div className="nkc-wsec"><div className="nkc-kick">Visit us</div><h2>Contact</h2><div className="nkc-ul" /></div>
            {c.address && <div className="nkc-waddr"><div className="ic"><MapPin size={18} /></div><p>{c.address}</p></div>}
            {mapHref && <a className="nkc-wmap" href={mapHref} target="_blank" rel="noreferrer" data-testid="card-map"><div className="nkc-wpin"><i /></div><div className="nkc-wmapbtn"><MapPin size={13} color="#A90E2E" /> Open in Maps</div></a>}
          </>
        )}

        {/* inquiry form */}
        <div className="nkc-wform">
          {sent ? (
            <div className="nkc-wsent" data-testid="card-message-sent">
              <CheckCircle2 size={44} color="#12A150" />
              <h3 style={{ marginTop: 8 }}>Inquiry bhej di!</h3>
              <p style={{ color: "#71717F", fontSize: 13 }}>{c.display_name} jald hi aapse sampark karega.</p>
            </div>
          ) : (
            <form onSubmit={send}>
              <h3>Inquiry Now</h3>
              <input className="nkc-input" placeholder="Sunil Kumar" value={msg.from_name} onChange={(e) => setMsg({ ...msg, from_name: e.target.value })} required data-testid="inq-name" />
              <input className="nkc-input" placeholder="+91 90000 00000" value={msg.from_phone} onChange={(e) => setMsg({ ...msg, from_phone: e.target.value })} data-testid="inq-phone" />
              <textarea className="nkc-input" rows={3} placeholder="Mujhe aapke products ke baare me jaankari chahiye…" value={msg.body} onChange={(e) => setMsg({ ...msg, body: e.target.value })} required data-testid="inq-body" />
              <button className="nkc-wsend" disabled={busy} data-testid="inq-send"><Send size={16} /> {busy ? "Sending…" : "Send Inquiry"}</button>
            </form>
          )}
        </div>

        {/* footer — no "Powered by" */}
        <div className="nkc-wfoot">
          <h3>{biz}</h3>
          {socials.length > 0 && <div className="nkc-wsoc">{socials.map(([k, href, cls]) => <a key={k} className={cls} href={href} target="_blank" rel="noreferrer">{SVG[k]}</a>)}</div>}
          <small>© {new Date().getFullYear()} {biz} · All rights reserved</small>
        </div>

        {/* floating whatsapp */}
        {waHref && <a className="nkc-float" href={waHref} target="_blank" rel="noreferrer" aria-label="WhatsApp" data-testid="card-float-wa"><svg width="28" height="28" viewBox="0 0 24 24" fill="#fff"><path d="M12 2a10 10 0 0 0-8.6 15.05L2 22l5.1-1.33A10 10 0 1 0 12 2Z" /></svg></a>}
      </div>
    </div>
  );
}
