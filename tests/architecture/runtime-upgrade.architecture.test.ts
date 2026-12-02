// Pins the Lambda runtime baseline (D-66): target-stack functions run Node.js 24 and Python 3.14.
// Must not pass on a stack that still has an older runtime; bump it with a decision-log entry.
import { describe, it } from 'vitest';
import { Match } from 'aws-cdk-lib/assertions';
import { synthStacks } from '../support/synth.js';

describe('architecture: supported Lambda runtime baseline', () => {
  it('uses Node.js 24 and Python 3.14 for target-stack functions', () => {
    const { ingestionTemplate, retrievalTemplate } = synthStacks({}, true);

    for (const handler of ['gitlab_import.handler.lambda_handler', 'confluence_import.handler.lambda_handler']) {
      ingestionTemplate.hasResourceProperties('AWS::Lambda::Function', { Handler: handler, Runtime: 'python3.14' });
    }
    retrievalTemplate.hasResourceProperties('AWS::Lambda::Function', {
      Handler: 'index.handler',
      Runtime: 'nodejs24.x',
      Environment: Match.objectLike({ Variables: Match.objectLike({ CONVERSATION_TABLE_NAME: Match.anyValue() }) }),
    });
  });
});
