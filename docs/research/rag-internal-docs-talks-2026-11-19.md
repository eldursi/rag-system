# How teams present internal-docs RAG assistants

Scope: this note was written on 2026-11-19. It reviews 12 real talks, decks and engineering write-ups about internal-docs and enterprise-knowledge RAG assistants. The owner gave feedback on our deck titles. The prior pass, `docs/research/rag-intro-explainers-2026-11-19.md`, was thin. This pass reads what real teams said to colleagues and conferences. Each quote below is text I read in the source. Slide text for Spotify and Merck comes from the PDF decks themselves. Blog quotes come from a page-reading tool, so a small number of words can differ. Items I could not open are marked "not verified".

Terms used:
- RAG (retrieval-augmented generation): the system finds relevant text first, then an LLM writes an answer from that text.
- Connector: code that copies content from 1 tool (for example Confluence) into the search index.

## Sources

### 1. Spotify, "Building AiKA at Spotify" (KubeCon + CloudNativeCon Europe 2025 deck)
- **Source:** https://hosted-files.sched.co/kccnceu2025/fe/KubeCon%20AiKA.pdf. Speakers: Majd Salman, Jofre Mateu Matesanz. 2025. Slide deck, 21 slides. Related blog: https://backstage.spotify.com/blog/aika-data-plugins-coming-to-portal (Tom Barkan-Benkler, 2025-04-15).
- **Opening problem:** slide 2 says "Engineers consistently cite difficulty finding information and poor or missing documentation as major barriers to productivity". Slide 3, "Knowledge Fragmentation", shows 3 counts: "Internal Docs +10K sites", "Code Repositories +22K repos", "Communication +150 channels & more".
- **Slide titles (verbatim, in order):** "Knowledge Fragmentation"; "Large Language Models"; "Retrieval Augmented Generation / Hard problem meets new solution"; "Trust from Transparency / Knowledge Feedback Loop / Flexibility / Extensibility / Ubiquity"; "Same platform powering different experiences"; "1000+ employees use AiKA daily"; "As a knock-on effect, AiKA incentivises improvements to internal documentation"; "AiKA + Knowledge filters = Custom assistant"; "AiKA Goalie Bot / Automated Slack support"; "+100 support channels installed / 30% of internal support questions answered through the support bot"; "Learnings & Challenges"; "From Knowledge Assistant to Agent"; "We're releasing AiKA as part of Backstage Portal Cloud".
- **How RAG is explained:** 1 slide with the 3-word title "Retrieval Augmented Generation" and the line "Hard problem meets new solution". No analogy. The diagram does the explaining.
- **Diagrams:** slide 5 is a 2-lane flow. Top lane: "Documents" to "Embeddings model" to "Vectorstore". Bottom lane: "Query" goes to the vector store, "Context" comes back, "Query" + "Context" form the "Prompt", the "LLM" returns a "Response". Slide 12 is a service diagram: "Clients" (3rd party, CLI) to a "Load balancer" to "AIKA service", with side APIs ("Embedding API", "re-ranking API", "grounding API", "inference service") and stores ("BigQuery - events - token usage", "CloudSQL - messages - knowledge", "CloudSQL - traces - evaluations"). Slides 7, 9, 13, 14 are screenshots with no text (content not verified).
- **Scattered docs:** the problem slide counts sources by tool type. The fix is 1 platform with "Knowledge filters" per team. The value slide is "Trust from Transparency"; the blog says AiKA can "reference its source material". The deck does not show the citation UI (not verified). Permissions and freshness: not covered in the deck text.
- **What works:** numbers on the problem slide (10K sites, 22K repos, 150 channels). Plain noun titles. The honest "Learnings & Challenges" list: "Vector search is coarse", "More context is not that much better", "Every data source/format needs special consideration", "Hallucination vs bad data?". The point that the assistant pushes teams to fix their docs.
- **Cliché:** a full slide that only says "Large Language Models" with a sparkle emoji. "Hard problem meets new solution" is a slogan.

