import { Link, NavLink, Outlet } from 'react-router';

import { logout, useUser } from '../../lib/auth';

export default function StudentLayout() {
  const user = useUser();
  return (
    <div className="min-h-screen bg-base-200">
      <div className="navbar bg-base-100 shadow-sm">
        <div className="flex flex-1 items-center gap-1 px-2">
          <Link to="/me" className="mr-2 text-lg font-bold">
            ProdSup 255217
          </Link>
          <ul className="menu menu-horizontal gap-1 p-0">
            <li>
              <NavLink
                to="/me"
                end
                className={({ isActive }) => (isActive ? 'menu-active' : '')}
              >
                คะแนน
              </NavLink>
            </li>
            <li>
              <NavLink
                to="/me/peer"
                className={({ isActive }) => (isActive ? 'menu-active' : '')}
              >
                ประเมินเพื่อน
              </NavLink>
            </li>
          </ul>
        </div>
        <div className="dropdown dropdown-end">
          <div tabIndex={0} role="button" className="btn btn-ghost btn-sm">
            {user?.name || user?.email}
          </div>
          <ul
            tabIndex={0}
            className="menu dropdown-content z-10 w-52 rounded-box bg-base-100 p-2 shadow"
          >
            <li className="menu-title">
              {user?.student_id} · ตอน {user?.section || '-'}
            </li>
            <li>
              <Link to="/set-password">
                {user?.password_set ? 'เปลี่ยนรหัสผ่าน' : 'ตั้งรหัสผ่าน'}
              </Link>
            </li>
            <li>
              <button onClick={logout}>ออกจากระบบ</button>
            </li>
          </ul>
        </div>
      </div>
      <main className="mx-auto max-w-3xl p-4">
        <Outlet />
      </main>
    </div>
  );
}
