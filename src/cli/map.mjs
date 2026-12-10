import { buildRepoMap } from '../core/repo-map.mjs';

export async function map({ cwd, options }) {
  return buildRepoMap(cwd, options);
}