### 2. Merck Electronics, "Lessons learned in bringing a RAG chatbot with access to 50k+ diverse documents to production" (PyCon DE & PyData 2025 deck)
- **Source:** https://pretalx.com/pyconde-pydata-2025/talk/XLZQFA/ and slides https://pretalx.com/media/pyconde-pydata-2025/submissions/XLZQFA/resources/PyData_g1W0Jw1.pdf. Speakers: Bernhard Schäfer, Nico Mohr. 2025-04-24. Talk + 33-slide deck. No video listed.
- **Opening problem:** slide 6 "R&D Knowledge at Merck Electronics" shows 4 labelled pains around a "USER": "UNABLE TO FIND RELEVANT DATA EASY & QUICKLY", "HISTORIC DATA NOT LEVERAGED for decision making", "LOST KNOWLEDGE or becomes poorly accessible when people leave", "NEW EMPLOYEES AND ACQUISITIONS will take a long time to learn about the past". Sources shown: "Sharepoints", "Experiment Writeups", "Other internal/external Databases".
- **Slide titles (verbatim):** "Retrieval-Augmented Generation (RAG) with 3 lines of code"; "Production-grade RAG consists of many components"; "Agenda"; "Chatbot Use Case"; "R&D Knowledge at Merck Electronics"; "Our solution"; "Data Ingestion Pipeline / The hidden challenge"; "Architecture Overview"; "Pipeline Walkthrough"; "Key Takeaways"; "Chatbot Workflow / Combining everything together"; "Chatbot Workflow Walkthrough"; "Evaluation Framework / RAG chatbot hyperparameters"; "First user feedback"; "Defining test cases"; "Running the test suite as part of CI process"; "Iteration speed drives success"; "Lessons Learned". Agenda subtitles: "From Data Source to Vector Store", "From User Question to Chatbot Answer", "Test-driven Development for Chatbots".
- **How RAG is explained:** slide 2 shows RAG "with 3 lines of code". Slide 3 then shows the 5 real parts: "Chatbot UI", "Data Ingestion Pipeline", "Chatbot Workflow", "CI/CD & Test Suite", "LLM Tracing & Debugging". The contrast "What you see in tutorials" against "The hidden challenges" carries the message. No analogy.
- **Diagrams:** slide 7 "Our solution" is the problem slide redrawn: the same 3 source boxes now feed 1 "RAG Chatbot" box, with the result line "20+ Sharepoints and other data sources connected / 80k+ documents ingested / 150+ users". Slides 10 to 12 use a 6-step left-to-right pipeline strip: "Identify changes", "Download content", "Extract text", "Chunk texts", "Embed texts", "Update vector-store". Slides 15 to 22 use a 6-step answer strip: "Start LLM tracing", "Classify PII", "Retrieve accessible chunks", "Generate answer", "Retrieve inaccessible chunks", "Collect feedback". The current step is highlighted on each slide.
- **Scattered docs:** slide 8 names 4 "hidden challenges": "Scale", "Permissions", "Quality", "Updates" ("How do you keep information up to date when source documents constantly change?"). Freshness: "Weekly sync", "Incremental Logic" by modified time. Permissions: "Extract user permissions on a file level"; slide 19 shows a chunk's metadata with a "users" list. Links to source: "Recommend inaccessible documents ... Generate hyperlinks and page information for the documents ... Link to Sharepoint access request form".
- **What works:** the before/after pair of slides with the same boxes. A fixed step strip that repeats with 1 step highlighted. Real, pseudonymized user feedback ("What is a BC37000?" answered wrong). The "locked-but-relevant documents" idea: show a link even when the user cannot open it.
- **Cliché:** "One metric to rule them all". "INTERNAL KNOWLEDGE on demand, at your fingertips".

