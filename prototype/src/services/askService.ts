// A scripted stand-in for the request service. It follows the shape of the wire contract in
// docs/architecture/ask-rock-wire-contract.md (PR #43): a turn produces activity steps, streamed
// text, an artifact, or a scope notice. Attachments, stop and retry are PROPOSED additions.
//
// NO MODEL IS CALLED. Every reply below was written in advance, no file is read or uploaded, and
// nothing is ever filed. The UI labels this.
import { person } from '../data/people';
import type {
  ActivityKind,
  Artifact,
  ArtifactField,
  Attachment,
  Conversation,
  Message,
  Person,
  RequestKind,
  Step,
} from '../data/types';
import { readable, search } from '../store/access';
import { actions, getState, today, uid } from '../store/store';
import { keptUntil } from './attachments';
import { publish, stop } from './activity';

// `?slow=1` stretches the scripted delays so the working state can be studied and recorded.
const PACE = typeof location !== 'undefined' && new URLSearchParams(location.search).has('slow') ? 6 : 1;

/** One running turn per conversation. Pressing stop flips its flag, and the next pause notices. */
const turns = new Map<string, { stopped: boolean }>();
class Stopped extends Error {}

/** Prototype only: makes the next reply fail part-way, so the retry path can be seen. */
export const demo = { failNext: false };

export const contextOf = (id: string) => `conversation:${id}`;

export const DEMO_ISSUE =
  "The team schedule page still shows last week's services for our volunteers. It should show this Sunday.";
export const DEMO_FORM = 'I need a sign-up form for our volunteer orientation night.';
export const DEMO_EMAIL = 'I need an email sent to thank everyone who served this year.';
export const DEMO_FEATURE = "I'd like a new feature: let captains swap two volunteers on the schedule page themselves.";
export const DEMO_APP = "I'd like to request an app that lets our team track loaned equipment.";
export const DEMO_FEATURE_REPLY =
  'Captains do about 10 swaps a week by messaging us. It would help before the new serving season starts on Jan 10.';
export const DEMO_APP_REPLY = 'The production team, about 12 people. Today it lives in a shared spreadsheet.';
export const DEMO_FORM_REPLY = 'Volunteers, and it needs to be live by Friday, Dec 18.';
export const DEMO_ISSUE_REPLY =
  "One of our team leaders spotted it on Nov 29. It's rock.example.test/team-schedule/42. We can read out the roster by hand for now.";
export const DEMO_EMAIL_REPLY = "It's for volunteers who served this year, and it should go out Saturday, Dec 19, 9AM.";

/** What the composer is filled with when someone moves from a question to a request. */
export const REQUEST_OPENER: Record<RequestKind, { label: string; text: string }> = {
  issue: { label: 'report an issue', text: "Something isn't working: " },
  feature: { label: 'request a feature', text: "I'd like a new feature or a change: " },
  form: { label: 'start a form request', text: 'I need a form for ' },
  email: { label: 'start an email request', text: 'I need an email sent to ' },
  app: { label: 'request an app', text: "I'd like to request an app that " },
};

/**
 * The five request starters, in the order of the original Ask Rock page. A starter fills the
 * composer with the opening words and leaves the sentence for the person to finish.
 */
export const STARTERS: { kind: RequestKind; label: string; text: string; sample: string }[] = [
  { kind: 'issue', label: 'report an issue', text: REQUEST_OPENER.issue.text, sample: DEMO_ISSUE },
  { kind: 'feature', label: 'request a feature', text: REQUEST_OPENER.feature.text, sample: DEMO_FEATURE },
  { kind: 'form', label: 'request a form', text: REQUEST_OPENER.form.text, sample: DEMO_FORM },
  { kind: 'email', label: 'request an email', text: REQUEST_OPENER.email.text, sample: DEMO_EMAIL },
  { kind: 'app', label: 'request an app', text: REQUEST_OPENER.app.text, sample: DEMO_APP },
];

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
  /** An article worth reading while filling this in. Offered only if the requester may read it. */
  help: string[];
}

const field = (
  key: string,
  label: string,
  kind: ArtifactField['kind'],
  extra: Partial<ArtifactField> = {},
): ArtifactField => ({ key, label, kind, value: '', required: true, editable: true, provenance: null, ...extra });

