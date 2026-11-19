// Pins the Lambda runtime baseline (D-66): target-stack functions run Node.js 24 and Python 3.14.
// Must not pass on a stack that still has an older runtime; bump it with a decision-log entry.
import { describe, it } from 'vitest';
import { App } from 'aws-cdk-lib';
import { Match, Template } from 'aws-cdk-lib/assertions';
import { buildIngestionStack } from '../../infra/ingestion-stack.js';
import { buildRetrievalStack } from '../../infra/retrieval-stack.js';

describe('fitness: supported Lambda runtime baseline', () => {
  it('uses Node.js 24 and Python 3.14 for target-stack functions', () => {
    const app = new App();
    const ingestion = buildIngestionStack(app, true);
    const retrieval = buildRetrievalStack(app, ingestion, true);
    const ingestionTemplate = Template.fromStack(ingestion);
    const retrievalTemplate = Template.fromStack(retrieval);

    for (const handler of ['gitlab_export.handler.lambda_handler', 'confluence_export.handler.lambda_handler']) {
      ingestionTemplate.hasResourceProperties('AWS::Lambda::Function', { Handler: handler, Runtime: 'python3.14' });
    }
    retrievalTemplate.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'index.handler',
      Runtime: 'nodejs24.x',
      Environment: Match.objectLike({ Variables: Match.objectLike({ KNOWLEDGE_BASE_ID: Match.anyValue() }) }),
    });
  });
});