### 3. Uber, "Genie: Uber's Gen AI On-Call Copilot" (engineering blog)
- **Source:** https://www.uber.com/blog/genie-ubers-gen-ai-on-call-copilot/. Nicholas Marcott, Eduards Sidorovics, Paarth Chothani and others. 2024-10-10. Blog. InfoQ news summary: https://www.infoq.com/news/2024/10/uber-genie-rag-copilot (Eran Stiller, 2024-10-29).
- **Opening problem:** "In today's fast-paced tech environment, maintaining robust on-call operations is crucial". Figure 1 then shows about 45,000 questions per month in Slack channels. InfoQ frames the cause as "fragmented documentation".
- **Headings (verbatim):** "Introduction"; "A Closer Look: Problem and Motivation"; "Cumbersome Process"; "Hard to Find Information"; "Architectural Challenges"; "Deep Dive: Architecture"; "ETL"; "Data Prep"; "Embedding Generation"; "Pusher"; "Knowledge Service"; "Cost Tracking"; "Genie Performance Evaluation"; "Solutions to Challenges"; "Results"; "Future"; "Conclusion".
- **How RAG is explained:** RAG is chosen over fine-tuning because it needs no curated training set. The flow is described in 1 sentence: embed the question, fetch chunks from a vector database, give them to the LLM. They link out to an external RAG guide instead of teaching it.
- **Diagrams:** 13 figures. Figure 3 is the overall architecture: scraped sources to embeddings to vector store to LLM answer. Figures 5 and 6 show the data table with columns for source URL, content and metadata, then chunks and embeddings. Figure 13 shows the Slack answer with buttons for follow-up, "resolved" and "contact human support". Box labels inside images: not verified.
- **Scattered docs:** sources are Engwiki (internal wiki), internal Stack Overflow and engineering requirement documents. All go through 1 ETL. Each chunk keeps its source URL. The LLM must answer only from the given context and return the source URL. Permissions: only pre-curated sources that most engineers can see. Freshness: "continuous learning" is a goal; the re-index rate is not given.
- **What works:** the problem is a measured number (45,000 questions a month). A heading that names the pain plainly: "Hard to Find Information". Results with numbers (70,000+ questions, 48.9% helpfulness, 13,000 hours). The "Document Evaluation" idea: score the source docs, not only the answers.
- **Cliché:** the "fast-paced tech environment" first sentence.

### 4. Rabobank, "Reliable Retrieval for Production AI Systems" (QCon London 2026, InfoQ video + transcript)
- **Source:** https://www.infoq.com/presentations/production-rag-retrieval-architecture-evals/ and https://qconlondon.com/presentation/mar2026/reliable-retrieval-production-ai-systems. Lan Chu. Talk on 2026-03-17. InfoQ news: https://infoq.com/news/2026/03/retrieval-production-ai/ (not opened).
- **Opening problem:** she opens with a question to the room: "How many of you trust and rely on the AI output without even fact-checking?" Then: "It means that retrieval is hard, and even top AI companies like Google or OpenAI still didn't have it all figured out." The scenario is a banker who needs facts from a thousand documents before a client meeting.
- **Transcript headings (verbatim):** "Building an AI Research Assistant"; "Top Three Challenges"; "1. Data Ingestion/Document Processing"; "2. Search and Retrieval"; "3. Evals"; "Summary"; "Questions and Answers". Abstract lines: "most RAG failures can be traced back to two things: indexing and retrieval." and "Retrieval is only as good as the documents you index."
- **How RAG is explained:** 3 parts: ingestion pipeline, inference layer, observability layer. The product is called an "AI research assistant". The principle is "garbage in, garbage out".
- **Diagrams:** a left-to-right architecture: ingestion on the left (SharePoint, parse, chunk, index), inference in the middle (UI, FastAPI, vector DB, LLM), observability on the side. A recency decay curve. A router that sends a query to vector search or a live API.
- **Scattered docs:** 1 main source (SharePoint, mostly PDF and PowerPoint, 10,000+ documents, 300 users). Each answer returns citations and source documents so users can check them. Freshness: no hard date cutoff; a recency score is added to similarity; daily indexing by document ID. Permissions: not covered in detail.
- **What works:** a numbered "Top Three Challenges" structure. A concrete user (the banker) instead of an abstract "employees". Citations framed as a way to check the answer.
- **Cliché:** the "do you trust AI output?" opener is close to the "LLMs hallucinate" opener, but it is a question to the room and is backed by a real study.

