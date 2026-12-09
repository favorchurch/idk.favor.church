// A scripted stand-in for the IDK Rock service. It follows the shape of the
// wire contract in docs/architecture/ask-rock-wire-contract.md (PR #43): a turn
// produces activity steps, streamed text, an artifact, or a scope notice.
//
// NO MODEL IS CALLED. Every reply below was written in advance, and nothing is
// ever filed. The UI labels this.
import { person } from '../data/people';
import type { ActivityKind, Artifact, ArtifactField, Conversation, Message, Person, Step } from '../data/types';
import { search } from '../store/access';
import { actions, getState, uid } from '../store/store';
import { publish, stop } from './activity';

// `?slow=1` stretches the scripted delays so the working state can be studied.
const PACE = typeof location !== 'undefined' && new URLSearchParams(location.search).has('slow') ? 8 : 1;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms * PACE));
const CONTEXT = 'ask';

export const DEMO_ISSUE =
  "The team schedule page still shows last week's services for our volunteers. It should show this Sunday.";
export const DEMO_FORM_REPLY = 'Volunteers, and it needs to be live by Friday, Dec 18.';
export const DEMO_ISSUE_REPLY =
  "One of our team leaders spotted it on Nov 29. It's rock.example.test/team-schedule/42. We can read out the roster by hand for now.";

interface Template {
  id: string;
  label: string;
  fields: ArtifactField[];
  /** What the scripted second turn fills in. Attestations are never in here. */
  completion: Record<string, string>;
  /** The one reply these facts belong to. Any other reply fills nothing. */
  sample: string;
  ask: string;
  done: string;
}

const field = (
  key: string,
  label: string,
  kind: ArtifactField['kind'],
  extra: Partial<ArtifactField> = {},
): ArtifactField => ({ key, label, kind, value: '', required: true, editable: true, provenance: null, ...extra });

function templates(viewer: Person, text: string): Record<'issue' | 'form', Template> {
  const who = `${viewer.name}, Synthetic Volunteer Care Team`;
  // The scripted issue gets the title a person would write. Anything else is the first sentence, cut at a word.
  const title = text === DEMO_ISSUE ? "Team schedule page shows last week's services" : shorten(text.split(/[.!?]/)[0]!, 56);
  const base = [
    field('title', 'Request title', 'text', { value: title, provenance: 'model-suggested' }),
    field('requester_team', 'Requester and team', 'text', { value: who, provenance: 'derived-by-rule' }),
  ];
  return {
    issue: {
      id: 'general-issue',
      label: 'General issue request',
      fields: [
        ...base,
        field('first_reported', 'First reported by, and when', 'text', { hint: 'Who noticed it first, and on what date?' }),
        field('site_url', 'Site URL', 'link', { hint: 'The address of the page where it happens' }),
        field('description', 'What happens, and what you expected', 'longtext', {
          value: text,
          provenance: 'requester-stated',
        }),
        field('severity', 'Severity', 'choice', {
          hint: 'Is this stopping weekly operations?',
          choices: ['S1: weekly operations affected', 'S2: a workaround is available'],
        }),
        field('workarounds', 'Workarounds tried', 'longtext', { required: false }),
      ],
      completion: {
        first_reported: 'A team leader, Nov 29',
        site_url: 'rock.example.test/team-schedule/42',
        severity: 'S2: a workaround is available',
        workarounds: 'Reading the roster out by hand',
      },
      sample: DEMO_ISSUE_REPLY,
      ask: "That sounds like something live that isn't working right, so I'm setting this up as a **General issue request**.\n\nI've filled in what you told me. Three things are still needed:\n\n1. Who first noticed it, and when?\n2. What's the address of the page?\n3. Is this stopping weekly operations, or is there a workaround for now?",
      done: "That's everything the template needs. I marked it **S2** because you have a workaround. Change that if weekly operations are affected.\n\nHave a look at the request. When it reads right, submit it to Basecamp.",
    },
    form: {
      id: 'form',
      label: 'Form request',
      fields: [
        ...base,
        field('purpose', 'What the form is for', 'longtext', { value: text, provenance: 'requester-stated' }),
        field('audience', 'Who fills it in', 'text', { hint: 'Staff, volunteers, or the public?' }),
        field('needed_by', 'Needed by', 'text', { hint: 'The date it has to be live' }),
        field('qa', 'Has your department head QA\'d the content?', 'choice', {
          hint: 'Only you can answer this one.',
          choices: ['Yes, they have', 'Not yet'],
        }),
      ],
      completion: { audience: 'Volunteers', needed_by: 'Friday, Dec 18' },
      sample: DEMO_FORM_REPLY,
      ask: "Got it. That's a **Form request**.\n\nTwo things I still need:\n\n1. Who fills it in: staff, volunteers, or the public?\n2. When does it have to be live?",
      done: "Nearly there. One question is left, and it's one only you can answer: has your department head QA'd the content? Pick an answer in the request, then it's ready to submit.",
    },
  };
}

