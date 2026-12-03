// The Bruno collection (bruno/rag-system) must stay in step with the serving handler: every request
// targets a real route, every JSON body parses, and every public route has a request.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FEEDBACK_CATEGORIES } from '../src/modules/interfaces/feedback.js';

const DIR = join(__dirname, '..', 'bruno', 'rag-system');
const requestFiles = readdirSync(DIR).filter((f) => f.endsWith('.bru') && f !== 'collection.bru');

// Returns the body of a top-level `name { ... }` block (closing brace alone at column 0).
function block(text: string, name: string): string | undefined {
  const m = new RegExp(`^${name} \\{\\n([\\s\\S]*?)^\\}`, 'm').exec(text);
  return m?.[1];
}
function urlOf(text: string): string {
  const m = /^(?:get|post) \{\n\s+url: (.+)$/m.exec(text);
  return m?.[1]?.trim() ?? '';
}

describe('bruno collection', () => {
  const texts = requestFiles.map((f) => ({ f, text: readFileSync(join(DIR, f), 'utf8') }));

  it('finds requests', () => {
    expect(requestFiles.length).toBeGreaterThan(0);
  });

  it('has a thumbs-down request with a valid category, the event that sends the feedback email (D-270)', () => {
    const down = texts.find(({ text }) => urlOf(text) === '{{baseUrl}}feedback' && /"verdict": "down"/.test(text));
    expect(down, 'a feedback request with verdict down').toBeDefined();
    const body = JSON.parse((block(down!.text, 'body:json') ?? '').replace(/\{\{\w+\}\}/g, 'x'));
    expect(FEEDBACK_CATEGORIES).toContain(body.category);
  });

  it('uses only the public paths', () => {
    for (const { f, text } of texts) {
      expect(['{{baseUrl}}query', '{{baseUrl}}feedback'], f).toContain(urlOf(text));
    }
  });

  it('has valid JSON in every body:json block after {{var}} substitution', () => {
    for (const { f, text } of texts) {
      const body = block(text, 'body:json');
      if (body === undefined) continue;
      expect(() => JSON.parse(body.replace(/\{\{\w+\}\}/g, 'x')), f).not.toThrow();
    }
  });

  it('names every public route of the serving handler', () => {
    const handler = readFileSync(join(__dirname, '..', 'src/implementations/serving/lambda-handler.ts'), 'utf8');
    const collection = readFileSync(join(DIR, 'collection.bru'), 'utf8');
    const urls = texts.map(({ text }) => urlOf(text));
    for (const route of ['/query', '/feedback']) {
      expect(handler, route).toContain(`'${route}'`);
      expect(collection, route).toContain(route.slice(1));
      expect(urls, route).toContain(`{{baseUrl}}${route.slice(1)}`);
    }
  });

  it('sends the shared secret header from an environment variable that is empty by default (D-95)', () => {
    const collection = readFileSync(join(DIR, 'collection.bru'), 'utf8');
    expect(collection).toContain('x-rag-shared-secret: {{sharedSecret}}');
    const env = readFileSync(join(DIR, 'environments', 'dev.bru'), 'utf8');
    expect(env).toMatch(/^\s*sharedSecret:\s*$/m);
  });

  it('commits no live URL: the dev base URL is empty and the template shows the shape with a trailing slash', () => {
    const dev = readFileSync(join(DIR, 'environments', 'dev.bru'), 'utf8');
    expect(dev).toMatch(/^\s*baseUrl:[ \t]*$/m);
    const template = readFileSync(join(DIR, 'environments', 'template.bru'), 'utf8');
    expect(template).toMatch(/baseUrl: https:\/\/\S+\/prod\/\n/);
  });
});
