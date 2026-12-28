import { useId } from 'react';
// Ribbons are drawn from their stripes ("7b1026:33 16213f:34 7b1026:33"), so any medal can be added without artwork.
export const DEVICES = { none: 'Normal ribbon', mention: 'Mention in Despatches', bravery: "King's Commendation for Bravery" };
export const validRibbon = (r) => /^[0-9a-f]{6}:[1-9]\d{0,2}( [0-9a-f]{6}:[1-9]\d{0,2}){0,30}$/.test(r || '');
const METAL = { silver: ['#f4f6f7', '#a9b0b6', '#4c545b'], bronze: ['#d9a868', '#94602c', '#432a10'] };

const Leaf = ({ x, y, a, s = 1 }) => <path transform={`translate(${x} ${y}) rotate(${a}) scale(${s})`} d="M0 0C2.500-2.800 6-2.800 9 0 6 2.800 2.500 2.800 0 0Z" />;
function Device({ type, metal, id }) {
  const [hi, lo, line] = METAL[metal];
  return (<g fill={`url(#${id}m)`} stroke={line} strokeWidth=".7" strokeLinejoin="round"><defs><linearGradient id={`${id}m`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor={hi} /><stop offset="1" stopColor={lo} /></linearGradient></defs>
    {type === 'mention' // a single oak leaf, lobed, lying across the ribbon
      ? <g transform="rotate(-14 50 15)"><path d="M33 15.600C35 14.800 36 14.600 37.500 14.400 37 11.500 39.500 9.500 42 11.300 42.300 7.800 46 6.600 48.200 9.300 49.500 6.300 53.600 6.300 54.700 9.500 57.400 7.600 60.600 9.300 60.300 12.200 63.200 11.600 65.800 13 66.500 15 65.800 17 63.200 18.400 60.300 17.800 60.600 20.700 57.400 22.400 54.700 20.500 53.600 23.700 49.500 23.700 48.200 20.700 46 23.400 42.300 22.200 42 18.700 39.500 20.500 37 18.500 37.500 15.700 36 15.900 35 16.200 33.300 16.700Z" /><path d="M37 15.200H62M43.500 15.200 45.500 11.200M43.500 15.200 45.500 19.200M50 15.200 52 10.200M50 15.200 52 20.200M56 15.200 58 12M56 15.200 58 18.400" fill="none" strokeWidth=".6" /></g>
      // a spray of laurel leaves on a stem
      : <g transform="rotate(-8 50 15)"><path d="M30 17.500C40 18.500 54 17 64 13" fill="none" stroke={line} strokeWidth="2" /><path d="M30 17.500C40 18.500 54 17 64 13" fill="none" stroke={lo} strokeWidth=".9" />{[[35, 17.800], [42, 17.700], [49, 17], [56, 15.600]].map(([x, y]) => <g key={x}><Leaf x={x} y={y} a={-52} s={1.05} /><Leaf x={x} y={y} a={32} s={1.05} /></g>)}<Leaf x={63} y={13.300} a={-18} s={1.15} /></g>}
  </g>);
}
const Cross = ({ metal, x = 50, s = 1 }) => { const [hi, , line] = METAL[metal]; return <path transform={`translate(${x} 15) scale(${s})`} d="M-1.500-1.500-3.500-8H3.500L1.500-1.500 8-3.500V3.500L1.500 1.500 3.500 8H-3.500L-1.500 1.500-8 3.500V-3.500Z" fill={hi} stroke={line} strokeWidth=".7" />; };

export function Ribbon({ medal, device = 'none', width = 80, label, style, clasps = 0 }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '');
  if (!validRibbon(medal?.ribbon)) return <span className="ribbon-bad" style={{ width, height: width * 0.3 }} />;
  const bars = medal.ribbon.split(' ').map((s) => s.split(':')), total = bars.reduce((n, [, w]) => n + Number(w), 0); let x = 0;
  const text = label ?? `${medal.name}${device !== 'none' ? `, ${DEVICES[device]}` : ''}${clasps ? `, ${clasps} ${clasps === 1 ? 'clasp' : 'clasps'}` : ''}`;
  return (<svg className="ribbon" style={style} viewBox="0 0 100 30" width={width} height={width * 0.3} role={text ? 'img' : undefined} aria-label={text || undefined} aria-hidden={text ? undefined : true}>{text && <title>{text}</title>}
    <defs><pattern id={`${id}w`} width="100" height="2" patternUnits="userSpaceOnUse"><path d="M0 .5H100" stroke="#000" strokeOpacity=".1" /></pattern><linearGradient id={`${id}s`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fff" stopOpacity=".16" /><stop offset=".45" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#000" stopOpacity=".2" /></linearGradient></defs>
    {bars.map(([c, w], i) => { const bw = (Number(w) / total) * 100, el = <rect key={i} x={x} width={bw + 0.15} height="30" fill={`#${c}`} />; x += bw; return el; })}
    <rect width="100" height="30" fill={`url(#${id}w)`} /><rect width="100" height="30" fill={`url(#${id}s)`} /><rect x=".5" y=".5" width="99" height="29" fill="none" stroke="#000" strokeOpacity=".45" />
    {medal.emblem && <Cross metal={medal.emblem === 'cross-bronze' ? 'bronze' : 'silver'} />}{Array.from({ length: clasps }, (_, i) => <Cross key={i} metal="silver" x={50 + (i - (clasps - 1) / 2) * 16.5} s={0.88} />)}{device !== 'none' && <Device type={device} metal={device === 'mention' ? medal.mention_metal : 'silver'} id={id} />}</svg>);
}
/** Ribbons as worn: rows of four, most senior first, with any short row on top. */
export function Rack({ awards, medals }) {
  const list = awards.map((a) => ({ ...a, medal: medals.find((m) => m.id === a.medal_id) })).filter((a) => a.medal).sort((a, b) => a.medal.sort - b.medal.sort);
  if (!list.length) return null; const first = list.length % 4 || 4, rows = [list.slice(0, first)]; for (let i = first; i < list.length; i += 4) rows.push(list.slice(i, i + 4));
  return <div className="rack">{rows.map((r) => <div key={r[0].id}>{r.map((a) => <Ribbon key={a.id} medal={a.medal} device={a.device} clasps={a.clasp_count} style={{ width: 'min(80px, 19vw)', height: 'auto' }} />)}</div>)}</div>;
}
