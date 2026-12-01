# Examples

Everything in this directory is **synthetic**. People, organizations, IDs,
hosts and addresses are fictional. Shapes follow the public documentation of
the systems they imitate.

File names contain `.synthetic.` and the boundary check
(`pnpm run check:boundaries`) fails the build if a fixture carries a real Favor
address, account, project or host. Never copy a real request, comment or
webhook payload here. See `SECURITY.md`, "Fixtures".

| File | What it shows |
|---|---|
| `request-draft.form-request.synthetic.json` | A complete, confirmed draft for a form request |
| `provider-event.todo-completed.synthetic.json` | A request-system webhook payload, in the documented shape |
| `rich-text.mentions.synthetic.html` | Rich text with one real structured mention and several look-alikes |
