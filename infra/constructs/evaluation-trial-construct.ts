// EvaluationTrialConstruct (D-153, ticket 73): what the side-by-side trial of the 2 AWS judges needs.
// Owner, 2026-11-25: "Do both sides and then I can decide which one to remove and which one to keep."
//
// Judge A - Bedrock RAG evaluation job with our own answers ("bring your own inference responses"):
//   the harness writes the golden-set answers and their cited passages to the bucket, then starts a
//   job that assumes JobRole. https://docs.aws.amazon.com/bedrock/latest/userguide/rag-eval-service-roles.html
// Judge B - AgentCore Evaluations: the harness calls Evaluate with built-in judges and with Judge,
//   1 custom LLM judge on our eu. model profile. https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/create-evaluator.html
//
// Opt-in by context `evalTrial=on`; the owner removes the loser after the trial.
import { CfnOutput, Duration, RemovalPolicy, Stack } from 'aws-cdk-lib';
import { CfnEvaluator } from 'aws-cdk-lib/aws-bedrockagentcore';
import { PolicyStatement, Role, ServicePrincipal } from 'aws-cdk-lib/aws-iam';
import { BlockPublicAccess, Bucket, BucketEncryption } from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

// Our grounding question for 1 answer, in the judge's words. {context} holds the question and the
// passages (sent as a tool result); {assistant_turn} holds the answer. No ground-truth placeholder,
// so the same judge can later run online.
const JUDGE_INSTRUCTIONS = [
  'You judge 1 answer from an internal documentation assistant.',
  'The context holds the question and the passages the assistant retrieved, as a tool result.',
  'Score 1 if every claim in the answer is supported by the passages and the answer addresses the question.',
  'Score 0.5 if the answer addresses the question but some claims are not in the passages.',
  'Score 0 if the answer contradicts the passages, or none of it is supported.',
  'A refusal that says the sources do not answer scores 1 when the passages do not answer the question, and 0 when they do.',
  '',
  'Context: {context}',
  '',
  'Answer: {assistant_turn}',
].join('\n');

export interface EvaluationTrialConstructProps {
  // The eu. model profile the custom judge uses (context `modelArn`, AGENTS.md rule 2).
  readonly judgeModelArn: string;
  readonly removalPolicy: RemovalPolicy;
}

export class EvaluationTrialConstruct extends Construct {
  constructor(scope: Construct, id: string, props: EvaluationTrialConstructProps) {
    super(scope, id);
    const stack = Stack.of(this);

    // Golden-set questions, our answers and cited passages: sample-corpus text, kept 30 days (D-26).
    const bucket = new Bucket(this, 'Bucket', {
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      encryption: BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      lifecycleRules: [{ expiration: Duration.days(30) }],
      removalPolicy: props.removalPolicy,
      autoDeleteObjects: props.removalPolicy === RemovalPolicy.DESTROY,
    });

    const jobRole = new Role(this, 'JobRole', {
      assumedBy: new ServicePrincipal('bedrock.amazonaws.com', {
        conditions: {
          StringEquals: { 'aws:SourceAccount': stack.account },
          ArnLike: { 'aws:SourceArn': `arn:${stack.partition}:bedrock:${stack.region}:${stack.account}:evaluation-job/*` },
        },
      }),
      description: 'Bedrock RAG evaluation jobs of the judge trial (D-153)',
    });
    bucket.grantReadWrite(jobRole);
    // The judge runs on an eu. profile, so the foundation models sit in EU Regions only.
    jobRole.addToPolicy(new PolicyStatement({
      actions: [
        'bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream', 'bedrock:CreateModelInvocationJob',
        'bedrock:StopModelInvocationJob', 'bedrock:GetInferenceProfile',
      ],
      resources: [
        `arn:${stack.partition}:bedrock:eu-*::foundation-model/*`,
        `arn:${stack.partition}:bedrock:${stack.region}:${stack.account}:inference-profile/*`,
      ],
    }));

    const judge = new CfnEvaluator(this, 'Judge', {
      evaluatorName: 'rag_grounded_answer',
      description: 'Is the answer supported by the retrieved passages? Trial judge (D-153)',
      level: 'TRACE',
      evaluatorConfig: {
        llmAsAJudge: {
          instructions: JUDGE_INSTRUCTIONS,
          modelConfig: { bedrockEvaluatorModelConfig: { modelId: props.judgeModelArn, inferenceConfig: { maxTokens: 512, temperature: 0 } } },
          ratingScale: {
            numerical: [
              { value: 0, label: 'Not grounded', definition: 'The answer contradicts the passages, or none of it is supported.' },
              { value: 0.5, label: 'Partly grounded', definition: 'Some claims are not in the passages.' },
              { value: 1, label: 'Grounded', definition: 'Every claim is in the passages and the answer addresses the question.' },
            ],
          },
        },
      },
    });

    new CfnOutput(stack, 'EvalTrialBucket', { value: bucket.bucketName });
    new CfnOutput(stack, 'EvalTrialJobRoleArn', { value: jobRole.roleArn });
    new CfnOutput(stack, 'EvalTrialJudgeArn', { value: judge.attrEvaluatorArn });
  }
}
