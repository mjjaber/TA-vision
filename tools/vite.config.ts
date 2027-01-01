import { defineConfig } from 'vite'

/** Turns the price collector into one file that Node can run. */
export default defineConfig({ build: { ssr: 'tools/prices.ts', outDir: '.tools', target: 'node20', emptyOutDir: true }, logLevel: 'warn' })
