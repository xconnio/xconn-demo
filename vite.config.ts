import { defineConfig } from 'vite'

export default defineConfig({
  // The package loads its WASM file relative to its own module, which pre-bundling breaks.
  optimizeDeps: { exclude: ['@xconnio/xconn'] },
})
