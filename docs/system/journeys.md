# User journeys

These pages follow 3 people through the system, 1 step at a time.

- **The employee** asks a question.
- **The content owner** publishes, changes or removes a page.
- **The deployer and the owner** change the settings and deploy.

How to read a journey page:

- Each journey has its own page with pictures and 1 table.
- A picture too big for 1 screen is cut into parts. Read the parts in order.
- The table says what the person sees, what the system does, how long it takes and which code proves it.

- The code is the source of truth. A fact that the code does not prove is marked `[VERIFY]`.
- Timing that is not a constant in the code is marked "estimate".
- Each source names the file and the symbol (a function, constant or class). For a doc, it names the file and
  the section heading. No source gives a line number, because lines move. This is the rule of
  [`architecture.md`](architecture.md), "Scope and method".
- The words follow the [glossary](../glossary.md). For the parts and their entry points, see the
  [system map](system-map.md).

## The 3 people and where their journeys meet

The journeys meet at 3 places:

- **The corpus** connects the content owner to the employee.
- **The API** connects the employee to the system.
- **The deployment** connects the owner and the deployer to both.

**Part 1 of 2 - how the employee and the content owner reach the corpus.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  EMP["Employee<br/>asks questions in Backstage"]
  CO["Content owner<br/>writes pages in GitLab or Confluence"]

  subgraph SYS["The system in eu-west-1"]
    API["The API<br/>POST /query and POST /feedback"]
    CORPUS["The corpus<br/>S3 files and the Knowledge Base"]
    SYNC["The sync<br/>twice a day"]
  end

  EMP -->|"Journey 1: question,<br/>answer, feedback"| API
  API -->|"reads passages"| CORPUS
  CO -->|"Journey 2: publish,<br/>change, remove"| SYNC
  SYNC -->|"writes changed pages only"| CORPUS
```

**Part 2 of 2 - how the owner and the deployer shape the system.**

```mermaid
%%{init: {"flowchart": {"wrappingWidth": 300, "nodeSpacing": 25, "rankSpacing": 30, "subGraphTitleMargin": {"top": 4, "bottom": 14}}}}%%
flowchart TD
  DEP["Owner and deployer<br/>approve sources, set limits, deploy"]

  subgraph SYS["The system in eu-west-1"]
    API["The API<br/>POST /query and POST /feedback"]
    SYNC["The sync<br/>twice a day"]
    DEPLOY["The deployment<br/>2 CDK stacks and the Allowlist"]
  end

  DEP -->|"Journey 3: settings and<br/>deploy"| DEPLOY
  DEPLOY -.->|"defines which sources<br/>the sync may read"| SYNC
  DEPLOY -.->|"defines the cap, the<br/>model and the protection<br/>mode"| API
```

---

## The 3 journeys

| Journey | Who | Starts at | What the page shows | Read it to learn |
|---|---|---|---|---|
| [1. An employee asks a question](journey-employee.md) | Employee | The Backstage chat "Ask the docs" | Every screen from "Ask" to the cited answer. Each stop has its own screen: busy, "Paused for a content fix" (the Content pause), "Paused: spending limit" (the Spend stop), the daily cap, blocked, refused, "Something went wrong" and "Request stopped". Then the index age, a follow-up question and feedback. | What an employee sees, and why |
| [2. A content owner publishes, changes or removes a page](journey-content-owner.md) | Content owner | A saved page. There is no webhook: the sync reads the source at 03:00 and 12:00 UTC | How a saved page reaches the answers: the Allowlist, the twice-daily sync, new, changed, deleted, deprecated and unreadable pages, and the longest wait (19 h). | When a change becomes answerable |
| [3. The deployer and the owner](journey-deployer-owner.md) | Deployer and owner | The owner's decisions. The deployer puts them in 1 file and deploys | How a source, the cap, the budget and the model are set, then validated and deployed: production through GitLab CI, dev from a laptop. | Which settings exist, and which checks guard a deploy |
