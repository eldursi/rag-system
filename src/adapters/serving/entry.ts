// Lambda entrypoint for the serving REST API (ADR-0019). Wires the production app from env on cold
// start and dispatches by API Gateway resource path: POST /feedback -> feedback handler, everything
// else -> the /query handler. AWS clients are constructed here but make NO calls until a request
// arrives, so importing this module is side-effect-light; it is the only module that runs
// createProductionApp().
import { createProductionApp } from '../../compose.js';
import { makeApiGatewayHandler, makeFeedbackHandler, type ApiGatewayProxyEvent, type LambdaInvocationContext } from './lambda-handler.js';

const app = createProductionApp();
// Browser origins allowed to call the API directly (browser-origin policy, D-86).
const browserPolicy = { trustedOrigins: (process.env.TRUSTED_ORIGINS ?? '').split(',').filter(Boolean) };
// secret-header mode (ADR-0020, D-95): both routes require the proxy's header; `none` passes undefined.
const queryHandler = makeApiGatewayHandler(app.router, app.auditLog, browserPolicy, app.proxySecret);
const feedbackHandler = makeFeedbackHandler(app.feedback, browserPolicy, app.proxySecret);

export const handler = (event: ApiGatewayProxyEvent, context: LambdaInvocationContext) =>
  event.resource === '/feedback' ? feedbackHandler(event) : queryHandler(event, context);
