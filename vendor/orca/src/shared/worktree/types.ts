// Adapted from stablyai/orca at c18317f68d99db1dccf1c8138284dbd1d26d0984; MIT (see vendor/orca/LICENSE).
// Only GitWorktreeInfo is retained to avoid importing the Orca application graph.
export type GitWorktreeInfo = {
  path: string
  head: string
  branch: string
  isBare: boolean
  isSparse?: boolean
  locked?: boolean
  lockReason?: string
  /** Git 2.36+ reports prunable registration; older Git needs a directory-existence probe. */
  prunable?: boolean
  prunableReason?: string
  /** Git lists the main checkout first; linked worktrees set false. */
  isMainWorktree: boolean
  /** Local delete failed after Git deregistration; list the leftover so Delete can retry. */
  removalError?: string
  removing?: true
  /** The owning host durably recorded this pending deletion. Older hosts omit it. */
  removalRecorded?: true
}