### 5. Elastic, "ElasticGPT: Empowering our workforce with generative AI" (blog)
- **Source:** https://www.elastic.co/blog/elasticgpt-generative-ai. Jay Shah. 2024-12-04. Blog.
- **Opening problem:** "an ever-increasing volume of information and data" makes information hard to keep current and hard for employees to find. Elastic acts as "customer zero" for its own product.
- **Headings (verbatim):** "The start of our AI journey"; "Building our data strategy"; "Meet ElasticGPT"; "The technology behind ElasticGPT"; "Transforming the way we work"; "What's next?"; "Embrace generative AI in your workflows".
- **How RAG is explained:** 1 functional line. RAG "can manage conflicting information by actively retrieving the most up-to-date and relevant information across data sources to answer a query." No analogy.
- **Diagrams:** a graphic captioned "Past state: Elastic Workforce INefficiency" with an employee, "John", who loses time and colleagues' time hunting for information. A screenshot of a query. Visual details: not verified.
- **Scattered docs:** MVP sources were Confluence (the Elastic Wiki) and ServiceNow knowledge articles, through managed connectors into 1 index. Freshness was an MVP criterion. Stale content (not updated for a set period, or with no owner) is archived or updated. Users who see an outdated answer tell the content owner. Permissions: SSO only; document-level access not described.
- **What works:** a named persona ("John") for the before state. Freshness and ownership as an explicit data rule.
- **Cliché:** "Transforming the way we work", "Empowering our workforce", "AI journey". Marketing tone.

### 6. Aircall, "Building Knowledge Agents at Aircall: Challenges, Solutions, and Learnings in GenAI-Driven Productivity" (blog)
- **Source:** https://aircall.io/blog/tech-team-stories/building-knowledge-agents/. Sugandha Arora, Enrique Sánchez. 2024-12-06. Blog.
- **Opening problem:** knowledge is spread across Confluence, Google Drive and Slack; "we store most of our internal knowledge in Confluence."
- **Headings (verbatim):** "The challenge of cross-channel communication and documentation"; "Building the Agent"; "Experiments and Learnings"; "1. Dealing with images"; "2. Dealing with links"; "3. Dealing with outdated data"; "4. Model performance and agent memory"; "5. Coming up with the right prompt"; "6. Source Citations for Trustworthy data"; "7. Slack Bot Integration"; "8. Response Personalization"; "9. Guardrails"; "Future Plans".
- **How RAG is explained:** the term is used without a definition or analogy. The key point: 1 broad agent did badly, so they built narrow agents per domain with a router.
- **Diagrams:** 2 images; content not verified.
- **Scattered docs:** Confluence spaces by domain (HR, IT, Finance, Product). Google Drive files are linked from Confluence pages. The default citation pointed to the S3 copy; they changed metadata so Slack answers show the original Confluence URL. Permissions: v1 used only company-wide pages. Freshness: they tried a date cutoff (failed, some old pages stay valid), a prompt rule (mixed) and kept an ignore list of pages.
- **What works:** headings that start with "Dealing with" and name 1 concrete problem each. The citation fix: link to the page people know, not to the storage copy. The failed date-cutoff experiment.
- **Cliché:** the title phrase "GenAI-Driven Productivity".

### 7. Dropbox, "Building Dash: How RAG and AI agents help us meet the needs of businesses" (dropbox.tech blog)
- **Source:** https://dropbox.tech/machine-learning/building-dash-rag-multi-step-ai-agents-business-users. Ranjitha Gurunath Kulkarni, James Johnson. 2025-04-24. Blog.
- **Opening problem:** information is "scattered across multiple applications and formats", which hurts collaboration and can create security risks.
- **Headings (verbatim):** "Challenges in making an AI product that's ready for businesses"; "Data diversity"; "Data fragmentation"; "Data modalities"; "Leveraging retrieval-augmented generation"; "Choosing the right retrieval system"; "Choosing the right model"; "The role of AI agents"; "Stage 1: Planning"; "Stage 2: Execution"; "Validation and testing"; "Security and efficiency"; "Lessons learned and future direction".
- **How RAG is explained:** 2 steps: retrieve content, then the LLM writes from it. The retrieval system "sets the bounds of what your LLM can 'know' at inference time." The only analogy is for agents (a colleague who breaks a question into steps).
- **Diagrams:** 5 figures with captions: data diversity, data fragmentation ("information spread across multiple apps", combined into 1 answer), data modalities, "Retrieval-augmented generation (RAG)", "Agents as multi-step orchestration". Box labels: not verified.
- **Scattered docs:** the problem is split into 3 named parts: diversity, fragmentation, modalities. Retrieval options: direct API calls, periodic syncs, webhooks. Permissions: content-level access controls. Freshness: a stated trade-off between re-index frequency and latency; they mix syncs and webhooks.
- **What works:** 3 short noun headings that split "scattered docs" into separate problems. The freshness trade-off stated plainly.
- **Cliché:** "Leveraging retrieval-augmented generation".

