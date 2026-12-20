import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/AuthContext.jsx';
import ProtectedRoute from './routes/ProtectedRoute.jsx';
import { AdminLayout, ProjectManagerLayout, CustomerLayout } from './layouts/Layouts.jsx';
import { Spinner } from './components/common/ui.jsx';
import { ROLE_HOME } from './utils/format.js';
import { startHealthKeepAlive } from './utils/healthKeepAlive.js';

const LoginPage = lazy(() => import('./pages/auth/LoginPage.jsx'));
const AdminDashboard = lazy(() => import('./pages/admin/AdminPages.jsx').then((m) => ({ default: m.AdminDashboard })));
const AdminApprovals = lazy(() => import('./pages/admin/AdminPages.jsx').then((m) => ({ default: m.AdminApprovals })));
const AdminBills = lazy(() => import('./pages/admin/AdminPages.jsx').then((m) => ({ default: m.AdminBills })));
const AdminReceivables = lazy(() => import('./pages/admin/AdminPages.jsx').then((m) => ({ default: m.AdminReceivables })));
const AdminAuditLogs = lazy(() => import('./pages/admin/AdminPages.jsx').then((m) => ({ default: m.AdminAuditLogs })));
const AdminProjects = lazy(() => import('./pages/admin/AdminProjects.jsx').then((m) => ({ default: m.AdminProjects })));
const AdminProjectPage = lazy(() => import('./pages/admin/AdminProjects.jsx').then((m) => ({ default: m.AdminProjectPage })));
const AdminUsers = lazy(() => import('./pages/admin/AdminUsers.jsx'));
const PMDashboard = lazy(() => import('./pages/pm/PMPages.jsx').then((m) => ({ default: m.PMDashboard })));
const PMProjects = lazy(() => import('./pages/pm/PMPages.jsx').then((m) => ({ default: m.PMProjects })));
const PMProjectPage = lazy(() => import('./pages/pm/PMPages.jsx').then((m) => ({ default: m.PMProjectPage })));
const PMBills = lazy(() => import('./pages/pm/PMPages.jsx').then((m) => ({ default: m.PMBills })));
const CustomerDashboard = lazy(() => import('./pages/customer/CustomerPages.jsx').then((m) => ({ default: m.CustomerDashboard })));
const CustomerPayments = lazy(() => import('./pages/customer/CustomerPages.jsx').then((m) => ({ default: m.CustomerPayments })));
const CustomerStages = lazy(() => import('./pages/customer/CustomerPages.jsx').then((m) => ({ default: m.CustomerStages })));
const CustomerDailyUpdates = lazy(() => import('./pages/customer/CustomerPages.jsx').then((m) => ({ default: m.CustomerDailyUpdates })));
const CustomerDocuments = lazy(() => import('./pages/customer/CustomerPages.jsx').then((m) => ({ default: m.CustomerDocuments })));
const CustomerProjectPage = lazy(() => import('./pages/customer/CustomerPages.jsx').then((m) => ({ default: m.CustomerProjectPage })));

function RootRedirect() {
  const { user, loading } = useAuth();
  if (loading) return null;
  return <Navigate to={user ? ROLE_HOME[user.role] : '/login'} replace />;
}

export default function App() {
  useEffect(() => startHealthKeepAlive(), []);
  return (
    <Suspense fallback={<Spinner />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/" element={<RootRedirect />} />

        <Route element={<ProtectedRoute role="ADMIN" />}>
          <Route element={<AdminLayout />}>
            <Route path="/admin/dashboard" element={<AdminDashboard />} />
            <Route path="/admin/projects" element={<AdminProjects />} />
            <Route path="/admin/projects/:id" element={<AdminProjectPage />} />
            <Route path="/admin/users" element={<AdminUsers />} />
            <Route path="/admin/approvals" element={<AdminApprovals />} />
            <Route path="/admin/bills" element={<AdminBills />} />
            <Route path="/admin/receivables" element={<AdminReceivables />} />
            <Route path="/admin/audit-logs" element={<AdminAuditLogs />} />
          </Route>
        </Route>

        <Route element={<ProtectedRoute role="PROJECT_MANAGER" />}>
          <Route element={<ProjectManagerLayout />}>
            <Route path="/pm/dashboard" element={<PMDashboard />} />
            <Route path="/pm/projects" element={<PMProjects />} />
            <Route path="/pm/projects/:id" element={<PMProjectPage />} />
            <Route path="/pm/bills" element={<PMBills />} />
          </Route>
        </Route>

        <Route element={<ProtectedRoute role="CUSTOMER" />}>
          <Route element={<CustomerLayout />}>
            <Route path="/customer/dashboard" element={<CustomerDashboard />} />
            <Route path="/customer/payments" element={<CustomerPayments />} />
            <Route path="/customer/site-updates" element={<Navigate to="/customer/site-updates/stages" replace />} />
            <Route path="/customer/site-updates/stages" element={<CustomerStages />} />
            <Route path="/customer/site-updates/daily-updates" element={<CustomerDailyUpdates />} />
            <Route path="/customer/documents" element={<CustomerDocuments />} />
            <Route path="/customer/invoices" element={<Navigate to="/customer/documents" replace />} />
            <Route path="/customer/projects/:id" element={<CustomerProjectPage />} />
          </Route>
        </Route>

        <Route path="*" element={<RootRedirect />} />
      </Routes>
    </Suspense>
  );
}
