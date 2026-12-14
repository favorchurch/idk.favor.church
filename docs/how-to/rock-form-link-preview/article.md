---
# Proposed knowledge_publish bundle fields (src/service/idk/mcp/tools.ts). Draft for review; not published.
slug: fix-rock-form-link-preview-title
node: to be assigned by B3   # seed.ts has no Rock or forms node (only work-with-tech/requests and /basecamp)
title: Fix a Rock form link that previews as "Generic Workflow Entry"
summary: A pasted Rock form link shows "Generic Workflow Entry" instead of the form name. Here is where the preview title comes from, how to fix it for a form with its own page, and how to check it without posting in a real channel.
settings:
  audiences: [staff]            # the admin section is inside this article; split to an admins-only variant if B3 prefers
  campuses: [MNL, BNE, SEL]
  authorship: fully-ai
  kind: troubleshooting
  state: proposed               # the schema has no "draft" (active|outdated|inactive|proposed); proposed = not yet reviewed
sources:
  - rock-source-workflow-entry   # https://github.com/SparkDevNetwork/Rock/blob/4c89b5859e12c867984c110db61631edf309bd9d/Rock.Blocks/Workflow/WorkflowEntry.cs#L389-L396
  - rock-source-rockpage         # https://github.com/SparkDevNetwork/Rock/blob/4c89b5859e12c867984c110db61631edf309bd9d/Rock/Web/UI/RockPage.cs#L1589-L1597
  - rock-form-link-preview-guide # docs/how-to/rock-form-link-preview/index.html (visual step-by-step, dedicated-page case)
  # Each must be registered, enabled, and cover the staff audience before publish. Source records are not in this file.
blocks: mapped from the headings, paragraphs, lists, callouts and code block below (all allowed types; the og:title tag is in a code block because other text may not contain markup)
---

# Fix a Rock form link that previews as "Generic Workflow Entry"

You pasted a Rock form link in chat, and the preview says **Generic Workflow Entry** instead of the form name. It's an easy fix. The title lives on the Rock page that owns the link.

## Where the preview title comes from

When you paste a link, the messaging app reads the page's `og:title` tag. If there isn't one, it usually uses the page's browser title. Many forms share one Rock page called Generic Workflow Entry, so that's the name the app sees.

## Fix it when the form has its own page

> **Before you start.** Check that this page is only for this form, and that you're allowed to edit it. Can't see **Page Properties**? Ask a Rock admin.

1. **Open Page Properties.** Open the exact link people share, then click **Page Properties** in the Rock admin toolbar.
2. **Name the browser tab.** In **Basic Settings**, set **Browser Title** to the form name. **Page Title** is the heading on the page, and it's a separate setting.
3. **Set the preview title.** In **Advanced Settings**, open **Header Content**. If an `og:title` tag is already there, update it. If not, add this on its own line before the existing content, and not inside a style or script block:

```html
<meta property="og:title" content="Volunteer To Serve">
```

4. **Save.** Swap in your own form name for Volunteer To Serve. The step-by-step guide with screenshots is in the how-to folder.

## For Rock admins: one page shared by many forms

- Don't put one form's name in the shared page's Browser Title or `og:title`. Every other form on that page would show the wrong name.
- The Workflow Entry block sets the page title from the form when no form is pinned to the block. When a Form Builder form is pinned, turn on **Use Form Name for Page Title**.
- That setting changes the page title. It may not change `og:title`. View the page source to see what's really there.
- If the shared link still serves a generic `og:title`, either the layout can add per-form tags on the server, or the form needs its own page and link. Use the dedicated page.

## Check that it worked

1. Open the exact link in a private window.
2. **Landed on sign-in?** The messaging app may only see the sign-in page. Don't remove sign-in to fix a preview. Ask a Rock admin instead.
3. Open **View Page Source** and search for `og:title`. It should show **once**, with the right name.
4. Paste the link in a private test space to see the card. Never use a real channel to test.
5. **Still the old title?** The app may have kept an old copy. Give it time, or try a different app.

## Evidence and gaps

Nothing here was tested on a live Rock form.

- **VERIFIED** (read in this repository): the how-to guide's steps and its screenshots, which show Page Title and Browser Title both set to "Volunteer To Serve" and a Header Content box that starts with a comment and a style block.
- **VERIFIED** (read in code): the bundle fields and limits above (state has no `draft`; markup is refused outside code blocks; blocks used are allowed types).
- **DOCUMENTED** (issue 101 notes, Rock source not re-read here): Rock writes a page's Header Content into the HTML head; the Workflow Entry block sets the page title from the workflow type when none is pinned; **Use Form Name for Page Title** exists for pinned Form Builder forms.
- **DOCUMENTED** (issue notes): the setting changes the page title and not necessarily `og:title`; a signed-in page can look right while the crawler sees a login page.
- **UNVERIFIED-LIVE:** that Rock's output for this page has no second `og:title`; that a messaging app falls back to Browser Title (general web behaviour, and the guide says only "may"); that adding the tag changes a real preview; per-form tags on a shared page; preview caching time.
