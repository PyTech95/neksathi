// Public blog: the list of published posts and one post. Written by the
// content admin in the admin panel.
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { API } from "@/lib/api";
import { day } from "@/lib/money";
import PostBody from "@/lib/postBody";
import { ArrowLeft, Newspaper } from "lucide-react";

const getJson = (path) => fetch(`${API}${path}`).then((r) => (r.ok ? r.json() : Promise.reject(r.status)));

export function BlogList() {
  const [items, setItems] = useState(null);
  useEffect(() => { document.title = "Blog · Nek Sathi"; getJson("/blog/posts").then((d) => setItems(d.items || [])).catch(() => setItems([])); }, []);
  return (
    <div className="page" data-testid="blog-page">
      <div className="container-nk" style={{ maxWidth: 980 }}>
        <h1 className="nk-title" style={{ marginBottom: 6 }}><Newspaper size={28} /> <span>Nek Sathi <span className="neon">blog</span></span></h1>
        <p className="muted" style={{ marginBottom: 20 }}>Safety tips, product news and stories.</p>
        {items === null ? <div className="spinner" /> : items.length === 0 ? (
          <div className="glass card-pad" style={{ textAlign: "center", padding: 34 }} data-testid="blog-empty"><p className="muted">No posts yet. Please come back soon.</p></div>
        ) : (
          <div className="nk-cardgrid">
            {items.map((p) => (
              <Link key={p.id} to={`/blog/${p.slug}`} className="glass" style={{ borderRadius: 18, overflow: "hidden", textDecoration: "none", color: "inherit", display: "block" }} data-testid={`blog-card-${p.slug}`}>
                {p.cover_image && <img src={p.cover_image} alt="" style={{ width: "100%", height: 170, objectFit: "cover", display: "block" }} loading="lazy" />}
                <div style={{ padding: 18 }}>
                  <h2 style={{ fontSize: 19, lineHeight: 1.3 }}>{p.title}</h2>
                  {p.excerpt && <p className="muted" style={{ fontSize: 14, marginTop: 6 }}>{p.excerpt}</p>}
                  <p className="muted" style={{ fontSize: 12.5, marginTop: 10 }}>{day(p.published_at)}</p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function BlogPost() {
  const { slug } = useParams();
  const [p, setP] = useState(null);
  useEffect(() => { setP(null); getJson(`/blog/posts/${slug}`).then((d) => { setP(d); document.title = `${d.title} · Nek Sathi`; }).catch(() => setP({ missing: true })); }, [slug]);
  return (
    <div className="page" data-testid="blog-post-page">
      <div className="container-nk" style={{ maxWidth: 760 }}>
        <Link to="/blog" className="nav-link" style={{ display: "inline-flex", gap: 6, marginBottom: 12 }}><ArrowLeft size={16} /> All posts</Link>
        {p === null ? <div className="spinner" /> : p.missing ? (
          <div className="glass card-pad" style={{ textAlign: "center", padding: 34 }} data-testid="blog-missing"><h2 style={{ fontSize: 20 }}>This post is not available</h2><p className="muted">It may have been removed.</p></div>
        ) : (
          <article>
            <h1 style={{ fontSize: 34, lineHeight: 1.2 }} data-testid="blog-post-title">{p.title}</h1>
            <p className="muted" style={{ margin: "8px 0 16px", fontSize: 13.5 }}>{day(p.published_at)}{p.author_name ? ` · ${p.author_name}` : ""}</p>
            {p.cover_image && <img src={p.cover_image} alt="" style={{ width: "100%", borderRadius: 18, marginBottom: 18, display: "block" }} />}
            <PostBody text={p.body} />
            {(p.tags || []).length > 0 && <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 20 }}>{p.tags.map((t) => <span key={t} className="pill pill-muted">{t}</span>)}</div>}
          </article>
        )}
      </div>
    </div>
  );
}
