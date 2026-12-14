/// <reference types="vite/client" />

declare module 'virtual:suites' {
  import type { SuitePlugin } from './plugins/types';
  export const plugins: SuitePlugin[];
}
