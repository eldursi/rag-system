// DynamoExactLookup: the production ExactLookup implementation over the exact-index table. It resolves
// detected identifiers to documents, so the Router can attach `related` links to the answer. A hit
// is a link, never Evidence.
//
// Miss and failure differ: an identifier not in the index is omitted from the result (a miss only
// means no link). A backend failure (table missing, IAM, throttle, timeout, unprocessed keys)
// returns lookup/backend-unavailable; a fault is never reported as a miss. The Router lets the answer continue without it
// on it and records the message on the audit record. The reader uses only `title` and `sourceUri`;
// rows written before D-209 also carry `text` and `exactEvidenceVersion`, which it ignores.
import { BatchGetCommand } from '@aws-sdk/lib-dynamodb';
import { ok, err, type Result } from '../../core/result/result.js';
import type { ExactMatch, Identifier } from '../../core/entities/entities.js';
import { errorMessage, type LookupError } from '../../core/errors/errors.js';
import type { ExactLookup } from '../../modules/interfaces/exact-lookup.js';
import type { AwsSendClient } from '../aws-send-client.js';

export interface DynamoExactLookupConfig {
  readonly tableName: string;
}

// The composite key keeps identifiers of different kinds from colliding (a Jira key and a route
// can share a string). It must match the ingestion writer.
function identifierKey(id: Identifier): string {
  return `${id.kind}#${id.value}`;
}

interface ExactIndexItem {
  pk?: unknown;
  sourceUri?: string;
  title?: string;
}

export class DynamoExactLookup implements ExactLookup {
  constructor(
    private readonly client: AwsSendClient,
    private readonly config: DynamoExactLookupConfig,
  ) {}

  async lookup(identifiers: readonly Identifier[]): Promise<Result<ExactMatch[], LookupError>> {
    if (identifiers.length === 0) return ok([]);
    // Dedupe by composite key: BatchGet rejects duplicate keys.
    const byKey = new Map<string, Identifier>();
    for (const id of identifiers) byKey.set(identifierKey(id), id);
    const keys = [...byKey.keys()].map((pk) => ({ pk }));
    // BatchGetItem takes up to 100 keys; the classifier detects at most 4, so 1 batch is enough.
    try {
      const resp = (await this.client.send(
        // Strongly consistent: exact rows are deleted when a document is withdrawn, and an
        // eventually consistent read could still return a row ingestion just removed.
        new BatchGetCommand({
          RequestItems: { [this.config.tableName]: { Keys: keys, ConsistentRead: true } },
        }),
      )) as {
        Responses?: Record<string, ExactIndexItem[]>;
        UnprocessedKeys?: Record<string, unknown>;
      };
      // Unprocessed keys mean the lookup did not complete; reporting them as misses would be wrong.
      const unprocessed = resp.UnprocessedKeys?.[this.config.tableName];
      if (unprocessed && (unprocessed as { Keys?: unknown[] }).Keys?.length) {
        return err({ kind: 'lookup/backend-unavailable', message: 'DynamoDB returned unprocessed keys' });
      }
      const items = resp.Responses?.[this.config.tableName] ?? [];
      // BatchGet response order is not guaranteed, so matches follow the requested order, which
      // gives the `related` links a stable order.
      const itemByKey = new Map<string, ExactIndexItem>();
      for (const item of items) {
        if (typeof item.pk === 'string') itemByKey.set(item.pk, item);
      }
      const matches: ExactMatch[] = [];
      for (const [key, id] of byKey) {
        const item = itemByKey.get(key);
        if (!item) continue; // miss: no `related` link
        matches.push({ identifier: id, title: item.title, sourceUri: item.sourceUri });
      }
      return ok(matches);
    } catch (e) {
      return err({ kind: 'lookup/backend-unavailable', message: errorMessage(e) });
    }
  }
}
