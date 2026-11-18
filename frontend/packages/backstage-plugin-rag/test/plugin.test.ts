// The plugin's public shape (D-90): a classic plugin with id `rag`, a non-routable widget for the
// app root and a routable page. Ticket 19: no copy of the answer components lives in the plugin.
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as entry from '../src/index.js';

describe('@internal/plugin-rag entry point', () => {
  it('registers the classic plugin with id rag and exports the widget and the page', () => {
    expect(entry.ragPlugin.getId()).toBe('rag');
    expect(typeof entry.RagChatWidget).toBe('function');
    expect(typeof entry.RagPage).toBe('function');
    expect(entry.rootRouteRef).toBeDefined();
  });

  it('keeps no duplicate of the chat-ui answer, citation or feedback components', () => {
    // A path, not `new URL(..., import.meta.url)`: Vite rewrites that pattern into an asset URL.
    const here = dirname(fileURLToPath(import.meta.url));
    expect(existsSync(join(here, '../src/components/AskDocs'))).toBe(false);
  });
});
