// Allowlist for suite order. The running app loads plugins from the Vite virtual module, not this file.
import { plugin as CLEANER_SUITE } from './cleaner/manifest';
import { plugin as DOCS_SUITE } from './docs/manifest';
import { plugin as MEDIA_SUITE } from './media/manifest';
import { plugin as NETDISK_SUITE } from './netdisk/manifest';
import { plugin as PAPER_SUITE } from './paper/manifest';
import { plugin as TYPING_SUITE } from './typing/manifest';

export { CLEANER_SUITE, DOCS_SUITE, MEDIA_SUITE, NETDISK_SUITE, PAPER_SUITE, TYPING_SUITE };

export const ALL_SUITES = [
  DOCS_SUITE,
  CLEANER_SUITE,
  NETDISK_SUITE,
  TYPING_SUITE,
  PAPER_SUITE,
  MEDIA_SUITE,
];
