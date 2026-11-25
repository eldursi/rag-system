# How AWS talks on RAG and AgentCore order their slides

Scope: this note was written on 2026-11-25. It reads 10 new sources where the order of slides or sections is visible. It adds to 4 earlier notes and does not repeat their sources:
`rag-internal-docs-talks-2026-11-19.md`, `rag-talks-and-aws-diagram-style-2026-11-18.md`, `rag-intro-explainers-2026-11-19.md`, `architecture-presentation-practices-2026-11-18.md`.
The audience question: people who do not know RAG, embeddings, Amazon Bedrock or Amazon Bedrock AgentCore.

How I read each source (all read on 2026-11-25):
- "Slides" means I extracted the slide titles from the PDF itself with macOS PDFKit. Many slides are pictures, so body text is missing for them.
- "Transcript" means a third-party article that transcribes the talk video. These are machine-translated or AI-written. Timestamps are approximate. I could not open the YouTube videos, so I did not see the real video chapters.
- "Agenda page" means the organiser's event page.
- Anything I could not see directly is marked [VERIFY].

Terms used:
- RAG (retrieval-augmented generation): the system finds relevant text first, then the model answers from that text.
- Embedding: a list of numbers that stands for the meaning of a text chunk. Similar meaning gives similar numbers.
- Knowledge Base: the Amazon Bedrock feature that loads, indexes and searches documents for RAG.

## Sources

### 1. AIM305, "Build scalable RAG applications using Amazon Bedrock Knowledge Bases"
- **Speakers and event:** Marcelo Silva (AWS), Mayank Patel (Enverus), Mani Khanuja (AWS). AWS re:Invent 2024, Las Vegas, week of 2024-12-02 (slide 29 names a related session on Friday 6 December).
- **URLs:** slides https://d1.awsstatic.com/onedam/marketing-channels/website/aws/en_US/events/approved/reinvent-2025/reinvent/2024/slides/aim/AIM305_Build-scalable-RAG-applications-using-Amazon-Bedrock-Knowledge-Bases.pdf. Transcript https://zenn.dev/kiiwami/articles/aa1e1da75b2aa88f (auto-generated from the video, may contain errors).
- **Read:** 2026-11-25. Slides: 32 pages, titles read. Transcript: read.
- **Slide order (titles from the PDF):**
  1. Title (slide 2)
  2. Agenda: "Overview and Recap - A Year in Review", "What's New", "Building Scalable RAG Applications", "The Enverus Journey" (3)
  3. "Recap: What is Retrieval Augmented Generation?" (4)
  4. "Amazon Bedrock Knowledge Bases" (5)
  5. "A year in review and 50+ features later" (6)
  6. "re:Invent 2024 - What's New?" (7)
  7. "Scalable RAG application - The methodology" (8)
  8. Customer part: "Instant Analyst", Enverus mission and advantage, "Challenges & Solutions", "Unlock Proprietary Data" (9 to 15)
  9. "Data ingestion pipeline - Solution architecture" (16)
  10. "RAG - Solution architecture" (17)
  11. "Advanced RAG" (18), "AWS Advantage" (19)
  12. "Demo" (20), "Instant Analyst" (21)
  13. "Advanced techniques for building scalable RAG applications": multimodal, structured data, GraphRAG preview (22 to 30)
  14. "Get started today" (31), "Thank you!" (32)
- **Transcript timestamps:** 0:00 overview; 2:10 RAG basics; 4:20 Knowledge Bases features; 12:00 methodology; 16:30 Enverus process; 26:10 Enverus technical details; about 40:30 live demo; 41:50 advanced RAG; about 50:00 structured-data demo.
- **Definitions:**
  - RAG: slide 4 is a 3-part picture, "Retrieval" (fetch content from the knowledge base), "Augmentation" (add it to the prompt), "Generation" (the model answers). It is titled "Recap", so the speakers assume the audience knows RAG.
  - Embeddings: no separate definition. They appear as a step.
  - Knowledge Bases: slide 5, right after RAG: "Fully managed RAG workflow, including ingestion, retrieval, and augmentation" and "Automatic citations".
  - Guardrails: not defined. The methodology slide (8) lists "Security and guardrails" as 1 of 7 steps.
  - AgentCore: not covered.