/** A field counts as open when it is required and empty. Attestations stay open until the requester answers. */
function settle(artifact: Artifact): Artifact {
  const open = artifact.fields.some((f) => f.required && !f.value.trim());
  const state = open ? 'needs_information' : 'ready_for_review';
  return { ...artifact, state, revision: artifact.revision + 1, title: artifact.fields[0]?.value || artifact.title };
}

/** Fills only fields that are still empty. Whatever the requester typed stays. */
export function complete(artifact: Artifact, facts: Record<string, string>): Artifact {
  return settle({
    ...artifact,
    fields: artifact.fields.map((f) =>
      !f.value && facts[f.key] ? { ...f, value: facts[f.key]!, provenance: 'model-suggested' as const } : f,
    ),
  });
}

function draft(template: Template, viewer: Person): Artifact {
  return settle({
    draftId: uid('draft'),
    revision: 0,
    state: 'drafting',
    template: { id: template.id, label: template.label },
    title: template.fields[0]!.value,
    destination: { provider: 'basecamp', project: 'SYNTHETIC REQUEST PIPELINE', list: '[FOR TRIAGE]', verified: true },
    actingAs: { displayName: viewer.name },
    fields: template.fields,
    problem: null,
    receipt: null,
  });
}

const patch = (id: string, fn: (c: Conversation) => Conversation) => actions.patchConversation(id, fn);

function lastB3(id: string, fn: (m: Message) => Message) {
  patch(id, (c) => {
    const index = c.messages.findLastIndex((m) => m.from === 'b3');
    return { ...c, messages: c.messages.map((m, i) => (i === index ? fn(m) : m)) };
  });
}

async function step(id: string, label: string, kind: ActivityKind, ms: number) {
  const stepId = uid('step');
  publish(CONTEXT, kind, { ttl: ms * PACE + 4000 });
  lastB3(id, (m) => ({ ...m, steps: [...(m.steps ?? []), { id: stepId, label, status: 'running' } as Step] }));
  await wait(ms);
  lastB3(id, (m) => ({ ...m, steps: m.steps?.map((s) => (s.id === stepId ? { ...s, status: 'done' } : s)) }));
}

async function say(id: string, text: string, extra: Partial<Message> = {}) {
  publish(CONTEXT, 'drafting', { ttl: 8000 });
  const words = text.split(/(\s+)/);
  for (let i = 0; i < words.length; i += 4) {
    lastB3(id, (m) => ({ ...m, text: words.slice(0, i + 4).join(''), streaming: true }));
    await wait(34);
  }
  lastB3(id, (m) => ({ ...m, text, streaming: false, ...extra }));
}

const UNRELATED = /\b(weather|recipe|joke|poem|song|lyrics|essay|homework|movie|stock|sermon)\b/i;
const OTHER_TEAM = /\b(poster|logo|video edit|photo|graphic|slide design|reel|caption)\b/i;
const QUESTION = /^(how|what|when|where|who|why|which|is|are|can|do|does|should)\b|\?\s*$/i;
const WANTS_FORM = /\b(form|sign[- ]?up|registration)\b/i;

