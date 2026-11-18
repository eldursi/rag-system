// ManagedKbConstruct: the legacy RagStack's Bedrock Managed Knowledge Base, provisioned by a
// Lambda-backed custom resource. Deleted at cutover. Must not be copied: CloudFormation now supports
// a Managed KB natively (`Type: MANAGED`), so new managed-KB work uses the native type
// (AGENTS.md rule 12, ADR-0011 amendment).
// The handler bundles the pinned @aws-sdk/client-bedrock-agent (esbuild, externalModules: []),
// because the Lambda runtime's own SDK may lack the MANAGED create/get/delete shapes.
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
  // S3 prefixes the data source crawls. The sync-state prefix (ingestion-state/) must stay out.
  readonly inclusionPrefixes: string[];
  // dev default DESTROY; prod passes RETAIN so the KB survives a stack replacement.
  readonly removalPolicy?: RemovalPolicy;
}

export class ManagedKbConstruct extends Construct {
  readonly knowledgeBaseId: string;
  readonly dataSourceId: string;

  constructor(scope: Construct, id: string, props: ManagedKbConstructProps) {
    super(scope, id);
    const stack = Stack.of(this); // region/account from the (eu-west-1-pinned) stack, not env

    // Service role the KB assumes. Trust is scoped with aws:SourceAccount to prevent cross-account
    // confused-deputy use of the bedrock service principal.
    // NOTE: bedrock:InvokeModel on foundation-model/* is broad. It is left broad because this
    // construct is deleted at cutover.
    const removalPolicy = props.removalPolicy ?? RemovalPolicy.DESTROY;
    const kbRole = new Role(this, 'KbServiceRole', {
      assumedBy: new ServicePrincipal('bedrock.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': stack.account } },
      }),
    });
    // Retain the service role with the KB: under prod RETAIN, deleting the
    // stack must not orphan a retained KB by deleting the role it assumes.
    kbRole.applyRemovalPolicy(removalPolicy);
    kbRole.addToPolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ['bedrock:InvokeModel'],
        resources: [`arn:aws:bedrock:${stack.region}::foundation-model/*`],
      }),
    );
    // The managed connector reads the corpus bucket as the KB's service role - grant S3 GetObject
    // scoped to the crawled prefixes only: the KB cannot read the ingestion-state/ sync state's
    // object contents. NOTE: grantRead still adds bucket-level s3:List* - we deliberately leave
    // listing bucket-wide rather than add an s3:prefix condition, because the managed connector's
    // exact list behavior is unproven ([VERIFY]) and an over-tight ListBucket could deny it live.
    // No object-content exposure remains either way.
    for (const prefix of props.inclusionPrefixes) {
      props.corpusBucket.grantRead(kbRole, `${prefix.replace(/\/+$/, '')}/*`);
    }

    // The custom-resource handlers - esbuild-bundled with the pinned @aws-sdk/client-bedrock-agent
    // (externalModules:[] forces the SDK INTO the bundle rather than using the runtime's older one).
    const onEvent = new NodejsFunction(this, 'KbOnEvent', {
      runtime: Runtime.NODEJS_24_X,
      entry: ENTRY,
      handler: 'onEvent',
      timeout: Duration.minutes(2),
      bundling: { externalModules: [] },
      logGroup: opsLogGroup(this, 'KbOnEventLogs'), // bounded retention
    });
    const isComplete = new NodejsFunction(this, 'KbIsComplete', {
      runtime: Runtime.NODEJS_24_X,
      entry: ENTRY,
      handler: 'isComplete',
      timeout: Duration.minutes(2),
      bundling: { externalModules: [] },
      logGroup: opsLogGroup(this, 'KbIsCompleteLogs'),
    });
    // Least privilege: isComplete only READS; onEvent also creates/deletes.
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
        // Confused-deputy guard: this role may only be passed to Bedrock.
        conditions: { StringEquals: { 'iam:PassedToService': 'bedrock.amazonaws.com' } },
      }),
    );

    // Async provisioning: poll GetKnowledgeBase until ACTIVE (create) or gone (delete).
    const provider = new Provider(this, 'KbProvider', {
      onEventHandler: onEvent,
      isCompleteHandler: isComplete,
      queryInterval: Duration.seconds(30),
      totalTimeout: Duration.minutes(30),
      // Bound the framework Lambda's log retention too: ProviderProps.logGroup takes
      // an explicit group (no LogRetention custom resource - which would change the CR fitness count).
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
      runtime: Runtime.NODEJS_24_X,
      entry: ENTRY,
      handler: 'onDataSourceEvent',
      timeout: Duration.minutes(2),
      bundling: { externalModules: [] },
      logGroup: opsLogGroup(this, 'KbDsOnEventLogs'),
    });
    const dsIsComplete = new NodejsFunction(this, 'KbDsIsComplete', {
      runtime: Runtime.NODEJS_24_X,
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
        resources: ['*'], // data-source ARN unknown pre-create; left broad, the construct goes at cutover
      }),
    );
    const dsProvider = new Provider(this, 'KbDsProvider', {
      onEventHandler: dsOnEvent,
      isCompleteHandler: dsIsComplete,
      queryInterval: Duration.seconds(15),
      totalTimeout: Duration.minutes(15),
      logGroup: opsLogGroup(this, 'KbDsProviderLogs'), // bound framework Lambda retention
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
        inclusionPrefixes: props.inclusionPrefixes,
      },
    });
    this.dataSourceId = dsCr.getAttString('DataSourceId');
  }
}