- **Demo:** yes, slide 20 and the transcript at about 40:30 (customer app) and about 50:00 (structured data).
- **Diagrams:** slide 5 (query to answer flow with the vector store), slide 16 (ingestion with AWS Step Functions and Lambda), slide 17 (RAG with Knowledge Bases). Diagrams come after the RAG recap and inside the customer part.
- **Pattern:** a recap-style definition, 1 product slide, a methodology slide, a customer case with architecture and demo, new features, and a closing slide.

### 2. GAI305, "Using Amazon Bedrock Knowledge Bases to build robust RAG solutions"
- **Speaker and event:** Sachin Kulkarni (AWS) with Jim Wittermans (ABN AMRO Clearing). The file name says "Amsterdam" and the PDF was created on 2025-05-06, so this is probably AWS Summit Amsterdam 2025 [VERIFY].
- **URL:** https://pages.awscloud.com/rs/112-TZM-766/images/GAI305-Amsterdam-English.pdf
- **Read:** 2026-11-25. Slides: 37 pages, titles read.
- **Slide order (titles from the PDF):**
  1. Title (1)
  2. Agenda: "Introduction to building RAG applications", "Key challenges", "Amazon Bedrock Knowledge Base Intro and Demo", "Amazon Bedrock Knowledge Bases - Deep Dive" (2)
  3. Divider "Retrieval Augmented Generation (RAG) overview" (3)
  4. "LLMs: What They Know and What They Don't" (4)
  5. "Why Context Matters for AI" (5)
  6. "What is Retrieval Augmented Generation?" (6)
  7. Divider "Challenges in building RAG applications" (7)
  8. "RAG in Action" (8), a numbered 1 to 9 diagram
  9. Divider "Amazon Bedrock Knowledge Bases" (9), then the product slide (10)
  10. "Amazon Bedrock Knowledge Base Demo" (11, 12)
  11. Divider "Deep Dive" (13), "RAG in Action" again (14)
  12. Ingestion in 6 slides: "Connect to Data Sources", "Text Extraction", "Chunking", "Create Embeddings", "Store embeddings", "Summary" (15 to 20)
  13. "Query Processing Workflow" (21), "Fully managed RAG: RetrieveAndGenerate API" (22), "Customize RAG workflows using Retrieve API" (23)
  14. "re:Invent 2024 - What's New?" (24)
  15. Customer case "ABN AMRO Sustainability Case Study": company, problem, "Before GenAI / With GenAI", 4 "Architecture" build slides, "Benefits" (25 to 36)
  16. "Thank you!" (37)
- **Definitions:**
  - RAG: slides 4 to 6 build up the idea. First what the model does not know, then why context matters, then the 3-part definition. Same wording as source 1.
  - Embeddings: slide 8 shows sample numbers (0.89, -0.38 ...) in the diagram, then slide 18 has a full slide "Create Embeddings" (choose Titan or Cohere).
  - Knowledge Bases: slides 9 and 10, after the RAG block and the challenges.
  - Guardrails, AgentCore: not in the slide titles. Body text of picture slides not read [VERIFY].
- **Demo:** yes, a demo divider on slide 11 and an unlabelled slide 12 (probably the demo video) [VERIFY].
- **Diagrams:** slide 8 and slide 14 (same diagram, shown twice, once as overview and once as deep-dive anchor), slides 15 to 20 (the ingestion flow grows 1 box per slide), slides 32 to 35 (the customer architecture grows in 4 steps).
- **Pattern:** the closest match to a newcomer talk in this set. Problem (what LLMs do not know), definition, 1 diagram, product, demo, deep dive on the same diagram, customer, thanks.

### 3. AIM359, "Streamline RAG and model evaluation with Amazon Bedrock"
- **Speakers and event:** Jesse Manders, Hardik, Shaan Shara (AWS). AWS re:Invent 2024.
- **URL:** https://zenn.dev/kiiwami/articles/91fbc798db004d8e?locale=en (transcript article, AI-written, timestamps approximate).
- **Read:** 2026-11-25.
- **Section order (transcript timestamps):** 00:00 intro and agenda; 01:30 evaluation challenges; 05:50 LLM-as-a-judge; 07:50 metrics; 08:30 correctness example; 10:10 setup slides; 13:00 demo model evaluation; 22:00 demo comparing jobs; 24:00 RAG introduction and ingestion; 28:50 RAG evaluation challenges; 30:10 evaluation mechanism; 32:30 RAG metrics; 34:10 setup steps; 36:00 demo RAG evaluation; 52:20 summary; 53:30 wrap-up.
- **Definitions:**
  - RAG: at 24:00, 24 minutes in, after model evaluation. "Augments a prompt with information retrieved from a knowledge source."
  - Embeddings: at 26:30, "numerical vector representations of text chunks", stored in a vector database.
  - Knowledge Base: 24:00 to 27:30, as a pipeline: parse, chunk, embed, store; at query time embed the query, take the closest chunks, answer.
  - Guardrails: mentioned at about 31:10 and 41:00 as usable in evaluation jobs. Not defined.
  - AgentCore: not covered.
