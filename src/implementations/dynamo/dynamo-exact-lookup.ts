// DynamoExactLookup: the production ExactLookup implementation over the exact-index table. It resolves
// detected identifiers to documents, so the Router can attach `related` links to the answer. A hit
// is a link, never Evidence.
//
// Miss and failure differ: an identifier not in the index is omitted from the result (a miss only
// means no link). A backend failure (table missing, IAM, throttle, timeout) returns
// lookup/backend-unavailable; a fault is never reported as a miss. The Router lets the answer continue
// and records the message on the audit record. The reader uses only `title` and `sourceUri`;
// rows written before D-209 also carry `text` and `exactEvidenceVersion`, which it ignores.
import { QueryCommand } from '@aws-sdk/lib-dynamodb';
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
    // Dedupe identifiers while preserving their requested order.
    const byKey = new Map<string, Identifier>();
    for (const id of identifiers) byKey.set(identifierKey(id), id);
    try {
      const matches: ExactMatch[] = [];
      for (const [key, id] of byKey) {
        const resp = (await this.client.send(new QueryCommand({
          TableName: this.config.tableName,
          KeyConditionExpression: 'pk = :pk',
          ExpressionAttributeValues: { ':pk': key },
          ConsistentRead: true,
          Limit: 3,
        }))) as { Items?: ExactIndexItem[] };
        for (const item of resp.Items ?? []) {
          matches.push({ identifier: id, title: item.title, sourceUri: item.sourceUri });
        }
      }
      return ok(matches);
    } catch (e) {
      return err({ kind: 'lookup/backend-unavailable', message: errorMessage(e) });
    }
  }
}
