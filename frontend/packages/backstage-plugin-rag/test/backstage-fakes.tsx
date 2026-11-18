// Plain stand-ins for the 3 Backstage APIs the plugin reads (config, discovery, fetch), so the
// tests run the real `useRagClient`, the real `RagClient` and the real `<RagChat>` without a
// Backstage app. Each test file wires `fakeUseApi` in with `vi.mock('@backstage/core-plugin-api')`.
//
// `@backstage/test-utils` is not used: its current release needs `@backstage/core-plugin-api`
// ^1.13, a second copy next to this plugin's ^1.12.8.
import { render, type RenderResult } from '@testing-library/react';
import { ThemeProvider, createTheme, type Theme } from '@material-ui/core';
import type { ReactElement } from 'react';

export interface FetchCall {
  url: string;
  init: RequestInit | undefined;
}

const registry = new Map<string, unknown>();

/** Replaces `useApi`: returns the fake registered for the ref's id, and fails loudly otherwise. */
export function fakeUseApi(ref: { id: string }): unknown {
  const api = registry.get(ref.id);
  if (!api) throw new Error(`no fake Backstage API registered for ${ref.id}`);
  return api;
}

export const DISCOVERY_ORIGIN = 'http://backstage.test';

export interface BackstageSetup {
  /** Answers each `fetchApi.fetch` call. */
  respond: (call: FetchCall) => Response | Promise<Response>;
  /** The `rag.transport` frontend config value; absent by default. */
  transport?: string;
}

/** Registers fresh fakes and returns the list every `fetchApi.fetch` call is recorded in. */
export function setUpBackstage({ respond, transport }: BackstageSetup): { calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  registry.clear();
  registry.set('core.config', {
    getOptionalString: (key: string) => (key === 'rag.transport' ? transport : undefined),
    getOptionalConfig: () => undefined,
  });
  registry.set('core.discovery', {
    getBaseUrl: async (pluginId: string) => `${DISCOVERY_ORIGIN}/api/${pluginId}`,
  });
  registry.set('core.fetch', {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const call = { url: String(input), init };
      calls.push(call);
      return respond(call);
    },
  });
  return { calls };
}

export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** Renders inside a Material-UI v4 theme, as the Backstage app shell does. */
export function renderInTheme(ui: ReactElement, theme: Theme = createTheme()): RenderResult {
  return render(<ThemeProvider theme={theme}>{ui}</ThemeProvider>);
}