- **Demo:** 2 live console demos (13:00 and 36:00).
- **Diagrams:** the article shows ingestion and runtime flows as text diagrams written by the article author. Whether the talk's slides have the same diagrams is [VERIFY].
- **Pattern:** an evaluation talk. It defines RAG late because the first half covers a different topic. The definition comes right before it is needed.

### 4. AIM425, "Advanced agentic RAG systems: deep dive with Amazon Bedrock" (code talk, level 400)
- **Speakers and event:** Danny Mitchell and Akarsha Sehwag (AWS). AWS re:Invent 2025.
- **URLs:** transcript https://zenn.dev/kiiwami/articles/2e129efd29451134?locale=en (machine-translated). Video listing https://www.youtube.com/watch?v=bu2cD1pCFTs (not opened) [VERIFY].
- **Read:** 2026-11-25 (transcript).
- **Section order (transcript timestamps):**
  1. 00:00 intro, Code Talk format, level 400
  2. 01:30 RAG basics
  3. 02:40 context engineering
  4. 03:50 agentic RAG
  5. 05:50 use case: an event agent
  6. 09:20 simple agent with Strands
  7. 11:00 Knowledge Bases pipeline (parse, chunk, embed, store; Retrieve and RetrieveAndGenerate)
  8. 15:10 to 20:10 build it: data to S3, S3 Vectors index, ingestion, test search
  9. 21:30 search as an agent tool
  10. 29:00 AgentCore Memory
  11. 35:30 hooks and memory demo (41:50)
  12. 47:00 AgentCore Runtime (deploy, invoke demo at 53:30)
  13. 54:50 AgentCore Identity
  14. 58:00 resources and survey
- **Definitions:** RAG at 01:30 (about 1.5 minutes in, 1 sentence, "augment the query with data before the model answers"). Knowledge Bases at 11:00. Embeddings only as a step and a model name (Titan Text Embeddings V2, 1024 numbers). AgentCore pieces are defined only when the build reaches them (Memory 29:00, Runtime 47:00, Identity 54:50). Guardrails: not covered.
- **Demo:** 4 demos (baseline agent, knowledge base search, memory, deployed invocation).
- **Diagrams:** the transcript article has 2 text diagrams that its author wrote. Slide diagrams in the real talk: [VERIFY].
- **Pattern:** for engineers who know RAG. Each AgentCore service is explained at the moment the build needs it.

### 5. AIM2204, "Bridging from POC to production: an intro to Amazon Bedrock AgentCore"
- **Speakers and event:** Vivek Singh and Mark Roy (AWS), Sarbashish Das (Ericsson). AWS re:Invent 2025, Mandalay Bay.
- **URL:** https://dev.to/kazuya_dev/aws-reinvent-2025-bridging-from-poc-to-production-an-intro-to-amazon-bedrock-agentcore-aim2204-1c8a (transcript article, posted 2025-12-05, approximate timestamps).
- **Read:** 2026-11-25.
- **Section order (transcript timestamps):** 0:00 the prototype-to-production gap; 1:50 sample enterprise agent ("Sales Assist"); 3:50 four challenges (performance, scalability, security, governance); 8:10 introducing AgentCore; 9:40 overview of all services (Memory, Gateway, built-in tools, Runtime, Identity, Policy, Observability, Evaluations); 14:50 Runtime deep dive; 19:40 Memory; 22:20 Gateway, Policy, built-in tools; 29:10 identity, observability, evaluations; 35:10 demo 1 (multi-agent); 37:50 Ericsson case study; 48:30 Ericsson learnings; 52:10 demo 2; 57:30 takeaways and resources.
- **How it introduces AgentCore to newcomers:** it first says what an agent is (a system that reasons, plans and acts toward a goal) and names frameworks (LangGraph, Strands, CrewAI) at 1:50 to 3:50. It then shows the 4 production problems for about 4 minutes. AgentCore appears at 8:10, about 14% into a 58-minute talk. One overview slide lists all services at 9:40, then each gets a deep dive.
- **Definitions of RAG, embeddings, Knowledge Bases, guardrails:** not in this talk.
- **Demo:** 2 (35:10 and 52:10).
- **Diagrams:** the Ericsson architecture slides at about 40:00 to 44:30 (3 layers, then deployed on AgentCore). No diagram before the case study is described [VERIFY].
- **Pattern:** problem first, product second, overview before deep dives, customer after the product.

