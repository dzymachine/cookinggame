import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiPort = process.env.API_PORT || '3001';

export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
              priority: 50,
            },
            {
              name: 'vendor-three',
              test: /node_modules[\\/]three[\\/]/,
              priority: 40,
            },
            {
              name: 'vendor-r3f',
              test: /node_modules[\\/](?:@react-three[\\/]fiber|@react-three[\\/]drei)[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-postprocessing',
              test: /node_modules[\\/](?:@react-three[\\/]postprocessing|postprocessing|n8ao)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor-rapier',
              test: /node_modules[\\/](?:@react-three[\\/]rapier|@dimforge[\\/]rapier3d-compat)[\\/]/,
              priority: 20,
            },
            {
              name: 'vendor',
              test: /node_modules[\\/]/,
              priority: 10,
            },
          ],
        },
      },
    },
  },
  server: {
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: true,
      },
    },
  },
});
