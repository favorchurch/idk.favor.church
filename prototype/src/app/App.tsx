import { useEffect } from 'react';
import { Shell } from '../components/Shell';
import { ConversationPage, HomePage } from '../pages/Ask';
import { CategoryPage, CollectionPage, CollectionsPage, ExplorePage, IndexPage, RecordPage, SentPage } from '../pages/Explore';
import { ArticlePage, MyKnowledgePage } from '../pages/Knowledge';
import { StagePage } from '../pages/Stage';
import { SignIn } from '../pages/States';
import { EditorPage, EscalationPage, EscalationsPage, YoursPage } from '../pages/Stewardship';
import { YouPage } from '../pages/You';
import { resumeGaps } from '../services/gapService';
import { signedIn } from '../store/access';
import { actions } from '../store/store';
import { useViewer } from '../store/store';
import { useRoute, type Route } from './router';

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
    case 'you':
      return <YouPage />;
    case 'stage':
      return <StagePage />;
  }
}

export function App() {
  const route = useRoute();
  const viewer = useViewer();

  useEffect(() => {
    document.title = 'idk.favor.church · design prototype';
  }, [route.path]);

  // Questions that were with B3 when the page closed are picked up again.
  useEffect(() => resumeGaps(), []);

  // A tab left open past a file's 30 days must not go on offering it. Dates turn once a day, so a
  // look each minute, and one on coming back to the tab, is plenty.
  useEffect(() => {
    const sweep = () => void actions.sweepFiles();
    const back = () => document.visibilityState === 'visible' && sweep();
    const timer = setInterval(sweep, 60_000);
    document.addEventListener('visibilitychange', back);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, []);

  if (route.name === 'stage') return <StagePage />;

  // Signed out, every address answers with the same sign-in page.
  return (
    <Shell>
      <div key={`${viewer.id}:${route.path}:${route.query.get('about') ?? ''}:${route.query.get('start') ?? ''}`} className="view" data-route={route.name}>
        {signedIn(viewer) ? page(route) : <SignIn />}
      </div>
    </Shell>
  );
}
