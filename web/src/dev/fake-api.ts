// DEVELOPMENT AND TESTS ONLY. An in-memory stand-in for the /v1 API in docs/architecture/idk-api.md,
// so the web client can be run and tested with no service. It is never part of a production build:
// main.tsx imports it only behind `import.meta.env.DEV`, and scripts/check-bundle.mjs fails the
// build if any of it appears in dist/.
//
// It answers in the service's real wire shapes (src/api/wire.ts), so the client's translation is
// exercised by every test. It decides access the way the route map says (404 for anything not
// yours or not readable, 401 signed out), and it plays the
// prototype's scripted replies and B3's simulated work so the client's states can be seen. NO MODEL
// IS CALLED and nothing leaves the page. Every person, article and reply here is synthetic.
import type {
  ActivityKind,
  Article,
  Artifact,
  ArtifactField,
  Attachment,
  Contribution,
  Conversation,
  Escalation,
  Gap,
  GapTriage,
  Message,
  Person,
  Personal,
  RequestKind,
  Revision,
  Step,
  Visibility,
} from '../data/types';
import type { ArticleSummary, GapPreview, MeResponse, PersonRef, Preferences } from '../api/types';
import type {
  WireActivity,
  WireArticle,
  WireChanges,
  WireConfirmation,
  WireContribution,
  WireConversationItem,
  WireEscalation,
  WireFiling,
  WireGapPreview,
  WireMyKnowledge,
  WirePaths,
  WireSummary,
  WireTree,
  WireTreeNode,
} from '../api/wire';
import { validateArticle } from '../services/content';
import { SEED_CONTRIBUTIONS, SEED_ESCALATIONS } from './seed/articles';
import { ARTICLES } from './seed/catalog';
import { emptyPersonal, SEED_CONVERSATIONS, SEED_GAPS, seedPersonal } from './seed/conversations';
import { PEOPLE, SIGNALS } from './seed/people';
import { CAMPUSES, CATEGORIES, COLLECTIONS } from './seed/taxonomy';

export interface FakeOptions {
  /** Who is signed in: a sample persona id, or null for signed out. */
  as?: string | null;
  /** Multiplies every scripted delay. 0 makes the script run as fast as the event loop allows. */
  pace?: number;
  /** Renders an approved asset as SVG. Given by the dev installer; tests leave it out. */
  drawAsset?: (id: string) => string | null;
  /** The state of the synthetic Basecamp connection. Omit for the default development persona. */
  basecamp?: 'off' | 'on' | 'reconnect' | 'unavailable';
  /** This persona may use Ask through a separate access grant. */
  askWithoutBasecamp?: boolean;
}

const RANK = { anonymous: 0, member: 1, leader: 2, staff: 3 } as const;
const NEEDS: Record<Visibility, number> = { 'signed-in': 1, leaders: 2, staff: 3 };
const canSee = (p: Person, v: Visibility) => RANK[p.tier] >= NEEDS[v];
const byId = (id: string) => PEOPLE.find((p) => p.id === id);
const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const plusDays = (days: number) => {
  const d = new Date(Date.now() + days * 86400000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
let counter = 0;
const uid = (p: string) => `${p}-${(++counter).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const articleId = (slug: string) => `art-${slug}`;
const slugFromId = (id: string) => (id.startsWith('art-') ? id.slice(4) : id);

/** A small stable digest, for previews and fingerprints. Not security: the real service uses SHA-256. */
export function digestOf(value: unknown): string {
  const text = JSON.stringify(value);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `d${(h >>> 0).toString(16)}${text.length.toString(16)}`;
}

class Stopped extends Error {}

interface StoredFile extends Attachment {
  owner: string;
  conversationId: string;
  uploaded: boolean;
}

export interface FakeDb {
  viewer: string | null;
  articles: Record<string, Article>;
  conversations: Conversation[];
  gaps: Gap[];
  personal: Record<string, Personal>;
  contributions: Contribution[];
  escalations: Escalation[];
  files: Record<string, StoredFile>;
  basecamp: boolean;
  activity: { articleId: string; slug: string; sequence: number; kind: ActivityKind; expiresAt: number }[];
  sequence: number;
  filings: Record<string, Artifact>;
}

function seed(as: string | null): FakeDb {
  return {
    viewer: as,
    articles: Object.fromEntries(ARTICLES.map((a) => [a.slug, structuredClone(a)])),
    conversations: structuredClone(SEED_CONVERSATIONS),
    gaps: structuredClone(SEED_GAPS),
    personal: seedPersonal(),
    contributions: structuredClone(SEED_CONTRIBUTIONS),
    escalations: structuredClone(SEED_ESCALATIONS),
    files: {},
    basecamp: true,
    activity: [],
    sequence: 0,
    filings: {},
  };
}

const json = (body: unknown, status = 200) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status: body === undefined && status === 200 ? 204 : status,
    headers: { 'Content-Type': 'application/json' },
  });
const err = (status: number, error: string, detail?: string[]) => json({ error, ...(detail ? { detail } : {}) }, status);
const NOT_FOUND = () => err(404, 'not_found');

// ----- The scripted request templates, from the prototype -----

const DEMO_ISSUE = "The team schedule page still shows last week's services for our volunteers. It should show this Sunday.";
const DEMO_FORM = 'I need a sign-up form for our volunteer orientation night.';
const DEMO_EMAIL = 'I need an email sent to thank everyone who served this year.';
const DEMO_FEATURE = "I'd like a new feature: let captains swap two volunteers on the schedule page themselves.";
const DEMO_APP = "I'd like to request an app that lets our team track loaned equipment.";

interface Template {
  id: string;
  label: string;
  fields: ArtifactField[];
  completion: Record<string, string>;
  sample: string;
  ask: string;
  done: string;
  help: string[];
}

const field = (key: string, label: string, kind: ArtifactField['kind'], extra: Partial<ArtifactField> = {}): ArtifactField => ({
  key,
  label,
  kind,
  value: '',
  required: true,
  editable: true,
  provenance: null,
  ...extra,
});

const TITLES: Record<string, string> = {
  [DEMO_ISSUE]: "Team schedule page shows last week's services",
  [DEMO_FORM]: 'Sign-up form for volunteer orientation night',
  [DEMO_EMAIL]: 'Thank-you email to this year’s volunteers',
  [DEMO_FEATURE]: 'Let captains swap two volunteers on the schedule page',
  [DEMO_APP]: 'An app to track loaned equipment',
};

function shorten(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max).replace(/\s+\S*$/, '')}…`;
}

function templates(viewer: Person, text: string): Record<RequestKind, Template> {
  const who = `${viewer.name}, Synthetic Volunteer Care Team`;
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
        field('description', 'What happens, and what you expected', 'longtext', { value: text, provenance: 'requester-stated' }),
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
      sample: "One of our team leaders spotted it on Nov 29. It's rock.example.test/team-schedule/42. We can read out the roster by hand for now.",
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
      completion: { why: 'Captains do about 10 swaps a week by messaging the team', needed_by: 'Before the new serving season starts on Jan 10' },
      sample: 'Captains do about 10 swaps a week by messaging us. It would help before the new serving season starts on Jan 10.',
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
      completion: { users: 'The production team, about 12 people', today: 'A shared spreadsheet' },
      sample: 'The production team, about 12 people. Today it lives in a shared spreadsheet.',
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
      sample: 'Volunteers, and it needs to be live by Friday, Dec 18.',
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
        field('send_at', 'When it should go out', 'text', { hint: 'The date and time to send', help: 'email-cut-offs' }),
        qa,
      ],
      completion: { audience: 'Volunteers who served this year', send_at: 'Saturday, Dec 19, 9AM' },
      sample: "It's for volunteers who served this year, and it should go out Saturday, Dec 19, 9AM.",
      ask: "That's an **Email request**.\n\nTwo things I still need:\n\n1. Who should get it?\n2. When should it go out? Weekend sends have a cut-off, so the earlier the better.",
      done: "Nearly there. One question is left, and it's one only you can answer: has your department head QA'd the content? Pick an answer in the request, then it's ready to submit.",
      help: ['email-cut-offs'],
    },
  };
}

