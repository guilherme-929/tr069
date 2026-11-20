import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuthStore } from './stores/authStore';
import ErrorBoundary from './components/ErrorBoundary';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Devices from './pages/Devices';
import DeviceDetail from './pages/DeviceDetail';
import Models from './pages/Models';
import Firmware from './pages/Firmware';
import Provisioning from './pages/Provisioning';
import Clients from './pages/Clients';
import Logs from './pages/Logs';
import Alerts from './pages/Alerts';
import Settings from './pages/Settings';
import SystemConfig from './pages/SystemConfig';
import Provisions from './pages/Provisions';
import VirtualParams from './pages/VirtualParams';
import Presets from './pages/Presets';
import Users from './pages/Users';
import ChangePassword from './pages/ChangePassword';
import Layout from './components/Layout';

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  if (!token) return <Navigate to="/login" replace />;
  // Senha temporária: só a tela de troca de senha até o usuário definir a dele.
  if (user?.mustChangePassword) return <Navigate to="/change-password" replace />;
  return <>{children}</>;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const role = useAuthStore((s) => s.user?.role);
  if (role !== 'ADMIN') return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

function ChangePasswordRoute() {
  const token = useAuthStore((s) => s.token);
  const forced = useAuthStore((s) => !!s.user?.mustChangePassword);
  if (!token) return <Navigate to="/login" replace />;
  // Troca obrigatória: tela cheia, sem menu. Troca voluntária: dentro do layout.
  return forced ? <ChangePassword /> : <Layout />;
}

export default function App() {
  return (
    <ErrorBoundary>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/change-password" element={<ChangePasswordRoute />}>
          <Route index element={<ChangePassword />} />
        </Route>
        <Route
          path="/"
          element={
            <ProtectedRoute>
              <Layout />
            </ProtectedRoute>
          }
        >
          <Route index element={<Navigate to="/dashboard" replace />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="devices" element={<Devices />} />
          <Route path="devices/:id" element={<DeviceDetail />} />
          <Route path="models" element={<Models />} />
          <Route path="firmware" element={<Firmware />} />
          <Route path="provisioning" element={<Provisioning />} />
          <Route path="clients" element={<Clients />} />
          <Route path="logs" element={<Logs />} />
          <Route path="alerts" element={<Alerts />} />
          <Route path="settings" element={<AdminRoute><Settings /></AdminRoute>} />
          <Route path="system-config" element={<SystemConfig />} />
          <Route path="provisions" element={<Provisions />} />
          <Route path="virtual-params" element={<VirtualParams />} />
          <Route path="presets" element={<Presets />} />
          <Route path="users" element={<AdminRoute><Users /></AdminRoute>} />
          <Route path="*" element={
            <div className="h-screen flex items-center justify-center bg-white dark:bg-slate-900">
              <div className="text-center p-8">
                <h1 className="text-4xl font-black text-slate-900 dark:text-white mb-2">404</h1>
                <p className="text-slate-500 mb-4">Pagina nao encontrada</p>
                <a href="/" className="text-primary text-sm font-bold hover:underline">Voltar ao inicio</a>
              </div>
            </div>
          } />
        </Route>
      </Routes>
    </ErrorBoundary>
  );
}
