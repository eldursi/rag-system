// A test MCP gateway in front of POST /query (D-207): AWS runs the MCP server, we write configuration only.
// Dev only and opt-in (context `mcpGateway=true`); the company gateway replaces it.
import { CfnOutput } from 'aws-cdk-lib';
import type { RestApi } from 'aws-cdk-lib/aws-apigateway';
import {
  ApiGatewayHttpMethod, Gateway, GatewayAuthorizer,
} from 'aws-cdk-lib/aws-bedrockagentcore';
import { Construct } from 'constructs';

export const MCP_TOOL_NAME = 'ask_the_docs';

export interface McpGatewayConstructProps {
  readonly api: RestApi;
}

export class McpGatewayConstruct extends Construct {
  constructor(scope: Construct, id: string, props: McpGatewayConstructProps) {
    super(scope, id);
    const gateway = new Gateway(this, 'Gateway', {
      gatewayName: 'rag-ask-the-docs-test',
      authorizerConfiguration: GatewayAuthorizer.withNoAuth(), // no sign-in for now (ADR-0019)
    });
    const target = gateway.addApiGatewayTarget('QueryTarget', {
      restApi: props.api,
      stage: 'prod',
      apiGatewayToolConfiguration: {
        toolFilters: [{ filterPath: '/query', methods: [ApiGatewayHttpMethod.POST] }],
        toolOverrides: [{
          path: '/query',
          method: ApiGatewayHttpMethod.POST,
          name: MCP_TOOL_NAME,
          description: 'Ask the internal documentation a question. Returns a grounded answer with source links, or a refusal when the docs do not cover the question.',
        }],
      },
    });
    // AgentCore reads the stage export when it creates the target: the stage with the request model goes first.
    target.node.addDependency(props.api.deploymentStage);
    new CfnOutput(this, 'GatewayUrl', { value: gateway.gatewayUrl ?? '', description: 'MCP endpoint of the test gateway' });
  }
}
