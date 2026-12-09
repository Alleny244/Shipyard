import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { Icon } from './components/ui';
import { Dashboard } from './pages/Dashboard';
import { Tasks } from './pages/Tasks';
import { TaskDetail } from './pages/TaskDetail';
import { Repositories } from './pages/Repositories';
import { Proposals } from './pages/Proposals';
import { Skills } from './pages/Skills';
import { Providers } from './pages/Providers';
import { Settings } from './pages/Settings';

interface Toast { id: number; message: string; tone: 'success' | 'error' | 'info' }
const ToastContext = createContext<{ toast: (message: string, tone?: Toast['tone']) => void }>({ toast: () => undefined });
export const useToast = () => useContext(ToastContext);

export function App() {
  const [needsToken, setNeedsToken] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);

  useEffect(() => {
    const handler = () => setNeedsToken(true);
    window.addEventListener('shipyard:unauthorized', handler);
    return () => window.removeEventListener('shipyard:unauthorized', handler);
  }, []);

  const toast = useCallback((message: string, tone: Toast['tone'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, message, tone }]);
    setTimeout(() => setToasts((current) => current.filter((item) => item.id !== id)), 4200);
  }, []);
  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout needsToken={needsToken} onToken={() => setNeedsToken(false)} />}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/tasks" element={<Tasks />} />
            <Route path="/tasks/:id" element={<TaskDetail />} />
            <Route path="/repositories" element={<Repositories />} />
            <Route path="/proposals" element={<Proposals />} />
            <Route path="/skills" element={<Skills />} />
            <Route path="/providers" element={<Providers />} />
            <Route path="/settings" element={<Settings />} />
          </Route>
        </Routes>
      </BrowserRouter>
      <div className="toasts">
        {toasts.map((item) => <div key={item.id} className={`toast toast-${item.tone}`}><Icon name={item.tone === 'error' ? 'warning' : item.tone === 'success' ? 'check' : 'code'} size={16} />{item.message}</div>)}
      </div>
    </ToastContext.Provider>
  );
}
