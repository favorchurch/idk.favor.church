import { useEffect } from 'react';
import { Shell } from '../components/Shell';
import { ConversationPage, HomePage } from '../pages/Ask';
import { CategoryPage, CollectionPage, CollectionsPage, ExplorePage, IndexPage, RecordPage, SentPage } from '../pages/Explore';
import { ArticlePage, MyKnowledgePage } from '../pages/Knowledge';
import { NoAccess, SignIn, Unavailable } from '../pages/States';
import { ModelPage } from '../pages/Model';
import { QuestionPage, QuestionsPage } from '../pages/Questions';
import { EditorPage, EscalationPage, EscalationsPage, YoursPage } from '../pages/Stewardship';
import { YouPage } from '../pages/You';
import { releaseAll } from '../services/attachments';
import { startLive } from '../services/live';
import { boot } from '../store/boot';
import { useStore, useViewer } from '../store/store';
import { useRoute, type Route, type RouteName } from './router';

const SITE = 'idk.favor.church';

/** The kind of page, never its content: an article's or a conversation's own title stays out of
 * the tab, the browser's history and anything that syncs them. */
const PLACE: Partial<Record<RouteName, string>> = {
  conversation: 'conversation',
  knowledge: 'knowledge',
  explore: 'knowledge',
  category: 'knowledge',
  section: 'knowledge',
  index: 'knowledge',
  collections: 'knowledge',
  collection: 'knowledge',
  record: 'knowledge',
  sent: 'knowledge',
  yours: 'knowledge',
  article: 'article',
  edit: 'editor',
  new: 'editor',
  escalations: 'needs a person',
  escalation: 'needs a person',
  questions: 'questions sent to B3',
  question: 'questions sent to B3',
  model: 'model',
  you: 'what idk knows about you',
};

export function titleFor(name: RouteName, phase: string): string {
  const place = phase === 'signed-out' ? 'sign in' : phase === 'ready' ? PLACE[name] : undefined;
  return place ? `${place} · ${SITE}` : SITE;
}

function page(route: Route) {
  switch (route.name) {
    case 'home':
      return <HomePage />;
    case 'conversation':
      return <ConversationPage id={route.id!} />;
    case 'knowledge':
      return <MyKnowledgePage />;
    case 'explore':
      return <ExplorePage />;
    case 'category':
      return <CategoryPage id={route.id!} />;
    case 'section':
      return <CategoryPage id={route.id!} section={route.section} />;
    case 'index':
      return <IndexPage />;
    case 'collections':
      return <CollectionsPage />;
    case 'collection':
      return <CollectionPage id={route.id!} />;
    case 'record':
      return <RecordPage />;
    case 'sent':
      return <SentPage />;
    case 'article':
      return <ArticlePage slug={route.slug!} />;
    case 'edit':
      return <EditorPage slug={route.slug!} />;
    case 'new':
      return <EditorPage />;
    case 'yours':
      return <YoursPage />;
    case 'escalations':
      return <EscalationsPage />;
    case 'escalation':
      return <EscalationPage id={route.id!} />;
    case 'questions':
      return <QuestionsPage />;
    case 'question':
      return <QuestionPage id={route.id!} />;
    case 'model':
      return <ModelPage />;
    case 'you':
      return <YouPage />;
  }
}

export function App() {
  const route = useRoute();
  const viewer = useViewer();
  const phase = useStore((s) => s.phase);

  useEffect(() => {
    void boot();
    // Leaving the page lets go of every picture preview this tab made.
    window.addEventListener('pagehide', releaseAll);
    return () => {
      window.removeEventListener('pagehide', releaseAll);
      releaseAll();
    };
  }, []);

  useEffect(() => {
    document.title = titleFor(route.name, phase);
  }, [route.name, phase]);

  // B3's activity, questions with B3, and the 30 days on files, only while someone is signed in.
  useEffect(() => (phase === 'ready' ? startLive() : undefined), [phase]);

  // Until the service says who this is, nothing is drawn: no title, no count, no shell.
  if (phase === 'booting') return <div className="app" aria-busy="true" />;

  // Signed out, every address answers with the same sign-in page.
  return (
    <Shell>
      <div key={`${viewer.id}:${route.path}:${route.query.get('about') ?? ''}:${route.query.get('start') ?? ''}`} className="view" data-route={route.name}>
        {phase === 'signed-out' ? <SignIn /> : phase === 'unavailable' ? <Unavailable /> : phase === 'no-access' ? <NoAccess /> : page(route)}
      </div>
    </Shell>
  );
}
