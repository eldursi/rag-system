// Lambda entrypoint for /query (ticket #6). Wires the production app from env on cold start and
// exports the API Gateway handler. AWS clients are constructed here but make NO calls until a
// request arrives, so importing this module is side-effect-light; it is the only module that runs
// createProductionApp(). PRE-GATE: not deployed (ADR-0011/0013) — present so the CDK stack can
// point a Lambda at it once the gate opens.
import { createProductionApp } from '../../compose.js';
import { makeApiGatewayHandler } from './lambda-handler.js';

const app = createProductionApp();

export const handler = makeApiGatewayHandler(app.router, app.auditLog);
