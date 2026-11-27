# 62 — Next phase: images and architecture diagrams in the corpus

Status: needs-info: owner (next phase, not this release; owner 2026-11-18: "images will be the next phase")
Blocked by: none
Plan row: owner question 2026-11-18 ("does it work with images and architecture images?")
Spec: ../spec.md (Corpus, Models are configuration, One-way doors)

## Where we are
Text only, by decision: the GitLab exporter indexes Markdown; the Confluence exporter exports page
text (attachment capture deleted, D-71); the Knowledge Base embeds with Titan Text Embeddings V2;
answers are text with citations. A diagram written as text (Mermaid, PlantUML) is indexed today.

## What to research first (a spike, no build)
1. EU availability in eu-west-1 of: Bedrock Data Automation parsing, the foundation-model parser for
   KB data sources, Titan Multimodal Embeddings G1, Nova Multimodal Embeddings; and whether an
   S3 Vectors index supports the multimodal embedding dimensions (cite the docs).
2. Quality: run 10 real architecture images from the owner's Confluence through the parser; score
   whether the description would answer 5 real questions.
3. Cost: parser cost per page/image and extra tokens per question; against the monthly budget.
4. One-way doors: changing the embedding model replaces the index (D-22); the metadata 1 KB cap
   (D-25/D-44) for image metadata.
5. UI: how a citation to an image is rendered in the Backstage widget (and what the image's S3 URL
   needs for access in mode `none`).

## Done when
- [ ] A research note in `docs/research/` with the 5 answers and a recommendation (build / not).
- [ ] If build: a spec and tickets (exporter attachment capture reinstated with a size cap, KB
      parsing strategy, embedding model change plan, golden-set cases with images, UI rendering).

## Comments
- 2026-11-18: cheap interim rule for authors: keep diagrams as Mermaid in Markdown; they are searchable now.
