import { useState } from 'react';
import { ChevronLeft, ChevronRight, UserRound } from 'lucide-react';
import { portraits, rpc } from '../lib/api.js';
import { Load, Page, opts, useApp, useAsk, useData } from '../lib/ui.jsx';

// The chart. Change a name here and it changes on the page; the short keys must match the list in the database.
const HEAD = { co: 'CO', '2ic': '2IC', rsm: 'RSM', adjt: 'ADJT', dsgt: 'DSGT', opso: 'OPSO', to: 'TO' };
const COMPANIES = { pow: 'PoW Coy', no2: 'No 2 Coy', no3: 'No 3 Coy', no4: 'No 4 Coy', hq: 'HQ Coy' };
const POSTS = { oc: 'OC', '2ic': '2IC', csm: 'CSM', cqms: 'CQMS' };
const SLOTS = { ...HEAD, ...Object.fromEntries(Object.entries(COMPANIES).flatMap(([c, cn]) => Object.entries(POSTS).map(([k, n]) => [`${c}-${k}`, `${cn} ${n}`]))) };
const short = (slot) => HEAD[slot] || POSTS[slot.split('-')[1]];

/** The uploaded portrait, then their Roblox picture, then an empty space for one. */
function Portrait({ p }) {
  const [failed, setFailed] = useState(0), from = [p.portrait_path && portraits.url(p.portrait_path), p.avatar_url?.startsWith('https://') && p.avatar_url].filter(Boolean)[failed];
  return <div className="portrait">{from ? <img src={from} alt={`Portrait of ${p.name}`} loading="lazy" onError={() => setFailed(failed + 1)} /> : <UserRound strokeWidth={1.2} aria-hidden="true" />}</div>;
}

export function Personalities() {
  const app = useApp(), ask = useAsk(), edits = app.canAll('personalities.manage'), d = useData(() => rpc('list_personalities')), [busy, setBusy] = useState(false);
  const form = (p, slot) => ask({ title: p ? `Edit ${p.name}` : slot ? `Fill ${SLOTS[slot]}` : 'Add a personality', submit: p ? 'Save changes' : 'Add', done: p ? 'Changes saved.' : 'Added.',
    initial: p ? { portrait: p.portrait_path, p_person: p.personnel_id, p_rank: p.rank_id, p_name: p.custom_name, p_appointment: p.custom_appointment, p_slot: p.slot } : { p_slot: slot },
    fields: [{ name: 'p_slot', label: 'Post', type: 'select', empty: 'Not on the chart', options: Object.entries(SLOTS).filter(([k]) => k === p?.slot || !d.data.some((x) => x.slot === k)).map(([value, label]) => ({ value, label })), help: 'Only vacant posts are listed.' },
      { name: 'portrait', label: 'Portrait', type: 'photo', store: portraits, tall: true, help: 'An upright picture works best. Without one, their Roblox picture is used.' },
      { name: 'p_person', label: 'Person', type: 'person', personLabel: p?.roblox_username, help: 'Their rank then updates by itself. Leave blank for someone who is not on the system.' },
      { name: 'p_rank', label: 'Rank', type: 'select', number: true, empty: 'None', options: opts(app.ref.ranks), when: (v) => !v.p_person },
      { name: 'p_name', label: 'Name to show', maxLength: 80, help: 'Leave blank to use their Roblox username. Do not include the rank.' },
      { name: 'p_appointment', label: 'Appointment', maxLength: 120, help: 'Leave blank to use the name of the post, or the appointment on their record if they are not on the chart.' }],
    onSubmit: async ({ portrait, ...v }) => {
      const fresh = portrait instanceof File ? await portraits.add(portrait) : null; let old;
      try { old = await rpc('save_personality', { p_id: p?.id ?? null, ...v, p_portrait: fresh || portrait }); } catch (e) { if (fresh) await portraits.remove(fresh).catch(() => {}); throw e; }
      if (old) await portraits.remove(old).catch(() => {});
      await d.reload();
    } });
  const remove = (p) => ask({ title: `Remove ${p.name}?`, text: 'This only takes them off this page. Their record is not changed.', submit: 'Remove', danger: true, done: 'Removed.', onSubmit: async () => { const old = await rpc('remove_personality', { p_id: p.id }); if (old) await portraits.remove(old).catch(() => {}); await d.reload(); } });
  const move = async (p, earlier) => { setBusy(true); try { await rpc('move_personality', { p_id: p.id, p_earlier: earlier }); await d.reload(); } catch (e) { app.toast(e.message); } finally { setBusy(false); } };
  const Card = ({ p, slot, i, total }) => <div className={`person-card ${p ? '' : 'vacant'}`}><Portrait key={p?.portrait_path || p?.avatar_url} p={p || {}} />
    <h3>{p ? [p.rank, p.name].filter(Boolean).join(' ') : 'Vacant'}</h3>{(p?.appointment || slot) && <p>{p?.appointment || short(slot)}</p>}{p?.discharged && <p className="status bad">Discharged, hidden from members</p>}
    {edits && (p ? <div className="tools">{!slot && <button className="icon" aria-label={`Move ${p.name} earlier`} disabled={busy || i === 0} onClick={() => move(p, true)}><ChevronLeft size={18} /></button>}<button className="link" aria-label={`Edit ${p.name}`} onClick={() => form(p)}>Edit</button><button className="link bad" aria-label={`Remove ${p.name}`} onClick={() => remove(p)}>Remove</button>{!slot && <button className="icon" aria-label={`Move ${p.name} later`} disabled={busy || i === total - 1} onClick={() => move(p, false)}><ChevronRight size={18} /></button>}</div>
      : <div className="tools"><button className="link" aria-label={`Fill ${SLOTS[slot]}`} onClick={() => form(null, slot)}>Fill post</button></div>)}</div>;
  return <Page title="Battalion Personalities" actions={edits && <button className="btn" disabled={!d.data} onClick={() => form()}>Add someone else</button>}><Load from={d}>{(rows) => {
    const others = rows.filter((p) => !p.slot), at = (slot) => Card({ p: rows.find((p) => p.slot === slot), slot });
    return <><div className="org">
      <div className="org-co">{at('co')}</div>
      <div className="org-2ic">{at('2ic')}</div><i className="wire across" /><i className="wire turn" />
      <div className="org-staff"><div>{at('rsm')}</div><div>{at('adjt')}</div><div>{at('dsgt')}</div><div>{at('opso')}{at('to')}</div></div><i className="wire down" />
      {Object.entries(COMPANIES).map(([c, n]) => <section className={`coy ${c}`} key={c}><h2>{n}</h2>{Object.keys(POSTS).map((k) => <div key={k}>{at(`${c}-${k}`)}</div>)}</section>)}
    </div>{others.length > 0 && <><h2 className="day-title others">Other personalities</h2><div className="personalities">{others.map((p, i) => <div key={p.id}>{Card({ p, i, total: others.length })}</div>)}</div></>}</>;
  }}</Load></Page>;
}
