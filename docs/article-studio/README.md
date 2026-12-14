# idk offline article studio

Open [article-studio.html](article-studio.html) directly in a browser (download the file from GitHub first). It works offline while idk sign-in is being finished. No install, login, account access, uploads, autosave or deployment. Download the reader-facing HTML and copy the agent outline before closing. The downloaded HTML is for review only; it has no scripts, editor controls, tracking or idk integrations. Treat PDFs or HTML you share as independent copies: their labels do not enforce access.

## Quick start for a person

1. Open the studio and use **Load demo** to see a fictional example, or start blank.
2. Give the article one action or question, a short summary, and an exact reader and campus scope. Under **Write the answer and steps**, use one action per step plus the reason or small detail that matters. For an explanation or policy, choose a Lead or Short answer and use paragraphs instead of forcing steps.
3. Add an observable success check, an access or failure fallback, and sources this audience is allowed to see. **Written**, **Checked** and **Stamped** are separate. The offline tool does not award stamps.
4. Use **Download HTML draft** for a standalone reading copy, or **Copy agent outline** for an editable content handoff. The outline includes editor-only open checks; send it only to authorized reviewers.

## Agent handoff

- **Check scope and duplicates first.** Match the task, audience and campus against the current register or existing package issue. Update the canonical draft if it serves the same outcome. Use a campus/role variant only for an actual difference in steps or visibility. Do not guess live labels, permission, campus rules, an ID, or a human endorsement.
- **Return two outputs.** A standalone HTML draft in this visual frame, plus an `idk-offline-draft-v1` JSON outline with proposed title, summary, kind, category/section, existing KB key (if known), exact audience and campus sets, provenance, ordered blocks, sources, related links, revision reason and open checks. Unconfirmed audience or campus remains unset; it is not a grant. Approved scope and source permission should be recorded, not presumed.
- **Choose blocks for the job.** Procedure: `answer → prereqs → steps → success check → trouble`. Tutorial/onboarding: `lead` plus steps or checklist. Troubleshooting: `answer → trouble` with symptoms and observable fixes. Policy: `answer` with authoritative sources and optional quote or comparison. Reference: `lead` plus facts, definitions, fields or table. These are starting points. For blocks not in the offline editor, follow the component spec and record them in the handoff; don't add markup to a block. Keep the numbered sources stable and make every `[^n]` resolve.
- **Verify proportionately.** Prefer current owner-approved sources; separate live, documented, inferred and unknown. For task guides check one normal path and one blocked path with an authorized synthetic sample. If a screenshot helps, use cleared sample data, crop safely and provide alt text and a caption; for eventual idk use record the approved asset ID. If none is approved, note “capture pending” in the outline and keep the instructions usable without a picture.
- **Keep the handoff narrow.** Do not put credentials, pastoral/personnel records, personal identifiers or material narrower than the destination's readership in the HTML, JSON, screenshots or repo. Unverified facts and restricted evidence stay in the approved working location. Update the existing private package issue when authorized; don't create a duplicate.
- **Do not import HTML into idk.** The JSON is an editorial interchange outline, not a valid publish payload. Revalidate and map it to the current typed schema and approved access, sources and assets. Do not patch the application, bypass sign-in, publish, deploy or run a real request from this template.

## Design source of truth

[DESIGN.md](../../DESIGN.md) defines the paper, ink, blue short answer, white reading sheet, typography and provenance. [Article components](../design/article-components.md) defines the vocabulary; [safe rendering](../design/content-rendering.md) explains why the product receives typed data rather than HTML. Follow the repository's current schema and policy when these change. This studio uses local font fallbacks and does not imitate live actions, awards or access.
