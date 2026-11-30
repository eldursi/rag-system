// The plugin's public shape: a classic plugin with id `rag` and a non-routable widget for the app root.
import { describe, expect, it } from 'vitest';
import * as entry from '../src/index.js';

describe('@internal/plugin-rag entry point', () => {
  it('registers the classic plugin with id rag and exports only the plugin and the widget', () => {
    expect(entry.ragPlugin.getId()).toBe('rag');
    expect(typeof entry.RagChatWidget).toBe('function');
    expect(Object.keys(entry).sort()).toEqual(['RagChatWidget', 'ragPlugin']);
  });
});