const locked = (a: Pick<Artifact, 'state'>) => a.state === 'submitting' || a.state === 'submitted';

function settle(artifact: Artifact): Artifact {
  if (locked(artifact)) return artifact;
  const open = artifact.fields.some((f) => f.required && !f.value.trim());
  const problem = artifact.problem?.action === 'none' ? null : artifact.problem;
  return {
    ...artifact,
    state: open ? 'needs_information' : 'ready_for_review',
    problem,
    revision: artifact.revision + 1,
    title: artifact.fields[0]?.value || artifact.title,
  };
}

function withFingerprint(a: Artifact): Artifact {
  return { ...a, fingerprint: digestOf({ r: a.revision, f: a.fields.map((f) => [f.key, f.value]), a: a.attachments.map((x) => x.id) }) } as Artifact;
}

const UNRELATED = /\b(weather|recipe|joke|poem|song|lyrics|essay|homework|movie|stock|sermon)\b/i;
const OTHER_TEAM = /\b(poster|logo|video edit|photo shoot|graphic|slide design|reel|caption)\b/i;
const QUESTION = /^(how|what|when|where|who|why|which|is|are|can|do|does|should)\b|\?\s*$/i;
const WANTS_FORM = /\b(form|sign[- ]?up|registration)\b/i;
const WANTS_EMAIL = /\b(email|e-mail|newsletter|announcement)\b/i;
const WANTS_APP = /\b(an app|new app|request an app)\b/i;
const WANTS_FEATURE = /\b(feature|enhancement|i'd like|would like|could we|a change)\b/i;

function names(files: Pick<Attachment, 'name'>[]): string {
  const list = files.map((f) => `**${f.name}**`);
  return list.length <= 2 ? list.join(' and ') : `${list.slice(0, -1).join(', ')}, and ${list.at(-1)}`;
}

const TRIAGE_WORDS: Record<GapTriage, string> = {
  knowledge: 'This is a gap in the knowledge base. B3 is looking for a source that answers it.',
  operational: 'This is work for a person, not a missing article. B3 is writing it up for Tech.',
  both: 'This is two things: a missing article, and work for a person. B3 is doing both.',
  neither: 'B3 is checking whether this is something Favor’s knowledge or Tech covers.',
};

const MAINTAINED: Revision['action'][] = ['published', 'updated', 'corrected', 'rolled-back', 'decided', 'stamped'];

export function createFakeApi(opts: FakeOptions = {}) {
  const db = seed(opts.as === undefined ? 'staff' : opts.as);
  const gated = opts.basecamp !== undefined;
  if (gated) db.basecamp = opts.basecamp === 'on';
  const pace = opts.pace ?? 1;
  const turns = new Map<string, { stopped: boolean }>();
  /** What B3 does with the next question it is sent. Dev console only. */
  let nextGap: GapTriage | 'founder' = 'knowledge';

  const viewer = (): Person | null => (db.viewer ? (byId(db.viewer) ?? null) : null);
  const readable = (p: Person, slug: string) => {
    const a = db.articles[slug];
    return a && canSee(p, a.visibility) ? a : null;
  };
  const visible = (p: Person) => Object.values(db.articles).filter((a) => canSee(p, a.visibility));
  const mine = (p: Person) => (db.personal[p.id] ??= emptyPersonal());
  const owns = (p: Person, a: Pick<Article, 'topic' | 'visibility'>) => canSee(p, a.visibility) && p.owns.includes(a.topic);
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms * pace));
  const ref = (id: string): PersonRef | null => {
    const p = byId(id);
    return p ? { id: p.id, name: p.name, role: p.role, ...(p.isBot ? { isBot: true, account: p.account } : {}) } : null;
  };
  const refs = (ids: (string | null | undefined)[]) =>
    [...new Set(ids.filter((x): x is string => Boolean(x)))].map(ref).filter((r): r is PersonRef => r !== null);

  function summary(a: Article): ArticleSummary {
    const { blocks: _b, sources: _s, history, previous: _p, keywords: _k, answer: _a, related: _r, startsRequest: _sr, revisionId: _rv, ...rest } = a;
    const first = history.find((h) => h.action === 'published')?.at;
    return { ...rest, id: articleId(a.slug), ...(first ? { firstPublishedAt: first } : {}) };
  }

  // ----- The service's wire shapes. Sections are named by node id on the wire. -----
  const sectionId = (name: string) => CATEGORIES.flatMap((c) => c.sections).find((x) => x.name === name)?.slug ?? name;
  const revisionOf = (a: Pick<Article, 'slug' | 'version'>) => `rev-${a.slug}-${a.version}`;
  function wireSummary(a: Article): WireSummary {
    const first = a.history.find((h) => h.action === 'published')?.at ?? null;
    return {
      id: articleId(a.slug), slug: a.slug, title: a.title, summary: a.summary, kind: a.kind,
      ...(a.campus ? { campus: a.campus } : {}), visibility: a.visibility, topic: sectionId(a.topic),
      ...(a.sub ? { sub: a.sub } : {}), version: a.version, updatedAt: a.updatedAt, firstPublishedAt: first,
      aiAuthored: a.aiAuthored,
    };
  }
  const wireContribution = (c: Contribution): WireContribution => ({
    id: c.id, articleId: articleId(c.slug), slug: c.slug, title: c.title, status: c.status,
    outcome: c.outcome ?? null, from: c.from ?? null, at: c.at,
    // As the server does: only a returned correction carries its own words back to its writer.
    ...(c.status === 'returned' ? { summary: c.summary, blocks: c.blocks, note: c.note } : {}),
  });
  function wireEscalation(e: Escalation): WireEscalation {
    const current = db.articles[e.slug];
    return {
      id: e.id, articleId: articleId(e.slug), slug: e.slug, topic: sectionId(e.topic), visibility: e.visibility, raisedAt: e.raisedAt,
      reason: e.reason, summary: e.summary, why: e.why, evidence: e.evidence,
      currentRevisionId: current ? revisionOf(current) : null, currentVersion: current?.version ?? 0,
      proposal: e.proposal ? {
        revisionId: `proposal-${e.id}`, title: e.proposal.title, summary: e.proposal.summary, blocks: e.proposal.blocks,
        writtenBy: e.proposal.writtenBy, from: e.proposal.from ?? null,
      } : null,
      status: e.status,
    };
  }
  const wireArtifact = (a: Artifact) => withFingerprint(a) as Artifact & { fingerprint: string };

  function historyFor(a: Article, p: Person) {
    const owner = owns(p, a);
    return a.history.map((h) => (h.action === 'flagged' && !owner && h.by !== p.id ? { ...h, by: '', note: 'A reader said this may be out of date.' } : h));
  }

  function emit(slug: string, kind: ActivityKind, ttl = 15000) {
    db.activity.push({ articleId: articleId(slug), slug, sequence: ++db.sequence, kind, expiresAt: Date.now() + ttl });
    if (db.activity.length > 200) db.activity.splice(0, db.activity.length - 200);
  }

  // ----- Publishing (stands in for KnowledgePublisher) -----

  function publishVersion(slug: string, text: Pick<Article, 'title' | 'summary' | 'blocks' | 'sources'>, by: { writtenBy: string; publishedBy: string; action: Revision['action']; note: string }, fresh?: Pick<Article, 'topic' | 'visibility'>): boolean {
    const previous = db.articles[slug];
    if (!previous && !fresh) return false;
    if (validateArticle(text.blocks, { sources: text.sources }).length) return false;
    const version = (previous?.version ?? 0) + 1;
    db.articles[slug] = {
      ...(previous ?? { slug, topic: fresh!.topic, kind: 'guide' as const, visibility: fresh!.visibility, related: [], keywords: [], history: [], stamp: null, answer: '' }),
      title: text.title,
      summary: text.summary,
      blocks: text.blocks,
      sources: text.sources.map((s) => ({ ...s, checked: today() })),
      writtenBy: by.writtenBy,
      publishedBy: by.publishedBy,
      version,
      updatedAt: today(),
      check: { at: today(), result: 'match' },
      watch: null,
      stamp: previous?.stamp ?? null,
      history: [...(previous?.history ?? []), { version, at: today(), by: by.publishedBy, action: by.action, note: by.note }],
    } as Article;
    return true;
  }

  // ----- Turns -----

  function conversationOf(p: Person, id: string) {
    return db.conversations.find((c) => c.id === id && c.owner === p.id) ?? null;
  }

  /** A saved answer is shown again only with sources the asker may still read. */
  function projectConversation(p: Person, c: Conversation): Conversation {
    const fresh = (slugs?: string[]) => slugs?.filter((s) => readable(p, s));
    return {
      ...c,
      busy: false,
      messages: c.messages.map((m) => ({
        ...m,
        ...(m.sources ? { sources: fresh(m.sources) } : {}),
        ...(m.help ? { help: fresh(m.help) } : {}),
        attachments: m.attachments?.map((a) => {
          const f = db.files[a.id];
          const keptUntil = f?.keptUntil ?? a.keptUntil;
          return { ...a, ...(keptUntil ? { keptUntil } : {}), status: a.status === 'ready' && keptUntil && keptUntil < today() ? ('expired' as const) : a.status, preview: undefined };
        }),
      })),
      artifact: c.artifact ? withFingerprint(c.artifact) : null,
    };
  }

  function turnStream(p: Person, c: Conversation, text: string, attachmentIds: string[], again: Message | null): Response {
    const encoder = new TextEncoder();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(ctrl) {
        controller = ctrl;
      },
    });
    const send = (event: string, data: unknown) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
    const token = { stopped: false };
    const sent: Attachment[] = attachmentIds
      .map((id) => db.files[id])
      .filter((f): f is StoredFile => Boolean(f) && f!.owner === p.id && f!.status === 'ready' && !(f!.keptUntil && f!.keptUntil < today()))
      .map(({ owner: _o, conversationId: _c, uploaded: _u, ...a }) => a);
    const replyId = again?.id ?? uid('m');
    const youId = uid('m');
    if (!again) c.messages.push({ id: youId, from: 'you', text, ...(sent.length ? { attachments: sent } : {}) });
    const reply: Message = { id: replyId, from: 'idk', text: '', steps: [], streaming: true, ...(again?.opened ? { opened: again.opened } : {}) };
    if (again) c.messages = c.messages.map((m) => (m.id === replyId ? reply : m));
    else c.messages.push(reply);
    c.updatedAt = new Date().toISOString();
    turns.set(replyId, token);

    const patchReply = (fn: (m: Message) => Message) => {
      c.messages = c.messages.map((m) => (m.id === replyId ? fn(m) : m));
    };
    const pause = async (ms: number) => {
      await wait(ms);
      if (token.stopped) throw new Stopped();
    };
    const step = async (label: string, kind: ActivityKind, ms: number) => {
      const s: Step = { id: uid('step'), label, status: 'running' };
      patchReply((m) => ({ ...m, steps: [...(m.steps ?? []), s] }));
      void kind;
      send('step', { replyId, ...s });
      await pause(ms);
      const done = { ...s, status: 'done' as const };
      patchReply((m) => ({ ...m, steps: m.steps?.map((x) => (x.id === s.id ? done : x)) }));
      send('step', { replyId, ...done });
    };
    const say = async (words: string, extra: Partial<Message> = {}) => {
      const parts = words.split(/(\s+)/);
      let had = '';
      for (let i = 0; i < parts.length; i += 4) {
        const chunk = parts.slice(i, i + 4).join('');
        had += chunk;
        patchReply((m) => ({ ...m, text: had }));
        send('delta', { replyId, text: chunk });
        await pause(34);
      }
      patchReply((m) => ({ ...m, ...extra, text: words, streaming: false }));
    };
    const setArtifact = (a: Artifact) => {
      c.artifact = a;
      send('artifact', { replyId, artifact: withFingerprint(a) });
    };

    void (async () => {
      send('message', { messageId: again ? (c.messages.findLast((m) => m.from === 'you')?.id ?? youId) : youId, replyId });
      const added = sent.length ? ` I added ${names(sent)} to the request, so Tech sees what you saw.` : '';
      try {
        const artifact = c.artifact;
        const reopen = again?.opened && (again.failed || again.stopped) && artifact && !locked(artifact) ? again.opened : null;
        const opening = async (t: Template) => {
          await say(t.ask + (added ? `\n\n${added.trim()}` : ''), { suggestedReply: t.sample, card: true, opened: t.id, help: t.help.filter((s) => readable(p, s)) });
        };
        if (reopen && artifact) {
          const t = Object.values(templates(p, text)).find((x) => x.id === reopen)!;
          await step(`Reading the ${t.label} template`, 'reading', 900);
          await opening(t);
        } else if (artifact && artifact.state === 'needs_information') {
          await step('Reading your answer', 'reading', 700);
          await step('Checking the draft against the template', 'verifying', 900);
          const t = Object.values(templates(p, text)).find((x) => x.id === artifact.template.id)!;
          if (sent.length && c.artifact && !locked(c.artifact)) {
            const add = sent.filter((a) => !c.artifact!.attachments.some((x) => x.id === a.id)).map(({ id, name, size, kind }) => ({ id, name, size, kind }));
            if (add.length) setArtifact(settle({ ...c.artifact, attachments: [...c.artifact.attachments, ...add] }));
          }
          if (c.artifact && locked(c.artifact)) {
            await say('You filed that request while I was still reading, so I left it exactly as you confirmed it. It lives in Basecamp now.');
          } else if (text.trim() === t.sample && c.artifact) {
            setArtifact(
              settle({
                ...c.artifact,
                fields: c.artifact.fields.map((f) => (!f.value && t.completion[f.key] ? { ...f, value: t.completion[f.key]!, provenance: 'model-suggested' as const } : f)),
              }),
            );
            await say(t.done + (added ? `\n\n${added.trim()}` : ''), { card: true });
          } else if (sent.length && !text.trim()) {
            await say(`${added.trim()} It goes to Basecamp with the request, and only when you confirm it.`, { card: true });
          } else {
            await say(
              `This is the development stand-in, so I can't read a free answer, and I won't guess. Use the sample answer, or fill the missing details in the request yourself.${added}`,
              { suggestedReply: t.sample, card: Boolean(sent.length) },
            );
          }
        } else if (artifact) {
          await step('Looking at the request', 'reading', 600);
          await say(
            locked(artifact)
              ? 'That request is already filed, so it lives in Basecamp now. Add to it there, or start a new conversation for something new.'
              : `The request is beside this conversation. Edit any field there, and submit it when it reads right.${added}`,
            { card: !locked(artifact) },
          );
        } else if (UNRELATED.test(text)) {
          await step('Checking what this is about', 'reasoning', 800);
          await say("That one is outside what I can help with here. I answer from Favor's knowledge and help you file requests to Tech.", { scope: 'unrelated' });
        } else if (OTHER_TEAM.test(text)) {
          await step('Checking what this is about', 'reasoning', 800);
          await say('That sounds like one for Creatives, not Tech. They take requests in Basecamp too.', { scope: 'other_team' });
        } else if (text.trim() && QUESTION.test(text.trim())) {
          await step('Looking through the articles you can read', 'researching', 1100);
          const [hit] = searchFor(p, text);
          if (hit) {
            await step('Reading the article', 'reading', 800);
            send('sources', { replyId, sources: [hit.slug] });
            await say(hit.answer, { sources: [hit.slug], ...(p.idkRock && hit.startsRequest ? { offerRequest: hit.startsRequest } : {}) });
          } else {
            await say("idk. I couldn't find an article that answers that, and I'd rather say so than guess.", { uncertain: true });
          }
        } else if (!text.trim()) {
          await step('Looking at what you attached', 'reading', 700);
          await say(`Thanks. What would you like to do with ${names(sent)}? Tell me what you need, or ask a question about it.`);
        } else if (!p.idkRock) {
          await step('Checking what you can do here', 'reasoning', 700);
          await say("Filing requests to Tech isn't switched on for your account. That access comes from Rock Security. I can still answer questions from the articles you can read.");
        } else {
          await step('Checking this is something Tech handles', 'reasoning', 800);
          const all = templates(p, text);
          const t = WANTS_APP.test(text) ? all.app : WANTS_EMAIL.test(text) ? all.email : WANTS_FORM.test(text) ? all.form : WANTS_FEATURE.test(text) ? all.feature : all.issue;
          await step(`Reading the ${t.label} template`, 'reading', 900);
          await step('Filling in what you told me', 'drafting', 900);
          setArtifact(
            settle({
              draftId: uid('draft'),
              revision: 0,
              state: 'drafting',
              template: { id: t.id, label: t.label },
              title: t.fields[0]!.value,
              destination: { provider: 'basecamp', project: 'SYNTHETIC REQUEST PIPELINE', list: '[FOR TRIAGE]', verified: true },
              actingAs: { displayName: p.name },
              fields: t.fields,
              attachments: sent.map(({ id, name, size, kind }) => ({ id, name, size, kind })),
              problem: null,
              receipt: null,
            }),
          );
          patchReply((m) => ({ ...m, opened: t.id }));
          await opening(t);
        }
        const final = c.messages.find((m) => m.id === replyId)!;
        send('done', { replyId, status: 'complete', ...(final.uncertain ? { uncertain: true } : {}) });
      } catch (error) {
        const stopped = error instanceof Stopped;
        patchReply((m) => ({ ...m, streaming: false, stopped, failed: !stopped, steps: m.steps?.filter((s) => s.status !== 'running') }));
        if (stopped) send('done', { replyId, status: 'stopped' });
        else send('error', { replyId, code: 'failed', message: 'The reply stopped before it finished.', retryable: true });
      } finally {
        turns.delete(replyId);
        c.updatedAt = new Date().toISOString();
        controller.close();
      }
    })();
    return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  }

  function searchFor(p: Person, query: string): Article[] {
    const terms = query.toLowerCase().split(/\W+/).filter((w) => w.length > 1);
    if (!terms.length) return [];
    return visible(p)
      .map((a) => {
        const hay = `${a.title} ${a.summary} ${a.keywords.join(' ')} ${a.topic}`.toLowerCase();
        const score = terms.reduce((n, w) => n + (hay.includes(w) ? (a.title.toLowerCase().includes(w) ? 3 : 1) : 0), 0);
        return { a, score };
      })
      .filter((r) => r.score > 0)
      .sort((x, y) => y.score - x.score)
      .map((r) => r.a);
  }

  // ----- Questions sent to B3 -----

  function gapPayload(p: Person, c: Conversation, body: { shared?: unknown; summary?: unknown; attachmentIds?: unknown }): GapPreview | null {
    const shared = body.shared === 'conversation' ? 'conversation' : body.shared === 'summary' ? 'summary' : null;
    if (!shared) return null;
    const ids = Array.isArray(body.attachmentIds) ? body.attachmentIds.filter((x): x is string => typeof x === 'string') : [];
    const files = c.messages
      .flatMap((m) => m.attachments ?? [])
      .filter((a) => ids.includes(a.id) && a.status === 'ready' && !(a.keptUntil && a.keptUntil < today()))
      .map(({ id, name, size }) => ({ id, name, size }));
    const payload: Omit<GapPreview, 'digest'> = {
      from: p.name,
      shared,
      ...(shared === 'summary' ? { summary: typeof body.summary === 'string' ? body.summary.trim().slice(0, 2000) : '' } : {}),
      ...(shared === 'conversation' ? { messages: c.messages.filter((m) => m.text && !m.gap && !m.followUp).map(({ from, text }) => ({ from, text })) } : {}),
      files,
    };
    return { ...payload, digest: digestOf(payload) };
  }

  /** The service's preview: the payload as it would go, with its digest. */
  const wirePreview = (g: GapPreview): WireGapPreview => ({
    digest: g.digest,
    payload: {
      version: 1, from: g.from, shared: g.shared, summary: g.summary ?? '', messages: g.messages ?? [],
      files: g.files.map((f) => ({ ...f, kind: 'file' as const })),
    },
    sharedDescription: g.shared === 'summary' ? 'A summary you approved.' : `The conversation as it stood, ${g.messages?.length ?? 0} messages.`,
    expiredFiles: [],
  });

  async function workOnGap(id: string) {
    const open = () => {
      const g = db.gaps.find((x) => x.id === id);
      return g && g.status !== 'withdrawn' ? g : null;
    };
    const first = open();
    if (!first) return;
    const asker = byId(first.owner);
    if (!asker) return;
    const next = nextGap;
    const triage: GapTriage = next === 'founder' ? 'knowledge' : next;
    const patch = (p: Partial<Gap>) => {
      db.gaps = db.gaps.map((g) => (g.id === id ? { ...g, ...p, updatedAt: new Date().toISOString() } : g));
    };
    const conv = db.conversations.find((c) => c.id === first.conversationId);
    const say = (text: string, extra: Partial<Message> = {}) => {
      if (!conv) return;
      conv.messages.push({ id: uid('m'), from: 'idk', text, followUp: id, ...extra });
      conv.updatedAt = new Date().toISOString();
    };
    await wait(2200);
    if (!open()) return;
    patch({ status: 'researching', triage, outcome: TRIAGE_WORDS[triage] });
    await wait(3200);
    const gap = open();
    if (!gap) return;
    if (next === 'founder') {
      patch({ toldFounder: true, outcome: 'No source B3 can read answers this, so B3 asked Marco in Google Chat. B3 put the question in its own words. It did not pass on your conversation.' });
      return;
    }
    const home = ['who-to-ask', 'where-things-live'].map((s) => readable(asker, s)).find((a) => a !== null) ?? null;
    const item = { reference: `SYNTHETIC-B3-${String(8 + db.gaps.length).padStart(4, '0')}`, title: shorten(gap.question, 60), openedAt: new Date().toISOString() };
    let article: string | undefined;
    if ((triage === 'knowledge' || triage === 'both') && home) {
      emit(home.slug, 'drafting', 6000);
      await wait(1600);
      if (!open()) return;
      const ok = publishVersion(
        home.slug,
        { title: home.title, summary: home.summary, sources: home.sources, blocks: [...home.blocks, { t: 'h2', text: 'added after a reader asked' }, { t: 'p', text: 'This section was added by the development stand-in in answer to a question a reader sent to B3.' }] },
        { writtenBy: 'b3', publishedBy: 'b3', action: 'updated', note: 'A reader’s question showed something was missing. Added a section that answers it.' },
      );
      if (ok) {
        article = home.slug;
        emit(home.slug, 'published', 4500);
      }
    }
    if (triage === 'knowledge') {
      patch({ status: 'answered', article, outcome: 'B3 found the answer and wrote it into an article, so the next person finds it.' });
      say('B3 found the answer, and wrote it down so the next person who asks gets it straight away.\n\nIt is in the article below. B3 checked it against its sources and published it. No person has stamped it.', article ? { sources: [article] } : {});
    } else if (triage === 'operational') {
      patch({ status: 'working', workItem: item, outcome: 'This needed a person, so B3 opened a work item for Tech under its own name.' });
      say('B3 looked into this. It is not a missing article: it is work for a person.\n\nSo B3 opened a work item for Tech, **under its own name**. That is B3’s to-do, not a request from you, and nothing was filed as you.', asker.idkRock ? { offerRequest: 'issue' } : {});
    } else if (triage === 'both') {
      patch({ status: 'answered', article, workItem: item, outcome: 'B3 wrote the answer into an article, and opened a work item for the rest under its own name.' });
      say('B3 looked into this, and it was two things.\n\nThe answer was missing from the knowledge base, so B3 wrote it into the article below.\n\nPart of it needs a person, so B3 also opened a work item for Tech **under its own name**.', article ? { sources: [article] } : {});
    } else {
      patch({ status: 'closed', question: '', summary: '', files: [], messages: 0, outcome: 'B3 looked, and this is not something Favor’s knowledge base or Tech covers. Nothing was written or opened.' });
      say('B3 looked into this, and it is not something Favor’s knowledge base or Tech covers. B3 did not write anything or open anything.\n\nWhat you shared has been deleted from B3’s side. Your conversation is still here.');
    }
  }

  // ----- The router -----

  async function handle(method: string, url: URL, body: unknown, raw: Blob | null): Promise<Response> {
    const path = url.pathname;
    const parts = path.split('/').filter(Boolean).map(decodeURIComponent);

    if (method === 'POST' && path === '/auth/sign-out') {
      db.viewer = null;
      return json(undefined);
    }
    if (!path.startsWith('/v1/')) return NOT_FOUND();
    const p = viewer();
    if (!p) return err(401, 'signed_out');
    const b = (body ?? {}) as Record<string, unknown>;
    const [, area, x, y, z, w] = parts;

    // /v1/me
    if (area === 'me' && !x && method === 'GET') {
      const caps: MeResponse['capabilities'] = gated && !db.basecamp && !opts.askWithoutBasecamp ? [] : ['ask'];
      if (canSee(p, 'signed-in')) caps.push('read-signed-in');
      if (canSee(p, 'leaders')) caps.push('read-leaders');
      if (canSee(p, 'staff')) caps.push('read-staff');
      if (p.idkRock && (!gated || db.basecamp)) caps.push('request');
      if (p.canWrite) caps.push('contribute');
      if (p.owns.length) caps.push('endorse', 'decide-escalation');
      const audiences = (['signed-in', 'leaders', 'staff'] as const).filter((v) => canSee(p, v));
      return json({ person: { id: p.id, name: p.name, first: p.first, role: p.role }, capabilities: caps, audiences, connectAi: true,
        ...(gated ? { basecampAvailable: opts.basecamp !== 'unavailable' } : {}) } satisfies MeResponse);
    }

    // ----- Knowledge -----
    if (area === 'knowledge') {
      if (x === 'tree' && method === 'GET') {
        const list = visible(p);
        void CAMPUSES;
        const node = (id: string, kind: WireTreeNode['kind'], name: string, summary: string, count: number, children: WireTreeNode[], owned = false): WireTreeNode =>
          ({ id, kind, name, summary, count, ...(owned ? { owned: true as const } : {}), children });
        const categories = CATEGORIES.map((c) => {
          const sections = c.sections
            .map((x) => {
              const count = list.filter((a) => a.topic === x.name).length;
              const subs = x.subs
                .map((sub) => node(sub.id, 'subtopic', sub.name, '', list.filter((a) => a.topic === x.name && a.sub === sub.id).length, []))
                .filter((sub) => sub.count > 0);
              return node(x.slug, 'section', x.name, x.blurb, count, subs, p.owns.includes(x.name));
            })
            .filter((x) => x.count > 0);
          return node(c.id, 'category', c.name, c.blurb, sections.reduce((n, x) => n + x.count, 0), sections);
        }).filter((c) => c.children.length > 0);
        return json({ categories, total: list.length } satisfies WireTree);
      }
      if (x === 'index' && method === 'GET') {
        return json({ articles: visible(p).map(wireSummary) });
      }
      if (x === 'search' && method === 'GET') {
        const limit = Math.min(Number(url.searchParams.get('limit') ?? 10) || 10, 25);
        return json({ hits: searchFor(p, url.searchParams.get('q') ?? '').slice(0, limit).map((a) => ({ article: wireSummary(a), snippet: a.summary })) });
      }
      if (x === 'paths' && method === 'GET' && !y) {
        const paths: WirePaths['paths'] = COLLECTIONS.map((c) => ({
          id: c.id, title: c.name, summary: c.blurb, articles: c.slugs.flatMap((x) => { const a = readable(p, x); return a ? [wireSummary(a)] : []; }),
        })).filter((c) => c.articles.length > 1);
        return json({ paths });
      }
      if (x === 'changes' && method === 'GET') {
        const entries: WireChanges['entries'] = visible(p).flatMap((a) =>
          historyFor(a, p)
            .filter((h) => MAINTAINED.includes(h.action))
            .map((h) => ({ article: { id: articleId(a.slug), slug: a.slug, title: a.title }, version: h.version, at: h.at, by: h.by, action: h.action, note: h.note })),
        );
        // Names, as the service sends them (migration 0017's directory); "Someone" without one.
        return json({ entries, next: null, people: refs(entries.map((e) => e.by)) } satisfies WireChanges);
      }
      if (x === 'assets' && y && method === 'GET') {
        const svg = opts.drawAsset?.(y);
        if (svg) return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml' } });
        if (/^tpl-/.test(y)) return new Response('A synthetic template file from the development stand-in.\n', { headers: { 'Content-Type': 'text/plain' } });
        return NOT_FOUND();
      }
      if (x === 'articles' && y && !z && method === 'GET') {
        const a = readable(p, y);
        if (!a) return NOT_FOUND();
        const me = mine(p);
        const out: WireArticle & { people: PersonRef[] } = {
          ...structuredClone(a),
          topic: sectionId(a.topic),
          history: historyFor(a, p),
          related: a.related.filter((s) => readable(p, s)),
          id: articleId(a.slug),
          revisionId: revisionOf(a),
          canonicalSlug: a.slug,
          anchors: [],
          state: 'active',
          unshown: 0,
          mine: { starred: me.stars.includes(a.slug), useful: me.useful[a.slug]?.value ?? null, ticks: me.ticks[a.slug] ?? {} },
          // Names, as the service sends them (migration 0017's directory); "Someone" without one.
          people: refs([a.writtenBy, a.publishedBy, a.stamp?.by, ...a.history.map((h) => h.by)]),
        };
        return json(out);
      }
      if (x === 'articles' && y && z === 'sections' && w && method === 'GET') {
        return readable(p, y) ? json({ canonicalSlug: y, anchor: w }) : NOT_FOUND();
      }
      if (x === 'articles' && y && z === 'endorse') {
        const a = readable(p, slugFromId(y));
        if (!a || !owns(p, a)) return NOT_FOUND();
        if (method === 'POST') {
          a.stamp = { by: p.id, at: today(), version: a.version };
          a.history.push({ version: a.version, at: today(), by: p.id, action: 'stamped', note: 'Read against its sources.' });
        } else if (method === 'DELETE' && a.stamp?.by === p.id) {
          a.stamp = null;
          a.history.push({ version: a.version, at: today(), by: p.id, action: 'stamp-withdrawn', note: 'Stamp withdrawn.' });
          return json(undefined);
        }
        return method === 'POST' ? json({ version: a.version }) : json(undefined);
      }
      if (x === 'contributions' && method === 'POST') {
        if (!p.canWrite) return NOT_FOUND();
        // The service's body: a correction to an article that exists, against the revision the writer had open.
        const body = b as { articleId?: string; baseRevisionId?: string; title?: string; summary?: string; blocks?: Article['blocks']; note?: string };
        const current = db.articles[slugFromId(body.articleId ?? '')];
        if (!current || !canSee(p, current.visibility)) return NOT_FOUND();
        const c: Contribution = {
          id: uid('contrib'), slug: current.slug, by: p.id, at: today(), note: body.note ?? '', title: body.title ?? current.title,
          summary: body.summary ?? '', blocks: body.blocks ?? [], sources: current.sources, visibility: current.visibility, topic: current.topic,
          from: current.version, status: 'published',
        };
        const out: Contribution = c;
        if (body.baseRevisionId !== revisionOf(current)) {
          out.status = 'returned';
          out.outcome = `Not published. The article moved on to version ${current.version} while this was being written, and publishing this would undo that change. Read the new version, bring your correction across, and send it again.`;
        } else {
          const issues = validateArticle(c.blocks, { sources: c.sources });
          if (issues.length) {
            out.status = 'returned';
            out.outcome = `Not published. ${issues[0]!.index < 0 ? 'The article' : `Block ${issues[0]!.index + 1}`} ${issues[0]!.problem}.`;
          } else {
            publishVersion(c.slug, c, { writtenBy: p.id, publishedBy: 'b3', action: 'corrected', note: c.note || 'A correction, checked against its sources.' }, { topic: c.topic, visibility: c.visibility });
            emit(c.slug, 'published', 4500);
            out.outcome = `B3 checked it against ${c.sources.length} ${c.sources.length === 1 ? 'source' : 'sources'} and published it. No person has stamped it.`;
          }
        }
        db.contributions = [out, ...db.contributions];
        return json(wireContribution(out), 201);
      }
      if (x === 'escalations' && !y && method === 'GET') {
        const open = db.escalations.filter((e) => owns(p, e) && e.status === 'open').map(wireEscalation);
        return json({ escalations: open, people: refs(open.map((e) => e.proposal?.writtenBy)) });
      }
      if (x === 'escalations' && y && z === 'decide' && method === 'POST') {
        const e = db.escalations.find((v) => v.id === y);
        if (!e || !owns(p, e) || e.status !== 'open') return NOT_FOUND();
        const choice = b.choice === 'keep' ? 'keep' : 'publish';
        const note = typeof b.note === 'string' ? b.note : '';
        const current = db.articles[e.slug];
        if (choice === 'publish' && e.proposal) {
          if (current && b.sawRevisionId !== revisionOf(current)) return err(409, 'stale', ['The article has moved on since you looked. Look again before you decide.']);
          if (!publishVersion(e.slug, e.proposal, { writtenBy: e.proposal.writtenBy, publishedBy: p.id, action: 'decided', note: note || 'Decided by the section owner.' }, { topic: e.topic, visibility: e.visibility })) {
            return err(422, 'invalid', ['The proposal does not pass the article check.']);
          }
        } else if (current) {
          current.watch = null;
          current.history.push({ version: current.version, at: today(), by: p.id, action: 'decided', note: note || 'Kept this version.' });
        }
        Object.assign(e, { status: 'decided', decision: { by: p.id, at: today(), choice, note } });
        return json({ decision: choice, version: db.articles[e.slug]?.version ?? 0 });
      }
      return NOT_FOUND();
    }

    // ----- The person's own corner -----
    if (area === 'me') {
      const me = mine(p);
      const bySlug = (id: string) => readable(p, slugFromId(id));
      if (x === 'stars' && y) {
        const a = bySlug(y);
        if (!a) return NOT_FOUND();
        me.stars = method === 'PUT' ? [a.slug, ...me.stars.filter((s) => s !== a.slug)] : me.stars.filter((s) => s !== a.slug);
        return json(undefined);
      }
      if (x === 'helpfulness' && y && method === 'PUT') {
        const a = bySlug(y);
        if (!a) return NOT_FOUND();
        const { [a.slug]: _old, ...rest } = me.useful;
        me.useful = b.value === 'useful' || b.value === 'not' ? { ...rest, [a.slug]: { value: b.value, version: Number(b.version), at: today() } } : rest;
        return json(undefined);
      }
      if (x === 'ticks' && y && z && method === 'PUT') {
        const a = bySlug(y);
        if (!a) return NOT_FOUND();
        const items = Array.isArray(b.items) ? b.items.filter((n): n is number => Number.isInteger(n)) : [];
        me.ticks = { ...me.ticks, [a.slug]: { ...me.ticks[a.slug], [z]: items } };
        return json({ items });
      }
      if (x === 'reading' && method === 'POST') {
        const a = typeof b.articleId === 'string' ? bySlug(b.articleId) : null;
        if (!a) return NOT_FOUND();
        if (!me.historyPaused) me.reading = { ...me.reading, [a.slug]: { at: today(), progress: Number(b.progress) || 0, section: typeof b.section === 'string' ? b.section : null, version: Number(b.version) } };
        return json(undefined);
      }
      if (x === 'reading' && method === 'DELETE') {
        me.reading = {};
        return json(undefined);
      }
      if (x === 'knowledge' && method === 'GET') {
        // The service keys the corner by canonical slug, and leaves out what the person can no longer read.
        const keep = (slug: string) => Boolean(readable(p, slug));
        const kept = <T,>(r: Record<string, T>) => Object.fromEntries(Object.entries(r).filter(([x]) => keep(x)));
        const out: WireMyKnowledge = {
          personal: { ...me, stars: me.stars.filter(keep), reading: kept(me.reading), useful: kept(me.useful), ticks: kept(me.ticks) },
          articles: {},
          contributions: p.canWrite ? db.contributions.filter((c) => c.by === p.id).map(wireContribution) : [],
          // The design's proposed signals. The service sends none; the client shows none then.
          signals: SIGNALS[p.id] ?? [],
        };
        return json(out);
      }
      if (x === 'preferences') {
        if (method === 'PATCH') {
          const allowed: (keyof Preferences)[] = ['campus', 'historyPaused', 'suggestions', 'rockUsage', 'quickLinks', 'dismissed', 'signalsOff'];
          for (const k of allowed) if (k in b) (me as unknown as Record<string, unknown>)[k] = b[k];
          if (b.rockUsage === false) me.rockUsage = false;
          if (typeof b.dismiss === 'string') me.dismissed = [...(me.dismissed ?? []).filter((d) => d !== b.dismiss), b.dismiss].slice(-500);
        }
        const prefs: Preferences = { campus: me.campus, historyPaused: me.historyPaused, suggestions: me.suggestions, rockUsage: me.rockUsage, quickLinks: me.quickLinks, dismissed: me.dismissed, signalsOff: me.signalsOff };
        return json(prefs);
      }
      if (x === 'gaps' && !y && method === 'GET') return json({ gaps: db.gaps.filter((g) => g.owner === p.id) });
      if (x === 'gaps' && y && z === 'withdraw' && method === 'POST') {
        const g = db.gaps.find((v) => v.id === y && v.owner === p.id);
        if (!g) return NOT_FOUND();
        if (g.status === 'withdrawn' || g.status === 'closed') return err(409, 'not_open');
        Object.assign(g, {
          status: 'withdrawn', updatedAt: new Date().toISOString(),
          retention: { kept: false, note: 'You took this back. What you shared has been deleted from B3’s side.' },
        });
        return json({ receipt: g });
      }
      return NOT_FOUND();
    }

    // ----- Conversations -----
    if (area === 'conversations') {
      if (!x && method === 'GET') {
        const q = (url.searchParams.get('q') ?? '').toLowerCase().split(/\W+/).filter((t) => t.length > 1);
        const list = db.conversations
          .filter((c) => c.owner === p.id && (c.messages.length > 0 || c.artifact))
          .filter((c) => !q.length || q.some((t) => c.title.toLowerCase().includes(t)))
          .sort((a, b2) => b2.updatedAt.localeCompare(a.updatedAt))
          .map((c): WireConversationItem => ({ id: c.id, title: c.title, startedAt: c.startedAt, updatedAt: c.updatedAt, ...(c.artifact ? { requestState: c.artifact.state } : {}) }));
        return json({ conversations: list });
      }
      if (!x && method === 'POST') {
        const now = new Date().toISOString();
        const c: Conversation = { id: uid('c'), owner: p.id, startedAt: now, updatedAt: now, title: typeof b.title === 'string' && b.title.trim() ? b.title.trim().slice(0, 64) : 'A new conversation', messages: [], artifact: null, busy: false };
        db.conversations.unshift(c);
        return json({ conversation: c }, 201);
      }
      const c = x ? conversationOf(p, x) : null;
      if (!c) return NOT_FOUND();
      if (!y && method === 'GET') return json({ conversation: projectConversation(p, c) });
      if (!y && method === 'PATCH') {
        if (typeof b.title !== 'string' || !b.title.trim()) return err(400, 'invalid_request');
        c.title = b.title.trim().slice(0, 120);
        c.updatedAt = new Date().toISOString();
        return json({ id: c.id, title: c.title, updatedAt: c.updatedAt });
      }
      if (!y && method === 'DELETE') {
        db.conversations = db.conversations.filter((v) => v !== c);
        for (const f of Object.values(db.files)) if (f.conversationId === c.id) delete db.files[f.id];
        return json({
          deleted: true,
          sentQuestions: db.gaps.filter((g) => g.conversationId === c.id).length,
          note: 'Questions you already sent to B3 are not taken back by deleting this conversation. You can withdraw them from your list of sent questions.',
        });
      }
      if (y === 'turns' && !z && method === 'POST') {
        if (turns.size && c.messages.some((m) => turns.has(m.id))) return err(409, 'busy');
        const text = typeof b.text === 'string' ? b.text.slice(0, 8000) : '';
        const ids = Array.isArray(b.attachmentIds) ? b.attachmentIds.filter((v): v is string => typeof v === 'string') : [];
        return turnStream(p, c, text, ids, null);
      }
      if (y === 'turns' && z && w === 'stop' && method === 'POST') {
        const t = turns.get(z);
        if (!t) return err(409, 'not_streaming');
        t.stopped = true;
        return json({ replyId: z, status: 'stopped' });
      }
      if (y === 'turns' && z && w === 'retry' && method === 'POST') {
        const reply = c.messages.find((m) => m.id === z && m.from === 'idk');
        if (!reply) return NOT_FOUND();
        // As the service: only a reply that stopped or failed is tried again.
        if (!reply.stopped && !reply.failed) return err(409, 'not_interrupted');
        const said = c.messages.findLast((m) => m.from === 'you');
        return turnStream(p, c, said?.text ?? '', (said?.attachments ?? []).map((a) => a.id), reply);
      }
      if (y === 'request') {
        const a = c.artifact;
        if (!a) return NOT_FOUND();
        if (!z && method === 'PATCH') {
          if (locked(a)) return err(409, 'locked', ['This request is filed, so it cannot be changed here.']);
          if (b.revision !== a.revision) return err(409, 'stale', ['The request changed. Read it again.']);
          const fields = (b.fields ?? {}) as Record<string, string>;
          c.artifact = settle({
            ...a,
            fields: a.fields.map((f) => (f.key in fields && f.editable ? { ...f, value: String(fields[f.key]).slice(0, 4000), provenance: fields[f.key] ? 'requester-stated' : null } : f)),
          });
          return json({ artifact: wireArtifact(c.artifact) });
        }
        const fp = (withFingerprint(a) as Artifact & { fingerprint: string }).fingerprint;
        if (z === 'confirm' && method === 'POST') {
          if (a.state !== 'ready_for_review' || b.revision !== a.revision || b.fingerprint !== fp) return err(409, 'stale', ['The request changed. Read it again before you file it.']);
          if (!db.basecamp) return err(409, 'not_connected', ['Connect your Basecamp account so the request is filed as you.']);
          const { provider, project, list } = a.destination;
          const out: WireConfirmation = { destination: { provider, project, list }, actingAs: a.actingAs, files: a.attachments.map(({ id, name, size, kind }) => ({ id, name, size, kind })), artifact: wireArtifact(a) };
          return json(out);
        }
        if (z === 'submit' && method === 'POST') {
          const key = typeof b.idempotencyKey === 'string' ? b.idempotencyKey : '';
          if (db.filings[key]) return json({ filing: 'filed', artifact: wireArtifact(db.filings[key]) } satisfies WireFiling);
          if (a.state !== 'ready_for_review' || b.revision !== a.revision || b.fingerprint !== fp) return err(409, 'stale', ['The request changed. Read it again before you file it.']);
          // Files are checked at the moment of filing, whatever the browser believes.
          if (a.attachments.some((f) => (db.files[f.id]?.keptUntil ?? '9999') < today())) {
            c.artifact = settle({ ...a, attachments: a.attachments.filter((f) => !((db.files[f.id]?.keptUntil ?? '9999') < today())), problem: { message: 'A file on this request passed its 30 days, so idk deleted it and took it off. Read the request again before you file it.', action: 'none' } });
            return err(409, 'stale', ['A file on this request expired.']);
          }
          if (!db.basecamp) {
            c.artifact = { ...a, state: 'action_required', problem: { message: 'Basecamp is not connected, so this was not filed.', action: 'reconnect' } };
            return err(409, 'not_connected', ['Connect your Basecamp account so the request is filed as you.']);
          }
          c.artifact = { ...a, state: 'submitting' };
          await wait(1500);
          c.artifact = { ...a, state: 'submitted', problem: null, receipt: { reference: 'SYNTHETIC-0042', filedAt: new Date().toISOString() } };
          db.filings[key] = c.artifact;
          return json({ filing: 'filed', artifact: wireArtifact(c.artifact) } satisfies WireFiling);
        }
        if (z === 'status' && method === 'GET') return json({ filing: a.state === 'submitted' ? 'filed' : null, artifact: wireArtifact(a) } satisfies WireFiling);
      }
      if (y === 'gaps' && z === 'preview' && method === 'POST') {
        const out = gapPayload(p, c, b);
        return out ? json(wirePreview(out)) : err(400, 'invalid');
      }
      if (y === 'gaps' && !z && method === 'POST') {
        const out = gapPayload(p, c, b);
        if (!out) return err(400, 'invalid');
        if (out.digest !== b.digest) return err(409, 'changed', ['What would be sent changed. Read it again.']);
        const asked = c.messages.findLast((m) => m.from === 'you')?.text || c.title;
        const gap: Gap = {
          id: uid('gap'),
          owner: p.id,
          conversationId: c.id,
          sentAt: new Date().toISOString(),
          question: out.shared === 'summary' ? shorten(out.summary ?? '', 140) : asked,
          shared: out.shared,
          summary: out.summary ?? '',
          messages: out.messages?.length ?? 0,
          files: out.files.map((f) => f.name),
          status: 'received',
          triage: null,
          retention: { kept: true, note: 'B3 keeps what you shared until you take it back. Deleting the conversation does not take it back; only taking it back here does. Files you shared are kept only as long as the file itself.' },
          updatedAt: new Date().toISOString(),
        };
        db.gaps.unshift(gap);
        c.messages.push({ id: uid('m'), from: 'idk', text: 'Sent to B3.', gap: gap.id });
        void workOnGap(gap.id);
        return json({ receipt: gap }, 201);
      }
      return NOT_FOUND();
    }

    // ----- Basecamp -----
    if (area === 'connections' && x === 'basecamp') {
      if (!p.idkRock && !gated) return NOT_FOUND();
      if (!y && method === 'GET') return json(db.basecamp
        ? { status: 'connected', account: `${p.name} (synthetic Basecamp)` }
        : { status: opts.basecamp === 'reconnect' ? 'reconnect_required' : 'not_connected' });
      if (y === 'start' && method === 'POST') {
        db.basecamp = true;
        // Basecamp's consent is a round trip; here it is already given, so it goes straight back.
        return json({ authorizeUrl: gated && typeof b['return'] === 'string' ? b['return'] : '/you#basecamp' });
      }
      if (!y && method === 'DELETE') {
        db.basecamp = false;
        return json({ status: 'not_connected' });
      }
      return NOT_FOUND();
    }

    // ----- Attachments -----
    if (area === 'attachments') {
      if (!x && method === 'POST') {
        const c = typeof b.conversationId === 'string' ? conversationOf(p, b.conversationId) : null;
        if (!c) return NOT_FOUND();
        const name = typeof b.name === 'string' ? b.name.slice(0, 200) : 'file';
        const type = typeof b.type === 'string' ? b.type : '';
        const size = Number(b.size) || 0;
        const id = uid('att');
        db.files[id] = { id, owner: p.id, conversationId: c.id, name, type, size, kind: type.startsWith('image/') ? 'image' : 'file', status: 'uploading', progress: 0, keptUntil: plusDays(30), uploaded: false };
        return json({ id, uploadUrl: `/v1/attachments/${id}/content`, keptUntil: db.files[id].keptUntil! });
      }
      const f = x ? db.files[x] : undefined;
      if (!f || f.owner !== p.id) return NOT_FOUND();
      if (y === 'content' && method === 'PUT') {
        await wait(400);
        const okType = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/pdf', 'text/plain', 'text/csv'].includes(f.type) || f.type.startsWith('application/vnd.openxmlformats');
        f.uploaded = true;
        f.status = !okType ? 'error' : (raw?.size ?? f.size) > 10 * 1024 * 1024 ? 'error' : 'ready';
        // The service answers a refusal with its reason as the error code.
        if (f.status === 'error') return err(422, okType ? 'size_mismatch' : 'rejected');
        return json({ status: 'ready' });
      }
      if (!y && method === 'GET') return f.keptUntil && f.keptUntil < today() ? NOT_FOUND() : new Response(new Blob([new Uint8Array(f.size).fill(32)], { type: f.type }));
      if (!y && method === 'DELETE') {
        delete db.files[f.id];
        return json({ removed: true });
      }
      return NOT_FOUND();
    }

    // ----- B3 -----
    if (area === 'b3' && x === 'activity' && method === 'GET') {
      const after = Number(url.searchParams.get('after') ?? 0) || 0;
      const now = Date.now();
      const latest = new Map<string, FakeDb['activity'][number]>();
      for (const e of db.activity) {
        if (e.sequence <= after || e.expiresAt <= now || !readable(p, e.slug)) continue;
        latest.set(e.articleId, e);
      }
      const items = [...latest.values()].map(({ articleId: id, kind, expiresAt }) => ({ articleId: id, kind, expiresAt }));
      return json({ items, idle: items.length === 0, cursor: db.sequence } satisfies WireActivity);
    }

    // Synthetic usage only: no model or vendor is contacted in development.
    if (area === 'usage' && x === 'availability' && method === 'GET') {
      return json({ reason: null, resetsAt: '2026-12-23T00:00:00.000Z' });
    }
    if (area === 'usage' && !x && method === 'GET') {
      return json({ percent: 35, resetsAt: '2026-12-23T00:00:00.000Z', updatedAt: '2026-12-10T08:00:00.000Z' });
    }

    // ----- Bring your own AI. A synthetic prompt; the real one is the service's (GET /v1/own-agent). -----
    if (area === 'own-agent' && !x && method === 'GET') {
      if (!p.idkRock) return err(403, 'forbidden');
      return json({
        version: '2026-12-10.1',
        prompt: 'Help me file a request to Favor’s Tech team in Basecamp. (A synthetic prompt from the development stand-in.)',
        sha256: '0'.repeat(64),
        instructionsSha256: '0'.repeat(64),
        templates: [],
        notice: 'Your request goes to your own AI provider, under your own account and its terms. Favor does not see that conversation, and idk cannot check what your AI files. Nothing is filed until you say yes.',
      });
    }

    return NOT_FOUND();
  }

  async function fetchFake(input: string, init: RequestInit = {}): Promise<Response> {
    const url = new URL(input, 'http://idk.test');
    const method = (init.method ?? 'GET').toUpperCase();
    let body: unknown;
    let raw: Blob | null = null;
    if (init.body instanceof Blob) raw = init.body;
    else if (typeof init.body === 'string' && init.body) {
      try {
        body = JSON.parse(init.body);
      } catch {
        return err(400, 'invalid');
      }
    }
    if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    await Promise.resolve();
    return handle(method, url, body, raw);
  }

  return {
    fetch: fetchFake,
    db,
    signIn(as: string) {
      db.viewer = as;
    },
    signOut() {
      db.viewer = null;
    },
    setNextGap(next: GapTriage | 'founder') {
      nextGap = next;
    },
    /** B3 at work on an article, as the activity feed would report it. Dev console only. */
    b3(slug: string, kind: ActivityKind, ttl = 15000) {
      emit(slug, kind, ttl);
    },
    /** Appends a follow-up from B3 to a conversation, as a finished question would. Tests only. */
    followUp(conversationId: string, text: string): Message | null {
      const c = db.conversations.find((v) => v.id === conversationId);
      if (!c) return null;
      const m: Message = { id: uid('m'), from: 'idk', text, followUp: 'gap-test' };
      c.messages.push(m);
      return m;
    },
    /** Days pass: every stored file is past its keep date. */
    expireFiles() {
      for (const f of Object.values(db.files)) f.keptUntil = plusDays(-1);
      for (const c of db.conversations) for (const m of c.messages) m.attachments = m.attachments?.map((a) => ({ ...a, keptUntil: plusDays(-1) }));
    },
  };
}

export type FakeApi = ReturnType<typeof createFakeApi>;
