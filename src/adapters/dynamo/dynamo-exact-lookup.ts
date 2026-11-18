// DynamoExactLookup: the production ExactLookupPort adapter over a DynamoDB exact-index table.
// It resolves detected identifiers (Jira key, feature flag, route, service/repo) to exact passages
// so the Router can attach `related` links to the answer (D-53). A hit is a link, never Evidence
// and never an answer of its own.
//
// Real GitLab population with approved projects is pre-launch source configuration, not a
// missing adapter.
//
// AGENTS.md rules: 1 (eu-west-1 client, client.ts), 3 (AWS types confined here), 4 (no throwing
// across the boundary - failures become a typed LookupError in a Result).
//
// MISS vs FAILURE: an identifier that is simply not in the index is OMITTED from the result - the
// answer is generated either way and a miss only means no `related` link (no not-found kind
// exists, D-86). A real backend FAILURE (table missing, IAM, throttle, timeout, unprocessed keys)
// returns lookup/backend-unavailable, and so does a malformed row (no text, unsupported evidence
// version). The adapter never reports a fault as a miss. The Router fails soft on it (D-98): the
// answer goes out without `related`, and the message, which names the row, goes on the audit record.
import { BatchGetCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import type { ExactMatch, Identifier } from '../../core/entities/entities.js';
import { errorMessage, type LookupError } from '../../core/errors/errors.js';
import type { ExactLookupPort } from '../../modules/ports/exact-lookup-port.js';
import type { AwsSendClient } from '../aws-send-client.js';

// Narrow client surface (just `send`) so tests substitute a fake without the full SDK client.
export type DocClient = AwsSendClient;

export interface DynamoExactLookupConfig {
  readonly tableName: string;
  // Partition-key attribute storing the composite identifier key (default 'pk').
  readonly partitionKeyName?: string;
}

// The composite key keeps identifiers of different kinds from colliding (e.g. a Jira key and a
// route that happen to share a string). Must match what the ingestion writer uses.
function identifierKey(id: Identifier): string {
  return `${id.kind}#${id.value}`;
}

interface ExactIndexItem {
  text?: string;
  // Unversioned rows are the legacy title-only contract and cannot safely be used as evidence.
  exactEvidenceVersion?: unknown;
  sourceUri?: string;
  title?: string;
  // The partition-key attribute name is configurable, so read it dynamically (not a fixed `pk`).
  [attr: string]: unknown;
}

export class DynamoExactLookup implements ExactLookupPort {
  private readonly pkName: string;

  // Client is injected so the composition root owns region-pinned wiring (client.ts) and tests
  // pass a mock - keeping this adapter free of live AWS calls (ADR-0013).
  constructor(
    private readonly client: DocClient,
    private readonly config: DynamoExactLookupConfig,
  ) {
    this.pkName = config.partitionKeyName ?? 'pk';
  }

  async lookup(identifiers: readonly Identifier[]): Promise<Result<ExactMatch[], LookupError>> {
    if (identifiers.length === 0) return ok([]);
    // Dedupe by composite key so a repeated identifier isn't sent twice (BatchGet rejects dupes).
    const byKey = new Map<string, Identifier>();
    for (const id of identifiers) byKey.set(identifierKey(id), id);
    const keys = [...byKey.keys()].map((k) => ({ [this.pkName]: k }));
    // NOTE: BatchGetItem caps at 100 keys/call; the classifier only ever detects a handful, so a
    // single batch suffices - chunking is unnecessary here (documented, not a silent cap).
    try {
      const resp = (await this.client.send(
        // Strongly consistent, so a withdrawn document never appears as a `related` link (D-31).
        // Exact rows are DELETED when a doc is withdrawn or turns deprecated (AGENTS.md rule 7,
        // tombstones); an eventually-consistent replica can still return a row the ingestion run
        // just removed. Cost is 2x RCU on the handful of keys the classifier detects.
        new BatchGetCommand({
          RequestItems: { [this.config.tableName]: { Keys: keys, ConsistentRead: true } },
        }),
      )) as {
        Responses?: Record<string, ExactIndexItem[]>;
        UnprocessedKeys?: Record<string, unknown>;
      };
      // Unprocessed keys = throttling/partial failure: we could not complete the lookup, so fail
      // (transient) rather than mis-report those identifiers as misses. Retry-with-backoff is a
      // documented follow-up.
      const unprocessed = resp.UnprocessedKeys?.[this.config.tableName];
      if (unprocessed && (unprocessed as { Keys?: unknown[] }).Keys?.length) {
        return err({ kind: 'lookup/backend-unavailable', message: 'DynamoDB returned unprocessed keys' });
      }
      const items = resp.Responses?.[this.config.tableName] ?? [];
      // Index returned items by their composite key, reading the CONFIGURED partition-key attribute
      // (not a hardcoded `pk`). BatchGet response order is not contractual, so we then emit matches
      // in the REQUESTED order, which gives the `related` links a stable order.
      const itemByKey = new Map<string, ExactIndexItem>();
      for (const item of items) {
        const key = item[this.pkName];
        if (typeof key === 'string') itemByKey.set(key, item);
      }
      const matches: ExactMatch[] = [];
      for (const [key, id] of byKey) {
        const item = itemByKey.get(key);
        if (!item) continue; // miss → omit (no `related` link)
        if (item.exactEvidenceVersion !== 1) {
          // Do not silently accept a legacy title-only item as a valid Exact Match. A deployment
          // must re-index under the writer's v1 evidence contract before this reader is enabled.
          return err({ kind: 'lookup/backend-unavailable', message: `exact-index row ${key} has unsupported evidence version` });
        }
        if (!item.text) {
          // A row that EXISTS but has no text is a corrupt index entry - fail loudly rather than
          // link an empty entry (data-contract failure). Distinct from a miss.
          return err({ kind: 'lookup/backend-unavailable', message: `exact-index row ${key} is missing text` });
        }
        matches.push({
          identifier: id,
          passage: { text: item.text, sourceUri: item.sourceUri, title: item.title },
        });
      }
      return ok(matches);
    } catch (e) {
      // Table missing / IAM / throttle / timeout / network → transient-or-config backend failure.
      // A typed error (AGENTS.md rule 4), never a throw; the Router audits it as `lookupFault` (D-98).
      return err({ kind: 'lookup/backend-unavailable', message: errorMessage(e) });
    }
  }
}
