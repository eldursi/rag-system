// The routable "Ask the docs" page: Backstage header and layout around `<AskDocs>`.
import { Content, ContentHeader, Header, Page, SupportButton } from '@backstage/core-components';
import { AskDocs } from '../AskDocs/index.js';

/**
 * The "Ask the docs" page. Wired as a routable extension in `plugin.ts` —
 * host apps reach it by mounting `<RagPage />` on a route (see the README).
 */
export function RagPage(): React.JSX.Element {
  return (
    <Page themeId="tool">
      <Header
        title="Ask the docs"
        subtitle="Ask questions answered from the indexed internal corpus (GitLab and Confluence)."
      />
      <Content>
        <ContentHeader title="Ask a question">
          <SupportButton>
            Answers are grounded in the indexed corpus and cite their sources. A refusal means no
            grounded answer was found — it is never a normal answer. Use the report control under an
            answer to flag a problem.
          </SupportButton>
        </ContentHeader>
        <AskDocs />
      </Content>
    </Page>
  );
}
