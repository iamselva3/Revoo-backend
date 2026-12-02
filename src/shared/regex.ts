/** Escapes regex metacharacters in untrusted search/lookup strings before passing to RegExp/$regex. */
export const escapeRegex = (raw: unknown): string =>
  String(raw ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
