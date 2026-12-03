// The part of the source lock that the import path reads. DynamoSourceLock (ticket 03,
// ingestion/aws/source-lock.ts) satisfies it. The lock record is written by the acceptance and finalisation
// Lambdas; an importer call only reads it, before each write (spec 9.1, 9.2).

/** The lock record as stored; its attribute names are in `source-record.ts`. */
export type LockItem = Readonly<Record<string, unknown>>;

/** The strongly consistent read of the lock record, or `{}` when the source is free. */
export interface LockHolderPort {
  holder(source: string): Promise<LockItem>;
}

/** What the importer handler needs: the owner check and the last good sync of a source. */
export interface SourceLockPort extends LockHolderPort {
  /** `snapshotCapturedAt` of the Last complete sync, or "" before the first commit. */
  lastSnapshot(source: string): Promise<string>;
}
