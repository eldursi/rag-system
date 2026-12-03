---
layout: default
clicks: 4
---

<div class="sec">1 · Problem</div>

# The docs exist; finding them is the problem

<ProblemMap :step="$clicks" />

<!--
*(pause)*

Alright.

I've raised this before, in the AI Coding Guild and in a few one-to-ones.

Our documentation is there.

But it is really hard to find things in it.

Let's say you want to know what payment types we offer on the website.

Anyone in the company could ask that, and I'll use it as the example all the way through.

*(ask the room)*

So how would you go about finding that today?

[click] Every service has its own docs, and they're spread across GitLab and Confluence.

The names here are made up.

Backstage, in the middle, shows the GitLab docs.

[click] So where do you start?

First you have to guess which repository it's in.

Backstage lists them, which helps.

But you still have to pick one, and there are about 960 projects.

[click] Then in Confluence, which of about 127 spaces do you look in?

And which search words do you type?

[click] And in the end, the answer sits in 3 different places.

Card.

Gift card.

PayPal.

Google Pay.

Apple Pay.

Klarna.

And long-term credit.

You've had to put that list together by hand, and that is hardest of all for someone who's new.

**Not spoken:**
- 960 and 127: `docs/system/non-functional-requirements.md:152` (NFR-SCALE-06, "about"; checked 2026-12-03). Nothing from them is indexed.
- The 7 methods: `.claude/reports/dev-answers-2026-11-30/README.md` records them as "given and approved by the owner on 2026-11-30". `[OWNER]` confirm where the list comes from before anyone asks; the old notes said "a content owner agreed", which the repo does not show.
- If asked "Did the system answer this?": no. Company pages are not indexed, and the sample pages hold no payment-methods page.
- Component: `components/anim/ProblemMap.vue` (steps 0 to 4).

**Reference (not spoken):**
- Sources: components/anim/ProblemMap.vue (captions); presentation/slidev/talk-script.md (owner outline); D-124; docs/system/non-functional-requirements.md:152 (960 projects, 127 spaces); reference answer in .claude/reports/dev-answers-2026-11-30/README.md.
-->
