import { Link } from 'react-router';

import { useUser } from '../../lib/auth';
import { OWNERS, errMsg } from '../../lib/pb';
import { useRoster } from '../../lib/roster';

export default function StaffHome() {
  const user = useUser();
  const r = useRoster();

  if (r.isLoading) return <span className="loading loading-spinner" />;
  if (r.error)
    return <div className="alert alert-error">{errMsg(r.error)}</div>;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">
        Hello {user?.name || user?.instructor_code}
      </h1>
      <div className="stats bg-base-100 shadow-sm">
        <div className="stat">
          <div className="stat-title">Students</div>
          <div className="stat-value">{r.students.length}</div>
        </div>
        {OWNERS.map((o) => (
          <div className="stat" key={o}>
            <div className="stat-title">{o} projects</div>
            <div className="stat-value">
              {r.projects.filter((p) => p.owner === o).length}
            </div>
            <div className="stat-desc">
              {r.unassigned[o].length > 0 ? (
                <Link
                  to={`/staff/projects?owner=${o}`}
                  className="link text-warning"
                >
                  {r.unassigned[o].length} students without an {o} project
                </Link>
              ) : (
                'everyone assigned'
              )}
            </div>
          </div>
        ))}
      </div>
      {r.students.length === 0 && user?.is_admin && (
        <div className="alert">
          No students yet.{' '}
          <Link to="/staff/import" className="link">
            Import the student CSV
          </Link>
        </div>
      )}
    </div>
  );
}
