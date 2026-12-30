// Connecting the Discord bot, choosing its channels and editing what it says.
import { useState } from 'react';
import { roblox, rpc } from '../lib/api.js';
import { Empty, Load, Page, Panel, time, useApp, useAsk, useData } from '../lib/ui.jsx';

export function Discord() {
  const app = useApp(), ask = useAsk(), d = useData(() => rpc('discord_setup')), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const run = async (fn) => { setBusy(true); setErr(''); try { await fn(); } catch (e) { setErr(e.message); } finally { setBusy(false); } };
  const site = location.origin + location.pathname.replace(/[^/]*$/, '');
  const connect = () => run(async () => {
    const r = await roblox('discord_connect', { site });
    if (r.choose) return ask({ title: 'Which server?', submit: 'Connect', done: 'Bot connected.', fields: [{ name: 'guild', label: 'Discord server', type: 'select', required: true, options: r.choose.map((g) => ({ value: g.id, label: g.name })) }], onSubmit: async (v) => { await roblox('discord_connect', { site, ...v }); await d.reload(); } });
    await d.reload(); return app.toast(`Connected to ${r.guild}.`);
  });
  const edit = (c) => run(async () => {
    const list = await roblox('discord_channels');
    // A channel that matches the name is suggested the first time.
    const guess = list.find((x) => GUESS[c.kind].test(x.name))?.id;
    ask({ title: c.label, submit: 'Save', done: 'Saved.', wide: true, initial: { channel: c.channel_id || guess, template: c.template },
      fields: [{ name: 'channel', label: 'Channel', type: 'select', empty: 'Do not post these', options: list.map((x) => ({ value: x.id, label: `#${x.name}${x.group ? ` (${x.group})` : ''}` })) },
        { name: 'template', label: 'Format', type: 'textarea', rows: 9, required: true, max: 1500, help: `The bot fills in the words in curly brackets. You can use ${c.words.map((w) => `{${w}}`).join(' ')}` }],
      onSubmit: async (v) => { await rpc('save_discord_channel', { p_kind: c.kind, p_channel: v.channel, p_name: list.find((x) => x.id === v.channel)?.name || null, p_template: v.template }); await d.reload(); } });
  });
  const test = (c) => run(async () => { await roblox('discord_test', { channel: c.channel_id, template: c.template, words: c.words }); app.toast(`Test sent to #${c.channel_name}.`); });
  const reset = (c) => ask({ title: `Reset the ${c.label.toLowerCase()} format?`, text: 'This puts back the format the bot came with.', submit: 'Reset format', done: 'Format reset.', onSubmit: async () => { await rpc('save_discord_channel', { p_kind: c.kind, p_channel: c.channel_id, p_name: c.channel_name, p_template: c.standard }); await d.reload(); } });
  return <Page title="Discord bot">{err && <div className="alert bad" role="alert">{err}</div>}<Load from={d}>{(x) => { const on = Boolean(x.connected_at), kind = Object.fromEntries(x.channels.map((c) => [c.kind, c.label])); return <>
    <Panel title="Connection" actions={<div className="actions">{on && <button className="btn danger" onClick={() => ask({ title: 'Disconnect the bot?', text: 'It stops posting until you connect it again. Your channels and formats are kept.', submit: 'Disconnect', danger: true, done: 'Disconnected.', onSubmit: async () => { await rpc('discord_disconnect'); await d.reload(); } })}>Disconnect</button>}<button className={on ? 'btn' : 'btn primary'} disabled={busy} onClick={connect}>{on ? 'Reconnect' : 'Connect bot'}</button></div>}>
      {on ? <p>Connected to <strong>{x.guild_name}</strong> since {time(x.connected_at)}.</p> : <p>Add the bot token to Supabase and invite the bot to your server, then press Connect bot.</p>}
      {on && !x.automatic && <p className="note">Automatic posting is not available on this database, so press Send now to post.</p>}
      {on && (x.waiting > 0 || !x.automatic) && <p className="note">{x.waiting} waiting to be posted. <button className="link" disabled={busy} onClick={() => run(async () => { const r = await roblox('discord_send'); await d.reload(); app.toast(`${r.sent} posted.`); })}>Send now</button></p>}</Panel>
    {on && <Panel title="Private messages" actions={<button className="btn" disabled={busy} onClick={() => run(async () => { await rpc('set_all_discord_dms', { p_on: !x.dms }); await d.reload(); app.toast(x.dms ? 'Private messages turned off.' : 'Private messages turned on.'); })}>{x.dms ? 'Turn off' : 'Turn on'}</button>}><p>{x.dms ? 'On. ' : 'Off. '}The bot messages people when their record, a request or an application changes, with a link to it.</p><p className="muted note">{x.linked} of {x.members} members have signed in with Discord and can be messaged.</p></Panel>}
    {x.failed.length > 0 && <Panel title="Could not be posted" flush actions={<div className="actions"><button className="btn" onClick={() => run(async () => { await rpc('discord_failed', { p_retry: false }); await d.reload(); })}>Clear</button><button className="btn primary" onClick={() => run(async () => { await rpc('discord_failed', { p_retry: true }); await roblox('discord_send'); await d.reload(); })}>Try again</button></div>}><ul>{x.failed.map((f) => <li className="badge-row" key={f.id}><div className="grow"><strong>{kind[f.kind]}</strong><p>{f.error}</p><p className="muted">{time(f.created_at)}</p></div></li>)}</ul></Panel>}
    {on ? <Panel title="Channels and formats" flush><ul>{x.channels.map((c) => <li className="badge-row" key={c.kind}><div className="grow"><h3>{c.label}</h3><p className={c.channel_id ? '' : 'muted'}>{c.channel_id ? `Posts to #${c.channel_name}` : 'No channel chosen, so nothing is posted'}</p></div><div className="side">{c.template !== c.standard && <button className="btn" onClick={() => reset(c)}>Reset format</button>}{c.channel_id && <button className="btn" disabled={busy} onClick={() => test(c)}>Send test</button>}<button className="btn" disabled={busy} onClick={() => edit(c)}>{c.channel_id ? 'Edit' : 'Choose channel'}</button></div></li>)}</ul></Panel> : <Panel><Empty>Channels appear here once the bot is connected.</Empty></Panel>}</>; }}</Load></Page>;
}
const GUESS = { movement: /movement/i, vacancy: /vacanc/i, certification: /certif/i, leave: /rnr|r-and-r|leave/i, suspension: /suspen/i, awol: /awol/i, discharge: /discharge/i, desertion: /desert/i, warning: /warning/i, fine: /^fines?$|fine/i };
