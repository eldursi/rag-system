// Wire 1 source's cleanup to its checkpoints, corpus and source lock. The Lambda event is
// `{source, owner}`; the source name and the bucket come from the environment.
import { CheckpointStore } from '../aws/checkpoint-store.js';
import { DynamoSourceLock } from '../aws/source-lock.js';
import type { SendClient } from '../aws/send-client.js';
import { bundleDir, loadAllowlist } from '../aws/allowlist.js';
import { S3ObjectStore, type S3Sender } from '../aws/s3-object-store.js';
import { cleanupRemovedContent, type CleanupAdapter } from '../core/cleanup-removed-content.js';
import { required, type Env } from '../core/config.js';
import { STATE_PREFIX as CONFLUENCE_STATE_PREFIX, CONFLUENCE_SOURCE } from '../core/confluence-content.js';
import { GITLAB_SOURCE } from '../core/gitlab-content.js';
import { DRAINING_ATTR, EXPIRES_ATTR, LockLost, OWNER_ATTR } from '../core/source-record.js';
import type { LambdaCall } from '../core/import-worker.js';
import { utcIso } from '../core/formats.js';
import { ALLOWED_PROJECTS_FILE, ALLOWED_SPACES_FILE } from './config.js';
import { DEFAULT_REGION } from './run-import.js';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { S3Client } from '@aws-sdk/client-s3';
import { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';

// Cleanup stops at a checkpoint once less than this is left of the Lambda call (not the importer's margin).
export const CLEANUP_TIME_MARGIN_MS = 60_000;
export const CLEANUP_BATCH = 500;

const WHOLE_SECONDS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export interface CleanupEvent {
  readonly source?: unknown;
  readonly owner?: unknown;
}

/** What cleanup needs of a source: the shape of its state, and the projects or spaces that stay. */
export function cleanupAdapter(source: string, projectsOrSpaces: readonly string[]): CleanupAdapter {
  const shape = source === 'gitlab' ? GITLAB_SOURCE : CONFLUENCE_SOURCE;
  return {
    name: source,
    projectsOrSpaces,
    checkpointPrefix: source === 'gitlab' ? GITLAB_SOURCE.checkpointPrefix : CONFLUENCE_STATE_PREFIX,
    keyPrefix: shape.keyPrefix,
    cursorFields: shape.cursorFields,
    optionalCursorFields: shape.optionalCursorFields,
    documentPrefix: (name) => `${shape.keyPrefix}${name.replace(/^\/+|\/+$/g, '')}/`,
  };
}

export interface CleanupDeps {
  readonly s3: S3Sender;
  readonly dynamo: SendClient;
  /** Replaced in tests. */
  readonly cleanup?: typeof cleanupRemovedContent;
}

export async function handle(
  event: CleanupEvent, context: LambdaCall, env: Env, deps: CleanupDeps, projectsOrSpaces: readonly string[], options: { now?: Date } = {},
) {
  const source = required('SOURCE_NAME', env);
  if ((source !== 'gitlab' && source !== 'confluence') || event.source !== source) {
    throw new Error('cleanup source must match the configured source');
  }
  const owner = event.owner;
  if (typeof owner !== 'string' || !owner.startsWith('import#') || owner.length <= 'import#'.length) {
    throw new Error('cleanup requires an import owner');
  }
  const clock = (): Date => options.now ?? new Date();
  const bucket = required('S3_BUCKET', env);
  const lock = new DynamoSourceLock(deps.dynamo, required('SYSTEM_STATE_TABLE_NAME', env));

  const assertOwner = async (): Promise<void> => {
    const held = await lock.holder(source);
    const expiry = held[EXPIRES_ATTR];
    if (typeof expiry !== 'string' || !WHOLE_SECONDS.test(expiry) || Number.isNaN(Date.parse(expiry))) {
      throw new LockLost(`${source} lock has an invalid expiry`);
    }
    if (held[OWNER_ATTR] !== owner || held[DRAINING_ATTR] || utcIso(new Date(expiry)) !== expiry || Date.parse(expiry) <= clock().getTime()) {
      throw new LockLost(`${owner} no longer holds the ${source} lock`);
    }
  };

  await assertOwner();
  const expiresAt = utcIso(new Date(clock().getTime() + context.getRemainingTimeInMillis() + CLEANUP_TIME_MARGIN_MS));
  return (deps.cleanup ?? cleanupRemovedContent)({
    adapter: cleanupAdapter(source, projectsOrSpaces),
    checkpoints: new CheckpointStore(deps.s3, bucket, source),
    objects: new S3ObjectStore(deps.s3, bucket),
    assertOwner,
    limit: CLEANUP_BATCH,
    shouldStop: () => context.getRemainingTimeInMillis() <= CLEANUP_TIME_MARGIN_MS,
    invocation: context.awsRequestId,
    expiresAt,
    now: clock(),
  });
}

export interface CleanupRunDeps {
  readonly createClients?: (region: string) => Pick<CleanupDeps, 's3' | 'dynamo'>;
  readonly loadAllowlist?: typeof loadAllowlist;
  readonly cleanup?: CleanupDeps['cleanup'];
}

/** The Lambda body: the allowlist of the configured source reaches the cleanup. */
export function run(event: CleanupEvent, context: LambdaCall, env: Env, deps: CleanupRunDeps = {}) {
  const source = required('SOURCE_NAME', env);
  const projectsOrSpaces = (deps.loadAllowlist ?? loadAllowlist)(source === 'gitlab' ? ALLOWED_PROJECTS_FILE : ALLOWED_SPACES_FILE, bundleDir(env));
  const clients = (deps.createClients ?? createClients)(env.AWS_REGION || DEFAULT_REGION);
  return handle(event, context, env, { ...clients, cleanup: deps.cleanup }, projectsOrSpaces);
}

function createClients(region: string): Pick<CleanupDeps, 's3' | 'dynamo'> {
  return { s3: new S3Client({ region }), dynamo: DynamoDBDocumentClient.from(new DynamoDBClient({ region })) };
}

export const handler = (event: CleanupEvent, context: LambdaCall) => run(event, context, process.env);
