// The green WhatsApp button on every website page.
// "Job / Career" and "General enquiry" open a short form. A sent form is saved
// for the admin Enquiries page and the team gets an email / WhatsApp alert
// (set by the Super Admin). After sending, the visitor can also continue on
// WhatsApp with the same details already typed.
import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import api from '../lib/api';

const BUILT_IN_NUMBER = (process.env.REACT_APP_WHATSAPP || '').replace(/[^\d]/g, '');
const GREEN = '#128C7E';
const JOBS = ['Sales / field executive', 'Telecaller / customer support', 'Office / admin', 'Software / IT', 'Marketing / social media', 'Delivery / installation', 'Other'];
const EXPERIENCE = ['Fresher', 'Less than 1 year', '1–3 years', '3–5 years', 'More than 5 years'];
const EMPTY = { name: '', phone: '', email: '', city: '', position: '', experience: '', message: '', website: '' };

const S = {
  item: { display: 'flex', alignItems: 'center', gap: 10, padding: '11px 12px', borderRadius: 10, color: '#111', textDecoration: 'none', fontWeight: 600, fontSize: 14.5, width: '100%', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' },
  label: { display: 'block', fontSize: 12.5, fontWeight: 600, color: '#444', margin: '10px 0 4px' },
  input: { width: '100%', boxSizing: 'border-box', padding: '10px 12px', border: '1px solid #d5d5dd', borderRadius: 10, fontSize: 14.5, color: '#111', background: '#fff', fontFamily: 'inherit' },
  primary: { width: '100%', marginTop: 14, padding: '12px 14px', border: 'none', borderRadius: 999, background: '#e92546', color: '#fff', fontWeight: 700, fontSize: 15, cursor: 'pointer', fontFamily: 'inherit' },
  wa: { display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, width: '100%', boxSizing: 'border-box', marginTop: 10, padding: '11px 14px', borderRadius: 999, background: '#25D366', color: '#fff', fontWeight: 700, fontSize: 14.5, textDecoration: 'none' },
  ghost: { width: '100%', marginTop: 8, padding: '10px 14px', border: '1px solid #d5d5dd', borderRadius: 999, background: '#fff', color: '#111', fontWeight: 600, fontSize: 14, cursor: 'pointer', fontFamily: 'inherit' },
};

const WaIcon = ({ size = 18, color = '#fff' }) => (
  <svg viewBox="0 0 32 32" width={size} height={size} fill={color} aria-hidden="true"><path d="M16 .4C7.4.4.5 7.3.5 15.9c0 2.8.7 5.4 2 7.7L.4 31.6l8.2-2.1c2.2 1.2 4.8 1.9 7.4 1.9 8.6 0 15.5-6.9 15.5-15.5S24.6.4 16 .4zm0 28.3c-2.4 0-4.6-.6-6.5-1.8l-.5-.3-4.9 1.3 1.3-4.8-.3-.5c-1.3-2-2-4.4-2-6.9C3.2 8.8 8.9 3.1 16 3.1S28.8 8.8 28.8 15.9 23.1 28.7 16 28.7zm7.1-9.6c-.4-.2-2.3-1.1-2.6-1.3-.3-.1-.6-.2-.8.2-.2.4-.9 1.3-1.1 1.5-.2.2-.4.3-.8.1-.4-.2-1.6-.6-3.1-1.9-1.1-1-1.9-2.3-2.1-2.6-.2-.4 0-.6.2-.7.2-.2.4-.4.5-.6.2-.2.2-.4.4-.6.1-.2.1-.5 0-.6-.1-.2-.8-2-1.2-2.7-.3-.7-.6-.6-.8-.6h-.7c-.2 0-.6.1-.9.4-.3.4-1.2 1.2-1.2 2.9s1.2 3.4 1.4 3.6c.2.2 2.5 3.8 6 5.3.8.4 1.5.6 2 .7.8.3 1.6.2 2.2.1.7-.1 2.3-.9 2.6-1.8.3-.9.3-1.6.2-1.8-.1-.1-.3-.2-.7-.4z" /></svg>
);

const digits = (v) => String(v || '').replace(/\D/g, '');
const tenDigits = (v) => { const d = digits(v); return d.length === 12 && d.startsWith('91') ? d.slice(2) : d; };
const pretty = (d) => (d.length === 10 ? `${d.slice(0, 5)} ${d.slice(5)}` : d);

function waText(kind, f) {
  const parts = [`Hi Nek Sathi, I just sent a ${kind === 'job' ? 'job' : 'general'} enquiry on your website.`, `Name: ${f.name.trim()}`, `Mobile: ${pretty(tenDigits(f.phone))}`];
  if (f.city.trim()) parts.push(`City: ${f.city.trim()}`);
  if (kind === 'job' && f.position) parts.push(`Job: ${f.position}`);
  if (kind === 'job' && f.experience) parts.push(`Experience: ${f.experience}`);
  if (f.message.trim()) parts.push(f.message.trim());
  return parts.join('\n');
}

export default function EnquiryWidget() {
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState('menu');     // menu | general | job | done
  const [sentKind, setSentKind] = useState('');
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [number, setNumber] = useState(BUILT_IN_NUMBER);

  // The chat number set by the admin (falls back to the number built into the website).
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    api.get('/public/app-config').then((r) => { const n = digits(r.data?.whatsapp_chat); if (live && n) setNumber(n.length === 10 ? `91${n}` : n); }).catch(() => {});
    return () => { live = false; };
  }, [open]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const start = (kind) => { setError(''); setView(kind); };
  const close = () => { setOpen(false); if (view === 'done') { setView('menu'); setForm(EMPTY); } };
  const waLink = (text) => (number ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : null);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError('');
    const kind = view;
    const phone = tenDigits(form.phone);
    if (!form.name.trim()) { setError('Please write your name.'); return; }
    if (phone.length !== 10 || !/^[6-9]/.test(phone)) { setError('Please enter a valid 10-digit mobile number.'); return; }
    if (kind === 'general' && form.message.trim().length < 5) { setError('Please write your question (at least 5 letters).'); return; }
    if (kind === 'job' && !form.position) { setError('Please choose the job you are looking for.'); return; }
    setBusy(true);
    try {
      const { data } = await api.post('/enquiries', {
        kind, name: form.name.trim(), phone, email: form.email.trim() || null, city: form.city.trim() || null,
        position: kind === 'job' ? form.position || null : null, experience: kind === 'job' ? form.experience || null : null,
        message: form.message.trim() || null, page: pathname, website: form.website || null,
      }, { timeout: 15000 });
      if (data?.ok !== true) { setError('Your enquiry could not be confirmed. Please try again.'); return; }
      setSentKind(kind); setView('done');
    } catch (err) {
      const d = err?.response?.data?.detail;
      setError(err?.response?.status === 429 ? 'Please wait a little before sending another enquiry.'
        : typeof d === 'string' ? d : Array.isArray(d) && /email/i.test(JSON.stringify(d)) ? 'Please check the email address, or leave it empty.'
          : err?.response ? 'Your enquiry could not be sent. Please check your details.' : 'No internet connection. Your enquiry was not sent. Please try again.');
    } finally { setBusy(false); }
  };

  const header = (title, sub, back) => (
    <div style={{ background: GREEN, color: '#fff', padding: '12px 14px', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 10 }}>
      {back && <button type="button" onClick={() => { setError(''); setView('menu'); }} aria-label="Back" data-testid="enq-back" style={{ background: 'rgba(255,255,255,.15)', border: 'none', color: '#fff', width: 30, height: 30, borderRadius: 8, cursor: 'pointer', fontSize: 18, lineHeight: 1 }}>‹</button>}
      <div style={{ flex: 1, minWidth: 0 }}>{title}{sub && <div style={{ fontWeight: 400, fontSize: 12, opacity: 0.9 }}>{sub}</div>}</div>
      <button type="button" onClick={close} aria-label="Close" data-testid="enq-close" style={{ background: 'none', border: 'none', color: '#fff', fontSize: 22, cursor: 'pointer', lineHeight: 1 }}>×</button>
    </div>
  );

  const job = view === 'job';
  const done = view === 'done';
  const sentWa = done ? waLink(waText(sentKind, form)) : null;
  const directWa = waLink('Hi Nek Sathi, I have a question.');

  return (
    <div style={{ position: 'fixed', right: 18, bottom: 18, zIndex: 900 }} data-testid="wa-widget">
      {open && (
        <div role="dialog" aria-label="Contact Nek Sathi" style={{ marginBottom: 12, background: '#fff', color: '#111', borderRadius: 16, boxShadow: '0 12px 40px rgba(0,0,0,.25)', overflow: 'hidden', width: 310, maxWidth: 'calc(100vw - 36px)', maxHeight: 'calc(100vh - 110px)', display: 'flex', flexDirection: 'column' }}>
          {view === 'menu' && header('Chat with Nek Sathi', 'Job · Enquiry · Partnership')}
          {(view === 'general' || job) && header(job ? 'Job / Career' : 'General enquiry', 'We usually reply within one working day', true)}
          {done && header('Thank you!', null)}
          <div style={{ padding: view === 'menu' ? 8 : '6px 14px 14px', overflowY: 'auto' }}>
            {view === 'menu' && (
              <>
                <button type="button" style={S.item} onClick={() => start('job')} data-testid="wa-item-job"><span style={{ fontSize: 20 }}>💼</span> Job / Career</button>
                <button type="button" style={S.item} onClick={() => start('general')} data-testid="wa-item-general"><span style={{ fontSize: 20 }}>❓</span> General enquiry</button>
                <Link to="/partner" style={S.item} onClick={() => setOpen(false)} data-testid="wa-item-partner"><span style={{ fontSize: 20 }}>🤝</span> Become a Partner</Link>
                {directWa && (
                  <a href={directWa} target="_blank" rel="noreferrer" onClick={() => setOpen(false)} data-testid="wa-direct"
                    style={{ ...S.item, color: GREEN, fontSize: 13.5, borderTop: '1px solid #eee', borderRadius: 0, marginTop: 4, paddingTop: 12 }}>
                    <WaIcon size={18} color={GREEN} /> Just chat on WhatsApp
                  </a>
                )}
              </>
            )}

            {(view === 'general' || job) && (
              <form onSubmit={submit} noValidate data-testid="enq-form">
                <label style={S.label} htmlFor="enq-name">Your name *</label>
                <input id="enq-name" style={S.input} value={form.name} onChange={set('name')} maxLength={80} autoComplete="name" data-testid="enq-name" />
                <label style={S.label} htmlFor="enq-phone">Mobile number *</label>
                <input id="enq-phone" style={S.input} value={form.phone} onChange={set('phone')} type="tel" inputMode="numeric" maxLength={14} autoComplete="tel" placeholder="10-digit mobile" data-testid="enq-phone" />
                {job && (
                  <>
                    <label style={S.label} htmlFor="enq-position">Which job? *</label>
                    <select id="enq-position" style={S.input} value={form.position} onChange={set('position')} data-testid="enq-position">
                      <option value="">Choose…</option>
                      {JOBS.map((j) => <option key={j} value={j}>{j}</option>)}
                    </select>
                    <label style={S.label} htmlFor="enq-exp">Experience</label>
                    <select id="enq-exp" style={S.input} value={form.experience} onChange={set('experience')} data-testid="enq-experience">
                      <option value="">Choose…</option>
                      {EXPERIENCE.map((x) => <option key={x} value={x}>{x}</option>)}
                    </select>
                  </>
                )}
                <label style={S.label} htmlFor="enq-city">City</label>
                <input id="enq-city" style={S.input} value={form.city} onChange={set('city')} maxLength={80} autoComplete="address-level2" data-testid="enq-city" />
                <label style={S.label} htmlFor="enq-email">Email (optional)</label>
                <input id="enq-email" style={S.input} value={form.email} onChange={set('email')} type="email" maxLength={254} autoComplete="email" data-testid="enq-email" />
                <label style={S.label} htmlFor="enq-message">{job ? 'Anything else? (optional)' : 'Your question *'}</label>
                <textarea id="enq-message" style={{ ...S.input, minHeight: 74, resize: 'vertical' }} value={form.message} onChange={set('message')} maxLength={2000} data-testid="enq-message"
                  placeholder={job ? 'For example: when you can join' : 'How can we help you?'} />
                {/* Hidden from people; robots fill it, and such a message is dropped. */}
                <input type="text" name="website" value={form.website} onChange={set('website')} tabIndex={-1} autoComplete="off" aria-hidden="true"
                  style={{ position: 'absolute', left: -9999, width: 1, height: 1, opacity: 0 }} />
                {error && <p role="alert" style={{ color: '#c2183a', fontSize: 13, margin: '10px 0 0' }} data-testid="enq-error">{error}</p>}
                <button type="submit" style={{ ...S.primary, opacity: busy ? 0.7 : 1 }} disabled={busy} data-testid="enq-send">{busy ? 'Sending…' : 'Send'}</button>
              </form>
            )}

            {done && (
              <div style={{ textAlign: 'center', padding: '10px 2px 2px' }} data-testid="enq-done">
                <div style={{ fontSize: 40, lineHeight: 1 }}>✅</div>
                <p style={{ fontSize: 15, fontWeight: 700, margin: '10px 0 4px' }}>Your enquiry has reached our team.</p>
                <p style={{ fontSize: 13.5, color: '#555', margin: 0 }}>We will call you on {pretty(tenDigits(form.phone))}.</p>
                {sentWa && (
                  <a href={sentWa} target="_blank" rel="noreferrer" style={S.wa} data-testid="enq-whatsapp"><WaIcon /> Also send it on WhatsApp</a>
                )}
                <button type="button" style={S.ghost} onClick={close} data-testid="enq-done-close">Close</button>
              </div>
            )}
          </div>
        </div>
      )}
      <button type="button" aria-label="Chat on WhatsApp" aria-expanded={open} onClick={() => (open ? close() : setOpen(true))} data-testid="wa-widget-btn"
        style={{ width: 58, height: 58, borderRadius: '50%', background: '#25D366', border: 'none', boxShadow: '0 8px 24px rgba(0,0,0,.25)', cursor: 'pointer', display: 'grid', placeItems: 'center', marginLeft: 'auto' }}>
        <WaIcon size={31} />
      </button>
    </div>
  );
}
