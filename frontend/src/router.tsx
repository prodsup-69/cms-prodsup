import { createBrowserRouter } from 'react-router';

import { Home, Require } from './components/Guards';
import LoginPage from './pages/LoginPage';
import SetPasswordPage from './pages/SetPasswordPage';
import AssessmentsPage from './pages/staff/AssessmentsPage';
import ImportPage from './pages/staff/ImportPage';
import PeerPage from './pages/staff/PeerPage';
import ProjectsPage from './pages/staff/ProjectsPage';
import ScoreUploadPage from './pages/staff/ScoreUploadPage';
import ScoresPage from './pages/staff/ScoresPage';
import SettingsPage from './pages/staff/SettingsPage';
import StaffHome from './pages/staff/StaffHome';
import StaffLayout from './pages/staff/StaffLayout';
import StudentsPage from './pages/staff/StudentsPage';
import PeerReviewPage from './pages/student/PeerReviewPage';
import StudentHome from './pages/student/StudentHome';
import StudentLayout from './pages/student/StudentLayout';

export const router = createBrowserRouter([
  { path: '/', element: <Home /> },
  { path: '/login', element: <LoginPage /> },
  {
    path: '/set-password',
    element: (
      <Require>
        <SetPasswordPage />
      </Require>
    ),
  },
  {
    path: '/me',
    element: (
      <Require role="student">
        <StudentLayout />
      </Require>
    ),
    children: [
      { index: true, element: <StudentHome /> },
      { path: 'peer', element: <PeerReviewPage /> },
    ],
  },
  {
    path: '/staff',
    element: (
      <Require role="instructor">
        <StaffLayout />
      </Require>
    ),
    children: [
      { index: true, element: <StaffHome /> },
      { path: 'students', element: <StudentsPage /> },
      { path: 'projects', element: <ProjectsPage /> },
      { path: 'scores', element: <ScoresPage /> },
      { path: 'assessments', element: <AssessmentsPage /> },
      { path: 'upload', element: <ScoreUploadPage /> },
      { path: 'peer', element: <PeerPage /> },
      {
        path: 'import',
        element: (
          <Require admin>
            <ImportPage />
          </Require>
        ),
      },
      {
        path: 'settings',
        element: (
          <Require admin>
            <SettingsPage />
          </Require>
        ),
      },
    ],
  },
  { path: '*', element: <Home /> },
]);