### 6. AWS Startups webinar, "Empowering startups with Amazon Bedrock Knowledge Bases and RAG"
- **Speakers and event:** John Twardos and Nelson Ong (AWS Solutions Architects). Online, "Day 1, October 2" (the page gives no year) [VERIFY].
- **URL:** https://startups.aws.com/events/empowering-startups-with-amazon-bedrock-knowledge-bases-and-rag-unlock-your-datas-potential
- **Read:** 2026-11-25. Agenda page only. I could not see slides or video.
- **Order (agenda times, UTC):** 5:00 PM welcome; 5:05 PM overview of Knowledge Bases (20 min); 5:25 PM demo, building a RAG chatbot (25 min); 5:50 PM Kahoot quiz and close.
- **Definitions:** the page names no slide. Where RAG and embeddings are defined: [VERIFY].
- **Demo:** yes, 25 of 50 minutes.
- **Pattern:** 20 minutes of concepts, then a longer live demo, then a quiz.

### 7. AWS Startups workshop, "Build an agent over lunch" (AgentCore)
- **Organiser and event:** AWS Startups, in person at the AWS office in Copenhagen, "Day 1, May 20" (no year), level 200, "no prior experience" [VERIFY year].
- **URL:** https://startups.aws.com/events/build-an-agent-over-lunch
- **Read:** 2026-11-25. Agenda page only.
- **Order (agenda times, UTC):** 7:00 arrival; 7:30 "Introduction to AgentCore and Demo" (30 min; covers runtime, memory, identity, gateway, observability); 8:00 workshop, build a web app with an agent backend; 9:30 lunch; 10:15 workshop continues; 11:30 wrap-up and Kahoot.
- **Definitions:** AgentCore is introduced once, in the 30-minute opening, as 5 named parts, with a demo. Definitions inside the opening: [VERIFY].
- **Pattern:** short intro with demo, then hands-on build for most of the time.

### 8. AWS Builder Center, "[Workshop 2] Retrieve data from documents with Bedrock and Knowledge Bases"
- **Author and date:** Jyothsna Karra, published 2025-12-05.
- **URL:** https://builder.aws.com/content/36O7nnukL3R3olRZZpUPt7jS0ST/workshop-2-retrieve-data-from-documents-with-bedrock-and-knowledge-bases
- **Read:** 2026-11-25. Written workshop, not a talk. It has 17 images with no alt text, so I could not see the diagrams.
- **Order:**
  1. Module 1 RAG concepts: multi-source ingestion; near real-time updates; Retrieve API and hybrid search, RetrieveAndGenerate; evaluating with RAGAS
  2. Module 2 accuracy: advanced chunking; metadata; auto-generated filters; query reformulation; re-ranking
  3. Module 3 trustworthy RAG: "When RAG goes wrong", contextual grounding checks, configuring a guardrail, using it with the Converse API
  4. Module 4 multimodal RAG
  5. Module 5 structured RAG with Amazon Redshift
  6. Module 6 Graph RAG
- **Definitions:** RAG as a pattern for "accurate, up-to-date, and domain-specific information". Embeddings as text turned into vectors by Titan Embeddings v2. Knowledge Base as 1 index over up to 5 data sources. These are 1-sentence asides inside the steps, not a separate section.
- **Guardrails:** a full module (3), after retrieval is tuned. It is the only source here that teaches guardrails as a topic of its own.
- **Demo:** step-by-step code, no recorded demo.
- **Pattern:** build, then tune, then make it trustworthy, then extend.

