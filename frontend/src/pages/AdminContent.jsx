// Content (blog posts, social media links, FAQs) for an admin with the
// "Content" right.
import { useCallback, useEffect, useState } from "react";
import api from "@/lib/api";
import { day, errText } from "@/lib/money";
import AdminModal from "@/components/AdminModal";
import PostBody from "@/lib/postBody";
import { Newspaper, Plus, Pencil, Trash2, Eye, Save, Share2, HelpCircle, Image as ImageIcon, Info, ExternalLink } from "lucide-react";

const TABS = [["blog", "Blog posts", Newspaper], ["social", "Social links", Share2], ["faq", "FAQs", HelpCircle]];
const SOCIAL = [["facebook", "Facebook"], ["instagram", "Instagram"], ["youtube", "YouTube"], ["x", "X (Twitter)"], ["linkedin", "LinkedIn"], ["whatsapp", "WhatsApp channel"]];
const EMPTY_POST = { title: "", excerpt: "", body: "", cover_image: "", tags: "", status: "draft" };
const EMPTY_FAQ = { question: "", answer: "", category: "", order: 0, active: true };

// Shrink a chosen picture in the browser so the cover stays small.
function shrink(file, max = 1200) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", 0.82));
    };
    img.onerror = () => reject(new Error("This file is not a picture."));
    img.src = URL.createObjectURL(file);
  });
}

