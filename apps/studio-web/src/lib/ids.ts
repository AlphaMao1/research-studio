/** Shared deterministic-prefix ID generators for client-created drafts and promotions. */

export function makeShortId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now().toString(36).slice(-4)}${rand}`;
}

export function makePromoteId(): string {
  return `pm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}
