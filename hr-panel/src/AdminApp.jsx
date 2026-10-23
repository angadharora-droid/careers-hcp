import { Navigate, Route, Routes } from 'react-router-dom';
import { AREAS, AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import Layout from './components/Layout';
import LoginPage from './pages/LoginPage';
import AdminUsersPage from './pages/AdminUsersPage';
import AdminUploadsPage from './pages/AdminUploadsPage';
import EmployeeReportPage from './pages/EmployeeReportPage';
import { Users, Upload, ClipboardCheck } from './components/Icons';

/* The /admin site: its own sign-in page, its own session and its own menu,
   served from the HR panel's deployment. Only accounts holding the 'admin' role
   get in. Signing in here does not sign the browser in to the HR panel, or out
   of it. */

const ADMIN_NAV = [
  { to: '/admin', label: 'Users', icon: Users, end: true },
  { to: '/admin/uploads', label: 'Report Uploads', icon: Upload },
  { to: '/admin/employee-report', label: 'Employee Report', icon: ClipboardCheck },
];

function AdminRoutes() {
  const { token } = useAuth();
  if (!token) {
    return (
      <LoginPage
        subtitle="Admin · Users & Report Uploads"
        placeholder="admin email"
        demo="siteadmin@cph.in / admin@2026"
        switchTo={{ to: '/', label: '← HR panel sign-in' }}
      />
    );
  }
  return (
    <Routes>
      <Route
        element={(
          <Layout
            nav={ADMIN_NAV}
            tagline="Admin · Users & Report Uploads"
            shortTagline="Admin"
            redFlags={false}
          />
        )}
      >
        <Route index element={<AdminUsersPage />} />
        <Route path="uploads" element={<AdminUploadsPage />} />
        <Route path="employee-report" element={<EmployeeReportPage />} />
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Route>
    </Routes>
  );
}

export default function AdminApp() {
  return (
    <AuthProvider area={AREAS.admin}>
      <ToastProvider>
        <AdminRoutes />
      </ToastProvider>
    </AuthProvider>
  );
}
