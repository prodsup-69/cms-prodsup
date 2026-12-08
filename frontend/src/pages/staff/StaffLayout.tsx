import { Link, NavLink, Outlet, useLocation } from 'react-router';

import { logout, useUser } from '../../lib/auth';

export default function StaffLayout() {
  const user = useUser();
  const { pathname } = useLocation();
  // The score tables have many columns: let them use almost the full width.
  const wide = pathname === '/staff/scores';
  const links = [
    { to: '/staff', label: 'Home', end: true },
    { to: '/staff/students', label: 'Students' },
    { to: '/staff/projects', label: 'Projects' },
    { to: '/staff/scores', label: 'Scores' },
    { to: '/staff/assessments', label: 'Assessments' },
    { to: '/staff/upload', label: 'Upload scores' },
    { to: '/staff/peer', label: 'Peer review' },
    ...(user?.is_admin
      ? [
          { to: '/staff/import', label: 'Import' },
          { to: '/staff/settings', label: 'Settings' },
        ]
      : []),
  ];
  return (
    <div className="min-h-screen bg-base-200 font-sans">
      <div className="navbar gap-2 bg-base-100 shadow-sm">
        <Link to="/staff" className="px-2 text-lg font-bold">
          ProdSup 255217
        </Link>
        <ul className="menu menu-horizontal flex-1 gap-1 px-1">
          {links.map((l) => (
            <li key={l.to}>
              <NavLink
                to={l.to}
                end={l.end}
                className={({ isActive }) => (isActive ? 'menu-active' : '')}
              >
                {l.label}
              </NavLink>
            </li>
          ))}
        </ul>
        <div className="dropdown dropdown-end">
          <div tabIndex={0} role="button" className="btn btn-ghost btn-sm">
            {user?.instructor_code}
            {user?.is_admin && <span className="badge badge-sm">admin</span>}
          </div>
          <ul
            tabIndex={0}
            className="menu dropdown-content z-10 w-52 rounded-box bg-base-100 p-2 shadow"
          >
            <li className="menu-title">{user?.email}</li>
            <li>
              <Link to="/set-password">Set password</Link>
            </li>
            <li>
              <button onClick={logout}>Log out</button>
            </li>
          </ul>
        </div>
      </div>
      <main className={`mx-auto p-4 ${wide ? 'max-w-[120rem]' : 'max-w-6xl'}`}>
        <Outlet />
      </main>
    </div>
  );
}
