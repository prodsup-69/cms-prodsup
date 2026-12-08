import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';

import { ErrorAlert, OwnerTabs } from '../../components/OwnerTabs';
import { useUser } from '../../lib/auth';
import { useOwnerParam } from '../../lib/owner';
import {
  type Assessment,
  type AssessmentComponent,
  type AssessmentKind,
  SCORE_OWNERS,
  type ScoreOwner,
  canWrite,
  errMsg,
  ownerLabel,
  pb,
} from '../../lib/pb';
import {
  fmtNum,
  useAssessments,
  useComponents,
  useInvalidateScores,
} from '../../lib/scores';

export default function AssessmentsPage() {
  const user = useUser();
  const [owner, setOwner] = useOwnerParam(SCORE_OWNERS);
  const assessments = useAssessments();
  const components = useComponents();
  const invalidate = useInvalidateScores();
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Assessment | null>(null);
  const editable = canWrite(user, owner);

  const list = (assessments.data ?? []).filter((a) => a.owner === owner);

  const run = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: () => invalidate(),
    onError: (e) => setError(errMsg(e)),
  });

  const move = (index: number, delta: -1 | 1) => {
    const next = [...list];
    const [item] = next.splice(index, 1);
    next.splice(index + delta, 0, item);
    run.mutate(() =>
      Promise.all(
        next.map((a, i) =>
          a.order === i + 1
            ? null
            : pb.collection('assessments').update(a.id, { order: i + 1 }),
        ),
      ),
    );
  };

  if (assessments.isLoading || components.isLoading)
    return <span className="loading loading-spinner" />;
  if (assessments.error)
    return <div className="alert alert-error">{errMsg(assessments.error)}</div>;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-2xl font-bold">Assessments</h1>
        <OwnerTabs
          owner={owner}
          onChange={setOwner}
          owners={SCORE_OWNERS}
          count={(o) =>
            (assessments.data ?? []).filter((a) => a.owner === o).length
          }
        />
      </div>

      <p className="text-sm text-base-content/70">
        Raw scores only, nothing is calculated (enter &quot;Total&quot; as its
        own individual assessment). Students see an item only when it is{' '}
        <b>visible</b>. A hidden component also hides its comments.
        {owner === 'COURSE' &&
          ' Course assessments belong to no instructor (e.g. the overall score): individual only, admin only, shown to students as the first tab "ภาพรวมรายวิชา".'}
        {!editable &&
          ` You can view ${ownerLabel(owner)} assessments but not edit them.`}
      </p>

      <ErrorAlert error={error} onClose={() => setError('')} />

      {editable && (
        <NewAssessmentForm
          owner={owner}
          nextOrder={list.length + 1}
          onSaved={() => void invalidate()}
        />
      )}

      <div className="overflow-x-auto rounded-box bg-base-100 shadow-sm">
        <table className="table table-sm">
          <thead>
            <tr>
              <th className="w-16">Order</th>
              <th>Name</th>
              <th>Kind</th>
              <th>Max</th>
              <th>Visible</th>
              <th>Components (project only)</th>
              {editable && <th />}
            </tr>
          </thead>
          <tbody>
            {list.map((a, i) => (
              <tr key={a.id} className="align-top">
                <td className="whitespace-nowrap">
                  {editable && (
                    <>
                      <button
                        className="btn btn-ghost btn-xs px-1"
                        disabled={i === 0 || run.isPending}
                        onClick={() => move(i, -1)}
                        title="Move up"
                      >
                        ↑
                      </button>
                      <button
                        className="btn btn-ghost btn-xs px-1"
                        disabled={i === list.length - 1 || run.isPending}
                        onClick={() => move(i, 1)}
                        title="Move down"
                      >
                        ↓
                      </button>
                    </>
                  )}
                </td>
                <td>
                  <div className="font-semibold">{a.name}</div>
                  {a.description && (
                    <div className="max-w-xs text-xs whitespace-pre-line text-base-content/60">
                      {a.description}
                    </div>
                  )}
                </td>
                <td>
                  <span
                    className={`badge badge-sm ${a.kind === 'project' ? 'badge-secondary' : 'badge-primary'} badge-soft`}
                  >
                    {a.kind}
                  </span>
                </td>
                <td>{a.max ? fmtNum(a.max) : ''}</td>
                <td>
                  <input
                    type="checkbox"
                    className="toggle toggle-sm toggle-success"
                    checked={a.visible_to_student}
                    disabled={!editable || run.isPending}
                    onChange={(e) => {
                      // read now: the controlled input is reset before the mutation runs
                      const visible = e.target.checked;
                      run.mutate(() =>
                        pb.collection('assessments').update(a.id, {
                          visible_to_student: visible,
                        }),
                      );
                    }}
                  />
                </td>
                <td>
                  {a.kind === 'project' && (
                    <ComponentList
                      assessment={a}
                      components={components.data?.get(a.id) ?? []}
                      editable={editable}
                      onError={setError}
                      onChanged={() => void invalidate()}
                    />
                  )}
                </td>
                {editable && (
                  <td className="whitespace-nowrap text-right">
                    <button
                      className="btn btn-ghost btn-xs"
                      onClick={() => setEditing(a)}
                    >
                      Edit
                    </button>
                    <button
                      className="btn btn-ghost btn-xs text-error"
                      onClick={() => {
                        if (
                          confirm(
                            `Delete "${a.name}" and ALL its scores${a.kind === 'project' ? ', components and comments' : ''}? This cannot be undone.`,
                          )
                        ) {
                          run.mutate(() =>
                            pb.collection('assessments').delete(a.id),
                          );
                        }
                      }}
                    >
                      Delete
                    </button>
                  </td>
                )}
              </tr>
            ))}
            {list.length === 0 && (
              <tr>
                <td colSpan={7} className="text-base-content/60">
                  No {ownerLabel(owner)} assessments yet. Create one here, or
                  upload a score CSV and let it create the missing ones.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <AssessmentDialog
          assessment={editing}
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

function NewAssessmentForm({
  owner,
  nextOrder,
  onSaved,
}: {
  owner: ScoreOwner;
  nextOrder: number;
  onSaved: () => void;
}) {
  const [name, setName] = useState('');
  const [chosenKind, setKind] = useState<AssessmentKind>('individual');
  // course assessments are individual only
  const kind: AssessmentKind = owner === 'COURSE' ? 'individual' : chosenKind;
  const [max, setMax] = useState('');
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await pb.collection('assessments').create({
        owner,
        kind,
        name,
        max: max ? Number(max) : 0,
        order: nextOrder,
        visible_to_student: false,
      });
      setName('');
      setMax('');
      onSaved();
    } catch (err) {
      setError(errMsg(err));
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-semibold">
        New {ownerLabel(owner)} assessment:
      </span>
      <input
        className="input input-sm w-56"
        placeholder="Name (Quiz 1, Total, ERPNext/NodeRED)"
        required
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <select
        className="select select-sm w-32"
        value={kind}
        disabled={owner === 'COURSE'}
        onChange={(e) => setKind(e.target.value as AssessmentKind)}
      >
        <option value="individual">individual</option>
        {owner !== 'COURSE' && <option value="project">project</option>}
      </select>
      <input
        className="input input-sm w-24"
        placeholder="Max"
        type="number"
        step="any"
        value={max}
        onChange={(e) => setMax(e.target.value)}
      />
      <button className="btn btn-sm">Add (hidden)</button>
      {error && <span className="text-sm text-error">{error}</span>}
    </form>
  );
}

function ComponentList({
  assessment,
  components,
  editable,
  onError,
  onChanged,
}: {
  assessment: Assessment;
  components: AssessmentComponent[];
  editable: boolean;
  onError: (msg: string) => void;
  onChanged: () => void;
}) {
  const [name, setName] = useState('');
  const col = pb.collection('assessment_components');

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      onChanged();
    } catch (e) {
      onError(errMsg(e));
    }
  };

  return (
    <div className="flex flex-col gap-1">
      {components.map((c, i) => (
        <div key={c.id} className="flex items-center gap-2">
          <input
            type="checkbox"
            className="toggle toggle-xs toggle-success"
            title="Visible to students"
            checked={c.visible_to_student}
            disabled={!editable}
            onChange={(e) => {
              const visible = e.target.checked;
              void act(() => col.update(c.id, { visible_to_student: visible }));
            }}
          />
          <span className={c.visible_to_student ? '' : 'opacity-50'}>
            {c.name}
          </span>
          {editable && (
            <span className="ml-auto flex">
              <button
                className="btn btn-ghost btn-xs px-1"
                disabled={i === 0}
                title="Move up"
                onClick={() => {
                  const next = [...components];
                  [next[i - 1], next[i]] = [next[i], next[i - 1]];
                  void act(() =>
                    Promise.all(
                      next.map((x, j) =>
                        x.order === j + 1
                          ? null
                          : col.update(x.id, { order: j + 1 }),
                      ),
                    ),
                  );
                }}
              >
                ↑
              </button>
              <button
                className="btn btn-ghost btn-xs px-1"
                title="Rename"
                onClick={() => {
                  const n = prompt('Component name', c.name)?.trim();
                  if (n && n !== c.name)
                    void act(() => col.update(c.id, { name: n }));
                }}
              >
                ✎
              </button>
              <button
                className="btn btn-ghost btn-xs px-1 text-error"
                title="Delete"
                onClick={() => {
                  if (
                    confirm(
                      `Delete component "${c.name}" and all its project scores and comments?`,
                    )
                  )
                    void act(() => col.delete(c.id));
                }}
              >
                ✕
              </button>
            </span>
          )}
        </div>
      ))}
      {editable && (
        <form
          className="flex gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            const n = name.trim();
            if (!n) return;
            void act(async () => {
              await col.create({
                assessment: assessment.id,
                name: n,
                order: components.length + 1,
                visible_to_student: true,
              });
              setName('');
            });
          }}
        >
          <input
            className="input input-xs w-32"
            placeholder="+ component"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button className="btn btn-xs" disabled={!name.trim()}>
            Add
          </button>
        </form>
      )}
    </div>
  );
}

function AssessmentDialog({
  assessment,
  onClose,
  onSaved,
}: {
  assessment: Assessment;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    name: assessment.name,
    max: assessment.max ? String(assessment.max) : '',
    description: assessment.description,
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await pb.collection('assessments').update(assessment.id, {
        name: form.name,
        max: form.max ? Number(form.max) : 0,
        description: form.description,
      });
      onSaved();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      className="modal"
      onClose={onClose}
    >
      <form onSubmit={submit} className="modal-box flex flex-col gap-3">
        <h3 className="text-lg font-bold">
          Edit {ownerLabel(assessment.owner)} · {assessment.kind} assessment
        </h3>
        {error && (
          <div className="alert alert-error alert-soft text-sm">{error}</div>
        )}
        <label className="flex flex-col gap-1">
          <span className="text-sm">
            Name (CSV columns are matched by this name)
          </span>
          <input
            className="input w-full"
            required
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm">Max (display only, empty = not shown)</span>
          <input
            className="input w-full"
            type="number"
            step="any"
            value={form.max}
            onChange={(e) => setForm({ ...form, max: e.target.value })}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-sm">Description (shown to students)</span>
          <textarea
            className="textarea w-full"
            rows={3}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </label>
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