export default function AdminContent() {
  const [tab, setTab] = useState("blog");
  const [posts, setPosts] = useState(null);
  const [post, setPost] = useState(null);         // post being written (pop-up)
  const [preview, setPreview] = useState(false);
  const [social, setSocial] = useState(null);
  const [faqs, setFaqs] = useState(null);
  const [faq, setFaq] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  const loadPosts = useCallback(() => api.get("/admin/blog/posts").then((r) => setPosts(r.data.items)).catch(() => setPosts([])), []);
  const loadFaqs = useCallback(() => api.get("/admin/faqs").then((r) => setFaqs(r.data || [])).catch(() => setFaqs([])), []);
  useEffect(() => { loadPosts(); loadFaqs(); api.get("/admin/social").then((r) => setSocial(r.data)).catch(() => setSocial({})); }, [loadPosts, loadFaqs]);

  const run = async (fn, okMsg, after) => {
    setBusy(true); setErr("");
    try { await fn(); setMsg(okMsg); after?.(); } catch (e) { setErr(errText(e, "Could not save. Please try again.")); } finally { setBusy(false); }
  };
  const savePost = (status) => run(() => {
    const body = { title: post.title, excerpt: post.excerpt || null, body: post.body, cover_image: post.cover_image || null, status,
      tags: (post.tags || "").split(",").map((t) => t.trim()).filter(Boolean) };
    return post.id ? api.put(`/admin/blog/posts/${post.id}`, body) : api.post("/admin/blog/posts", body);
  }, status === "published" ? "Post published. It is now on the website." : "Saved as a draft. It is not public yet.", () => { setPost(null); loadPosts(); });
  const delPost = (p) => { if (window.confirm(`Delete "${p.title}"? This cannot be undone.`)) run(() => api.delete(`/admin/blog/posts/${p.id}`), "Post deleted.", loadPosts); };
  const pickCover = async (e) => {
    const f = e.target.files?.[0]; if (!f) return;
    try { setPost({ ...post, cover_image: await shrink(f) }); } catch (e2) { setErr(e2.message); }
  };
  const saveSocial = (e) => { e.preventDefault(); run(() => api.put("/admin/social", social), "Social links saved. They show in the website footer."); };
  const saveFaq = (e) => {
    e.preventDefault();
    const body = { ...faq, category: faq.category || null, order: Number(faq.order) || 0 };
    run(() => (faq.id ? api.put(`/admin/faqs/${faq.id}`, body) : api.post("/admin/faqs", body)), "FAQ saved.", () => { setFaq(null); loadFaqs(); });
  };
  const delFaq = (f) => { if (window.confirm("Delete this FAQ?")) run(() => api.delete(`/admin/faqs/${f.id}`), "FAQ deleted.", loadFaqs); };

  return (
    <div className="page" data-testid="admin-content-page">
      <div className="container-nk" style={{ maxWidth: 980 }}>
        <h1 className="nk-title" style={{ marginBottom: 6 }}><Newspaper size={26} /> <span>Blog and <span className="neon">social</span></span></h1>
        <p className="muted" style={{ marginBottom: 14 }}>Write posts for the website, set the social media links and keep the FAQs up to date.</p>
        <div className="admin-seg" style={{ marginBottom: 16, display: "inline-flex" }}>
          {TABS.map(([k, label]) => <button key={k} type="button" className={tab === k ? "on" : ""} onClick={() => { setTab(k); setMsg(""); setErr(""); }} data-testid={`content-tab-${k}`}>{label}</button>)}
        </div>
        {msg && <div className="nk-banner ok" data-testid="content-msg"><Info size={18} /> <span>{msg}</span></div>}
        {err && !post && !faq && <p style={{ color: "var(--danger)", marginBottom: 10 }}>{err}</p>}

        {tab === "blog" && (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
              <a href="/blog" target="_blank" rel="noreferrer" className="btn btn-ghost btn-sm" data-testid="content-open-blog"><ExternalLink size={14} /> Open the blog</a>
              <button className="btn btn-primary" onClick={() => { setErr(""); setPreview(false); setPost({ ...EMPTY_POST }); }} data-testid="post-new"><Plus size={18} /> New post</button>
            </div>
            {posts === null ? <div className="spinner" /> : posts.length === 0 ? (
              <div className="glass card-pad" style={{ textAlign: "center", padding: 34 }} data-testid="posts-empty"><Newspaper size={32} className="muted" style={{ margin: "0 auto" }} /><h3 style={{ fontSize: 18, margin: "10px 0 6px" }}>No posts yet</h3><p className="muted">Write your first post. Save it as a draft, then publish when it is ready.</p></div>
            ) : posts.map((p) => (
              <div key={p.id} className="glass card-pad" style={{ padding: 16, marginBottom: 10, display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }} data-testid={`post-row-${p.id}`}>
                {p.cover_image ? <img src={p.cover_image} alt="" style={{ width: 84, height: 60, objectFit: "cover", borderRadius: 10 }} /> : <div style={{ width: 84, height: 60, borderRadius: 10, background: "rgba(127,127,127,.14)", display: "grid", placeItems: "center" }}><ImageIcon size={20} className="muted" /></div>}
                <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                  <b style={{ fontSize: 15.5 }}>{p.title}</b>
                  <div className="muted" style={{ fontSize: 12.5 }}>{p.status === "published" ? `Published ${day(p.published_at)}` : `Draft · last saved ${day(p.updated_at)}`}{p.author_name ? ` · ${p.author_name}` : ""}</div>
                </div>
                <span className={`pill ${p.status === "published" ? "pill-ok" : "pill-warn"}`}>{p.status === "published" ? "Published" : "Draft"}</span>
                <div style={{ display: "flex", gap: 8 }}>
                  {p.status === "published" && <a className="btn btn-ghost btn-sm" href={`/blog/${p.slug}`} target="_blank" rel="noreferrer" data-testid={`post-view-${p.id}`}><Eye size={14} /> View</a>}
                  <button className="btn btn-ghost btn-sm" onClick={() => { setErr(""); setPreview(false); setPost({ ...p, excerpt: p.excerpt || "", cover_image: p.cover_image || "", tags: (p.tags || []).join(", ") }); }} data-testid={`post-edit-${p.id}`}><Pencil size={14} /> Edit</button>
                  <button className="btn btn-ghost btn-sm" style={{ color: "var(--danger)" }} onClick={() => delPost(p)} data-testid={`post-del-${p.id}`}><Trash2 size={14} /></button>
                </div>
              </div>
            ))}
          </>
        )}

        {tab === "social" && social && (
          <form className="glass card-pad" style={{ padding: 22, maxWidth: 620 }} onSubmit={saveSocial} data-testid="social-form">
            <p className="muted" style={{ fontSize: 13.5, marginBottom: 12 }}>Paste the full address of each page. Leave a box empty to hide that icon. They show at the bottom of the website.</p>
            {SOCIAL.map(([k, label]) => (
              <div className="field" key={k}><label>{label}</label><input className="input" type="url" value={social[k] || ""} onChange={(e) => setSocial({ ...social, [k]: e.target.value })} placeholder="https://" data-testid={`social-${k}`} /></div>
            ))}
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }} data-testid="social-error">{err}</p>}
            <button className="btn btn-primary" disabled={busy} data-testid="social-save"><Save size={16} /> {busy ? "Saving…" : "Save links"}</button>
          </form>
        )}

        {tab === "faq" && (
          <>
            <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 12 }}><button className="btn btn-primary" onClick={() => { setErr(""); setFaq({ ...EMPTY_FAQ, order: (faqs?.length || 0) + 1 }); }} data-testid="faq-new"><Plus size={18} /> New FAQ</button></div>
            {faqs === null ? <div className="spinner" /> : faqs.length === 0 ? <p className="muted">No FAQs yet.</p> : faqs.map((f) => (
              <div key={f.id} className="glass card-pad" style={{ padding: 16, marginBottom: 10, opacity: f.active === false ? 0.6 : 1 }} data-testid={`faq-row-${f.id}`}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start" }}>
                  <div style={{ minWidth: 0 }}><b>{f.question}</b><p className="muted" style={{ fontSize: 13.5, marginTop: 4, whiteSpace: "pre-wrap" }}>{f.answer}</p>
                    <span className="muted" style={{ fontSize: 12 }}>{f.category || "General"}{f.active === false ? " · hidden" : ""}</span></div>
                  <div style={{ display: "flex", gap: 8, flex: "0 0 auto" }}>
                    <button className="btn btn-ghost btn-sm" onClick={() => { setErr(""); setFaq({ ...EMPTY_FAQ, ...f, category: f.category || "" }); }} data-testid={`faq-edit-${f.id}`}><Pencil size={14} /></button>
                    <button className="btn btn-ghost btn-sm" style={{ color: "var(--danger)" }} onClick={() => delFaq(f)} data-testid={`faq-del-${f.id}`}><Trash2 size={14} /></button>
                  </div>
                </div>
              </div>
            ))}
          </>
        )}
      </div>

      {post && (
        <AdminModal title={post.id ? "Edit post" : "New post"} sub="Blank line = new paragraph. Start a line with ## for a heading, or - for a bullet." onClose={() => setPost(null)} testid="post-modal" width={720}>
          <div className="admin-seg" style={{ marginBottom: 12, display: "inline-flex" }}>
            <button type="button" className={!preview ? "on" : ""} onClick={() => setPreview(false)} data-testid="post-tab-write">Write</button>
            <button type="button" className={preview ? "on" : ""} onClick={() => setPreview(true)} data-testid="post-tab-preview">Preview</button>
          </div>
          {preview ? (
            <div data-testid="post-preview">
              <h1 style={{ fontSize: 26, lineHeight: 1.2, marginBottom: 10 }}>{post.title || "Title"}</h1>
              {post.cover_image && <img src={post.cover_image} alt="" style={{ width: "100%", borderRadius: 14, marginBottom: 14, display: "block" }} />}
              <PostBody text={post.body} />
            </div>
          ) : (
            <>
              <div className="field"><label>Title</label><input className="input" value={post.title} onChange={(e) => setPost({ ...post, title: e.target.value })} maxLength={140} placeholder="5 ways a QR sticker keeps your car safe" data-testid="post-title" /></div>
              <div className="field"><label>Short summary (shown on the blog list)</label><input className="input" value={post.excerpt} onChange={(e) => setPost({ ...post, excerpt: e.target.value })} maxLength={300} data-testid="post-excerpt" /></div>
              <div className="field"><label>Post</label><textarea className="input" rows={11} value={post.body} onChange={(e) => setPost({ ...post, body: e.target.value })} placeholder={"Write here...\n\n## A heading\n- a point\n- another point"} data-testid="post-body" /></div>
              <div className="field"><label>Cover picture (optional)</label>
                <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
                  {post.cover_image && <img src={post.cover_image} alt="" style={{ width: 110, height: 70, objectFit: "cover", borderRadius: 10 }} />}
                  <label className="btn btn-ghost btn-sm" style={{ cursor: "pointer" }}><ImageIcon size={14} /> {post.cover_image ? "Change picture" : "Choose picture"}<input type="file" accept="image/*" hidden onChange={pickCover} data-testid="post-cover" /></label>
                  {post.cover_image && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPost({ ...post, cover_image: "" })}>Remove</button>}
                </div></div>
              <div className="field"><label>Tags (optional, separate with commas)</label><input className="input" value={post.tags} onChange={(e) => setPost({ ...post, tags: e.target.value })} placeholder="Safety, Car QR" data-testid="post-tags" /></div>
            </>
          )}
          {err && <p style={{ color: "var(--danger)", fontSize: 13, margin: "8px 0" }} data-testid="post-error">{err}</p>}
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 12 }}>
            <button type="button" className="btn btn-ghost" disabled={busy || post.title.trim().length < 3 || !post.body.trim()} onClick={() => savePost("draft")} data-testid="post-save-draft"><Save size={16} /> Save draft</button>
            <button type="button" className="btn btn-primary" style={{ flex: 1, justifyContent: "center" }} disabled={busy || post.title.trim().length < 3 || !post.body.trim()} onClick={() => savePost("published")} data-testid="post-publish">{busy ? "Saving…" : post.status === "published" ? "Save and keep published" : "Publish on the website"}</button>
          </div>
        </AdminModal>
      )}

      {faq && (
        <AdminModal title={faq.id ? "Edit FAQ" : "New FAQ"} onClose={() => setFaq(null)} testid="faq-modal" width={520}>
          <form onSubmit={saveFaq}>
            <div className="field"><label>Question</label><input className="input" value={faq.question} onChange={(e) => setFaq({ ...faq, question: e.target.value })} required maxLength={200} data-testid="faq-question" /></div>
            <div className="field"><label>Answer</label><textarea className="input" rows={5} value={faq.answer} onChange={(e) => setFaq({ ...faq, answer: e.target.value })} required maxLength={2000} data-testid="faq-answer" /></div>
            <div className="grid grid-2">
              <div className="field"><label>Group (optional)</label><input className="input" value={faq.category} onChange={(e) => setFaq({ ...faq, category: e.target.value })} placeholder="Payments" data-testid="faq-category" /></div>
              <div className="field"><label>Position in the list</label><input className="input" inputMode="numeric" value={faq.order} onChange={(e) => setFaq({ ...faq, order: e.target.value.replace(/\D/g, "") })} data-testid="faq-order" /></div>
            </div>
            <label style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12, cursor: "pointer" }}><input type="checkbox" checked={faq.active !== false} onChange={(e) => setFaq({ ...faq, active: e.target.checked })} data-testid="faq-active" /> Show this FAQ to customers</label>
            {err && <p style={{ color: "var(--danger)", fontSize: 13, marginBottom: 10 }}>{err}</p>}
            <button className="btn btn-primary btn-block" disabled={busy} data-testid="faq-save">{busy ? "Saving…" : "Save FAQ"}</button>
          </form>
        </AdminModal>
      )}
    </div>
  );
}