### 9. Montréal AWS User Group, "AWS Bedrock AgentCore hands-on workshop" (community recap)
- **Author and event:** Sonia Rahal. Montréal AWS User Group, 2025-12-18, posted 2025-12-20.
- **URL:** https://dev.to/soniv/aws-bedrock-agentcore-hands-on-workshop-a-recap-3pap
- **Read:** 2026-11-25. Recap article, not the workshop material.
- **Order of the recap:** TL;DR; "My Story: Why Cloud and Agents Matter"; workshop modules; "Why Amazon Bedrock AgentCore Matters"; final takeaways.
- **Order of the modules, each with its own demo:** Runtime (weather and calculator agent); Gateway (Mars weather agent calling NASA APIs); Identity (call with and without a token, shows AccessDeniedException); Memory (agent remembers a name across sessions); Built-in Tools (Browser tool, Code Interpreter); Observability (traced travel agent in CloudWatch).
- **Definitions:** an agent is "software that answers questions or performs tasks". AgentCore is "a platform for running AI agents at scale". Both in 1 sentence each. No diagrams.
- **Pattern:** 1 service per module, 1 small demo per service, each shown with a failure or contrast where possible (Identity).

### 10. AWS Builder Center, "Amazon Bedrock AgentCore: a beginner's guide"
- **Author and date:** Benjamin Asjali, published 2026-09-27.
- **URL:** https://builder.aws.com/content/3JuZJFm3sOphgJS2oFHu1xq7D3b/amazon-bedrock-agentcore-a-beginners-guide
- **Read:** 2026-11-25. Written article, a third-party community post, not an AWS talk.
- **Order:** "What AgentCore is"; "What it can do"; "How it can shape us"; "How a beginner can start fresh" (before you start, your first agent, what to learn next).
- **Definitions:** agent first (a model that reasons and calls tools), then AgentCore as "a set of AWS services for taking an AI agent from a demo on your laptop" toward production. 6 parts in this order: Runtime, Memory, Gateway, Identity, built-in tools (Code Interpreter, Browser), Observability.
- **Diagram:** 1 flow picture (Identity checks the request, Runtime runs the agent, Memory/Gateway/tools are used, Observability records each step), described from the text because the image has no alt text.
- **Demo:** none; a CLI quickstart instead.

### Extra: re:Invent 2023 session (not counted)
- "Enhancing Generative AI with Retrieval Augmented Generation: Simplifying Implementation using Amazon Bedrock Knowledge Bases", Ruhaab Markas and Mani Khanuja, re:Invent 2023. URL https://aws.amazon.com/video/watch/480d90aa4f4
- The page gives only a description (data ingestion, embeddings, vector databases, then console and API demos, LangChain, then Agents). No chapter list or transcript. Slide order: [VERIFY]. I do not use it in the counts.

## Synthesis

### Common section order
Order seen across the 6 RAG talks and workshops (sources 1, 2, 3, 4, 6, 8) and the 4 AgentCore sources (5, 7, 9, 10):

1. Title and agenda (sources 1, 2, 3, 6).
2. The problem. For RAG: what the model does not know (source 2). For AgentCore: why prototypes do not reach production (source 5).
3. The definition, in 1 sentence or 1 three-part picture.
4. One end-to-end diagram of the whole flow (sources 1, 2, 3, 4).
5. The AWS product slide (Knowledge Bases, or the AgentCore service list).
6. A demo, or a build (sources 1, 2, 3, 4, 5, 6, 7, 9).
7. A deep dive in pipeline order: ingestion steps (connect, extract, chunk, embed, store), then query steps (sources 1, 2, 3, 4).
8. A customer case with its own architecture (sources 1, 2, 5).
9. New features or "advanced" topics (sources 1, 2, 3, 8).
10. Takeaways, resources or "get started", then thanks, survey or quiz.

### How long is "what is RAG"
- Slides: 1 slide in source 1 (slide 4 of 32, "Recap"); 3 slides in source 2 (slides 4 to 6 of 37), 6 if the "RAG in Action" diagram and the challenges divider count.
- Time: about 1.5 minutes in source 4 (01:30 to 02:40, then 3 more minutes on context and agentic RAG); about 2 minutes in source 1 (2:10 to 4:20); about 5 minutes in source 3 (24:00 to 28:50, including ingestion).
- In 4 talks the concept part is 1 to 6 slides or 2 to 5 minutes. None spend more than 6 slides on the definition before showing the product.

