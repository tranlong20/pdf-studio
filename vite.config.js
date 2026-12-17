import { defineConfig } from 'vite';

// Tauri cần cổng cố định và không xoá màn hình terminal
export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 2500 },
});
