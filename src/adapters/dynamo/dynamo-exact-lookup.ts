// DynamoExactLookup: the production ExactLookupPort adapter over a DynamoDB exact-index table.
// It resolves detected identifiers (Jira key, feature flag, route, service/repo) to exact passages
// so the Router's exact tier returns deterministic, cited evidence without agentic spend.
//
// Current proof: the exact table is provisioned by the single RagStack and the exact path is
// live-verified. Real GitLab population with approved projects is still pre-launch source
// configuration, not a missing adapter.
//
// Invariants: #1 (eu-west-1 client, client.ts), #2 (AWS types confined here), #4 (no throwing
// across the boundary - failures become a typed LookupError in a Result).
//
// MISS vs FAILURE (flagged for Codex): an identifier that is simply not in the index is returned
// as an OMITTED match (the result array just excludes it), NOT a lookup/not-found error - the
// documented exact tier is "ExactLookup + Retrieve", so the Router's supplementary Retrieve + the
// grounding gate handle misses. A real backend FAILURE (table missing, IAM, throttle, timeout,
// unprocessed keys) returns lookup/backend-unavailable, which the Router hard-fails on - never
// silently semantic-falling-back on a failure (Codex's earlier exact-tier guidance). `lookup/
// not-found` is left in the contract for a future stricter policy but is intentionally not emitted.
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
        // Strongly consistent: exact rows are DELETED when a doc is withdrawn or turns deprecated
        // (invariant #10 - never cite a tombstoned doc). An eventually-consistent replica can
        // still return a row the ingestion run just removed, and this lane's passage is cited
        // directly as evidence. The freshness gate only covers withdrawals that latched a pause;
        // a per-document delete has no such backstop, so close the window here. Cost is 2x RCU on
        // the handful of keys the classifier detects.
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
      // (not a hardcoded `pk`) - Codex M. BatchGet response order is not contractual, so we then
      // emit matches in the REQUESTED order (the Router uses the first passage as the answer) - Codex M.
      const itemByKey = new Map<string, ExactIndexItem>();
      for (const item of items) {
        const key = item[this.pkName];
        if (typeof key === 'string') itemByKey.set(key, item);
      }
      const matches: ExactMatch[] = [];
      for (const [key, id] of byKey) {
        const item = itemByKey.get(key);
        if (!item) continue; // miss → omit (Router supplements with Retrieve)
        if (item.exactEvidenceVersion !== 1) {
          // Do not silently accept a legacy title-only item as a valid Exact Match. A deployment
          // must re-index under the writer's v1 evidence contract before this reader is enabled.
          return err({ kind: 'lookup/backend-unavailable', message: `exact-index row ${key} has unsupported evidence version` });
        }
        if (!item.text) {
          // A row that EXISTS but has no text is a corrupt index entry - fail loudly rather than
          // cite empty evidence (data-contract failure, Codex M). Distinct from a miss.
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
      // The Router hard-fails on this (never semantic-fallback on a backend FAILURE - invariant #4
      // keeps it a typed error rather than a throw).
      return err({ kind: 'lookup/backend-unavailable', message: errorMessage(e) });
    }
  }
}