const TITLES: Record<string, string> = {
  [DEMO_ISSUE]: "Team schedule page shows last week's services",
  [DEMO_FORM]: 'Sign-up form for volunteer orientation night',
  [DEMO_EMAIL]: 'Thank-you email to this year’s volunteers',
  [DEMO_FEATURE]: 'Let captains swap two volunteers on the schedule page',
  [DEMO_APP]: 'An app to track loaned equipment',
};

function templates(viewer: Person, text: string): Record<RequestKind, Template> {
  const who = `${viewer.name}, Synthetic Volunteer Care Team`;
  // A scripted starter gets the title a person would write. Anything else is the first sentence, cut at a word.
  const title = TITLES[text] ?? shorten(text.split(/[.!?]/)[0]!, 56);
  const base = [
    field('title', 'Request title', 'text', { value: title, provenance: 'model-suggested' }),
    field('requester_team', 'Requester and team', 'text', { value: who, provenance: 'derived-by-rule' }),
  ];
  const qa = field('qa', "Has your department head QA'd the content?", 'choice', {
    hint: 'Only you can answer this one.',
    choices: ['Yes, they have', 'Not yet'],
    help: 'which-request-template',
  });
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
          help: 'basecamp-101',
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
      help: ['basecamp-101'],
    },
    feature: {
      id: 'feature',
      label: 'Feature or enhancement request',
      fields: [
        ...base,
        field('change', 'What you would like, and where', 'longtext', { value: text, provenance: 'requester-stated' }),
        field('why', 'Why it matters', 'longtext', { hint: 'What does this cost you today, and how often?' }),
        field('needed_by', 'When it would help most', 'text', { hint: 'A date, or “no rush”' }),
      ],
      completion: {
        why: 'Captains do about 10 swaps a week by messaging the team',
        needed_by: 'Before the new serving season starts on Jan 10',
      },
      sample: DEMO_FEATURE_REPLY,
      ask: "That's something new, not something broken, so I'm setting this up as a **Feature or enhancement request**.\n\nTwo things I still need:\n\n1. Why does it matter: what does this cost you today, and how often?\n2. When would it help most?",
      done: "That's everything the template needs.\n\nHave a look at the request. When it reads right, submit it to Basecamp. Tech weighs feature requests against everything else in triage, so a clear “why” helps.",
      help: ['which-request-template'],
    },
    app: {
      id: 'app',
      label: 'App request',
      fields: [
        ...base,
        field('purpose', 'What the app should do', 'longtext', { value: text, provenance: 'requester-stated' }),
        field('users', 'Who would use it, and how many', 'text', { hint: 'A team, and a rough number of people' }),
        field('today', 'How you do this today', 'longtext', { hint: 'A spreadsheet, paper, another tool?' }),
      ],
      completion: {
        users: 'The production team, about 12 people',
        today: 'A shared spreadsheet',
      },
      sample: DEMO_APP_REPLY,
      ask: "That's an **App request**.\n\nTwo things I still need:\n\n1. Who would use it, and roughly how many people?\n2. How do you do this today?",
      done: "That's everything the template needs.\n\nHave a look at the request. When it reads right, submit it to Basecamp. A new app is a bigger ask, so Tech will probably come back with questions.",
      help: ['which-request-template'],
    },
    form: {
      id: 'form',
      label: 'Form request',
      fields: [
        ...base,
        field('purpose', 'What the form is for', 'longtext', { value: text, provenance: 'requester-stated' }),
        field('audience', 'Who fills it in', 'text', { hint: 'Staff, volunteers, or the public?' }),
        field('needed_by', 'Needed by', 'text', { hint: 'The date it has to be live' }),
        qa,
      ],
      completion: { audience: 'Volunteers', needed_by: 'Friday, Dec 18' },
      sample: DEMO_FORM_REPLY,
      ask: "Got it. That's a **Form request**.\n\nTwo things I still need:\n\n1. Who fills it in: staff, volunteers, or the public?\n2. When does it have to be live?",
      done: "Nearly there. One question is left, and it's one only you can answer: has your department head QA'd the content? Pick an answer in the request, then it's ready to submit.",
      help: ['which-request-template'],
    },
    email: {
      id: 'email',
      label: 'Email request',
      fields: [
        ...base,
        field('message', 'What the email should say', 'longtext', { value: text, provenance: 'requester-stated' }),
        field('audience', 'Who it is for', 'text', { hint: 'Which people should get it?' }),
        field('send_at', 'When it should go out', 'text', {
          hint: 'The date and time to send',
          help: 'email-cut-offs',
        }),
        qa,
      ],
      completion: { audience: 'Volunteers who served this year', send_at: 'Saturday, Dec 19, 9AM' },
      sample: DEMO_EMAIL_REPLY,
      ask: "That's an **Email request**.\n\nTwo things I still need:\n\n1. Who should get it?\n2. When should it go out? Weekend sends have a cut-off, so the earlier the better.",
      done: "Nearly there. One question is left, and it's one only you can answer: has your department head QA'd the content? Pick an answer in the request, then it's ready to submit.",
      help: ['email-cut-offs'],
    },
  };
}

