# Template registry

The founder's instruction: keep the templates, and help staff fill them. "I
would put focus on having the AI assistant to simply translate intention to a
fully formalized form request which can directly be put into basecamp."

The registry is what makes that safe. *Proposed* until
[ADR 0006](../adr/0006-template-registry-and-compiler.md) is ratified.

## The source stays in Basecamp

The seven to-dos in the GUIDE list are the templates. Their owners edit them in
Basecamp, as they did twice on 2026-12-01. The registry is a derived,
versioned reading of that source. It never becomes a second place to edit a
template.

## What a registry entry holds

For each request template:

| Part | What it is | Who decides it |
|---|---|---|
| **Source reference** | Which Basecamp to-do it came from, that to-do's `updated_at`, and a fingerprint of its content | Read from Basecamp |
| **Fields** | Each thing the template asks for: key, label, type, allowed choices, whether required | Derived from the source, reviewed by a person |
| **Attestations** | Fields only the requester can state, such as "has your department head QA'd this?" | Reviewed by a person |
| **Rules** | Lead times and cut-offs as data, for example the Thursday 11:59 PM cut-off for weekend emails | Derived, reviewed |
| **Routing** | Which list to file in, the title format, which roles to tag or assign, which steps to add | Derived, reviewed |
| **Artifacts** | What must exist outside the to-do: a duplicated Google Doc, uploaded images and fonts | Derived, reviewed |
| **Guidance** | How to ask for each field in plain words, with the template's own good and poor examples | Written, reviewed |
| **Renderer** | Code that turns a completed draft into the rich text Basecamp expects | Code, tested |

Routing names **roles**, not people: "the PM", "the Tech lead", "your
department head". Who holds a role is resolved at submit time from a small
mapping that a person maintains. The model never chooses who is tagged.

## Versions and drift

Templates change. A registry version therefore records exactly which source it
was built from, and a draft records which registry version it started with.

- **Detection.** Before a draft is submitted, the current source fingerprint is
  compared with the one the registry version was built from. A scheduled check
  does the same comparison so drift is noticed before a staff member meets it.
- **Response.** If the source changed, submission through Ask Rock for that
  template stops and says so. The staff member can still file by hand. A
  person reviews the change and publishes a new registry version.
- **Why stop rather than carry on.** Filing a request that the template's
  owners have just changed the rules for is exactly the incomplete request the
  templates exist to prevent.

The submit rule already enforces this:
`evaluateSubmission` returns `template-source-changed`.

How a new version is reviewed and by whom is an open decision. The template
owners are the PM and Tech; nothing here should change their workflow.

## How the model is used

The model works on a typed draft, never on Basecamp markup.

| The model may | The model may not |
|---|---|
| Suggest which template fits | Decide the template without telling the requester |
| Ask a targeted question for a missing field | Ask for things the template does not need |
| Propose wording for a free-text field | State a fact the requester did not give |
| Point out that a lead time cannot be met | Waive a lead time |
| Suggest that something existing already solves the need | Assert that an approval has been given |
| | Choose a list, a title format, or who is tagged |
| | Produce final Basecamp markup or person IDs |

Every field records where its value came from: stated by the requester,
suggested by the model, or derived by a rule. The review screen shows
model-suggested text as such. An attestation must be requester-stated or the
draft cannot be submitted.

## From draft to request

1. The draft is complete when every required field is answered and no question
   is open.
2. The requester sees the whole request as it will be filed and confirms it.
   The confirmation is bound to a fingerprint of that exact content.
3. Code checks the six conditions in `evaluateSubmission`.
4. The Basecamp adapter renders the draft and creates the to-do with the
   requester's grant, using an idempotency key derived from the draft and its
   content. Sending the same confirmed draft twice creates one to-do.
5. Mentions are written as real Basecamp mentions, resolved from roles.
6. The draft is no longer needed and is deleted after its retention window.

## Things outside the to-do

Two templates need a Google Doc that the requester duplicates and fills, and
the form template needs images and fonts uploaded into Basecamp. These are not
optional and are not silently skipped.

For the first pilot the recommended behaviour is: Ask Rock collects the
content, tells the requester exactly which artifact is still needed, and treats
the link to it as a required field. Creating the Google Doc for them needs
access to their Drive and is a later decision. It is listed as fog in the
[issue map (private)](https://github.com/favorchurch/b3-private/blob/main/idk/planning/issue-map.md).

## Order of work

The founder named form requests as an example and email as the bigger
opportunity. The proposed order for the compiler pilot is: one template end to
end first, then the rest. Which template goes first is part of the registry
decision ticket. General issue is the simplest to model; form and email carry
the most friction and the most external artifacts.

## Tests the registry must have

- Every registry version validates against its own schema.
- A golden draft per template renders to the expected Basecamp markup.
- Routing for each template resolves to the list the template names.
- Every date rule is tested at its boundaries, in Manila time.
- Drift between a stored fingerprint and a changed source blocks submission.
- No registry file contains a person's name or ID; only roles.
