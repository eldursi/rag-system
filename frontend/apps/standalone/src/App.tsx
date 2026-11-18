// The standalone page: a header and `<RagChat>`. A local dev harness, not hosted (D-51).
import { RagChat } from '@rag/chat-ui';
import '@rag/chat-ui/styles.css';

// Build-time env, set via `VITE_RAG_API_BASE_URL` (e.g. in CI or a `.env.local`).
// Falls back to a local-dev placeholder so `vite dev`/`vite build` work with no setup.
const RAG_API_BASE_URL = import.meta.env.VITE_RAG_API_BASE_URL ?? 'http://localhost:3000';

export function App(): React.JSX.Element {
  return (
    <main className="app-shell">
      <h1>Ask the docs</h1>
      <p className="app-shell__subtitle">Internal RAG over GitLab and Confluence.</p>
      <RagChat apiBaseUrl={RAG_API_BASE_URL} />
    </main>
  );
}
