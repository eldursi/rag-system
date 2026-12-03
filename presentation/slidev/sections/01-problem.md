---
layout: default
clicks: 4
---

<div class="sec">1 · Problem</div>

# The docs exist; finding them is the problem

<ProblemMap :step="$clicks" />

<!--
*(Let the question sit for a moment before the first click.)*

This is something I've raised before, in the AI Coding Guild and in a few one-to-ones. Our internal documentation is hard to find information in. Here's a question that came from the business: what payment types do we offer on the website? I use it all the way through the talk.

[click] We have a lot of documentation. Every service has its own docs, and they're spread across GitLab and Confluence. We can reach the GitLab ones through Backstage, which helps, but they're still spread across hundreds of repositories, and Confluence is somewhere else. The repository and space names on the map are made up.

[click] So first you guess which repository. Backstage lists them, but you still have to pick, and the company candidate list has 960 GitLab projects.

[click] Then Confluence: which space, and which search words? There are 127 candidate spaces, and the page you need may not use the words you typed.

[click] In the end the answer sits in 3 places: 7 methods, card, gift card, PayPal, Google Pay, Apple Pay, Klarna and long-term credit, and you put the list together by hand. This isn't only an engineering problem: anyone in the company who needs an answer from our docs hits it, and it's hardest for someone new.

So the information is there. Finding it and combining it is the hard part.

**If useful:**
- 960 and 127 are candidates in the company deployment file. Nothing from them is indexed yet.

**Reference (not spoken):**
- Likely question: "Is that the real answer?" Yes: the 7 methods are the reference answer a content owner agreed for this question, and I use them later as an acceptance test. The repositories and spaces on the map are illustrative, and the system has not answered this question on company data.
- Sources: components/anim/ProblemMap.vue (captions); presentation/slidev/talk-script.md (owner outline); D-124; docs/system/non-functional-requirements.md:152 (960 projects, 127 spaces); reference answer in .claude/reports/dev-answers-2026-11-30/README.md.
-->
