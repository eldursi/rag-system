# How experienced speakers phrase slide titles and on-screen text

Research note, 2026-11-25. Question: how do experienced technical speakers word slide titles and
on-screen text, and what makes slide text read as generic or machine-written?
Trigger: the owner said proposed titles such as "Words you will hear", "How a question becomes an
answer" and "What content owners do" sound "very AI like".

Every source below was opened on 2026-11-25 unless marked [VERIFY]. Quotes are verbatim from the
page or from the slide text that the page shows.

## 1. Sources read

| # | Source | Kind | URL |
|---|---|---|---|
| S1 | Bryan Cantrill, "Things I Learned the Hard Way" (Rokt, 2023) | Real deck | https://speakerdeck.com/bcantrill/things-i-learned-the-hard-way |
| S2 | Bryan Cantrill, "The Hurricane's Butterfly" (Jane Street, 2018) | Real deck | https://speakerdeck.com/bcantrill/the-hurricanes-butterfly-debugging-pathologically-performing-systems |
| S3 | Charity Majors, SREcon 2024 keynote "Is It Already Time To Version Observability?" | Real deck | https://speakerdeck.com/charity/srecon-2024-keynote-is-it-already-time-to-version-observability-signs-point-to-yes |
| S4 | Charity Majors, "The Twin Mandate of Observability" (LeadDev Berlin, 2025) | Real deck | https://speakerdeck.com/charity/the-twin-mandate-of-observability |
| S5 | Martin Kleppmann, "CRDTs: The Hard Parts" (Hydra, 2020) | Real deck | https://speakerdeck.com/ept/crdts-the-hard-parts |
| S6 | Paul Yu, "RAGE Against the Machine" (SCALE 23x, 2026), a RAG talk | Real deck (PDF, text extracted) | https://www.socallinuxexpo.org/sites/default/files/2026-03/SCALE23X_RAGE_Against_the_Machine_KAITO_RAGEngine.pdf |
| S7 | AWS re:Invent 2024 AIM305, "Build scalable RAG applications using Amazon Bedrock Knowledge Bases" | Vendor deck (PDF text read; PDF URL not confirmed) | Session listing: https://classcentral.com/classroom/youtube-aws-re-invent-2024-build-scalable-rag-applications-using-amazon-bedrock-knowledge-bases-aim305-405633 [VERIFY the PDF URL] |
| S8 | Chris Sinjakli, "Fixing Your Noisy Pager in 500 Easy Steps" (SREcon24 EMEA) | Talk title | https://www.usenix.org/conference/srecon24emea/presentation/sinjakli |
| S9 | Michael Ernst, "How to give a technical presentation" | Speaking guide | https://homes.cs.washington.edu/~mernst/advice/giving-talk.html |
| S10 | Jason Eisner, "How to give a talk" | Speaking guide | https://www.cs.jhu.edu/~jason/advice/how-to-give-a-talk.html |
| S11 | Penn State, Michael Alley's assertion-evidence research page | Research summary | https://writing.engr.psu.edu/research.html |
| S12 | IEEE ProComm, "Slide Titles … Scratch that … Use Sentence Headers" | Writing guide | https://procomm.ieee.org/slide-titles-scratch-that-use-sentence-headers-for-clarity-and-focus-in-slide-design/ |
| S13 | Storytelling with Data, "Transforming slide titles" | Writing guide | https://www.storytellingwithdata.com/blog/2020/3/5/transforming-slide-titles |
| S14 | Storytelling with Data, "Be careful using questions as slide titles" | Writing guide | https://www.storytellingwithdata.com/blog/be-careful-using-questions-as-slide-titles |
| S15 | Duarte, "The Glance Test" | Speaking guide | https://www.duarte.com/resources/slide-glance-test/ |
| S16 | Wikipedia, "Wikipedia:Signs of AI writing" (WikiProject AI Cleanup) | AI-tell catalogue | https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing |
| S17 | tropes.fyi, "All Tropes" directory | AI-tell catalogue | https://tropes.fyi/directory |
| S18 | Robots Ate My Homework, "The internet made a ban list for AI writing. I'm making a case for the defense" | Counter-view | https://robotsatemyhomework.substack.com/p/ai-writing-patterns |

Tried and not readable: 2 SREcon PDFs (Maguire 2024, de Vesine 2026), the Spotify AiKA KubeCon PDF
and a DevConf RAG PDF. Their fonts encode the text, so the text did not extract. They are not used.

## 2. Rules

