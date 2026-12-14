import {defineConfig} from 'vitest/config';
export default defineConfig({test:{fileParallelism:false, testTimeout:60000,hookTimeout:30000,setupFiles:['./tests/setup.ts']}});
