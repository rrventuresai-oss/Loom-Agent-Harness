import { useEffect } from 'react';
import { Landing } from './Landing';
import { LegalPage } from './LegalPage';

export function MarketingApp({ path }: { path: string }) {
  useEffect(() => {
    document.documentElement.classList.add('dark');
    window.scrollTo(0, 0);
    const titles: Record<string, string> = {
      '/terms': 'Terms of Service — Loom',
      '/privacy': 'Privacy Policy — Loom',
    };
    document.title = titles[path] ?? 'Loom — Your own always-on AI agent workspace';
  }, [path]);
  if (path === '/terms') return <LegalPage kind="terms" />;
  if (path === '/privacy') return <LegalPage kind="privacy" />;
  return <Landing />;
}
