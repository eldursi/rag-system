// Fitness: the query role holds exactly the grants each engine path needs (D-100, D-107).
// Fitness test: locks the security-critical IAM grants + Guardrail config, so a future refactor of
// the constructs can't silently drop them and still synth green. These are SYNTH-LEVEL assertions
// (no live AWS) - they guard regressions in:
//   - the query Lambda needs dynamodb:TransactWriteItems (the cost guard's atomic TransactWrite, ADR-0007)
//   - the Guardrail's contextual-grounding filter must BLOCK (ADR-0008 BLOCK-only)
//   - the agentic loop (the 'managed-kb' engine branch of QueryApiConstruct) needs
//     bedrock:InvokeModelWithResponseStream + GetDocumentContent
// Built on RagRetrievalStack since the legacy RagStack was deleted (D-109). The managed-KB service
// role tests went with ManagedKbConstruct.
import { describe, it, expect } from 'vitest';
import { App, Stack } from 'aws-cdk-lib';
import { Table, AttributeType } from 'aws-cdk-lib/aws-dynamodb';
import { LogGroup } from 'aws-cdk-lib/aws-logs';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';
import { QueryApiConstruct } from '../../infra/constructs/query-api-construct.js';

function template(): Template {
  const app = new App();
  return Template.fromStack(buildRetrievalStack(app, buildIngestionStack(app, false), false));
}

// No stack deploys the 'managed-kb' engine any more, but the branch is still in QueryApiConstruct
// until it is removed (D-109 follow-up). Its grants stay pinned on a bare construct until then.
function managedKbEngineTemplate(): Template {
  const stack = new Stack(new App(), 'AgenticIamStack', { env: { region: 'eu-west-1' } });
  const table = (id: string) => new Table(stack, id, { partitionKey: { name: 'pk', type: AttributeType.STRING } });
  new QueryApiConstruct(stack, 'QueryApi', {
    knowledgeBaseId: 'KB123',
    backend: 'managed-kb',
    costTable: table('Cost'),
    freshnessTable: table('Fresh'),
    exactTable: table('Exact'),
    auditLogGroup: new LogGroup(stack, 'Audit'),
    dailyCap: 10,
    queryConsole: false,
  });
  return Template.fromStack(stack);
}

describe('fitness: /query IAM + Guardrail (ADR-0007, ADR-0008)', () => {
  // grantReadWriteData does NOT include the transaction action, but the cost guard does the
  // cap+kill-switch as one TransactWrite - without this the first agentic call 403s.
  it('grants dynamodb:TransactWriteItems to the query Lambda', () => {
    expect(JSON.stringify(template().toJSON())).toContain('dynamodb:TransactWriteItems');
  });

  // The agentic retrieval loop streams the planning LLM and reads source docs.
  it('grants the agentic-loop Bedrock streaming + document actions', () => {
    const json = JSON.stringify(managedKbEngineTemplate().toJSON());
    expect(json).toContain('bedrock:InvokeModelWithResponseStream');
    expect(json).toContain('bedrock:GetDocumentContent');
  });

  // The contextual-grounding filter must be BLOCK (not the NONE default) - ADR-0008 BLOCK-only.
  it('synthesizes the Guardrail GROUNDING filter with Action BLOCK', () => {
    template().hasResourceProperties('AWS::Bedrock::Guardrail', {
      ContextualGroundingPolicyConfig: {
        FiltersConfig: Match.arrayWith([Match.objectLike({ Type: 'GROUNDING', Action: 'BLOCK' })]),
      },
    });
  });
});
