import { createBrowserRouter } from 'react-router';

import { Home, Require } from './components/Guards';
import LoginPage from './pages/LoginPage';
import SetPasswordPage from './pages/SetPasswordPage';
import ImportPage from './pages/staff/ImportPage';
import ProjectsPage from './pages/staff/ProjectsPage';
import StaffHome from './pages/staff/StaffHome';
import StaffLayout from './pages/staff/StaffLayout';
import StudentsPage from './pages/staff/StudentsPage';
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
    children: [{ index: true, element: <StudentHome /> }],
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
      {
        path: 'import',
        element: (
          <Require admin>
            <ImportPage />
          </Require>
        ),
      },
    ],
  },
  { path: '*', element: <Home /> },
]);
