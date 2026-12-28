import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // For "npm run dev -w dashboard": use the APIs of the running Docker project
  server: { proxy: { '/api': 'http://localhost:3009' } },
});
