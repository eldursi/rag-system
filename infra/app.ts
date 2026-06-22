// CDK app entry point. Defines the RAG data/KB stack (ticket #5/#6). Region is pinned to
// eu-west-1 (invariant #1); the region fitness test asserts it on every stack.
//
// GATE NOTE (ADR-0011/0013): these resources are built ahead of the bake-off gate on explicit user
// instruction, against fact-checked shapes. Nothing here is DEPLOYED until the gate is green —
// `cdk synth` is the checkpoint.
import { App, Stack, RemovalPolicy, Token, type StackProps } from 'aws-cdk-lib';
import { Table, AttributeType, BillingMode } from 'aws-cdk-lib/aws-dynamodb';
import { LogGroup, RetentionDays } from 'aws-cdk-lib/aws-logs';
import type { Construct } from 'constructs';
import { isIP } from 'node:net';
import { ManagedKbConstruct } from './constructs/managed-kb-construct.js';
import { QueryApiConstruct } from './constructs/query-api-construct.js';

const ENV = { region: 'eu-west-1' } as const; // invariant #1: eu-west-1 only
const DEFAULT_DAILY_CAP = 2000;
// RFC 5737 TEST-NET range: closed-by-default placeholder until real office/VPN CIDRs are supplied.
const DEFAULT_ALLOWED_CIDRS = ['203.0.113.0/24'];

export interface RagStackProps extends StackProps {
  // dev default is DESTROY; prod passes RETAIN so data/KB survive a stack replacement.
  readonly removalPolicy?: RemovalPolicy;
  readonly dailyCap?: number;
  readonly allowedCidrs?: readonly string[];
}

export class RagStack extends Stack {
  constructor(scope: Construct, id: string, props?: RagStackProps) {
    super(scope, id, props);
    // Invariant #1 enforced on the STACK itself, not just buildApp(): the exported RagStack can be
    // instantiated elsewhere, so fail fast if it's ever pinned to another region (Codex full-review
    // L10). Only assert when the region is concrete (a token means env-agnostic synth — skip).
    if (!Token.isUnresolved(this.region) && this.region !== 'eu-west-1') {
      throw new Error(`RagStack must deploy to eu-west-1 (invariant #1); got ${this.region}`);
    }
    const removalPolicy = props?.removalPolicy ?? RemovalPolicy.DESTROY;
    const dailyCap = parsePositiveInteger(props?.dailyCap ?? this.node.tryGetContext('dailyCap'), DEFAULT_DAILY_CAP);
    const allowedCidrs = parseCidrs(props?.allowedCidrs ?? this.node.tryGetContext('allowedCidrs'), DEFAULT_ALLOWED_CIDRS);

    // Org-wide cost counter + idempotency + kill-switch (DynamoCostGuard). Single 'pk' string key;
    // TTL on 'ttl' auto-expires idem (15 min) and daily-counter (2 day) items.
    const costTable = new Table(this, 'CostTable', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      removalPolicy,
    });

    // Exact-lookup index (DynamoExactLookup). Composite key value `kind#value` stored under 'pk'.
    const exactTable = new Table(this, 'ExactIndexTable', {
      partitionKey: { name: 'pk', type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy,
    });

    // Immutable audit sink for /query (CloudWatchAuditLog, ADR-0009 no-SSO MVP substitute).
    const auditLogGroup = new LogGroup(this, 'AuditLogGroup', {
      logGroupName: '/rag/audit',
      retention: RetentionDays.ONE_YEAR,
      removalPolicy,
    });

    // The Managed KB itself (Lambda-backed custom resource — invariant #9). removalPolicy now
    // reaches the KB too, not just the tables/logs (Codex infra review).
    const managedKb = new ManagedKbConstruct(this, 'ManagedKb', { knowledgeBaseName: 'rag-managed-kb', removalPolicy });

    new QueryApiConstruct(this, 'QueryApi', {
      knowledgeBaseId: managedKb.knowledgeBaseId,
      costTable,
      exactTable,
      auditLogGroup,
      dailyCap,
      allowedCidrs: [...allowedCidrs],
    });
  }
}

function parsePositiveInteger(value: unknown, fallback: number): number {
  if (value === undefined) return fallback;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`dailyCap config must be a positive integer (got ${JSON.stringify(value)})`);
  }
  return n;
}

function parseCidrs(value: unknown, fallback: readonly string[]): string[] {
  if (value === undefined) return [...fallback];
  const cidrs = Array.isArray(value) ? value : String(value).split(',');
  const cleaned = cidrs.map((v) => String(v).trim()).filter((v) => v.length > 0);
  if (cleaned.length === 0) {
    throw new Error('allowedCidrs config must contain at least one CIDR');
  }
  for (const cidr of cleaned) {
    assertValidCidr(cidr);
  }
  return cleaned;
}

function assertValidCidr(cidr: string): void {
  const [address, prefix, extra] = cidr.split('/');
  if (!address || prefix === undefined || extra !== undefined) {
    throw new Error(`allowedCidrs entries must be CIDR ranges (got ${JSON.stringify(cidr)})`);
  }
  const version = isIP(address);
  if (version === 0 || !/^\d+$/.test(prefix)) {
    throw new Error(`allowedCidrs entries must be valid CIDR ranges (got ${JSON.stringify(cidr)})`);
  }
  const prefixLength = Number(prefix);
  const maxPrefix = version === 4 ? 32 : 128;
  if (prefixLength < 0 || prefixLength > maxPrefix) {
    throw new Error(`allowedCidrs prefix is out of range (got ${JSON.stringify(cidr)})`);
  }
  if (prefixLength === 0) {
    throw new Error(`allowedCidrs must not include a global /0 range (got ${JSON.stringify(cidr)})`);
  }
}

// Exported so the region fitness test can build the app without synthesising.
export function buildApp(): App {
  const app = new App();
  new RagStack(app, 'RagStack', { env: ENV });
  return app;
}

// CDK entry point (cdk.json -> `npx tsx infra/app.ts`). Constructing the app is enough; the CDK
// CLI auto-synthesises on exit.
buildApp();
