import { useEffect, useState } from 'react';
import { Award } from 'lucide-react';
import { select } from './api.js';
// Pictures for courses and ranks. Each kind is fetched once, the first time a page needs it, and shared between pages.
const KINDS = { course: ['course_badges', 'course_id'], rank: ['rank_badges', 'rank_id'] };
let cache = {}; const listeners = new Set();
/** Cuts off empty, see-through space around a picture so it fills the room it is given. */
async function trim(src) {
  try {
    const i = new Image(); i.src = src; await i.decode();
    const c = document.createElement('canvas'), w = (c.width = i.naturalWidth), h = (c.height = i.naturalHeight), x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(i, 0, 0);
    const d = x.getImageData(0, 0, w, h).data; let l = w, t = h, r = -1, b = -1;
    for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) if (d[(py * w + px) * 4 + 3] > 24) { if (px < l) l = px; if (px > r) r = px; if (py < t) t = py; if (py > b) b = py; }
    if (r < 0 || (r - l + 1 >= w - 2 && b - t + 1 >= h - 2)) return src;
    const o = document.createElement('canvas'); o.width = r - l + 1; o.height = b - t + 1; o.getContext('2d').drawImage(c, -l, -t); return o.toDataURL('image/png');
  } catch { return src; }
}
export async function loadBadges(kind = 'course', fresh) {
  if (!cache[kind] || fresh) {
    const [table, key] = KINDS[kind], p = select(table).then(async (rows) => Object.fromEntries(await Promise.all(rows.map(async (r) => [r[key], await trim(r.image)]))));
    cache[kind] = p; p.catch(() => { if (cache[kind] === p) delete cache[kind]; }); if (fresh) listeners.forEach((f) => f());
  }
  return cache[kind];
}
export function useBadges(kind = 'course') {
  const [b, set] = useState({});
  useEffect(() => { let on = true; const go = () => loadBadges(kind).then((x) => on && set(x)).catch(() => {}); go(); listeners.add(go); return () => { on = false; listeners.delete(go); }; }, [kind]);
  return b;
}
export const forgetBadges = () => { cache = {}; };
export const Badge = ({ image, size = 64 }) => (image ? <img className="badge-img" src={image} alt="" style={{ width: size, height: size }} /> : <span className="badge-img none" style={{ width: size, height: size }} aria-hidden="true"><Award size={size * 0.45} /></span>);

/** Shrinks a chosen picture to fit, keeping its shape and any transparent background. */
export async function shrink(file) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Use a PNG, JPG or WebP picture.');
  if (file.size > 15e6) throw new Error('That picture is too large. Use one under 15 MB.');
  let bmp; try { bmp = await createImageBitmap(file); } catch { throw new Error('That picture could not be opened.'); }
  // Trim a working copy first, so the detail goes into the picture and not the space around it.
  const k0 = Math.min(1, 1000 / Math.max(bmp.width, bmp.height)), full = document.createElement('canvas'); full.width = Math.max(1, Math.round(bmp.width * k0)); full.height = Math.max(1, Math.round(bmp.height * k0));
  full.getContext('2d').drawImage(bmp, 0, 0, full.width, full.height); const cut = new Image(); cut.src = await trim(full.toDataURL('image/png')); await cut.decode(); bmp = await createImageBitmap(cut);
  for (const max of [256, 192, 144, 96]) {
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/webp', 0.9); if (url.length <= 60000 || (max === 96 && url.length <= 120000)) return url;
  }
  throw new Error('That picture could not be made small enough.');
}
/** A rank's picture, or nothing if it has none. */
export function RankImage({ id, width = 26, height = 38, onDark }) {
  const image = useBadges('rank')[id];
  return image ? <span className={onDark ? 'rank-img on-dark' : 'rank-img'}><img src={image} alt="" style={{ width, height }} /></span> : null;
}
