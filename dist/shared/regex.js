"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.escapeRegex = void 0;
/** Escapes regex metacharacters in untrusted search/lookup strings before passing to RegExp/$regex. */
const escapeRegex = (raw) => String(raw ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
exports.escapeRegex = escapeRegex;
//# sourceMappingURL=regex.js.map