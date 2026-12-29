import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Plus, X, Search } from 'lucide-react';
import { pictures, rpc } from './api.js';
import { Badge, shrink } from './badges.jsx';
import { DEVICES, Ribbon, validRibbon } from './ribbon.jsx';

export const MEDAL_GROUPS = { gallantry: 'Gallantry', order: 'Orders and decorations', campaign: 'Deployment medals', international: 'UN and NATO medals', service: 'Distinguished and special service', commemorative: 'Jubilee and coronation', long_service: 'Long service' };

export const App = createContext(null);
export const useApp = () => useContext(App);
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1).replaceAll('_', ' ') : '');
export const date = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '–');
export const time = (d) => (d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '–');
export const today = () => new Date().toLocaleDateString('en-CA');
export function serviceLength(from, to) {
  const a = new Date(String(from).slice(0, 10)), b = to ? new Date(String(to).slice(0, 10)) : new Date(today());
  let m = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth(); if (b.getDate() < a.getDate()) m--;
  const y = Math.floor(m / 12), r = m % 12, p = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (m < 1) return p(Math.max(0, Math.round((b - a) / 864e5)), 'day');
  return [y && p(y, 'year'), r && p(r, 'month')].filter(Boolean).join(', ');
}

export function useData(fn, deps = []) {
  const [s, set] = useState({ loading: true }); const run = useRef(0);
  const reload = useCallback(async () => {
    const n = ++run.current; set((o) => ({ ...o, loading: true, error: null }));
    try { const data = await fn(); if (n === run.current) set({ data, loading: false }); } catch (e) { if (n === run.current) set({ error: e.message, loading: false }); }
  }, deps); // eslint-disable-line
  useEffect(() => { reload(); return () => { run.current++; }; }, [reload]);
  return { ...s, reload };
}
export function useDebounced(v, ms = 300) { const [d, set] = useState(v); useEffect(() => { const t = setTimeout(() => set(v), ms); return () => clearTimeout(t); }, [v, ms]); return d; }

/** Shows loading and errors, then renders children(data). */
export function Load({ from, children }) {
  if (from.error) return <div className="alert bad" role="alert">{from.error} <button className="link" onClick={from.reload}>Try again</button></div>;
  if (from.data === undefined) return <p className="muted pad" role="status">Loading…</p>;
  return children(from.data);
}
export const Empty = ({ children }) => <p className="empty">{children}</p>;
export const Page = ({ title, intro, actions, children }) => (<><header className="page-head"><div><h1>{title}</h1>{intro && <p>{intro}</p>}</div>{actions && <div className="actions">{actions}</div>}</header>{children}</>);
export const Panel = ({ title, actions, children, flush }) => (<section className="panel">{title && <header><h2>{title}</h2>{actions}</header>}<div className={flush ? '' : 'body'}>{children}</div></section>);
const TONE = { passed: 'good', failed: 'bad', denied: 'bad', cancelled: 'bad', approved: 'good', active: 'good', pending: 'warn', submitted: 'warn', info_requested: 'warn', rejected: 'bad', suspended: 'bad', discharged: 'bad' };
const WORD = { info_requested: 'Information needed', submitted: 'Awaiting review', pending: 'Awaiting review', unverified: 'Not verified' };
export const Status = ({ value }) => <span className={`status ${TONE[value] || ''}`}>{WORD[value] || cap(value)}</span>;
export function Avatar({ src, name, size = 36 }) {
  const [bad, setBad] = useState(false); const st = { width: size, height: size, fontSize: size * 0.36 };
  return src?.startsWith('https://') && !bad ? <img className="avatar" style={st} src={src} alt="" loading="lazy" onError={() => setBad(true)} /> : <span className="avatar" style={st} aria-hidden="true">{(name || '?').replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase()}</span>;
}
export const Facts = ({ items }) => <dl className="facts">{items.filter(Boolean).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v ?? '–'}</dd></div>)}</dl>;
export const SearchBox = ({ value, onChange, label }) => (<label className="search"><Search size={16} aria-hidden="true" /><input type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={label} aria-label={label} /></label>);
export function Pager({ total, size, page, onPage }) {
  if (total <= size) return <p className="pager muted">{total} {total === 1 ? 'result' : 'results'}</p>;
  return <div className="pager"><span className="muted">{page * size + 1}–{Math.min(total, (page + 1) * size)} of {total}</span><button className="btn" disabled={!page} onClick={() => onPage(page - 1)}>Previous</button><button className="btn" disabled={(page + 1) * size >= total} onClick={() => onPage(page + 1)}>Next</button></div>;
}