### 8. Slack, "Empowering Engineers with AI" (slack.engineering blog)
- **Source:** https://slack.engineering/empowering-engineers-with-ai/. Anirudh Janga, Srivani Bethi, Carlos Valdez, Pash Kaushik. 2024-11-08. Blog.
- **Opening problem:** "In the fast-paced world of software development, having the right tools can make all the difference." The real problem appears later: escalations in support channels.
- **Headings (verbatim):** "Background and motivation"; "Resolving escalations in Slack channels"; "Classification of posts in Slack"; "Importing internal knowledge into LLM pipeline"; "Enabling ease-of-use and customization"; "Measuring effectiveness"; "Information search and retrieval with contextual awareness"; "Custom internal AI assistant in Slack"; "Web app"; "IDE"; "The reality check: Limitations and lessons"; "Measuring the impact".
- **How RAG is explained:** the word "RAG" is not used. They describe the pattern: pull channel docs, past posts and canvases, then answer from them. A per-channel similarity threshold decides if the bot answers at all.
- **Diagrams:** none (author photos only).
- **Scattered docs:** sources per channel: technical docs, past channel posts (message search API), canvases (canvas search API). Per-channel filters. Bedrock Knowledge Bases stores the vectors. Permissions and freshness: not described.
- **What works:** "The reality check: Limitations and lessons" as a heading. The "do not answer below a threshold" rule is easy to explain.
- **Cliché:** the "fast-paced world" opener; "make all the difference".

### 9. Grab, "From failure to success: The birth of GrabGPT, Grab's internal ChatGPT" (blog)
- **Source:** https://engineering.grab.com/the-birth-of-grab-gpt. Wenbo Wei. 2025-05-19. Blog.
- **Opening problem:** "In March 2023, I embarked on a mission to explore the potential of Large Language Models (LLMs) within Grab." Then: "This is the story of how a failed experiment led to one of Grab's most impactful internal tools."
- **Headings (verbatim):** "Introduction"; "The problem: Overwhelmed support channels"; "The first attempt: A chatbot for platform support"; "The pivot: Why not build Grab's own ChatGPT?"; "The Success: GrabGPT takes off"; "Why GrabGPT works: More than just technology"; "The broader impact: A catalyst for LLM strategy"; "Lessons learned".
- **How RAG is explained:** the term is not used. The first bot fed platform Q&A docs (20,000+ words) to the model. "GPT-3.5-turbo could only handle 8,000 tokens (~2,000 words)". Embedding search "didn't work that well".
- **Diagrams:** 1 chart of user count over the first month.
- **Scattered docs:** not addressed. This is a counter-example: a docs bot that failed.
- **What works:** the "label: plain phrase" heading pattern ("The problem: ...", "The first attempt: ...", "The pivot: ..."). An honest failure story.
- **Cliché:** "embarked on a mission".

### 10. Unnamed banking software vendor, "Domain-Driven RAG: Building Accurate Enterprise Knowledge Systems through Distributed Ownership" (InfoQ article)
- **Source:** https://www.infoq.com/articles/domain-driven-rag/. George Panagiotopoulos. 2025-05-06. Article.
- **Opening problem:** "we have developed an extensive proprietary codebase and expanded through strategic acquisitions." Some docs are clear; "others are unclear or outdated." Expert knowledge is "often isolated and hard to access systematically."
- **Headings (verbatim):** "Key Takeaways"; "Understanding our context"; "Ownership of knowledge"; "Using metadata"; "Addressing the challenges of scaling RAG"; "From Design to Implementation"; "RAG Implementation"; "Application Architecture and Management"; "Performance Evaluation"; "Key Findings"; "Conclusion".
- **How RAG is explained:** as an assistive tool; consultants check every output. Long-context stuffing was worse and costlier than RAG.
- **Diagrams:** Figure 1 "RAG-powered application with distributed ownership of RAG applications"; Figure 2 "Each RAG application has its own evolving knowledge model"; Figure 3 "Performance Evaluation Metrics". Visual details: not verified.
- **Scattered docs:** each domain owner runs its own knowledge model (vector store, metadata, system prompt). A router picks the model; users can also pick manually or search all. "I don't know" counts as a correct answer when the info is missing. Citations, permissions, freshness: not described in detail.
- **What works:** "Ownership of knowledge" as a heading. Counting "I don't know" as correct.
- **Cliché:** none strong.

