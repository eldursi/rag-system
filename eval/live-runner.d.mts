// Types for live-runner.mjs, so the TypeScript runner Lambda and the tests can import it.
export interface GoldenCase {
  readonly id: string;
  readonly category: string;
  readonly query: string;
  readonly expectSource?: string;
  readonly shouldRefuse?: boolean;
}

export interface CaseObservation {
  readonly id: string;
  readonly httpStatus: number;
  readonly traceId?: string | null;
  readonly refused?: boolean;
  readonly answer?: string;
  readonly citations?: readonly { sourceUri: string | null; snippet: string }[];
  auditRecord?: unknown;
}

export interface LiveEvalResult {
  readonly exitCode: 0 | 1 | 2;
  readonly observations: { readonly version: 1; readonly cases: CaseObservation[] };
}

export type AuditReader = (traceId: string) => Promise<unknown>;

export const REQUEST_TIMEOUT_MS: number;
export function diagnose(status: number): string;
export function cloudWatchAuditReader(
  filterLogEvents: (params: {
    logGroupName: string;
    startTime?: number;
    filterPattern: string;
    limit: number;
  }) => Promise<{ events?: { message?: string }[] } | undefined>,
  logGroupName: string,
  options?: { startTime?: number; attempts?: number; delayMs?: number },
): AuditReader;
export function runLiveEval(options: {
  baseUrl: string;
  cases: readonly GoldenCase[];
  bars: Readonly<Record<string, unknown>>;
  readAuditRecord?: AuditReader;
  fetchImpl?: typeof fetch;
  log?: (line: string) => void;
  timeoutMs?: number;
}): Promise<LiveEvalResult>;
