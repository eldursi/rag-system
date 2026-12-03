// The importer body shared by both sources: 1 bounded batch of 1 project or space (spec 2.2). Each source's
// handler file only says how to build its adapter. The event is `{source, projectOrSpace, owner}` from 1
// ImportSource child. Each worker paces its requests at REQUESTS_PER_MINUTE / CONCURRENCY (spec 3.4): no
// shared limiter. This file reads no `process.env`: the handler file passes the environment in.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { CheckpointStore } from '../aws/checkpoint-store.js';
import { DynamoSourceLock } from '../aws/source-lock.js';
import type { SendClient } from '../aws/send-client.js';
import type { S3Sender } from '../aws/s3-object-store.js';
import type { SecretsSender } from '../aws/secrets.js';
import { required, type Env } from '../core/config.js';
import {
  TIME_MARGIN_MS, importCall, type ImportEvent, type LambdaCall, type Wiring, type WorkerResult,
} from '../core/import-worker.js';
import { RetryPolicy } from '../core/retry.js';

/** The AWS clients of 1 call. */
export interface Clients {
  readonly s3: S3Sender;
  readonly dynamo: SendClient;
  readonly secrets: SecretsSender;
}

/** What a source's handler file builds: its adapter and the engine's object store. */
export type BuildWiring = (input: { env: Env; s3: S3Sender; secrets: SecretsSender; retry: RetryPolicy }) => Promise<Wiring<never>>;

export interface RunImportDeps {
  readonly createClients?: (region: string) => Clients;
  readonly importCall?: typeof importCall;
}

/** AGENTS.md rule 1: EU only. The region is overridable, never silently another one. */
export const DEFAULT_REGION = 'eu-west-1';

function createClients(region: string): Clients {
  return {
    s3: new S3Client({ region }),
    dynamo: DynamoDBDocumentClient.from(new DynamoDBClient({ region })),
    secrets: new SecretsManagerClient({ region }),
  };
}

/**
 * The rate-limited policy of 1 call. A `Retry-After` longer than the call can sleep before its time margin
 * becomes `WaitRequired`.
 */
export function workerRetry(env: Env, context: Pick<LambdaCall, 'getRemainingTimeInMillis'>): RetryPolicy {
  const rate = Number(required('REQUESTS_PER_MINUTE', env)) / Number(env.CONCURRENCY || '1');
  return new RetryPolicy({
    callsPerMinute: rate,
    sleepBudget: () => (context.getRemainingTimeInMillis() - TIME_MARGIN_MS) / 1000,
  });
}

export async function runImport(
  event: ImportEvent, context: LambdaCall, env: Env, build: BuildWiring, deps: RunImportDeps = {},
): Promise<WorkerResult> {
  const clients = (deps.createClients ?? createClients)(env.AWS_REGION || DEFAULT_REGION);
  const source = required('SOURCE_NAME', env);
  const retry = workerRetry(env, context);
  const wiring = await build({ env, s3: clients.s3, secrets: clients.secrets, retry });
  const lock = new DynamoSourceLock(clients.dynamo, required('SYSTEM_STATE_TABLE_NAME', env));
  const checkpoints = new CheckpointStore(clients.s3, required('S3_BUCKET', env), source);
  return (deps.importCall ?? importCall)(event, context, source, wiring, lock, checkpoints, {
    lastSync: await lock.lastSnapshot(source), retry,
  });
}