### 11. LinkedIn, "Retrieval-Augmented Generation with Knowledge Graphs for Customer Service Question Answering" (SIGIR 2024 paper)
- **Source:** https://arxiv.org/html/2404.17723v1. Zhentao Xu and 6 co-authors. 2024 (SIGIR '24). Paper; a conference presentation exists per the "PRESENTER BIO" section, but slides were not found (not verified).
- **Opening problem:** "retrieving relevant past issues is critical for efficiently resolving customer inquiries." Normal RAG treats tickets as flat text and loses their structure and links.
- **Headings (verbatim):** "1 Introduction"; "3 Methods"; "3.1 Knowledge Graph Construction"; "3.2 Retrieval and Question Answering"; "4 Experiment"; "5 Production Use Case"; "6 Conclusions and Future Work".
- **How RAG is explained:** "conventional RAG" is the baseline: chunk, embed, retrieve, generate. No analogy.
- **Diagrams:** Figure 1: left half "KG construction", right half "retrieval and question answering". Worked example: ticket ENT-22970 as a tree, with a clone link to PORT-133061.
- **Scattered docs:** the source is 1 ticket system. Answers come from tickets found by ID. Whether the user sees ticket IDs: not stated.
- **What works:** results as a table (median resolution time down 28.6%).
- **Cliché:** none; academic style.

### 12. GitLab, "[Agentic AI] Add GitLab Duo Chat into the handbook for conversational help" (public issue)
- **Source:** https://gitlab.com/gitlab-com/content-sites/handbook/-/issues/212. Author and date not stated on the page. Issue (internal proposal written in public). Related design doc: https://handbook.gitlab.com/handbook/engineering/architecture/design-documents/gitlab_rag/ (not opened).
- **Opening problem:** handbook search needs "contextual search keywords" and does not always bring up the answer at once.
- **Headings (verbatim):** "Problem to solve"; "Proposal"; "Tasks"; "Resources".
- **How RAG is explained:** 1 comment: the system will "use embeddings to find snippets in the handbook" related to the question, then send them with the question to the LLM. RAG avoids retraining when content changes often.
- **Diagrams:** none.
- **Scattered docs:** 1 source (the handbook). Not addressed further.
- **What works:** the plainest possible headings. The problem is framed against today's search, not against "AI".
- **Cliché:** none.

