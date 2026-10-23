import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import Layout from './components/Layout';
import LoginPage from './pages/LoginPage';
import DashboardPage from './pages/DashboardPage';
import RegisterPage from './pages/RegisterPage';
import ApplicationRegisterPage from './pages/ApplicationRegisterPage';
import ApplicationsPage from './pages/ApplicationsPage';
import JoiningCalendarPage from './pages/JoiningCalendarPage';
import TalentBankPage from './pages/TalentBankPage';
import RedFlagsPage from './pages/RedFlagsPage';
import FrameworkPage from './pages/FrameworkPage';
import InterviewersPage from './pages/InterviewersPage';
import EmployeeReportPage from './pages/EmployeeReportPage';
import AdminApp from './AdminApp';

function HrRoutes() {
  const { token, ssoChecking } = useAuth();
  // Portal cookie check in flight (central sign-on): hold the screen so the
  // login page does not flash for someone who is about to be signed in.
  if (ssoChecking) return <div className="min-h-screen bg-cream" />;
  if (!token) return <LoginPage />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<DashboardPage />} />
        <Route path="register" element={<RegisterPage />} />
        {/* Occupants now lives inside the Position Register — keep old links working. */}
        <Route path="occupants" element={<Navigate to="/register?view=occupants" replace />} />
        <Route path="applications" element={<ApplicationsPage />} />
        <Route path="application-register" element={<ApplicationRegisterPage />} />
        <Route path="joinings" element={<JoiningCalendarPage />} />
        <Route path="talent-bank" element={<TalentBankPage />} />
        <Route path="employee-report" element={<EmployeeReportPage />} />
        <Route path="red-flags" element={<RedFlagsPage />} />
        <Route path="framework" element={<FrameworkPage />} />
        <Route path="interviewers" element={<InterviewersPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

function HrApp() {
  return (
    <AuthProvider>
      <ToastProvider>
        <HrRoutes />
      </ToastProvider>
    </AuthProvider>
  );
}

// Two sites in one deployment: /admin (site administrators, own sign-in) and
// everything else (the HR panel).
export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/admin/*" element={<AdminApp />} />
        <Route path="/*" element={<HrApp />} />
      </Routes>
    </BrowserRouter>
  );
}
