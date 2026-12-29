import { defineConfig } from 'vitest/config'

// Unit tests for the plain TypeScript helpers (src/**/*.test.ts). DOM tests opt into jsdom per file.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
})
