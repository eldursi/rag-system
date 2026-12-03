# Journey 1: An employee asks a question

An employee uses the "Ask the docs" chat in Backstage to ask about indexed documents.

## Ask and read the answer

<div role="region" aria-label="A recorded answer that cites pages from both sources. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/worked-example.png"><img src="../assets/slides/worked-example.png" alt="A recorded answer that cites pages from both sources" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/worked-example.gif)

[![A chat answer with citations](../assets/slides/ui-answer.png)](../assets/slides/ui-answer.png)

1. Enter a question in the box at the bottom of the panel. Select the send button or press Enter.
2. The question moves into the thread, and the chat shows 3 moving dots while it waits. The send button becomes "Stop": select it to cancel the request. After a Stop or an error, the question comes back into the box, so you can send it again.
3. Read the answer. Select a number in the text, or a source chip under the answer, to open the source page.
4. Check the index age at the right of the row under the answer. A warning can say that recent changes or some sources are missing.
5. Ask a follow-up in the same conversation, or select the "New conversation" icon in the panel header to start again.
6. Select the copy button under an answer to copy its text.

The system searches indexed pages and checks the draft against its sources. If it cannot support an answer, it returns a refusal.

The system uses the last 3 turns for a follow-up. Conversation data becomes eligible for deletion 24 hours after the last turn.
Deletion is asynchronous, so the data can remain longer. See [personal data and retention](data-flow-inventory.md).

## Give feedback

Use the thumbs-up or thumbs-down button below an answer or refusal.
Thumbs-down opens a short report. Select 1 category (optional) and add a comment (optional). Select "Send report".
Feedback does not change the answer. If submission fails, the chat shows an error.

## When the chat cannot answer

<div role="region" aria-label="Each check can refuse the question with a fixed sentence; otherwise the answer returns with citations. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/refusal.png"><img src="../assets/slides/refusal.png" alt="Each check can refuse the question with a fixed sentence; otherwise the answer returns with citations" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/refusal.gif)

<div role="region" aria-label="The 4 guardrail policies on the question and the answer, and 2 refusals in the plugin. Scroll horizontally to read the diagram." tabindex="0" style="overflow-x: auto;">
  <a href="../assets/slides/guardrails.png"><img src="../assets/slides/guardrails.png" alt="The 4 guardrail policies on the question and the answer, and 2 refusals in the plugin" style="width: 1200px; max-width: none;"></a>
</div>

Scroll horizontally or open the image to read the diagram.

[View the steps](../assets/slides/guardrails.gif)

| What the employee sees | What it means | What to do |
|---|---|---|
| "Couldn't find an answer" | The system could not provide a supported answer. | Check the source pages or ask another question. |
| "Outside what I can answer" | A guardrail blocked the request. | Ask a different question. |
| "Ask the docs is busy" | A request limit or service capacity stopped the question. | Wait a few seconds and try again. |
| "Daily limit reached" | The daily question cap is exhausted. | Try again after the cap resets at 00:00 UTC. |
| "Paused: spending limit" | The Spend stop is on. | Wait for the Owner to clear it. |
| "Paused for a content fix" | The Owner paused answers while content is removed. | Try again later. |
| "Access refused" | The API or a proxy refused the request. | Sign in again if you use Backstage. Contact the service owner if it continues. |
| "Request stopped" | The employee selected Stop, or the chat received no response within 35 seconds. | Try again if needed. |
| "Something went wrong" | The request failed, for example because the network or a backend service failed. | Try again shortly. Contact the service owner if it continues. |

A freshness warning does not block an answer. "These docs may be out of date" means the answer could miss recent edits.
"Some docs could not be refreshed" means some documents are missing from answers or out of date. It has 2 causes:

- The sync could not index the newest version of a document, for example because the file is too large.
  Answers leave that document out.
- The sync could not read a whole GitLab project or Confluence space. Answers use its older text.

The warning stays until someone fixes the cause at the source. Tell the service owner if it stays.
Both warnings can appear together.

## How a question uses the daily cap

A cited answer, a refusal, and a guardrail block each use 1 unit. A fault after the cost check also uses 1 unit.
A busy response, content pause, daily cap stop, or Spend stop does not use a unit.

## Related pages

- [User journeys](journeys.md): how the 3 journeys connect.
- [Content-owner journey](journey-content-owner.md): when source changes reach the index.
- [Code tour](code-tour.md): 1 question followed through the code.
- [Architecture reference](architecture.md): request processing, limits, and source code.
- [Failure modes](failure-modes.md): failure conditions and the controls that detect them.