| # | Rule | Evidence (quoted) | Source |
|---|---|---|---|
| 1 | A title must say what the slide shows or claims. A topic word alone is weak. | Eisner: "Use strong slide titles." Weak: "Experiment". Strong: "**3x Speedup** from Adaptive Stepsize". Ernst: "Use descriptive slide titles." ProComm: weak "Platinum Catalyst + Aqueous Solution"; strong "High powered modelling is now informed by quantum chemical calculations." | S10, S9, S12 |
| 2 | A sentence headline helps the audience remember. | Alley's group: the assertion-evidence audience "understood and remembered the content better than the common-practice audience" (p < .01). A search summary says other researchers did not replicate the size of the effect [VERIFY]. | S11 |
| 3 | Keep titles to 1 line, 2 at most. The point must land in 3 seconds. | SWD: "Aim for one line." Duarte: "Will your audience understand the main point of your slide in 3 seconds or less?" Alley's rule of "no more than two lines" comes from a search summary [VERIFY]. | S13, S15 |
| 4 | Real speakers mix short labels and full claims in the same deck. Not every title is a sentence. | Cantrill labels: "Source code control", "Big Theory Statements", "The hard way". Cantrill claims: "Predictions tell you more about the present than the future". Kleppmann labels: "Desired outcome", "Actual outcome". | S1, S5 |
| 5 | A claim title in a real deck has a voice: an opinion, a first person, a joke or a surprise. It is not a neutral caption of the diagram. | Cantrill: "The best time to develop a debugger is when debugging!"; "If a problem is reproducible, it can be debugged – however psychotic!"; "The most grievous mistakes I have made in my career are mishires". Majors: "Observability costs more." then "Observability does more. Or it should."; "Honestly, that's basically it". Yu: "You end up building the platform before the product". | S1, S4, S6 |
| 6 | Real speakers use questions as titles, and then answer them on the slide or in the next one. | Cantrill: "How do we debug?"; "Make the hard way the easy way?". Kleppmann: "Concurrent move of the same item to different positions — what should happen?". Majors: "What does “observability” mean?"; "What to do about it???". SWD warns that a question title can "divide attention, introduce confusion, or imply uncertainty". | S1, S2, S5, S3, S4, S14 |
| 7 | Numbers make a title concrete. Exact numbers beat adjectives. | Majors: "Most companies now spend 20-25% of their infrastructure budget on observability tools." Eisner: "**3x Speedup** from Adaptive Stepsize". Sinjakli (joke number): "Fixing Your Noisy Pager in 500 Easy Steps". | S4, S10, S8 |
| 8 | A repeated prefix is normal when the label after it is concrete. | Cantrill: "The hard way: Invest in tooling", "The hard way: Debug by asking questions"; "Butterfly I: ARC-induced black hole", "Butterfly II: Disk reader starvation". Majors: "The “Ownership” Test", "The “Mystery” Test". | S1, S2, S4 |
| 9 | A colon can help, but the part before it must do work. | SWD: "The colon is your friend!", with "November: sales increased by 10%". Counter-test: "Delete everything before the colon. If nothing is lost, the pre-colon phrase was doing no work." | S13, S18 |
| 10 | Do not open with an outline slide. | Ernst: "Never start your talk with an outline slide." He allows outlines in talks over 30 minutes. Eisner prefers "'you are here' slides" inside the talk. The vendor deck S7 opens with "Agenda" and 7 numbered parts. | S9, S10, S7 |
| 11 | Do not reuse a title on 2 slides, except for a build. | Ernst: "Do not use the same title on multiple slides (except perhaps when the slides constitute an animation or build)." | S9 |
| 12 | On-screen text must be telegraphic: 2 lines per item at most. | Ernst: "3 lines of text for a bullet point is always too much, and 2 full lines is usually too much." "The slides should be an outline, not a transcript." | S9 |
| 13 | 1 "What is RAG?" slide is normal. Real RAG talks use it. The AI feel comes from the same frame on slide after slide. | Yu: "What is RAG?", "How RAG works". AIM305: "Recap: What is Retrieval Augmented Generation?". tropes.fyi lists "Where / What / Why" headers as a trope [VERIFY its exact wording]. The "repetition, not single use" point is my inference from these. | S6, S7, S17 |
| 14 | Avoid the known machine-writing tells on screen. | Wikipedia: "LLMs overuse the rule of three"; "Using title case instead of sentence case in section titles"; "Frequently presenting information in inline-header vertical lists"; negative parallelism "Not just X, but also Y". tropes.fyi: "Bold-first bullets: Every bullet point or list item starts with a bolded phrase or sentence."; "Let's break this down … 'Let's dive in'"; "Preamble (announce-then-answer)". | S16, S17 |
| 15 | A pattern is fine if you chose it. Test it. | "The difference is whether you're choosing it or whether it's choosing you." Tests: delete the third item of a triplet; if nothing is lost, it was filler. Is the X in "not X but Y" something the audience believes now? | S18 |

## 3. Real titles against generic titles

| Feature | Real speakers (quoted) | Generic or machine-like frame |
|---|---|---|
| Length | 2 to 6 words for labels ("Aggregation", "The Hurricane"); up to 1 line for claims | 8 to 12 words that narrate the diagram |
| Verb | Strong or none: "Invest in tooling", "Fixing this: an open problem!" | "is", "works", "becomes", "checks" |
| Numbers | "20-25%", "3x", "500 Easy Steps" | No number, or a number in the subtitle only |
| Nouns | Concrete: "Statemaps", "Disk reader starvation" | Abstract: "consideration", "loading", "journey", "landscape" |
| Person | "I", "we", "you": "Things I learned the hard way" | Impersonal, or "you will hear" |
| Questions | "How do we debug?", answered on the slide | "What X is", "How X works" as statements in a row |
| Humour | "however psychotic!", "Spark Joy!!!", "500 Easy Steps" | None |
| Labels vs claims | Mixed in 1 deck | Every title in 1 frame |

## 4. What this means for the deck

1. Keep sentence case, digits and concrete product names. Those match real decks and the guides.
2. Do not convert every title to a label, and do not convert every title to a sentence. Mix them.
3. Put the speaker's opinion or the surprise in the claim titles. The speaker notes already hold it.
4. Remove repeated frames: "What X is", "How X", "Then …", "Consideration N:".
5. Answer any question title on the same slide.
