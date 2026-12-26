import { lazy, Suspense } from 'react';
import { ReportDialog } from './features/setup/ReportDialog.tsx';
import { SetupDialog } from './features/setup/SetupDialog.tsx';
import { AgentDialog } from './home/AgentDialog.tsx';
import { Convert } from './home/Convert.tsx';
import { Home } from './home/Home.tsx';
import { StorageDialog, StorageMissing } from './home/StorageDialog.tsx';
import { QueueDialog } from './features/export/QueueDialog.tsx';
import { useRoute } from './lib/route.ts';
import { useApp } from './state/app.ts';
import { setUi, useUi } from './state/ui.ts';
import { Spinner } from './ui/kit.tsx';
import { MenuHost } from './ui/Menu.tsx';
import { Toasts } from './ui/Toasts.tsx';
import { TooltipHost } from './ui/Tooltip.tsx';

const Editor = lazy(() => import('./editor/Editor.tsx')), Rekam = lazy(() => import('./features/rekam/RekamPage.tsx')), Tur = lazy(() => import('./features/tur/TurPage.tsx'));

export function App() {
  const route = useRoute(), dialog = useUi((s) => s.dialog), close = () => setUi({ dialog: null }), missing = useApp((s) => !!s.storage?.missing);
  return (
    <>
      {route.page === 'home' && <Home />}
      {route.page === 'convert' && <Convert />}
      {route.page === 'project' && <Suspense fallback={<div className="page-wait"><Spinner size={22} /></div>}><Editor key={route.id} id={route.id} /></Suspense>}
      {route.page === 'record' && <Suspense fallback={<div className="page-wait"><Spinner size={22} /></div>}><Rekam projectId={route.project} /></Suspense>}
      {route.page === 'tour' && <Suspense fallback={<div className="page-wait"><Spinner size={22} /></div>}><Tur key={route.id} id={route.id} /></Suspense>}
      {missing ? <StorageMissing /> : dialog === 'storage' && <StorageDialog onClose={close} />}
      {dialog === 'queue' && <QueueDialog onClose={close} />}
      {dialog === 'agent' && <AgentDialog onClose={close} />}
      {dialog === 'setup' && !missing && <SetupDialog onClose={close} />}
      {dialog === 'report' && <ReportDialog onClose={close} />}
      <MenuHost />
      <Toasts />
      <TooltipHost />
    </>
  );
}
