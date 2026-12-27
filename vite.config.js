import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// base './' lets the site work at any GitHub Pages address.
export default defineConfig({ base: './', plugins: [react()], server: { host: '127.0.0.1', proxy: { '/local-api': 'http://127.0.0.1:8787' } } });
