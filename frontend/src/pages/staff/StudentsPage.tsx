import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useMemo, useRef, useState } from 'react';

import { useUser } from '../../lib/auth';
import {
  type Member,
  OWNERS,
  type Owner,
  type User,
  errMsg,
  pb,
} from '../../lib/pb';
import { useInvalidateRoster, useRoster } from '../../lib/roster';

export default function StudentsPage() {
  const user = useUser();
  const isAdmin = !!user?.is_admin;
  const r = useRoster();
  const invalidate = useInvalidateRoster();
  const [q, setQ] = useState('');
  const [section, setSection] = useState('');
  const [editing, setEditing] = useState<User | 'new' | null>(null);
  const [error, setError] = useState('');

  const sections = useMemo(
    () => [...new Set(r.students.map((s) => s.section).filter(Boolean))].sort(),
    [r.students],
  );

  const rows = r.students.filter((s) => {
    if (section && s.section !== section) return false;
    const needle = q.trim().toLowerCase();
    return (
      !needle ||
      s.student_id.includes(needle) ||
      s.name.toLowerCase().includes(needle) ||
      s.email.includes(needle)
    );
  });

  const setProject = useMutation({
    mutationFn: async (v: {
      student: string;
      owner: Owner;
      project: string;
      current?: Member;
    }) => {
      const col = pb.collection('project_members');
      if (!v.project) {
        if (v.current) await col.delete(v.current.id);
      } else if (v.current) {
        await col.update(v.current.id, { project: v.project });
      } else {
        await col.create({
          student: v.student,
          project: v.project,
          owner: v.owner,
        });
      }
    },
    onSuccess: () => invalidate(),
    onError: (e) => setError(errMsg(e)),
  });

  const remove = useMutation({
    mutationFn: (s: User) => pb.collection('users').delete(s.id),
    onSuccess: () => invalidate(),
    onError: (e) => setError(errMsg(e)),
  });

  if (r.isLoading) return <span className="loading loading-spinner" />;
  if (r.error)
    return <div className="alert alert-error">{errMsg(r.error)}</div>;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-2xl font-bold">
          Students <span className="text-base-content/50">({rows.length})</span>
        </h1>
        <input
          className="input input-sm w-56"
          placeholder="Search ID, name, email"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <select
          className="select select-sm w-36"
          value={section}
          onChange={(e) => setSection(e.target.value)}
        >
          <option value="">All sections</option>
          {sections.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        {isAdmin && (
          <button
            className="btn btn-primary btn-sm"
            onClick={() => setEditing('new')}
          >
            + Student
          </button>
        )}
      </div>

      {error && (
        <div role="alert" className="alert alert-error alert-soft">
          <span>{error}</span>
          <button className="btn btn-ghost btn-xs" onClick={() => setError('')}>
            ✕
          </button>
        </div>
      )}

      <div className="overflow-x-auto rounded-box bg-base-100 shadow-sm">
        <table className="table table-sm">
          <thead>
            <tr>
              <th>Student ID</th>
              <th>Name</th>
              <th>Email</th>
              <th>Sec</th>
              {OWNERS.map((o) => (
                <th key={o}>{o}</th>
              ))}
              {isAdmin && <th />}
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => {
              const mem = r.memberOf.get(s.id) ?? {};
              return (
                <tr key={s.id} className="hover:bg-base-200">
                  <td className="font-mono">{s.student_id}</td>
                  <td>{s.name}</td>
                  <td className="text-base-content/70">{s.email}</td>
                  <td>{s.section}</td>
                  {OWNERS.map((o) => {
                    const current = mem[o];
                    const code =
                      current && r.projectById.get(current.project)?.code;
                    if (!isAdmin) {
                      return (
                        <td key={o} className={code ? '' : 'text-warning'}>
                          {code ?? '–'}
                        </td>
                      );
                    }
                    return (
                      <td key={o}>
                        <select
                          className={`select select-xs w-24 ${current ? '' : 'select-warning'}`}
                          value={current?.project ?? ''}
                          disabled={setProject.isPending}
                          onChange={(e) =>
                            setProject.mutate({
                              student: s.id,
                              owner: o,
                              project: e.target.value,
                              current,
                            })
                          }
                        >
                          <option value="">–</option>
                          {r.projects
                            .filter((p) => p.owner === o)
                            .map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.code}
                              </option>
                            ))}
                        </select>
                      </td>
                    );
                  })}
                  {isAdmin && (
                    <td className="whitespace-nowrap text-right">
                      <button
                        className="btn btn-ghost btn-xs"
                        onClick={() => setEditing(s)}
                      >
                        Edit
                      </button>
                      <button
                        className="btn btn-ghost btn-xs text-error"
                        onClick={() => {
                          if (
                            confirm(
                              `Delete ${s.student_id} ${s.name} and their project memberships?`,
                            )
                          ) {
                            remove.mutate(s);
                          }
                        }}
                      >
                        Delete
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {editing && (
        <StudentDialog
          student={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void invalidate();
          }}
        />
      )}
    </div>
  );
}

function StudentDialog({
  student,
  onClose,
  onSaved,
}: {
  student: User | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [form, setForm] = useState({
    student_id: student?.student_id ?? '',
    name: student?.name ?? '',
    email: student?.email ?? '',
    section: student?.section ?? '',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const data = { ...form, email: form.email.trim().toLowerCase() };
    try {
      if (student) {
        await pb.collection('users').update(student.id, data);
      } else {
        // random password: students log in by email code first
        const pw = crypto.randomUUID();
        await pb.collection('users').create({
          ...data,
          role: 'student',
          verified: true,
          password: pw,
          passwordConfirm: pw,
        });
      }
      onSaved();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  const field = (key: keyof typeof form, label: string, props: object = {}) => (
    <label className="flex flex-col gap-1">
      <span className="text-sm">{label}</span>
      <input
        className="input w-full"
        value={form[key]}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        {...props}
      />
    </label>
  );

  return (
    <dialog
      ref={(el) => {
        ref.current = el;
        if (el && !el.open) el.showModal();
      }}
      className="modal"
      onClose={onClose}
    >
      <form onSubmit={submit} className="modal-box flex flex-col gap-3">
        <h3 className="text-lg font-bold">
          {student ? 'Edit student' : 'New student'}
        </h3>
        {error && (
          <div className="alert alert-error alert-soft text-sm">{error}</div>
        )}
        {field('student_id', 'Student ID', {
          required: true,
          readOnly: !!student,
        })}
        {field('name', 'Name', { required: true })}
        {field('email', 'Email (@cmu.ac.th)', {
          required: true,
          type: 'email',
          pattern: '.+@cmu\\.ac\\.th',
        })}
        {field('section', 'Section')}
        <div className="modal-action">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