export function Modal({ title, onClose, children, wide }) {
  const ref = useRef(null);
  useEffect(() => { const d = ref.current; d.showModal(); return () => d.close(); }, []);
  return <dialog ref={ref} className={wide ? 'wide' : ''} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose(); }}><header><h2>{title}</h2><button className="icon" onClick={onClose} aria-label="Close"><X size={20} /></button></header><div className="body">{children}</div></dialog>;
}

function PersonPicker({ id, value, label, onChange }) {
  const [q, setQ] = useState(''); const [name, setName] = useState(label || ''); const dq = useDebounced(q);
  const r = useData(() => (dq.length > 1 ? rpc('directory', { p_q: dq, p_limit: 6 }) : Promise.resolve({ rows: [] })), [dq]);
  if (value) return <div className="picked"><span>{name || `Record ${value}`}</span><button type="button" className="link" onClick={() => { onChange(null); setQ(''); }}>Change</button></div>;
  return <div><input id={id} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a Roblox username" autoComplete="off" />{r.data?.rows.map((p) => <button type="button" className="pick" key={p.id} onClick={() => { setName(`${p.rank_abbr} ${p.roblox_username}`); onChange(p.id); }}>{p.rank_abbr} {p.roblox_username} <span className="muted">{p.unit_name}</span></button>)}{dq.length > 1 && r.data?.rows.length === 0 && !r.loading && <p className="help">Nobody found.</p>}</div>;
}
function MedalPicker({ id, value, onChange }) {
  const { ref } = useApp(), [q, setQ] = useState(''), chosen = ref.medals.find((m) => m.id === Number(value));
  if (chosen) return <div className="picked"><span className="cell"><Ribbon medal={chosen} width={64} label="" />{chosen.name}</span><button type="button" className="link" onClick={() => onChange(null)}>Change</button></div>;
  const hit = ref.medals.filter((m) => `${m.name} ${m.postnominal}`.toLowerCase().includes(q.trim().toLowerCase()));
  return <div><input id={id} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or letters, such as MC" autoComplete="off" required onInvalid={(e) => e.target.setCustomValidity('Choose a medal from the list.')} onInput={(e) => e.target.setCustomValidity('')} /><div className="medal-list">{Object.entries(MEDAL_GROUPS).map(([k, n]) => { const l = hit.filter((m) => m.category === k); return l.length > 0 && <div key={k}><p>{n}</p>{l.map((m) => <button type="button" key={m.id} className="pick cell" onClick={() => onChange(m.id)}><Ribbon medal={m} width={64} label="" />{m.name}{m.postnominal && <span className="muted">{m.postnominal}</span>}</button>)}</div>; })}{hit.length === 0 && <p>No medals match.</p>}</div></div>;
}
function DevicePicker({ id, value, medal, onChange }) {
  return <div className="devices" role="radiogroup">{Object.entries(DEVICES).map(([k, n]) => <label key={k} className={value === k ? 'on' : ''}><input type="radio" name={id} checked={value === k} onChange={() => onChange(k)} /><Ribbon medal={medal} device={k} width={120} label="" /><span>{n}</span></label>)}</div>;
}
function ImagePicker({ id, value, onChange }) {
  const [err, setErr] = useState('');
  return <div className="image-pick">{value && <Badge image={value} size={72} />}<div className="grow"><input id={id} type="file" accept="image/png,image/jpeg,image/webp" onChange={async (e) => { const f = e.target.files[0]; if (!f) return; setErr(''); try { onChange(await shrink(f)); } catch (x) { setErr(x.message); e.target.value = ''; } }} />{value && <button type="button" className="link" onClick={() => { onChange(null); document.getElementById(id).value = ''; }}>Remove picture</button>}{err && <p className="help late" role="alert">{err}</p>}</div></div>;
}
/** A photo, wide unless `tall` is set. `store` says where saved ones live. The value is a new file, the address of one already stored, or null. */
function PhotoPicker({ id, value, onChange, store = pictures, tall }) {
  const [url, setUrl] = useState(null);
  useEffect(() => { if (!(value instanceof File)) { setUrl(value ? store.url(value) : null); return undefined; } const u = URL.createObjectURL(value); setUrl(u); return () => URL.revokeObjectURL(u); }, [value]);
  return <div className={`photo-pick ${tall ? 'tall' : ''}`}>{url && <img src={url} alt="Chosen picture" />}<input id={id} type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => { if (e.target.files[0]) onChange(e.target.files[0]); }} />{value && <button type="button" className="link" onClick={() => { onChange(null); document.getElementById(id).value = ''; }}>Remove picture</button>}</div>;
}
const NEEDS = { course: 'Holds a qualification', rank: 'Minimum rank', days_in_rank: 'Days in current rank', days_in_service: 'Days of service' };
function Requirements({ value, onChange }) {
  const { ref } = useApp(), rows = value || [], set = (i, r) => onChange(rows.map((x, n) => (n === i ? r : x)));
  return <div className="needs">{rows.map((r, i) => <div key={i}><select aria-label="Type of pre-requisite" value={r.kind} onChange={(e) => set(i, { kind: e.target.value })}>{Object.entries(NEEDS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select>
    {r.kind === 'course' || r.kind === 'rank' ? <select aria-label={NEEDS[r.kind]} required value={r[r.kind + '_id'] ?? ''} onChange={(e) => set(i, { kind: r.kind, [r.kind + '_id']: Number(e.target.value) || null })}><option value="">Choose…</option>{(r.kind === 'course' ? ref.courses : ref.ranks).map((o) => <option key={o.id} value={o.id}>{o.name}{r.kind === 'rank' && ' or above'}</option>)}</select>
      : <input type="number" aria-label={NEEDS[r.kind]} min="1" max="10000" required value={r.days ?? ''} onChange={(e) => set(i, { kind: r.kind, days: Number(e.target.value) || null })} />}
    <button type="button" className="icon" aria-label="Remove pre-requisite" onClick={() => onChange(rows.filter((_, n) => n !== i))}><X size={18} /></button></div>)}
    <button type="button" className="btn" onClick={() => onChange([...rows, { kind: 'course' }])}><Plus size={16} aria-hidden="true" />Add pre-requisite</button></div>;
}
let uid = 0;
export function Field({ f, value, onChange, all }) {
  const { ref } = useApp() || {};
  const [id] = useState(() => `f${++uid}`); const p = { id, required: f.required, value: value ?? '', onChange: (e) => onChange(e.target.value), 'aria-describedby': f.help ? id + 'h' : undefined };
  if (f.type === 'info') return <p className="alert">{f.label}</p>;
  if (f.type === 'checkbox') return <div className="field check"><input id={id} type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} /><label htmlFor={id}>{f.label}</label></div>;
  if (f.type === 'checks') return <fieldset className="field"><legend>{f.label}</legend>{f.options.map((o) => <div className="check" key={o.value}><input id={id + o.value} type="checkbox" checked={(value || []).includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...(value || []), o.value] : value.filter((x) => x !== o.value))} /><label htmlFor={id + o.value}>{o.label}</label></div>)}</fieldset>;
  if (f.type === 'requirements') return <fieldset className="field"><legend>{f.label}</legend><Requirements value={value} onChange={onChange} />{f.help && <p className="help">{f.help}</p>}</fieldset>;
  if (f.type === 'file') return <div className="field"><label htmlFor={id}>{f.label}</label><input id={id} type="file" accept={f.accept} required={f.required} onChange={(e) => onChange(e.target.files[0] || null)} />{f.help && <p className="help">{f.help}</p>}</div>;
  if (f.type === 'device') return <fieldset className="field"><legend>{f.label}</legend><DevicePicker id={id} value={value} medal={f.medal || ref.medals.find((m) => m.id === Number(all.p_medal))} onChange={onChange} /></fieldset>;
  return (<div className="field"><label htmlFor={id}>{f.label}{!f.required && <span className="muted"> (optional)</span>}</label>
    {f.type === 'textarea' ? <textarea rows={f.rows || 4} maxLength={f.max} {...p} />
      : f.type === 'select' ? <select {...p}><option value="">{f.empty || 'Choose…'}</option>{f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
      : f.type === 'image' ? <ImagePicker id={id} value={value} onChange={onChange} />
      : f.type === 'photo' ? <PhotoPicker id={id} value={value} onChange={onChange} store={f.store} tall={f.tall} />
      : f.type === 'medal' ? <MedalPicker id={id} value={value} onChange={onChange} />
      : f.type === 'ribbon' ? <><input type="text" {...p} />{validRibbon(value) ? <Ribbon medal={{ name: 'Preview', ribbon: value }} width={150} /> : value && <p className="help late">Not a valid ribbon yet.</p>}</>
      : f.type === 'person' ? <PersonPicker id={id} value={value} label={f.personLabel} onChange={onChange} />
      : <input type={f.type || 'text'} min={f.min} max={f.type === 'date' ? f.max || (f.future ? undefined : today()) : f.max} minLength={f.minLength} maxLength={f.maxLength} pattern={f.pattern} autoComplete={f.autoComplete} {...p} />}
    {f.help && <p className="help" id={id + 'h'}>{f.help}</p>}</div>);
}
/** A form from a list of fields. onSubmit receives cleaned values; numbers and blanks are converted. */
export function Form({ fields, initial = {}, submit = 'Save', danger, onSubmit, children }) {
  const [v, set] = useState(() => Object.fromEntries(fields.map((f) => [f.name, initial[f.name] !== undefined && initial[f.name] !== null ? (f.type === 'date' ? String(initial[f.name]).slice(0, 10) : initial[f.name]) : f.default ?? (f.type === 'checkbox' ? false : f.type === 'checks' ? [] : '')])));
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const shown = fields.filter((f) => !f.when || f.when(v));
  async function go(e) {
    e.preventDefault(); setBusy(true); setErr('');
    const out = {}; for (const f of fields.filter((x) => x.type !== 'info')) { const x = shown.includes(f) ? v[f.name] : ''; out[f.name] = f.type === 'checkbox' || f.type === 'checks' ? x || (f.type === 'checks' ? [] : false) : x === '' || x === null ? (f.blank ?? null) : f.number || f.type === 'number' ? Number(x) : typeof x === 'string' ? x.trim() : x; }
    try { await onSubmit(out); } catch (x) { setErr(x.message); } finally { setBusy(false); }
  }
  return (<form onSubmit={go}>{shown.map((f) => <Field key={f.name} f={f} value={v[f.name]} all={v} onChange={(x) => set((o) => ({ ...o, [f.name]: x }))} />)}{children}
    {err && <div className="alert bad" role="alert">{err}</div>}<button className={`btn ${danger ? 'danger' : 'primary'}`} disabled={busy}>{busy ? 'Working…' : submit}</button></form>);
}
/** Opens a form in a dialog: const ask = useAsk(); ask({title, fields, initial, submit, onSubmit, done}) */
export function useAsk() { return useApp().ask; }
export const opts = (rows, label = 'name') => (rows || []).map((r) => ({ value: r.id, label: typeof label === 'function' ? label(r) : r[label] }));
