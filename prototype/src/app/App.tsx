import { useEffect } from 'react';
import { Shell } from '../components/Shell';
import { AskPage, ConversationPage } from '../pages/Ask';
import { EditorPage, ReviewItem, ReviewPage } from '../pages/Editorial';
import { ArticlePage, HistoryPage, KnowledgePage } from '../pages/Knowledge';
import { StagePage } from '../pages/Stage';
import { SignIn } from '../pages/States';
import { signedIn } from '../store/access';
import { useViewer } from '../store/store';
import { useRoute, type Route } from './router';

function page(route: Route) {
  switch (route.name) {
    case 'ask':
      return <AskPage />;
    case 'conversation':
      return <ConversationPage id={route.id!} />;
    case 'knowledge':
      return <KnowledgePage />;
    case 'article':
      return <ArticlePage slug={route.slug!} />;
    case 'history':
      return <HistoryPage slug={route.slug!} />;
    case 'edit':
      return <EditorPage slug={route.slug!} />;
    case 'review':
      return <ReviewPage />;
    case 'review-item':
      return <ReviewItem id={route.id!} />;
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

  if (route.name === 'stage') return <StagePage />;

  // Signed out, every address answers with the same sign-in page.
  return (
    <Shell>
      <div key={route.path + route.query.get('q')} className="view">
        {signedIn(viewer) ? page(route) : <SignIn />}
      </div>
    </Shell>
  );
}