/** Cut at a word, and say so with an ellipsis. */
export function shorten(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max).replace(/\s+\S*$/, '')}…`;
}

const viewerId = () =>
  (typeof location !== 'undefined' ? new URLSearchParams(location.search).get('as') : null) ?? getState().viewerId;

export function startConversation(text: string): string {
  const id = uid('c');
  actions.putConversation({
    id,
    owner: viewerId(),
    startedAt: new Date().toISOString(),
    title: shorten(text, 64),
    messages: [],
    artifact: null,
    busy: false,
  });
  return id;
}

export async function runTurn(id: string, text: string) {
  const s = getState();
  const conv = s.conversations.find((c) => c.id === id);
  if (!conv || conv.busy) return;
  const viewer = person(viewerId());
  if (conv && conv.owner !== viewer.id) return;

  patch(id, (c) => ({
    ...c,
    busy: true,
    messages: [
      ...c.messages.map((m) => ({ ...m, suggestedReply: undefined })),
      { id: uid('m'), from: 'you', text },
      { id: uid('m'), from: 'b3', text: '', steps: [], streaming: true },
    ],
  }));

  try {
    const artifact = conv.artifact;

    if (artifact && artifact.state === 'needs_information') {
      await step(id, 'Reading your answer', 'reading', 700);
      await step(id, 'Checking the draft against the template', 'verifying', 900);
      const template = Object.values(templates(viewer, text)).find((t) => t.id === artifact.template.id)!;
      if (text.trim() === template.sample) {
        // Applied to the draft as it is now, not as it was when the turn began, and only to
        // fields still empty: an edit made in the panel while B3 was working is never overwritten.
        patch(id, (c) => ({ ...c, artifact: c.artifact ? complete(c.artifact, template.completion) : c.artifact }));
        await say(id, template.done);
      } else {
        // A scripted demo cannot read a free answer, and B3 never states a fact you did not give.
        await say(
          id,
          "This is a scripted demo, so I can't read a free answer, and I won't guess. Use the sample answer, or fill the missing details in the request yourself.",
          { suggestedReply: template.sample },
        );
      }
    } else if (artifact) {
      await step(id, 'Looking at the request', 'reading', 600);
      await say(id, 'The request is on the right. Edit any field there, and submit it when it reads right.');
    } else if (UNRELATED.test(text)) {
      await step(id, 'Checking what this is about', 'reasoning', 800);
      await say(
        id,
        "That one is outside what I can help with here. I answer from Favor's knowledge and help file requests to Tech.",
        { scope: 'unrelated' },
      );
    } else if (OTHER_TEAM.test(text)) {
      await step(id, 'Checking what this is about', 'reasoning', 800);
      await say(id, 'That sounds like one for Creatives, not Tech. They take requests in Basecamp too.', {
        scope: 'other_team',
      });
    } else if (QUESTION.test(text.trim())) {
      await step(id, 'Looking through the articles you can see', 'researching', 1100);
      const [hit] = search(getState(), viewer, text);
      if (hit) {
        await step(id, 'Reading the reviewed article', 'reading', 800);
        await say(id, hit.answer, {
          sources: [hit.slug],
          offerRequest: Boolean(hit.startsRequest && viewer.idkRock),
        });
      } else {
        publish(CONTEXT, 'uncertain', { ttl: 6000 });
        await say(
          id,
          "idk. I couldn't find a reviewed article that answers that, and I'd rather say so than guess.",
          { uncertain: true },
        );
        await wait(1800);
      }
    } else if (!viewer.idkRock) {
      await step(id, 'Checking what you can do here', 'reasoning', 700);
      await say(
        id,
        "Filing requests to Tech isn't switched on for your account. That access comes from Rock Security. I can still answer questions from the articles you can see.",
      );
    } else {
      await step(id, 'Checking this is something Tech handles', 'reasoning', 800);
      const all = templates(viewer, text);
      const template = WANTS_FORM.test(text) ? all.form : all.issue;
      await step(id, `Reading the ${template.label} template`, 'reading', 900);
      await step(id, 'Filling in what you told me', 'drafting', 900);
      patch(id, (c) => ({ ...c, artifact: draft(template, viewer) }));
      await say(id, template.ask, { suggestedReply: template.sample });
    }
  } catch {
    lastB3(id, (m) => ({ ...m, text: 'The reply stopped before it finished.', failed: true, streaming: false }));
  } finally {
    stop(CONTEXT);
    patch(id, (c) => ({ ...c, busy: false }));
  }
}

/** The requester typed this, so it becomes requester-stated and any confirmation is void. */
export function editField(id: string, key: string, value: string) {
  patch(id, (c) =>
    c.artifact
      ? {
          ...c,
          artifact: settle({
            ...c.artifact,
            fields: c.artifact.fields.map((f) =>
              f.key === key ? { ...f, value, provenance: value ? 'requester-stated' : null } : f,
            ),
          }),
        }
      : c,
  );
}

/** Called only after the two-step confirmation. Simulated: nothing reaches Basecamp. */
export async function submit(id: string) {
  const conv = getState().conversations.find((c) => c.id === id);
  if (!conv?.artifact || conv.artifact.state !== 'ready_for_review') return;
  if (!getState().basecampConnected) {
    patch(id, (c) => ({
      ...c,
      artifact: {
        ...c.artifact!,
        state: 'action_required',
        problem: { message: 'Basecamp is not connected, so this was not filed.', action: 'reconnect' },
      },
    }));
    return;
  }
  patch(id, (c) => ({ ...c, artifact: { ...c.artifact!, state: 'submitting' } }));
  publish(CONTEXT, 'verifying', { ttl: 4000 });
  await wait(1500);
  patch(id, (c) => ({
    ...c,
    artifact: {
      ...c.artifact!,
      state: 'submitted',
      problem: null,
      receipt: { reference: 'SYNTHETIC-0042', filedAt: new Date().toISOString() },
    },
  }));
  // The celebration is earned only by a confirmed receipt.
  publish(CONTEXT, 'published', { ttl: 4500 });
}

/** After reconnecting, the draft is ready to confirm again. */
export function recover(id: string) {
  patch(id, (c) => (c.artifact ? { ...c, artifact: settle({ ...c.artifact, problem: null }) } : c));
}