/** Being filed, or filed. From here the request lives in Basecamp, and idk changes nothing about it. */
export const locked = (artifact: Pick<Artifact, 'state'>) => artifact.state === 'submitting' || artifact.state === 'submitted';

/** A field counts as open when it is required and empty. Attestations stay open until the requester answers. */
function settle(artifact: Artifact): Artifact {
  // A request that is being filed, or is filed, is out of idk's hands. Nothing here reopens it.
  if (locked(artifact)) return artifact;
  const open = artifact.fields.some((f) => f.required && !f.value.trim());
  const state = open ? 'needs_information' : 'ready_for_review';
  // A note that a file came off has been seen once the requester changes the draft.
  const problem = artifact.problem?.action === 'none' ? null : artifact.problem;
  return { ...artifact, state, problem, revision: artifact.revision + 1, title: artifact.fields[0]?.value || artifact.title };
}

/** Fills only fields that are still empty. Whatever the requester typed stays. */
export function complete(artifact: Artifact, facts: Record<string, string>): Artifact {
  // A turn can finish after the requester has already confirmed and filed. Its facts are dropped.
  if (locked(artifact)) return artifact;
  return settle({
    ...artifact,
    fields: artifact.fields.map((f) =>
      !f.value && facts[f.key] ? { ...f, value: facts[f.key]!, provenance: 'model-suggested' as const } : f,
    ),
  });
}

const forRequest = (files: Attachment[]): Artifact['attachments'] =>
  files.filter((a) => a.status === 'ready').map(({ id, name, size, kind }) => ({ id, name, size, kind }));

/** Files join a request only while it can still be changed. Adding one is a change, so it voids a confirmation. */
export function attach(artifact: Artifact, files: Attachment[]): Artifact {
  const add = forRequest(files).filter((a) => !artifact.attachments.some((x) => x.id === a.id));
  if (!add.length || locked(artifact)) return artifact;
  return settle({ ...artifact, attachments: [...artifact.attachments, ...add] });
}

function draft(template: Template, viewer: Person, files: Attachment[]): Artifact {
  return settle({
    draftId: uid('draft'),
    revision: 0,
    state: 'drafting',
    template: { id: template.id, label: template.label },
    title: template.fields[0]!.value,
    destination: { provider: 'basecamp', project: 'SYNTHETIC REQUEST PIPELINE', list: '[FOR TRIAGE]', verified: true },
    actingAs: { displayName: viewer.name },
    fields: template.fields,
    attachments: forRequest(files),
    problem: null,
    receipt: null,
  });
}

const patch = (id: string, fn: (c: Conversation) => Conversation) =>
  actions.patchConversation(id, (c) => ({ ...fn(c), updatedAt: new Date().toISOString() }));

/** The reply each running turn is writing, by conversation. */
const replies = new Map<string, string>();

/**
 * Changes the reply this turn is writing, found by its own id. It is not always the last message:
 * B3 can come back about an earlier question while a turn is running, and that message is B3's.
 */
function lastReply(id: string, fn: (m: Message) => Message) {
  patch(id, (c) => {
    const mine = replies.get(id);
    const index = mine ? c.messages.findIndex((m) => m.id === mine) : c.messages.findLastIndex((m) => m.from === 'idk' && !m.followUp && !m.gap);
    return { ...c, messages: c.messages.map((m, i) => (i === index ? fn(m) : m)) };
  });
}

async function wait(id: string, ms: number) {
  await new Promise((r) => setTimeout(r, ms * PACE));
  if (turns.get(id)?.stopped) throw new Stopped();
}

