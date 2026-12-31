// Light or dark. "device" follows the phone or computer. index.html sets it before the page draws, so it never flashes.
import { useSyncExternalStore } from 'react';
import { Moon, Sun } from 'lucide-react';

const KEY = 'sg-theme', watchers = new Set(), device = matchMedia('(prefers-color-scheme: dark)');
let choice = 'device'; try { const t = localStorage.getItem(KEY); if (t === 'light' || t === 'dark') choice = t; } catch { /* not remembered */ }
const apply = () => { document.documentElement.dataset.theme = choice === 'device' ? (device.matches ? 'dark' : 'light') : choice; watchers.forEach((f) => f()); };
export const setTheme = (t) => { choice = t; try { if (t === 'device') localStorage.removeItem(KEY); else localStorage.setItem(KEY, t); } catch { /* not remembered */ } apply(); };
device.addEventListener('change', apply);
const watch = (f) => { watchers.add(f); return () => watchers.delete(f); };
export const useThemeChoice = () => useSyncExternalStore(watch, () => choice);
export function ThemeButton({ className = '' }) {
  const dark = useSyncExternalStore(watch, () => document.documentElement.dataset.theme) === 'dark', label = dark ? 'Switch to light mode' : 'Switch to dark mode';
  return <button type="button" className={`icon ${className}`} aria-label={label} title={label} onClick={() => setTheme(dark ? 'light' : 'dark')}>{dark ? <Sun size={18} /> : <Moon size={18} />}</button>;
}
