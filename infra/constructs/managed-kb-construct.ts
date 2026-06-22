// ManagedKbConstruct: provisions a Bedrock Managed Knowledge Base via a Lambda-backed custom
// resource (invariant #9). There is no native CloudFormation type for a *managed* vector-store KB
// (fact-checked 2026-06-22 against AWS::Bedrock::KnowledgeBase), so this is the sanctioned path
// until AWS ships one — guarded by `useNativeCfn` for that future.
//
// DEPLOY-TIME RISK (Codex infra review): the handler is a plain .mjs that imports
// @aws-sdk/client-bedrock-agent from the Lambda Node 20 runtime (no bundling, to keep synth
// deterministic). Managed KB is new, so before first deploy verify the runtime's bundled SDK is
// recent enough to accept the MANAGED shape; if not, ship the client as a Lambda layer / asset
// dependency. Tracked as a pre-deploy check (we are pre-gate, nothing is deployed yet).
import { CustomResource, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { Function as LambdaFunction, Runtime, Code } from 'aws-cdk-lib/aws-lambda';
import { Role, ServicePrincipal, PolicyStatement, Effect } from 'aws-cdk-lib/aws-iam';
import { Provider } from 'aws-cdk-lib/custom-resources';
import { Construct } from 'constructs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ASSET = join(dirname(fileURLToPath(import.meta.url)), '..', 'lambdas', 'managed-kb');

export interface ManagedKbConstructProps {
  readonly knowledgeBaseName: string;
  // dev default DESTROY; prod passes RETAIN so the KB survives a stack replacement.
  readonly removalPolicy?: RemovalPolicy;
  // Reserved for when AWS ships a native managed-KB L1 type; must be false today (invariant #9).
  readonly useNativeCfn?: boolean;
}

export class ManagedKbConstruct extends Construct {
  readonly knowledgeBaseId: string;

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
    const kbRole = new Role(this, 'KbServiceRole', {
      assumedBy: new ServicePrincipal('bedrock.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': stack.account } },
      }),
    });
    kbRole.addToPolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: ['bedrock:InvokeModel'],
        resources: [`arn:aws:bedrock:${stack.region}::foundation-model/*`],
      }),
    );

    // The custom-resource handlers (plain .mjs; SDK comes from the Node 20 runtime).
    const onEvent = new LambdaFunction(this, 'KbOnEvent', {
      runtime: Runtime.NODEJS_20_X,
      handler: 'index.onEvent',
      code: Code.fromAsset(ASSET),
      timeout: Duration.minutes(2),
    });
    const isComplete = new LambdaFunction(this, 'KbIsComplete', {
      runtime: Runtime.NODEJS_20_X,
      handler: 'index.isComplete',
      code: Code.fromAsset(ASSET),
      timeout: Duration.minutes(2),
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
    });

    const cr = new CustomResource(this, 'ManagedKb', {
      serviceToken: provider.serviceToken,
      removalPolicy: props.removalPolicy ?? RemovalPolicy.DESTROY,
      properties: { name: props.knowledgeBaseName, roleArn: kbRole.roleArn },
    });

    this.knowledgeBaseId = cr.getAttString('KnowledgeBaseId');
  }
}
