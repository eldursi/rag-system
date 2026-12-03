// The errors of the scope-state design (spec 2.11). Each class sets an explicit `name`: the name reaches
// Step Functions, alarms and the ops email (`keepNames: true` keeps it in the bundle). The old copies in
// `engine-state.ts` stay until ticket 17; new code imports from here only.

/** A state file that does not parse, has an unknown shape, or names another scope. The call stops. */
export class StateCorruptError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StateCorruptError';
  }
}

/** A source client could not list 1 scope after retries. The scope keeps its documents and becomes unreadable. */
export class ListingUnavailable extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'ListingUnavailable';
  }
}

/**
 * A document that fails the same way until it changes (not UTF-8). `version` is the real version identity
 * of the bytes read (DR-13), so the held-back record can name it.
 */
export class PermanentDocumentError extends Error {
  constructor(
    readonly reason: string,
    readonly scope: string,
    readonly path: string,
    readonly version: string,
  ) {
    super(`${scope}/${path}: ${reason}`);
    this.name = 'PermanentDocumentError';
  }
}
