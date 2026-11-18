// Production must not be able to delete its own evidence.
//
// Every stateful resource in the target split gets RemovalPolicy.RETAIN and both stacks get
// CloudFormation termination protection when `isProd` is true — and none of it was asserted
// anywhere. Exactly one test built a production stack at all (`runtime-upgrade.fitness.test.ts`),
// and that one is about Node runtimes; every other test builds dev stacks. The behaviour was
// correct and completely unguarded.
//
// The blast radius is the largest of any guard in this repo, and it is not hypothetical:
// [[D-22]] records that the Knowledge Base is REPLACED when an immutable index property changes.
// `UpdateReplacePolicy` is the setting that decides whether that replacement keeps or destroys the
// vector data, so a routine configuration change — not a `cdk destroy` — is the realistic path to
// losing the corpus. `DeletionPolicy` covers the destroy case; both must be Retain.
//
// Deliberately asserts BOTH directions. A test that only checked prod could be satisfied by
// hardcoding Retain everywhere, which would silently break dev teardown (docs/11 D1: dev stays
// DESTROY + auto-clean for cheap teardown). Checking that dev is Delete proves the flag is
// load-bearing rather than decorative.
//
// Deliberately enumerates stateful resources by TYPE rather than by name, so a stateful resource
// added later without a removal policy fails here instead of being discovered after it is gone.
import { describe, it, expect } from 'vitest';
import { App, Stack } from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../infra/retrieval-stack.js';

/** Resource types that hold data whose loss cannot be undone by redeploying. */
const STATEFUL = [
  'AWS::S3::Bucket',
  // The source tokens are populated BY HAND from a source owner (see ingestion-stack.ts), so losing
  // them on a replacement costs a conversation with GitLab/Confluence admins rather than a re-sync.
  // They were the only stateful resource in either target stack that did not follow removalPolicy.
  'AWS::SecretsManager::Secret',
  'AWS::DynamoDB::Table',
  'AWS::S3Vectors::VectorBucket',
  'AWS::S3Vectors::Index',
  'AWS::Bedrock::KnowledgeBase',
];

type Res = { Type: string; DeletionPolicy?: string; UpdateReplacePolicy?: string };

function statefulResources(isProd: boolean): { stacks: Stack[]; entries: [string, Res][] } {
  const app = new App({ context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' } });
  const ingestion = buildIngestionStack(app, isProd);
  const retrieval = buildRetrievalStack(app, ingestion, isProd);
  const entries: [string, Res][] = [];
  for (const stack of [ingestion, retrieval]) {
    const resources = (Template.fromStack(stack).toJSON() as { Resources: Record<string, Res> }).Resources;
    for (const [id, r] of Object.entries(resources)) {
      if (STATEFUL.includes(r.Type)) entries.push([`${stack.stackName}/${id}`, r]);
    }
  }
  return { stacks: [ingestion, retrieval], entries };
}

describe('production retains its data; dev stays disposable', () => {
  it('retains every stateful resource in production, on delete AND on replacement', () => {
    const { entries } = statefulResources(true);
    // The vacuity check belongs here, not in an `it` of its own: the filter below returns [] for an
    // empty set, so this assertion IS the thing that stops the file passing on nothing.
    expect(entries.length).toBeGreaterThanOrEqual(8);
    expect(new Set(entries.map(([, r]) => r.Type)).size).toBeGreaterThanOrEqual(4);
    const unprotected = entries.filter(
      ([, r]) => r.DeletionPolicy !== 'Retain' || r.UpdateReplacePolicy !== 'Retain',
    );
    expect(
      unprotected.map(([id, r]) => `${id} (${r.Type}) Deletion=${r.DeletionPolicy} UpdateReplace=${r.UpdateReplacePolicy}`),
      'A stateful resource without Retain can be destroyed by a stack replacement, not just by ' +
        'cdk destroy - see D-22, where an immutable index change REPLACES the knowledge base.',
    ).toEqual([]);
  });

  it('enables termination protection on both production stacks', () => {
    const { stacks } = statefulResources(true);
    expect(stacks.map((s) => `${s.stackName}=${s.terminationProtection}`)).toEqual([
      'RagIngestionStack=true',
      'RagRetrievalStack=true',
    ]);
  });

  it('leaves dev disposable, so the protection is driven by the flag and not hardcoded', () => {
    const { stacks, entries } = statefulResources(false);
    expect(entries.every(([, r]) => r.DeletionPolicy === 'Delete')).toBe(true);
    expect(stacks.every((s) => s.terminationProtection !== true)).toBe(true);
  });
});

// Review L2 (D-105): the sync manifest under ingestion-state/ is the only record of what the
// corpus holds; a lost or overwritten manifest leaves orphans that are never tombstoned. Bucket
// versioning keeps the previous manifest. Old versions expire, so rewrites do not grow cost forever.
describe('the corpus bucket keeps prior versions of the sync state (L2)', () => {
  it('versions the corpus bucket and expires noncurrent versions', () => {
    const app = new App({ context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' } });
    const template = Template.fromStack(buildIngestionStack(app, false));
    const buckets = Object.values(template.findResources('AWS::S3::Bucket')) as { Properties?: Record<string, any> }[];
    const versioned = buckets.filter((b) => b.Properties?.VersioningConfiguration?.Status === 'Enabled');
    expect(versioned).toHaveLength(1);
    const rules = versioned[0]!.Properties!.LifecycleConfiguration?.Rules ?? [];
    expect(rules.some((r: any) => r.Status === 'Enabled' && r.NoncurrentVersionExpiration?.NoncurrentDays > 0)).toBe(true);
  });
});

// D-115: point-in-time recovery (PITR: DynamoDB keeps a continuous backup for 35 days, so a table
// can be restored to any second in that window) is on in production for the 2 tables whose rows
// cannot be rebuilt: FeedbackTable (user verdicts) and FreshnessTable (the withdrawal pause, sync
// watermarks, leases). CostTable (a daily counter) and ExactIndexTable (rebuilt by the next sync)
// stay without it.
describe('point-in-time recovery on the tables that cannot be rebuilt (D-115)', () => {
  const TABLES = ['FeedbackTable', 'FreshnessTable', 'CostTable', 'ExactIndexTable'];

  function pitrByTable(isProd: boolean): Record<string, boolean> {
    const app = new App({ context: { gitlabProjects: 'group/repo', confluenceSpaces: 'ENG' } });
    const ingestion = buildIngestionStack(app, isProd);
    const retrieval = buildRetrievalStack(app, ingestion, isProd);
    const out: Record<string, boolean> = {};
    for (const stack of [ingestion, retrieval]) {
      const tables = Template.fromStack(stack).findResources('AWS::DynamoDB::Table') as Record<
        string,
        { Properties?: Record<string, any> }
      >;
      for (const [id, t] of Object.entries(tables)) {
        const name = TABLES.find((n) => id.startsWith(n));
        if (name) out[name] = t.Properties?.PointInTimeRecoverySpecification?.PointInTimeRecoveryEnabled === true;
      }
    }
    return out;
  }

  it('turns PITR on for FeedbackTable and FreshnessTable in production only', () => {
    expect(pitrByTable(true)).toEqual({
      FeedbackTable: true,
      FreshnessTable: true,
      CostTable: false,
      ExactIndexTable: false,
    });
  });

  it('leaves PITR off in dev, so the setting is driven by the production flag', () => {
    expect(pitrByTable(false)).toEqual({
      FeedbackTable: false,
      FreshnessTable: false,
      CostTable: false,
      ExactIndexTable: false,
    });
  });
});
