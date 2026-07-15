// ManagedKbConstruct: provisions a Bedrock Managed Knowledge Base via a Lambda-backed custom
// resource (invariant #9). The Lambda-backed path is live-proven. Current AWS docs expose more
// native data-source/storage shapes than the original proof had, but full native managed-KB
// create/update/delete coverage still needs target-account proof before this construct switches.
//
// SDK BUNDLING (Codex full-review M7): the handler imports @aws-sdk/client-bedrock-agent. Managed
// KB is brand new, so the Node 20 runtime's *bundled* SDK is very unlikely to carry the MANAGED
// create/get/delete shapes at deploy time. So we BUNDLE the pinned SDK into the asset (NodejsFunction
// + esbuild, externalModules:[]) rather than rely on the runtime — the same approach as the query
// Lambda. This guarantees the verified 3.1073.0 shapes ship.
import { CustomResource, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { Runtime } from 'aws-cdk-lib/aws-lambda';
import { NodejsFunction } from 'aws-cdk-lib/aws-lambda-nodejs';
import { Role, ServicePrincipal, PolicyStatement, Effect } from 'aws-cdk-lib/aws-iam';
import type { IBucket } from 'aws-cdk-lib/aws-s3';
import { Provider } from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { opsLogGroup } from './log-retention.js';

const ENTRY = join(dirname(fileURLToPath(import.meta.url)), '..', 'lambdas', 'managed-kb', 'index.ts');

export interface ManagedKbConstructProps {
  readonly knowledgeBaseName: string;
  // The S3 corpus bucket the managed connector reads (the ingestion spine + dev seed content).
  readonly corpusBucket: IBucket;
  // S3 prefixes the data source crawls. Default ['gitlab/'] — keeps the ingestion-state/ manifest
  // prefix out of the index.
  readonly inclusionPrefixes?: string[];
  // dev default DESTROY; prod passes RETAIN so the KB survives a stack replacement.
  readonly removalPolicy?: RemovalPolicy;
  // Reserved for when AWS ships a native managed-KB L1 type; must be false today (invariant #9).
  readonly useNativeCfn?: boolean;
}

export class ManagedKbConstruct extends Construct {
  readonly knowledgeBaseId: string;
  readonly dataSourceId: string;

  constructor(scope: Construct, id: string, props: ManagedKbConstructProps) {
    super(scope, id);
    if (props.useNativeCfn) {
      throw new Error('useNativeCfn is not supported: CloudFormation has no managed-vector-store KB type yet');
    }
    const stack = Stack.of(this); // region/account from the (eu-west-1-pinned) stack, not env

    // Service role the KB assumes. Trust is scoped with aws:SourceAccount to prevent cross-account
    // confused-deputy use of the bedrock service principal (Codex infra review).
    // NOTE: bedrock:InvokeModel on foundation-model/* is broad; tighten to the exact embedding
    // model at the least-privilege DoD pass once the bake-off pins it.
    const removalPolicy = props.removalPolicy ?? RemovalPolicy.DESTROY;
    const kbRole = new Role(this, 'KbServiceRole', {
      assumedBy: new ServicePrincipal('bedrock.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': stack.account } },
      }),
    });
    // Retain the service role with the KB (Codex full-review M6): under prod RETAIN, deleting the
    // stack must not orphan a retained KB by deleting the role it assumes.
    kbRole.applyRemovalPolicy(removalPolicy);
    kbRole.addToPolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ['bedrock:InvokeModel'],
        resources: [`arn:aws:bedrock:${stack.region}::foundation-model/*`],
      }),
    );
    // The managed connector reads the corpus bucket as the KB's service role — grant S3 GetObject
    // scoped to the crawled prefixes only (Codex Medium): the KB cannot read the ingestion-state/
    // manifest's object contents. NOTE: grantRead still adds bucket-level s3:List* (Codex Low) — we
    // deliberately leave listing bucket-wide rather than add an s3:prefix condition, because the
    // managed connector's exact list behavior is unproven ([VERIFY]) and an over-tight ListBucket
    // could deny it live; tighten with a prefix condition at the least-privilege DoD pass once the
    // connector's list pattern is confirmed. No object-content exposure remains either way.
    for (const prefix of props.inclusionPrefixes ?? ['gitlab/']) {
      props.corpusBucket.grantRead(kbRole, `${prefix.replace(/\/+$/, '')}/*`);
    }

    // The custom-resource handlers — esbuild-bundled with the pinned @aws-sdk/client-bedrock-agent
    // (externalModules:[] forces the SDK INTO the bundle rather than using the runtime's older one).
    const onEvent = new NodejsFunction(this, 'KbOnEvent', {
      runtime: Runtime.NODEJS_20_X,
      entry: ENTRY,
      handler: 'onEvent',
      timeout: Duration.minutes(2),
      bundling: { externalModules: [] },
      logGroup: opsLogGroup(this, 'KbOnEventLogs'), // bounded retention (design Part 3)
    });
    const isComplete = new NodejsFunction(this, 'KbIsComplete', {
      runtime: Runtime.NODEJS_20_X,
      entry: ENTRY,
      handler: 'isComplete',
      timeout: Duration.minutes(2),
      bundling: { externalModules: [] },
      logGroup: opsLogGroup(this, 'KbIsCompleteLogs'),
    });
    // Least privilege (Codex infra review): isComplete only READS; onEvent also creates/deletes.
    isComplete.addToRolePolicy(
      new PolicyStatement({ effect: Effect.ALLOW, actions: ['bedrock:GetKnowledgeBase'], resources: ['*'] }),
    );
    onEvent.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        // Create needs '*' (KB ARN unknown pre-create); Get/Delete/Update operate on the created KB.
        actions: [
          'bedrock:CreateKnowledgeBase',
          'bedrock:GetKnowledgeBase',
          'bedrock:DeleteKnowledgeBase',
          'bedrock:UpdateKnowledgeBase',
        ],
        resources: ['*'],
      }),
    );
    onEvent.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ['iam:PassRole'],
        resources: [kbRole.roleArn],
        // Confused-deputy guard: this role may only be passed to Bedrock (Codex infra review).
        conditions: { StringEquals: { 'iam:PassedToService': 'bedrock.amazonaws.com' } },
      }),
    );

    // Async provisioning: poll GetKnowledgeBase until ACTIVE (create) or gone (delete).
    const provider = new Provider(this, 'KbProvider', {
      onEventHandler: onEvent,
      isCompleteHandler: isComplete,
      queryInterval: Duration.seconds(30),
      totalTimeout: Duration.minutes(30),
      // Bound the framework Lambda's log retention too (Codex Medium): ProviderProps.logGroup takes
      // an explicit group (no LogRetention custom resource — which would change the CR fitness count).
      logGroup: opsLogGroup(this, 'KbProviderLogs'),
    });

    const cr = new CustomResource(this, 'ManagedKb', {
      serviceToken: provider.serviceToken,
      removalPolicy,
      properties: { name: props.knowledgeBaseName, roleArn: kbRole.roleArn },
    });

    this.knowledgeBaseId = cr.getAttString('KnowledgeBaseId');

    // --- S3 data source (a second custom resource; the KB is empty without one) ---------------
    const dsOnEvent = new NodejsFunction(this, 'KbDsOnEvent', {
      runtime: Runtime.NODEJS_20_X,
      entry: ENTRY,
      handler: 'onDataSourceEvent',
      timeout: Duration.minutes(2),
      bundling: { externalModules: [] },
      logGroup: opsLogGroup(this, 'KbDsOnEventLogs'),
    });
    const dsIsComplete = new NodejsFunction(this, 'KbDsIsComplete', {
      runtime: Runtime.NODEJS_20_X,
      entry: ENTRY,
      handler: 'isDataSourceComplete',
      timeout: Duration.minutes(2),
      bundling: { externalModules: [] },
      logGroup: opsLogGroup(this, 'KbDsIsCompleteLogs'),
    });
    dsIsComplete.addToRolePolicy(
      new PolicyStatement({ effect: Effect.ALLOW, actions: ['bedrock:GetDataSource'], resources: ['*'] }),
    );
    dsOnEvent.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: [
          'bedrock:CreateDataSource',
          'bedrock:GetDataSource',
          'bedrock:DeleteDataSource',
          'bedrock:UpdateDataSource',
        ],
        resources: ['*'], // data-source ARN unknown pre-create; scope at the least-privilege DoD pass
      }),
    );
    const dsProvider = new Provider(this, 'KbDsProvider', {
      onEventHandler: dsOnEvent,
      isCompleteHandler: dsIsComplete,
      queryInterval: Duration.seconds(15),
      totalTimeout: Duration.minutes(15),
      logGroup: opsLogGroup(this, 'KbDsProviderLogs'), // bound framework Lambda retention (Codex Medium)
    });
    // Passing knowledgeBaseId (a token from the KB CR) makes this depend on the KB existing first.
    const dsCr = new CustomResource(this, 'ManagedKbDataSource', {
      serviceToken: dsProvider.serviceToken,
      removalPolicy,
      properties: {
        knowledgeBaseId: this.knowledgeBaseId,
        name: `${props.knowledgeBaseName}-s3`,
        // The managed S3 connector takes a bucket NAME (+ owner account), not an ARN; prefixes go
        // under filterConfiguration (confirmed against the live API + AWS docs).
        bucketName: props.corpusBucket.bucketName,
        bucketOwnerAccountId: stack.account,
        inclusionPrefixes: props.inclusionPrefixes ?? ['gitlab/'],
      },
    });
    this.dataSourceId = dsCr.getAttString('DataSourceId');
  }
}
