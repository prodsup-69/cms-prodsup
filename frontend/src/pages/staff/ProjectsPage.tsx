import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router';

import RenameProjectDialog from '../../components/RenameProjectDialog';
import { useUser } from '../../lib/auth';
import {
  OWNERS,
  type Owner,
  type Project,
  canWrite,
  errMsg,
  pb,
} from '../../lib/pb';
import { byStudentId, useInvalidateRoster, useRoster } from '../../lib/roster';

export default function ProjectsPage() {
  const user = useUser();
  const isAdmin = !!user?.is_admin;
  const r = useRoster();
  const invalidate = useInvalidateRoster();
  const [params, setParams] = useSearchParams();
  const owner = (OWNERS.find((o) => o === params.get('owner')) ??
    (user?.instructor_code || 'NR')) as Owner;
  const [error, setError] = useState('');
  const [renaming, setRenaming] = useState<Project | null>(null);
  const editable = canWrite(user, owner);

  const studentById = new Map(r.students.map((s) => [s.id, s]));
  const projects = r.projects.filter((p) => p.owner === owner);
  const unassigned = r.unassigned[owner];

  const assign = useMutation({
    mutationFn: (v: { student: string; project: string }) =>
      pb.collection('project_members').create({ ...v, owner }),
    onSuccess: () => invalidate(),
    onError: (e) => setError(errMsg(e)),
  });
  const removeProject = useMutation({
    mutationFn: (p: Project) => pb.collection('projects').delete(p.id),
    onSuccess: () => invalidate(),
    onError: (e) => setError(errMsg(e)),
  });

  if (r.isLoading) return <span className="loading loading-spinner" />;
  if (r.error)
    return <div className="alert alert-error">{errMsg(r.error)}</div>;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-2xl font-bold">Projects</h1>
        <div role="tablist" className="tabs tabs-box">
          {OWNERS.map((o) => (
            <button
              key={o}
              role="tab"
              className={`tab ${o === owner ? 'tab-active' : ''}`}
              onClick={() => setParams({ owner: o })}
            >
              {o}{' '}
              <span className="ml-1 text-xs opacity-60">
                ({r.projects.filter((p) => p.owner === o).length})
              </span>
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div role="alert" className="alert alert-error alert-soft">
          <span>{error}</span>
          <button className="btn btn-ghost btn-xs" onClick={() => setError('')}>
            ✕
          </button>
        </div>
      )}

      {isAdmin && (
        <NewProjectForm owner={owner} onSaved={() => void invalidate()} />
      )}

      <div className="card bg-base-100 shadow-sm">
        <div className="card-body py-4">
          <h2 className="font-semibold">
            Without an {owner} project{' '}
            <span
              className={unassigned.length ? 'text-warning' : 'text-success'}
            >
              ({unassigned.length})
            </span>
          </h2>
          {unassigned.length > 0 && (
            <ul className="grid gap-x-8 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
              {unassigned.map((s) => (
                <li key={s.id} className="flex items-center gap-2 text-sm">
                  <span className="font-mono">{s.student_id}</span>
                  <span className="truncate">{s.name}</span>
                  {isAdmin && projects.length > 0 && (
                    <select
                      className="select select-xs ml-auto w-24"
                      value=""
                      disabled={assign.isPending}
                      onChange={(e) =>
                        assign.mutate({
                          student: s.id,
                          project: e.target.value,
                        })
                      }
                    >
                      <option value="">assign…</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code}
                        </option>
                      ))}
                    </select>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {projects.map((p) => {
          const mem = r.membersOf.get(p.id) ?? [];
          return (
            <div key={p.id} className="card bg-base-100 shadow-sm">
              <div className="card-body gap-2 p-4">
                <div className="flex items-start gap-2">
                  <div className="mr-auto">
                    <div className="font-bold">
                      {p.owner}-{p.code}
                    </div>
                    {p.name && (
                      <div className="text-sm text-base-content/70">
                        {p.name}
                      </div>
                    )}
                  </div>
                  <span className="badge badge-ghost">{mem.length}</span>
                  {editable && (
                    <button
                      className="btn btn-ghost btn-xs"
                      onClick={() => setRenaming(p)}
                    >
                      Rename
                    </button>
                  )}
                  {isAdmin && mem.length === 0 && (
                    <button
                      className="btn btn-ghost btn-xs text-error"
                      onClick={() => removeProject.mutate(p)}
                    >
                      Delete
                    </button>
                  )}
                </div>
                <ul className="text-sm">
                  {mem
                    .map((m) => studentById.get(m.student))
                    .filter((s) => !!s)
                    .sort(byStudentId)
                    .map((s) => (
                      <li key={s.id}>
                        <span className="font-mono text-base-content/70">
                          {s.student_id}
                        </span>{' '}
                        {s.name}
                      </li>
                    ))}
                </ul>
              </div>
            </div>
          );
        })}
        {projects.length === 0 && (
          <p className="text-base-content/60">No {owner} projects yet.</p>
        )}
      </div>
      {renaming && (
        <RenameProjectDialog
          project={renaming}
          onClose={() => setRenaming(null)}
        />
      )}
    </div>
  );
}

function NewProjectForm({
  owner,
  onSaved,
}: {
  owner: Owner;
  onSaved: () => void;
}) {
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await pb.collection('projects').create({ owner, code, name });
      setCode('');
      setName('');
      onSaved();
    } catch (err) {
      setError(errMsg(err));
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-semibold">New {owner} project:</span>
      <input
        className="input input-sm w-28"
        placeholder="Code (G01)"
        required
        value={code}
        onChange={(e) => setCode(e.target.value)}
      />
      <input
        className="input input-sm w-64"
        placeholder="Name / topic (optional)"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <button className="btn btn-sm">Add</button>
      {error && <span className="text-sm text-error">{error}</span>}
    </form>
  );
}