### Checked and dropped
- Delivery Hero "EmployeeGPT" (https://tech.deliveryhero.com/employeegpt-leveraging-ai-for-internal-knowledge-discovery): HTTP 403. Not verified.
- Fivetran "FivetranChat: A homebrewed generative AI story": 404 and TLS errors. Not verified.
- Taranis Medium post "Building an Internal Chatbot That Knows All Your Docs": HTTP 403. Not verified.
- AWS re:Invent Amazon Q Business customer sessions: no specific session or recording found. Not verified.
- Atlassian Rovo, Thoughtworks Haiven, DoorDash, Pinterest, Ramp, Vimeo, Airbnb, Notion, Shopify: not searched in depth in this pass. Not verified.

## Patterns that recur

1. **The problem is a count of places, not a claim about AI.** Spotify opens with "+10K sites", "+22K repos", "+150 channels". Merck shows "20+ Sharepoints" and 3 source boxes. Uber shows about 45,000 Slack questions a month. Dropbox names "Data fragmentation". The audience sees the scatter before anyone says "LLM".
2. **The opening names a human cost.** Merck: "UNABLE TO FIND RELEVANT DATA", "LOST KNOWLEDGE ... when people leave", new employees "will take a long time to learn about the past". Elastic: "John" uses colleagues' time to hunt for answers. Grab: "Overwhelmed support channels". Rabobank: a banker before a client meeting.
3. **Before and after use the same boxes.** Merck slide 6 shows sources around a confused user. Slide 7 keeps the same boxes and puts "RAG Chatbot" in the middle. This is the clearest "scattered docs to 1 answer" visual found.
4. **RAG gets 1 slide or 1 sentence, then the talk moves on.** Spotify: 1 slide, 1 diagram. Uber links out to a guide. Slack never says "RAG". Merck uses "RAG with 3 lines of code", then "Production-grade RAG consists of many components". No team used an analogy for RAG itself.
5. **The RAG diagram is 2 lanes.** Top or left: documents to embeddings to index (offline). Bottom or right: question to retrieval to LLM to answer (online). Spotify, Uber and Rabobank all use this shape. Merck turns each lane into a 6-step strip and highlights 1 step per slide.
6. **Links back to the source page are a trust feature.** Spotify: "Trust from Transparency". Aircall: "Source Citations for Trustworthy data", and the fix to show the Confluence URL, not the S3 copy. Uber: each chunk keeps its source URL and the answer returns it. Rabobank: citations so users can check. Merck: links even to documents the user cannot open, plus the access request form.
7. **Freshness and ownership get their own heading.** Aircall "Dealing with outdated data". Merck "Updates" and "Weekly sync". Elastic: stale pages with no owner get archived. Dropbox: syncs against webhooks. Two teams (Aircall, Rabobank) report that a hard date cutoff fails.
8. **The assistant improves the docs.** Spotify: "AiKA incentivises improvements to internal documentation". Uber: "Document Evaluation". Elastic: users flag outdated answers to owners. Spotify again: "Hallucination vs bad data?".
9. **Talks end with honest lessons and numbers.** Spotify "Learnings & Challenges". Slack "The reality check: Limitations and lessons". Merck "Key Takeaways" per section. Results are usage numbers (1000+ daily users, 30% of support questions, 13,000 hours).

## Heading styles seen

- **Plain noun phrase:** "Knowledge Fragmentation", "Data fragmentation", "Ownership of knowledge", "Cost Tracking", "Pipeline Walkthrough". Short and literal. Most common in engineering blogs.
- **Label + colon + plain phrase:** "The problem: Overwhelmed support channels", "The first attempt: A chatbot for platform support", "Stage 1: Planning". Good for a story arc.
- **Numbered problem list:** "1. Dealing with images", "2. Dealing with links", "3. Dealing with outdated data"; "Top Three Challenges" then "1. Data Ingestion/Document Processing".
- **Section + subtitle (deck agenda):** "Data Ingestion Pipeline / From Data Source to Vector Store", "Chatbot Workflow / From User Question to Chatbot Answer". The subtitle says the start and end of the flow.
- **Claim as title (deck):** "Production-grade RAG consists of many components", "Iteration speed drives success", "Same platform powering different experiences". These say the point of the slide in 1 line.
- **Number as title (deck):** "1000+ employees use AiKA daily", "30% of internal support questions answered through the support bot".
- **Issue template:** "Problem to solve", "Proposal", "Tasks". The plainest form.

## Clichés to avoid

- "In today's fast-paced ..." or "In the fast-paced world of ..." openers (Uber, Slack).
- A slide that only says "Large Language Models" with a sparkle (Spotify).
- Slogans as titles: "Hard problem meets new solution", "on demand, at your fingertips", "One metric to rule them all".
- "Empowering", "Transforming the way we work", "AI journey", "Leveraging ..." (Elastic, Dropbox).
- "LLMs hallucinate" as the first point. No source in this set opens with it. Rabobank comes close, but it asks the room a question and cites a study.
- The open-book exam analogy. No source in this set uses it.
- "Chat with your docs". No source in this set uses it as a title.
- "Embarked on a mission".

## What this means for our deck

- Open with counts of our own scatter: how many Confluence spaces, GitLab projects and channels. Use the Spotify "Knowledge Fragmentation" shape.
- Name 1 real person and 1 real question for the "before" slide (Elastic "John", Rabobank banker, Merck "What is a BC37000?").
- Draw the sources once, then redraw the same boxes with the assistant in the middle (Merck slides 6 and 7).
- Explain RAG in 1 slide with a 2-lane diagram: index offline, answer online. No analogy.
- Show 1 real answer with the link to the source Confluence page or GitLab file. Title it as trust, not as a feature (Spotify "Trust from Transparency", Aircall "Source Citations").
- Give freshness and permissions their own plain headings (Merck "Updates", "Permissions").
- Use plain noun titles or 1-line claims. Keep a "Limitations and lessons" slide near the end.
