// The plugin's public shape: a classic plugin with id `rag`, a non-routable widget for the app
// root and a routable page.
import { describe, expect, it } from 'vitest';
import * as entry from '../src/index.js';

describe('@internal/plugin-rag entry point', () => {
  it('registers the classic plugin with id rag and exports the widget and the page', () => {
    expect(entry.ragPlugin.getId()).toBe('rag');
    expect(typeof entry.RagChatWidget).toBe('function');
    expect(typeof entry.RagPage).toBe('function');
    expect(entry.rootRouteRef).toBeDefined();
  });
});
