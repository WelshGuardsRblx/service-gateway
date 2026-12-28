import { useEffect, useState } from 'react';
import { Award } from 'lucide-react';
import { select } from './api.js';
// Pictures for courses and ranks. Each kind is fetched once, the first time a page needs it, and shared between pages.
const KINDS = { course: ['course_badges', 'course_id'], rank: ['rank_badges', 'rank_id'] };
let cache = {}; const listeners = new Set();
export async function loadBadges(kind = 'course', fresh) {
  if (!cache[kind] || fresh) {
    const [table, key] = KINDS[kind], p = select(table).then((rows) => Object.fromEntries(rows.map((r) => [r[key], r.image])));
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
  for (const max of [192, 144, 96]) {
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height)), c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
    const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/webp', 0.9); if (url.length <= 60000 || (max === 96 && url.length <= 120000)) return url;
  }
  throw new Error('That picture could not be made small enough.');
}
/** A rank's picture, or nothing if it has none. */
export function RankImage({ id, size = 26, plate }) {
  const image = useBadges('rank')[id];
  return image ? <span className={plate ? 'rank-img plate' : 'rank-img'}><img src={image} alt="" style={{ width: size, height: size }} /></span> : null;
}