async function step(id: string, label: string, kind: ActivityKind, ms: number) {
  const stepId = uid('step');
  publish(contextOf(id), kind, { ttl: ms * PACE + 4000 });
  lastReply(id, (m) => ({ ...m, steps: [...(m.steps ?? []), { id: stepId, label, status: 'running' } as Step] }));
  await wait(id, ms);
  lastReply(id, (m) => ({ ...m, steps: m.steps?.map((s) => (s.id === stepId ? { ...s, status: 'done' } : s)) }));
}

async function say(id: string, text: string, extra: Partial<Message> = {}) {
  publish(contextOf(id), 'drafting', { ttl: 8000 * PACE });
  const words = text.split(/(\s+)/);
  for (let i = 0; i < words.length; i += 4) {
    lastReply(id, (m) => ({ ...m, text: words.slice(0, i + 4).join(''), streaming: true }));
    await wait(id, 34);
    if (demo.failNext && i > 16) {
      demo.failNext = false;
      throw new Error('scripted failure');
    }
  }
  lastReply(id, (m) => ({ ...m, text, streaming: false, ...extra }));
}

const UNRELATED = /\b(weather|recipe|joke|poem|song|lyrics|essay|homework|movie|stock|sermon)\b/i;
const OTHER_TEAM = /\b(poster|logo|video edit|photo shoot|graphic|slide design|reel|caption)\b/i;
const QUESTION = /^(how|what|when|where|who|why|which|is|are|can|do|does|should)\b|\?\s*$/i;
const WANTS_FORM = /\b(form|sign[- ]?up|registration)\b/i;
const WANTS_EMAIL = /\b(email|e-mail|newsletter|announcement)\b/i;
const WANTS_APP = /\b(an app|new app|request an app)\b/i;
const WANTS_FEATURE = /\b(feature|enhancement|i'd like|would like|could we|a change)\b/i;

/** Cut at a word, and say so with an ellipsis. */
export function shorten(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max).replace(/\s+\S*$/, '')}…`;
}

function names(files: Pick<Attachment, 'name'>[]): string {
  const list = files.map((f) => `**${f.name}**`);
  return list.length <= 2 ? list.join(' and ') : `${list.slice(0, -1).join(', ')}, and ${list.at(-1)}`;
}

export function startConversation(text: string, files: Attachment[] = []): string {
  const id = uid('c');
  const now = new Date().toISOString();
  actions.putConversation({
    id,
    owner: getState().viewerId,
    startedAt: now,
    updatedAt: now,
    title: shorten(text || files[0]?.name || 'A new conversation', 64),
    messages: [],
    artifact: null,
    busy: false,
  });
  return id;
}

interface TurnOptions {
  /** Answer the last message again instead of adding a new one. */
  again?: boolean;
}

export async function runTurn(id: string, text: string, files: Attachment[] = [], opts: TurnOptions = {}) {
  // A file past its 30 days is not sent again, even from a tab that was open when it passed them.
  actions.sweepFiles();
  files = files.filter((a) => !a.keptUntil || a.keptUntil >= today());
  const s = getState();
  const conv = s.conversations.find((c) => c.id === id);
  if (!conv || conv.busy) return;
  const viewer = person(s.viewerId);
  // A conversation belongs to the person who started it. Nobody else can add to it.
  if (conv.owner !== viewer.id) return;
  // The 30 days start when a file is sent. A file sent before keeps the date it was given.
  const sent = files.filter((a) => a.status === 'ready').map((a) => (a.keptUntil ? a : { ...a, keptUntil: keptUntil() }));
  // Trying again after the reply that opened the draft stopped part-way: the draft is already
  // there, but this is still the opening turn, not an answer to it.
  // The reply to the last thing the person said. Anything B3 sent since is not it.
  const said = conv.messages.findLastIndex((m) => m.from === 'you');
  const before = conv.messages.slice(said + 1).findLast((m) => m.from === 'idk' && !m.followUp && !m.gap);
  const reopen =
    opts.again && before?.from === 'idk' && before.opened && (before.failed || before.stopped) && conv.artifact && !locked(conv.artifact)
      ? before.opened
      : null;
  const token = { stopped: false };
  turns.set(id, token);
  const replyId = uid('m');
  replies.set(id, replyId);

  patch(id, (c) => {
    // Trying again replaces the reply that stopped. What B3 sent in the meantime stays.
    const last = c.messages.findLastIndex((m) => m.from === 'you');
    const kept = opts.again ? c.messages.filter((m, i) => i <= last || m.followUp || m.gap) : c.messages;
    return {
      ...c,
      busy: true,
      messages: [
        ...kept.map((m) => ({ ...m, suggestedReply: undefined })),
        ...(opts.again ? [] : [{ id: uid('m'), from: 'you' as const, text, attachments: sent.length ? sent : undefined }]),
        { id: replyId, from: 'idk' as const, text: '', steps: [], streaming: true },
      ],
    };
  });

  const added = sent.length ? ` I added ${names(sent)} to the request, so Tech sees what you saw.` : '';
  const unread = sent.length
    ? `\n\nThis is a scripted demo, so I did not open ${names(sent)}. The real idk reads what you attach.`
    : '';

  try {
    const artifact = conv.artifact;
    const opening = (template: Template) =>
      say(id, template.ask + (added ? `\n\n${added.trim()}` : ''), {
        suggestedReply: template.sample,
        card: true,
        opened: template.id,
        // Only articles this requester may read are ever offered as help.
        help: template.help.filter((slug) => readable(getState(), viewer, slug)),
      });

    if (reopen && artifact) {
      // The draft, and anything edited in it since, stays as it is. Only the reply is written again.
      const template = Object.values(templates(viewer, text)).find((t) => t.id === reopen)!;
      await step(id, `Reading the ${template.label} template`, 'reading', 900);
      lastReply(id, (m) => ({ ...m, opened: template.id }));
      await opening(template);
    } else if (artifact && artifact.state === 'needs_information') {
      await step(id, 'Reading your answer', 'reading', 700);
      await step(id, 'Checking the draft against the template', 'verifying', 900);
      const template = Object.values(templates(viewer, text)).find((t) => t.id === artifact.template.id)!;
      if (sent.length) patch(id, (c) => ({ ...c, artifact: c.artifact ? attach(c.artifact, sent) : c.artifact }));
      if (locked(getState().conversations.find((c) => c.id === id)?.artifact ?? artifact)) {
        // The requester filed it while idk was still reading. The request is not touched again.
        await say(id, 'You filed that request while I was still reading, so I left it exactly as you confirmed it. It lives in Basecamp now.');
      } else if (text.trim() === template.sample) {
        // Applied to the draft as it is now, not as it was when the turn began, and only to
        // fields still empty: an edit made in the panel while idk was working is never overwritten.
        patch(id, (c) => ({ ...c, artifact: c.artifact ? complete(c.artifact, template.completion) : c.artifact }));
        await say(id, template.done + (added ? `\n\n${added.trim()}` : ''), { card: true });
      } else if (sent.length && !text.trim()) {
        await say(id, `${added.trim()} It goes to Basecamp with the request, and only when you confirm it.`, { card: true });
      } else {
        // A scripted demo cannot read a free answer, and idk never states a fact you did not give.
        await say(
          id,
          `This is a scripted demo, so I can't read a free answer, and I won't guess. Use the sample answer, or fill the missing details in the request yourself.${added}`,
          { suggestedReply: template.sample, card: Boolean(sent.length) },
        );
      }
    } else if (artifact) {
      await step(id, 'Looking at the request', 'reading', 600);
      const filed = locked(artifact);
      if (sent.length && !filed) patch(id, (c) => ({ ...c, artifact: c.artifact ? attach(c.artifact, sent) : c.artifact }));
      await say(
        id,
        filed
          ? 'That request is already filed, so it lives in Basecamp now. Add to it there, or start a new conversation for something new.'
          : `The request is beside this conversation. Edit any field there, and submit it when it reads right.${added}`,
        { card: !filed },
      );
    } else if (UNRELATED.test(text)) {
      await step(id, 'Checking what this is about', 'reasoning', 800);
      await say(
        id,
        "That one is outside what I can help with here. I answer from Favor's knowledge and help you file requests to Tech.",
        { scope: 'unrelated' },
      );
    } else if (OTHER_TEAM.test(text)) {
      await step(id, 'Checking what this is about', 'reasoning', 800);
      await say(id, 'That sounds like one for Creatives, not Tech. They take requests in Basecamp too.', {
        scope: 'other_team',
      });
    } else if (text.trim() && QUESTION.test(text.trim())) {
      await step(id, 'Looking through the articles you can read', 'researching', 1100);
      const [hit] = search(getState(), viewer, text);
      if (hit) {
        await step(id, 'Reading the article', 'reading', 800);
        await say(id, hit.answer + unread, {
          sources: [hit.slug],
          offerRequest: viewer.idkRock ? hit.startsRequest : undefined,
        });
      } else {
        publish(contextOf(id), 'uncertain', { ttl: 6000 });
        await say(id, "idk. I couldn't find an article that answers that, and I'd rather say so than guess.", {
          uncertain: true,
        });
        await wait(id, 1800);
      }
    } else if (!text.trim()) {
      await step(id, 'Looking at what you attached', 'reading', 700);
      await say(id, `Thanks. What would you like to do with ${names(sent)}? Tell me what you need, or ask a question about it.${unread}`);
    } else if (!viewer.idkRock) {
      await step(id, 'Checking what you can do here', 'reasoning', 700);
      await say(
        id,
        "Filing requests to Tech isn't switched on for your account. That access comes from Rock Security. I can still answer questions from the articles you can read.",
      );
    } else {
      await step(id, 'Checking this is something Tech handles', 'reasoning', 800);
      const all = templates(viewer, text);
      const template = WANTS_APP.test(text)
        ? all.app
        : WANTS_EMAIL.test(text)
          ? all.email
          : WANTS_FORM.test(text)
            ? all.form
            : WANTS_FEATURE.test(text)
              ? all.feature
              : all.issue;
      await step(id, `Reading the ${template.label} template`, 'reading', 900);
      await step(id, 'Filling in what you told me', 'drafting', 900);
      patch(id, (c) => ({ ...c, artifact: draft(template, viewer, sent) }));
      // Marked before a word is written, so a stop from here on is known to be a stopped opening.
      lastReply(id, (m) => ({ ...m, opened: template.id }));
      await opening(template);
    }
  } catch (error) {
    const stopped = error instanceof Stopped;
    lastReply(id, (m) => ({
      ...m,
      text: m.text || (stopped ? '' : 'The reply stopped before it finished.'),
      failed: !stopped,
      stopped,
      streaming: false,
      steps: m.steps?.filter((st) => st.status !== 'running'),
    }));
  } finally {
    if (turns.get(id) === token) turns.delete(id);
    if (replies.get(id) === replyId) replies.delete(id);
    stop(contextOf(id));
    patch(id, (c) => ({ ...c, busy: false }));
  }
}

/** Stops the reply being written. What has arrived stays, and nothing else is changed. */
export function stopTurn(id: string) {
  const token = turns.get(id);
  if (token) token.stopped = true;
}

/** Answers the last message again. Used after a stop or a failure. */
export function retry(id: string) {
  const conv = getState().conversations.find((c) => c.id === id);
  const last = conv?.messages.findLast((m) => m.from === 'you');
  if (!conv || !last) return;
  void runTurn(id, last.text, last.attachments ?? [], { again: true });
}

/** The requester typed this, so it becomes requester-stated and any confirmation is void. */
export function editField(id: string, key: string, value: string) {
  patch(id, (c) =>
    c.artifact && !locked(c.artifact)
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

/** Taking a file off the request is a change, so it voids a confirmation. The file stays in the conversation. */
export function detach(id: string, attachmentId: string) {
  patch(id, (c) =>
    c.artifact && !locked(c.artifact)
      ? { ...c, artifact: settle({ ...c.artifact, attachments: c.artifact.attachments.filter((a) => a.id !== attachmentId) }) }
      : c,
  );
}

/** Called only after the two-step confirmation. Simulated: nothing reaches Basecamp. */
export async function submit(id: string) {
  // Checked at the last moment, not only when the page loaded. If a file came off, the request
  // is no longer the one that was confirmed, so nothing is filed and the requester reads it again.
  const confirmed = getState().conversations.find((c) => c.id === id)?.artifact?.revision;
  actions.sweepFiles();
  const conv = getState().conversations.find((c) => c.id === id);
  if (!conv?.artifact || conv.artifact.state !== 'ready_for_review') return;
  if (conv.artifact.revision !== confirmed) return;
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
  publish(contextOf(id), 'verifying', { ttl: 4000 * PACE });
  await new Promise((r) => setTimeout(r, 1500 * PACE));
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
  publish(contextOf(id), 'published', { ttl: 4500 });
}

/** After reconnecting, the draft is ready to confirm again. */
export function recover(id: string) {
  patch(id, (c) => (c.artifact ? { ...c, artifact: settle({ ...c.artifact, problem: null }) } : c));
}
