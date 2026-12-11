# Safe content rendering: a concept for Opus

Status: **design pass 3, 2026-12-10. A concept, not an implementation.** The prototype acts it out
in the browser (`prototype/src/services/content.ts`), with tests
(`prototype/tests/knowledge.test.ts`). The real boundary is on the server. The mission's rule is
the starting point: flexibility for Bananabot is not permission to execute arbitrary HTML or
scripts from knowledge content.

## 1. The idea

**An article is data, not markup.** It is a versioned list of typed components from a closed
registry ([article-components.md](article-components.md)). The app owns every tag, class and
style. Content supplies only words, numbers, and ids of approved things. There is no component
that means "raw HTML", and there never is one.

So the question "is this content safe to render?" has a small answer: is every component a known
type, with the shape that type allows, containing plain text?

## 2. The rules

1. **Closed registry.** A component whose type is not in the registry is not rendered. The reader
   sees one plain line: this part could not be shown. Nothing is guessed, and nothing falls back
   to markup.
2. **Text is text.** Every string is rendered as text. Angle brackets are characters. A string
   containing something shaped like a tag fails validation, except inside a code component, where
   it is shown as text and never interpreted.
3. **Four inline marks.** `**bold**`, `` `code` ``, `[words](address)`, `[^n]`. The parser
   produces tokens, and the app renders each token itself. Anything else stays as typed.
4. **One judge for addresses.** A link is either a path on idk, or `https` on an approved host
   list, with no credentials and no port. `javascript:`, `data:`, protocol-relative addresses,
   `http`, look-alike hosts and everything else are refused, and the words are shown without a
   link. Outside links open in a new tab with `rel="noopener noreferrer"`.
5. **Pictures and files by id.** A picture or a download names an approved asset id. It never
   carries a URL. An id that is not approved cannot be shown. A picture must have a description.
6. **Citations must resolve.** `[^2]` in an article with one source fails validation.
7. **Limits.** 200 components an article, 4,000 characters a string, 40 items a list, eight
   columns a table, nine marks a picture, four key facts. Proposed numbers.
8. **Structure.** At most one lead and one short answer. Headings step down one level at a time.
   Checklist ids are unique in an article.
9. **Validate twice.** Once before a version is published, where failure refuses the whole
   publication. Again on the way out, for each component, where failure hides only that
   component. The store is not the boundary.
10. **Versioned.** A component's shape can change only with a new version of the registry. Old
    versions keep rendering.

## 3. What this protects against

| Risk | How it is closed |
|---|---|
| A script or event handler in an article | There is no path from content to markup |
| A link that runs code or leaves for a hostile site | Rule 4 |
| A tracking pixel, or a picture from anywhere | Rule 5 |
| A source or a conversation that contains instructions | Content is never executed, and Bananabot never treats text it reads as an instruction ([stewardship.md](stewardship.md)) |
| An article that hangs a browser | Rule 7 |
| A new component an old app does not know | Rule 1: it says it could not be shown |
| A writer's text box damaging a rich component | Components a writer cannot type are held whole and returned unchanged |

It does not protect against wrong words. That is what sources, citations, the checked date, the
reader's "Not useful", their note to B3, and rollback are for.

## 4. Questions for Opus

1. Where the registry and the validator live so that the server and every client share one
   definition, and how a registry version is rolled out renderer first.
2. The approved host list: who owns it and how it changes. The prototype's list is a placeholder.
3. The asset pipeline: how a screenshot Bananabot takes becomes an approved asset id, how
   personal data in a screenshot is prevented or removed, and where assets are stored.
4. Whether code components need syntax colouring. The design shows none, on purpose.
5. Content Security Policy for the app, so that even a rendering bug cannot load or run anything
   from outside.
6. Whether an article's text should be stored as these components directly, or compiled to them
   from a stricter authoring format. Either way the stored form must validate.
