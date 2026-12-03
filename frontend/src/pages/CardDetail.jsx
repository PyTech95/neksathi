import { useEffect, useState, useCallback, useRef } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { QRCodeCanvas } from "qrcode.react";
import api, { API, PUBLIC_WEB } from "@/lib/api";
import { fileToDataURL, logoToDataURL } from "@/lib/cardMedia";
import "@/styles/card.css";
import {
  ArrowLeft, Upload, X, Plus, Trash2, Download, Check, ExternalLink,
  Save, Image as ImageIcon, Share2,
} from "lucide-react";
import { saveFile, shareText } from "@/lib/files";

const BLANK = {
  display_name: "", business_name: "", role: "", since_year: "", tagline: "",
  about_us: "", mission: "", vision: "", phone: "", whatsapp: "", email: "",
  website: "", address: "", map_link: "", status: "active",
  logo_base64: null, cover_base64: null, slider_images: [],
  content_blocks: [], products: [],
  socials: { linkedin: "", facebook: "", instagram: "" },
};

export default function CardDetail() {
  const { id } = useParams();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const isNew = id === "new";

  const [tab, setTab] = useState(sp.get("tab") === "qr" ? "qr" : sp.get("tab") === "inquiries" ? "inquiries" : "edit");
  const [c, setC] = useState(null);         // saved card (for QR/public url)
  const [form, setForm] = useState(BLANK);
  const [loading, setLoading] = useState(!isNew);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const [inquiries, setInquiries] = useState([]);
  const qrRef = useRef(null);

  const load = useCallback(async () => {
    if (isNew) return;
    setLoading(true);
    try {
      const d = (await api.get(`/cards/${id}`)).data;
      setC(d);
      setForm({ ...BLANK, ...d, socials: { ...BLANK.socials, ...(d.socials || {}) } });
    } catch (_) { setErr("Card not found"); } finally { setLoading(false); }
  }, [id, isNew]);
  useEffect(() => { load(); }, [load]);

  // Inquiries: load + mark-all-read when the tab is opened
  useEffect(() => {
    if (tab !== "inquiries" || isNew) return;
    let on = true;
    api.get(`/cards/${id}/inquiries`).then((r) => on && setInquiries(Array.isArray(r.data) ? r.data : [])).catch(() => {});
    api.post(`/cards/${id}/inquiries/read-all`).catch(() => {});
  }, [tab, id, isNew]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setSocial = (k) => (e) => setForm((f) => ({ ...f, socials: { ...f.socials, [k]: e.target.value } }));

  const pickImage = (handler, logo = false) => async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try { handler(logo ? await logoToDataURL(file) : await fileToDataURL(file)); }
    catch (_) { setErr("Could not read that image — try a smaller one."); }
  };
  const addSlider = pickImage((d) => setForm((f) => ({ ...f, slider_images: [...(f.slider_images || []), d].slice(0, 3) })));
  const rmSlider = (i) => setForm((f) => ({ ...f, slider_images: f.slider_images.filter((_, j) => j !== i) }));
  const addProduct = pickImage((d) => setForm((f) => ({ ...f, products: [...(f.products || []), { name: "", image_base64: d }].slice(0, 12) })));
  const rmProduct = (i) => setForm((f) => ({ ...f, products: f.products.filter((_, j) => j !== i) }));
  const setProductName = (i) => (e) => setForm((f) => ({ ...f, products: f.products.map((p, j) => j === i ? { ...p, name: e.target.value } : p) }));
  const addBlock = () => setForm((f) => ({ ...f, content_blocks: [...(f.content_blocks || []), { heading: "", text: "", image_base64: null }].slice(0, 10) }));
  const rmBlock = (i) => setForm((f) => ({ ...f, content_blocks: f.content_blocks.filter((_, j) => j !== i) }));
  const setBlock = (i, k) => (e) => setForm((f) => ({ ...f, content_blocks: f.content_blocks.map((b, j) => j === i ? { ...b, [k]: e.target.value } : b) }));
  const setBlockImg = (i) => pickImage((d) => setForm((f) => ({ ...f, content_blocks: f.content_blocks.map((b, j) => j === i ? { ...b, image_base64: d } : b) })));

  const save = async () => {
    setErr("");
    if (!form.display_name.trim()) { setErr("Display name is required."); return; }
    setBusy(true);
    try {
      const socials = Object.fromEntries(Object.entries(form.socials || {}).filter(([, v]) => v && v.trim()));
      const payload = {
        ...form,
        socials,
        // keep legacy fields aligned so the vCard download stays correct
        company: form.business_name || null,
        title: form.role || null,
        photo_base64: form.logo_base64 || null,
      };
      if (isNew) {
        const d = (await api.post("/cards", payload)).data;
        nav(`/card/${d.id}?tab=qr`, { replace: true });
      } else {
        const d = (await api.put(`/cards/${id}`, payload)).data;
        setC(d);
        setTab("qr");
      }
    } catch (e) { setErr(e?.response?.data?.detail || "Could not save card"); } finally { setBusy(false); }
  };

  const publicUrl = c ? `${PUBLIC_WEB}/c/${c.qr_id}` : "";
  // Website: a normal download. App: saved in Downloads/Nek Sathi and opened.
  const downloadQr = async () => {
    const canvas = qrRef.current?.querySelector("canvas");
    if (!canvas) return;
    setErr("");
    try {
      const name = `neksathi-card-${(c.business_name || c.display_name || "card").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "card"}.png`;
      await saveFile(canvas.toDataURL("image/png"), name, { mime: "image/png" });
    } catch (e) { setErr(e?.name === "UpdateAppError" ? e.message : "Could not save the QR. Please try again."); }
  };
  // The phone's share sheet (WhatsApp, SMS, email…); copies the link only where there is none.
  const share = async () => {
    try {
      const r = await shareText({ title: c.business_name || c.display_name || "Nek Sathi", url: publicUrl });
      if (r === "copied") { setCopied(true); setTimeout(() => setCopied(false), 1800); }
    } catch (_) { /* closed */ }
  };

  if (loading) return <div className="nkc"><div className="nkc-app"><div className="nkc-center"><div className="nkc-spin" /></div></div></div>;

  return (
    <div className="nkc">
      <div className="nkc-app" data-testid="card-detail-page">
        <div className="nkc-bar">
          <button className="bk" onClick={() => nav("/cards")} aria-label="Back"><ArrowLeft size={18} /></button>
          <h1>{isNew ? "New Card" : "My Card"}</h1>
        </div>

        {!isNew && (
          <div className="nkc-tabs">
            <button className={`nkc-tab${tab === "edit" ? " on" : ""}`} onClick={() => setTab("edit")} data-testid="tab-edit">Edit</button>
            <button className={`nkc-tab${tab === "qr" ? " on" : ""}`} onClick={() => setTab("qr")} data-testid="tab-qr">QR</button>
            <button className={`nkc-tab${tab === "inquiries" ? " on" : ""}`} onClick={() => setTab("inquiries")} data-testid="tab-inquiries">Inquiries</button>
          </div>
        )}

        {/* ----- EDIT ----- */}
        {tab === "edit" && (
          <>
            <div className="nkc-grp">
              <div className="nkc-glabel">Business Info</div>
              <div className="nkc-field"><label>Display Name</label><input className="nkc-input" value={form.display_name} onChange={set("display_name")} placeholder="Sunil Kumar" data-testid="f-display-name" /></div>
              <div className="nkc-field"><label>Business Name</label><input className="nkc-input" value={form.business_name} onChange={set("business_name")} placeholder="Herbveda Naturals" data-testid="f-business-name" /></div>
              <div className="nkc-two">
                <div className="nkc-field"><label>Role</label><input className="nkc-input" value={form.role} onChange={set("role")} placeholder="Founder" /></div>
                <div className="nkc-field"><label>Since (year)</label><input className="nkc-input" value={form.since_year} onChange={set("since_year")} placeholder="2012" /></div>
              </div>
              <div className="nkc-field"><label>Tagline</label><input className="nkc-input" value={form.tagline} onChange={set("tagline")} placeholder="Pure Ayurvedic & Herbal" /></div>
              <div className="nkc-field"><label>Logo</label>
                <label className={`nkc-upload${form.logo_base64 ? " has" : ""}`}>
                  {form.logo_base64 ? <><img src={form.logo_base64} alt="logo" /><button type="button" className="rm" onClick={(e) => { e.preventDefault(); setForm((f) => ({ ...f, logo_base64: null })); }}><X size={13} /></button></>
                    : <><Upload size={20} />Upload your logo</>}
                  <input type="file" accept="image/*" onChange={pickImage((d) => setForm((f) => ({ ...f, logo_base64: d })), true)} data-testid="f-logo" />
                </label>
              </div>
              {/* The picture across the top of the card page. Without one the header is a plain red band. */}
              <div className="nkc-field"><label>Header image (optional)</label>
                <label className={`nkc-upload nkc-upload-wide${form.cover_base64 ? " has" : ""}`}>
                  {form.cover_base64 ? <><img src={form.cover_base64} alt="Header" data-testid="f-cover-preview" /><button type="button" className="rm" aria-label="Remove the header image" onClick={(e) => { e.preventDefault(); setForm((f) => ({ ...f, cover_base64: null })); }} data-testid="f-cover-remove"><X size={13} /></button></>
                    : <><Upload size={20} />Upload a picture for the top of your page</>}
                  <input type="file" accept="image/*" onChange={pickImage((d) => setForm((f) => ({ ...f, cover_base64: d })))} data-testid="f-cover" />
                </label>
                <div className="nkc-hint" style={{ marginTop: 6 }}>A wide picture looks best (for example 1200 × 450). Your logo sits on top of it.</div>
              </div>
            </div>

            <div className="nkc-grp">
              <div className="nkc-glabel">Slider Photos (max 3)</div>
              <div className="nkc-ups">
                {[0, 1, 2].map((i) => {
                  const img = form.slider_images?.[i];
                  return (
                    <label key={i} className={`nkc-upload${img ? " has" : ""}`}>
                      {img ? <><img src={img} alt="" /><button type="button" className="rm" onClick={(e) => { e.preventDefault(); rmSlider(i); }}><X size={13} /></button></>
                        : <><ImageIcon size={18} />{i + 1}</>}
                      {!img && <input type="file" accept="image/*" onChange={addSlider} data-testid={`f-slider-${i}`} />}
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="nkc-grp">
              <div className="nkc-glabel">About · Mission · Vision</div>
              <div className="nkc-field"><label>About Us</label><textarea className="nkc-input" rows={3} value={form.about_us} onChange={set("about_us")} placeholder="Write about your business…" data-testid="f-about" /></div>
              <div className="nkc-field"><label>Our Mission</label><textarea className="nkc-input" rows={2} value={form.mission} onChange={set("mission")} placeholder="Write your mission…" /></div>
              <div className="nkc-field"><label>Our Vision</label><textarea className="nkc-input" rows={2} value={form.vision} onChange={set("vision")} placeholder="Write your vision…" /></div>
            </div>

            <div className="nkc-grp">
              <div className="nkc-glabel">Products / Gallery</div>
              {(form.products || []).map((p, i) => (
                <div className="nkc-blockrow" key={i} style={{ display: "flex", gap: 10, alignItems: "center" }}>
                  <div style={{ width: 54, height: 54, borderRadius: 10, overflow: "hidden", flex: "0 0 auto", background: "#fff" }}>
                    {p.image_base64 && <img src={p.image_base64} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
                  </div>
                  <input className="nkc-input" value={p.name || ""} onChange={setProductName(i)} placeholder="Product name" />
                  <button type="button" className="nkc-mi" onClick={() => rmProduct(i)}><Trash2 size={15} /></button>
                </div>
              ))}
              {(form.products?.length || 0) < 12 && (
                <label className="nkc-addblock"><Plus size={15} /> Add product photo<input type="file" accept="image/*" onChange={addProduct} style={{ display: "none" }} /></label>
              )}
            </div>

            <div className="nkc-grp">
              <div className="nkc-glabel">Content Blocks (image + text)</div>
              {(form.content_blocks || []).map((b, i) => (
                <div className="nkc-blockrow" key={i}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: "#71717F" }}>Block {i + 1}</span>
                    <button type="button" className="nkc-mi" onClick={() => rmBlock(i)}><Trash2 size={14} /></button>
                  </div>
                  <label className={`nkc-upload${b.image_base64 ? " has" : ""}`} style={{ height: b.image_base64 ? 110 : 60, marginBottom: 8 }}>
                    {b.image_base64 ? <><img src={b.image_base64} alt="" /><button type="button" className="rm" onClick={(e) => { e.preventDefault(); setBlock(i, "image_base64")({ target: { value: null } }); }}><X size={13} /></button></>
                      : <><ImageIcon size={18} />Image</>}
                    {!b.image_base64 && <input type="file" accept="image/*" onChange={setBlockImg(i)} />}
                  </label>
                  <input className="nkc-input" value={b.heading || ""} onChange={setBlock(i, "heading")} placeholder="Heading" style={{ marginBottom: 8 }} />
                  <textarea className="nkc-input" rows={2} value={b.text || ""} onChange={setBlock(i, "text")} placeholder="Content…" />
                </div>
              ))}
              {(form.content_blocks?.length || 0) < 10 && (
                <button type="button" className="nkc-addblock" onClick={addBlock}><Plus size={15} /> Add content block</button>
              )}
            </div>

            <div className="nkc-grp">
              <div className="nkc-glabel">Contact & Map</div>
              <div className="nkc-two">
                <div className="nkc-field"><label>Call number</label><input className="nkc-input" value={form.phone} onChange={set("phone")} placeholder="+91 90000 00000" /></div>
                <div className="nkc-field"><label>WhatsApp</label><input className="nkc-input" value={form.whatsapp} onChange={set("whatsapp")} placeholder="+91 90000 00000" /></div>
              </div>
              <div className="nkc-two">
                <div className="nkc-field"><label>Email</label><input className="nkc-input" value={form.email} onChange={set("email")} placeholder="you@email.com" /></div>
                <div className="nkc-field"><label>Website</label><input className="nkc-input" value={form.website} onChange={set("website")} placeholder="https://…" /></div>
              </div>
              <div className="nkc-field"><label>Complete Address</label><textarea className="nkc-input" rows={2} value={form.address} onChange={set("address")} placeholder="Shop / street / city / PIN" /></div>
              <div className="nkc-field"><label>Google Maps link</label><input className="nkc-input" value={form.map_link} onChange={set("map_link")} placeholder="https://maps.google.com/…" /></div>
            </div>

            <div className="nkc-grp">
              <div className="nkc-glabel">Social Links</div>
              <div className="nkc-field"><label>LinkedIn</label><input className="nkc-input" value={form.socials.linkedin} onChange={setSocial("linkedin")} placeholder="linkedin.com/in/…" /></div>
              <div className="nkc-field"><label>Facebook</label><input className="nkc-input" value={form.socials.facebook} onChange={setSocial("facebook")} placeholder="facebook.com/…" /></div>
              <div className="nkc-field"><label>Instagram</label><input className="nkc-input" value={form.socials.instagram} onChange={setSocial("instagram")} placeholder="instagram.com/…" /></div>
            </div>

            <div className="nkc-grp">
              <div className="nkc-glabel">Status</div>
              <div className="nkc-field">
                <select className="nkc-input" value={form.status} onChange={set("status")} data-testid="f-status">
                  <option value="active">Active (public)</option>
                  <option value="draft">Draft (not published)</option>
                </select>
              </div>
            </div>

            {err && <p className="nkc-err" data-testid="card-error">{err}</p>}
            <div className="nkc-savebar">
              <button className="nkc-savebtn" onClick={save} disabled={busy} data-testid="card-save">
                <Save size={18} /> {busy ? "Saving…" : isNew ? "Save & Generate QR" : "Save changes"}
              </button>
            </div>
          </>
        )}

        {/* ----- QR ----- */}
        {tab === "qr" && c && (
          <div className="nkc-qrcard" data-testid="card-qr">
            <div className="nkc-qrtitle">{c.business_name || c.display_name}</div>
            <div className="nkc-qrsub">{c.display_name} · Digital Card</div>
            <div className="nkc-qrbox" ref={qrRef}>
              <QRCodeCanvas value={publicUrl} size={420} level="H" marginSize={3}
                imageSettings={{ src: "/website/logo-icon.png", height: 78, width: 78, excavate: true }} />
            </div>
            <div className="nkc-urlpill">{publicUrl}</div>
            {err && <p className="nkc-err" data-testid="qr-error">{err}</p>}
            <div className="nkc-qracts">
              <button className="b b-primary" onClick={downloadQr} data-testid="qr-download"><Download size={16} /> Download</button>
              <button className="b b-ghost" onClick={share} data-testid="qr-share">{copied ? <><Check size={16} /> Copied</> : <><Share2 size={16} /> Share</>}</button>
            </div>
            <a className="nkc-hint" href={publicUrl} target="_blank" rel="noreferrer" style={{ display: "inline-flex", gap: 5, alignItems: "center", color: "#A90E2E", textDecoration: "none" }}>
              <ExternalLink size={13} /> Preview website
            </a>
            <p className="nkc-hint">Put this QR on your card, shop or vehicle. Anyone who scans it with a phone camera sees your website.</p>
          </div>
        )}

        {/* ----- INQUIRIES ----- */}
        {tab === "inquiries" && (
          inquiries.length === 0 ? (
            <div className="nkc-empty"><p>No enquiry yet. When a visitor fills the form on your website, it shows here.</p></div>
          ) : inquiries.map((q) => {
            const wa = (q.phone || "").replace(/[^\d]/g, "");
            return (
              <div className="nkc-inq" key={q.id} data-testid={`inquiry-${q.id}`}>
                {!q.is_read && <span className="new">NEW</span>}
                <div className="top">
                  <div className="av">{(q.name?.[0] || "?").toUpperCase()}</div>
                  <div><div className="nm">{q.name}</div>{q.phone && <div className="ph">{q.phone}</div>}</div>
                </div>
                <div className="msg">{q.message}</div>
                {q.phone && (
                  <div className="cta">
                    <a className="b-wa" href={`https://wa.me/${wa.length >= 10 ? (wa.length === 10 ? "91" + wa : wa) : wa}`} target="_blank" rel="noreferrer">WhatsApp</a>
                    <a className="b-cl" href={`tel:${q.phone}`}>Call</a>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