### Where the definitions sit
| Term | Where it is defined | Sources |
|---|---|---|
| RAG | Within the first 5 minutes or first 6 slides, as the 3-part picture "retrieve, augment, generate" (sources 1, 2, 4). In source 3 it comes mid-talk, where first needed. | 1, 2, 3, 4, 8 |
| Embeddings | Not on their own slide in 3 of 4 talks. They appear as 1 step of the ingestion flow ("Create Embeddings"), or in 1 sentence during the pipeline walk. Source 2 shows sample numbers in its diagram. | 2, 3, 4, 8 |
| Amazon Bedrock | Never defined as a product. It is the platform name on the slide. | none |
| Knowledge Bases | Right after the RAG definition (source 1 slide 5, source 2 slides 9 and 10, source 4 at 11:00). | 1, 2, 3, 4 |
| Guardrails | A bullet in a methodology list (source 1), a metric option (source 3), or a full module (source 8). Not defined in any talk. | 1, 3, 8 |
| AgentCore | After the problem (source 5 at 8:10), as a list of parts, then 1 deep dive per part. In build talks, each part is defined when the build needs it (source 4). | 4, 5, 7, 9, 10 |

### Comparison with our deck
Our deck is `presentation/slidev/slides.md`. I read the lines that start with "# " (28 titles, from "Ask the docs" to "Questions") and grepped for "agentcore", "demo" and "knowledge base". Counts use the 10 sources above. "Our deck" facts come from the file.

| Common pattern | How many sources | Does our deck do it |
|---|---|---|
| Agenda slide near the start | 4 of 10 (1, 2, 3, 6) | No. No title line is an agenda. Slide 2 is the problem "Our docs are spread across Backstage, GitLab and Confluence" [VERIFY whether the cover slide holds an agenda]. |
| Problem before the definition | 2 of 10 (2, 5) | Yes. Problem first, then "What RAG is". |
| RAG defined in 1 sentence or 1 picture early | 5 of 10 (1, 2, 3, 4, 8) | Yes. "What RAG is" is the 3rd slide, with a before/after comparison and 1 definition line. |
| RAG block is 1 to 6 slides, 2 to 5 minutes | 4 (1, 2, 3, 4) | Partly. "What RAG is" to "Why we retrieve instead of fine-tuning" is 5 slides (titles 3 to 7). The notes budget [min 2.25] for "What RAG is" alone. |
| Embeddings taught inside the pipeline, not alone | 3 of 4 talks | No. Our deck has its own slide, "Embeddings put similar passages close together". |
| One end-to-end diagram right after the definition | 4 (1, 2, 3, 4) | Yes. "How RAG works", then "A real question, step by step". |
| Knowledge Base defined right after RAG | 4 (1, 2, 3, 4) | No. Our deck defines it late, in "Consideration 1" (title 17 of 28). Bedrock is defined once, in the notes of "A real question" (click 5). |
| Ingestion and query shown as 2 flows | 4 (1, 2, 3, 4) | Yes. "The question path ..." and "The sync path ...", with exporter slides. |
| Demo or live build | 8 of 10 (1, 2, 3, 4, 5, 6, 7, 9) | No demo slide by title. "A real question, step by step" is a click-through, not a live demo [VERIFY if a live demo is planned elsewhere]. |
| Customer or real-use case with architecture | 3 (1, 2, 5) | Yes, in kind. "What we proved in a dev account" is our own result. No external customer. |
| Guardrails taught as their own part | 1 of 10 (8); a bullet or option in 2 more | Yes, 2 slides: "What a guardrail is" and "Our 2 guardrails". |
| AgentCore defined for newcomers | 5 of 10 (4, 5, 7, 9, 10) | No. The word appears only in the speaker notes of the "Later" area (line 759 sources line). No slide defines it. |
| Product slide listing the AWS service's parts | 5 (1, 2, 5, 7, 10) | Partly. "What we built on AWS" shows our parts, not the AWS service's feature list. |
| Closing with takeaways, next steps or resources, then Q&A or survey | 8 of 10 (1, 2, 3, 4, 5, 6, 7, 9; survey, quiz or thanks) | Yes. "Next steps", "Later", "Questions". |
| Design considerations or "methodology" slide | 1 (source 1, 7-step methodology) | Yes. Four "Consideration" slides (knowledge base, vector store, generation, cost). |

Limits of this note:
- 4 of 10 sources are transcripts written by third parties, from videos I could not open. Their timestamps and diagram claims are approximate.
- Sources 6, 7 and 10 give no slide order. Source 6 and 7 show only agendas.
- Only 2 sources (1 and 2) give real slide titles from AWS files. Picture-only slides were not read.
- 6 of 10 sources are about RAG, 4 about AgentCore, and only source 4 mixes the two. I found no talk that defines Bedrock for newcomers.
