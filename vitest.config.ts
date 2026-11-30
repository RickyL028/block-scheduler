import { defineConfig } from 'vitest/config';

// Tests only cover the pure scheduling modules in src/model, which never import 'obsidian'.
export default defineConfig({
	test: {
		include: ['tests/**/*.test.ts'],
		environment: 'node',
	},
});
