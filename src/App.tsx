import { Component, lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Home } from './pages/Home';
import { dayKey, due } from './progress';
import { update, useSaveFailed, useStore } from './store';
import { Search } from './ui/Search';
import { TermCard } from './ui/Terms';

const Lesson = lazy(() => import('./pages/Lesson').then((m) => ({ default: m.Lesson })));
const Check = lazy(() => import('./pages/Check').then((m) => ({ default: m.Check })));
const other = () => import('./pages/Other');
const Review = lazy(() => other().then((m) => ({ default: m.Review }))), Lab = lazy(() => other().then((m) => ({ default: m.Lab }))), Terms = lazy(() => other().then((m) => ({ default: m.Terms }))), Progress = lazy(() => other().then((m) => ({ default: m.Progress })));

const parse = () => location.hash.replace(/^#\/?/, '').split('/').map((x) => { try { return decodeURIComponent(x); } catch { return ''; } });
class Guard extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  render() { return this.state.broken ? <main className="page"><h1>Страница не открылась</h1><p>Прогресс цел. <button className="btn primary" onClick={() => location.reload()}>Обновить страницу</button></p></main> : this.props.children; }
}
const THEMES = { auto: 'как в системе', light: 'светлая', dark: 'тёмная' } as const;

export function App() {
  const [route, setRoute] = useState(parse), [search, setSearch] = useState(false);
  const theme = useStore((s) => s.theme), waiting = useStore((s) => due(s, dayKey()).length), [page, a, b] = route;
  useEffect(() => { const f = () => { setRoute(parse()); if (!location.hash.startsWith('#/lesson')) scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  useEffect(() => { if (page !== 'lesson' && page !== 'lab') document.title = { review: 'Повторение', check: 'Диагностика', terms: 'Термины', progress: 'Прогресс' }[page] ?? 'Под нагрузкой'; }, [page]);
  useEffect(() => { if (theme === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { const f = (e: KeyboardEvent) => { const typing = (e.target as Element).closest?.('input, textarea, [contenteditable="true"]'); if ((e.code === 'KeyK' && (e.metaKey || e.ctrlKey)) || ((e.key === '/' || (e.code === 'Slash' && !e.shiftKey)) && !typing && !e.metaKey && !e.ctrlKey && !e.altKey)) { e.preventDefault(); setSearch(true); } }; addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);
  const unsaved = useSaveFailed();
  const link = (to: string, text: ReactNode) => <a href={`#/${to}`} aria-current={page === to ? 'page' : undefined}>{text}</a>;
  return (
    <>
      <a className="skip" href="#content" onClick={(e) => { e.preventDefault(); const m = document.querySelector<HTMLElement>('main'); m?.setAttribute('tabindex', '-1'); m?.focus(); }}>К содержанию</a>
      <header className="top">
        <a href="#/" className="brand"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 27C16 27 24 23 27 4" /></svg>Под нагрузкой</a>
        <nav aria-label="Разделы">{link('review', <>Повторение{waiting > 0 && <b className="count">{waiting}</b>}</>)}{link('terms', 'Термины')}{link('progress', 'Прогресс')}</nav>
        <button className="tool" onClick={() => setSearch(true)}>Поиск <kbd>/</kbd></button>
        <button className="tool" onClick={() => update((s) => ({ theme: s.theme === 'auto' ? 'light' : s.theme === 'light' ? 'dark' : 'auto' }))}>Тема: {THEMES[theme]}</button>
      </header>
      {unsaved && <p className="alarm" role="alert">Прогресс не сохраняется: браузер запретил хранение или место кончилось. Сохрани его в файл на странице <a href="#/progress">«Прогресс»</a>.</p>}
      <Guard key={page + (a ?? '')}><Suspense fallback={<main className="page"><p className="muted">Открываю</p></main>}>
        {page === 'lesson' ? <Lesson id={a} step={b} /> : page === 'lab' ? <Lab id={a} /> : page === 'review' ? <Review /> : page === 'check' ? <Check /> : page === 'terms' ? <Terms id={a} /> : page === 'progress' ? <Progress /> : <Home />}
      </Suspense></Guard>
      {search && <Search onClose={() => setSearch(false)} />}
      <TermCard />
    </>
  );
}
