import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';

import { ErrorAlert, OwnerTabs } from '../../components/OwnerTabs';
import RenameProjectDialog from '../../components/RenameProjectDialog';
import TopScrollbar from '../../components/TopScrollbar';
import { useUser } from '../../lib/auth';
import { downloadCsv } from '../../lib/csv';
import { useOwnerParam } from '../../lib/owner';
import {
  type Assessment,
  type AssessmentComponent,
  type IndividualScore,
  OWNERS,
  type Owner,
  type Project,
  type ProjectScore,
  SCORE_OWNERS,
  type ScoreOwner,
  type User,
  canWrite,
  errMsg,
  ownerLabel,
  pb,
} from '../../lib/pb';
import { useRoster } from '../../lib/roster';
import {
  type ScoreSum,
  fmtNum,
  scoreKeys,
  sumScores,
  useAssessments,
  useComponents,
  useIndividualScores,
  useProjectScores,
} from '../../lib/scores';
import AllScoresTable from './AllScoresTable';

export default function ScoresPage() {
  const user = useUser();
  const [params, setParams] = useSearchParams();
  const view =
    (['individual', 'project', 'all'] as const).find(
      (v) => v === params.get('view'),
    ) ?? 'individual';
  // course scores are individual only: the project view offers instructors
  const owners: readonly ScoreOwner[] =
    view === 'project' ? OWNERS : SCORE_OWNERS;
  const [owner, setOwner] = useOwnerParam(owners);
  const editable = canWrite(user, owner);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-2xl font-bold">Scores</h1>
        <div role="tablist" className="tabs tabs-box">
          {(['individual', 'project', 'all'] as const).map((v) => (
            <button
              key={v}
              role="tab"
              className={`tab ${v === view ? 'tab-active' : ''}`}
              onClick={() =>
                setParams(
                  (p) => {
                    p.set('view', v);
                    return p;
                  },
                  { replace: true },
                )
              }
            >
              {v}
            </button>
          ))}
        </div>
        {view !== 'all' && (
          <>
            <OwnerTabs owner={owner} onChange={setOwner} owners={owners} />
            <Link
              to={`/staff/upload?owner=${owner}&kind=${view}`}
              className="btn btn-sm"
            >
              Upload {view} CSV
            </Link>
          </>
        )}
      </div>
      {view === 'individual' && (
        <IndividualTable owner={owner} editable={editable} />
      )}
      {view === 'project' && (
        // useOwnerParam only returns an instructor here
        <ProjectGrid owner={owner as Owner} editable={editable} />
      )}
      {view === 'all' && <AllScoresTable />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Individual: students × assessments
// ---------------------------------------------------------------------------

function IndividualTable({
  owner,
  editable,
}: {
  owner: ScoreOwner;
  editable: boolean;
}) {
  const r = useRoster();
  const assessments = useAssessments();
  const scores = useIndividualScores(owner);
  const [q, setQ] = useState('');
  const [section, setSection] = useState('');
  const [error, setError] = useState('');

  const cols = (assessments.data ?? []).filter(
    (a) => a.owner === owner && a.kind === 'individual',
  );
  const sections = useMemo(
    () => [...new Set(r.students.map((s) => s.section).filter(Boolean))].sort(),
    [r.students],
  );
  const needle = q.trim().toLowerCase();
  const rows = r.students.filter(
    (s) =>
      (!section || s.section === section) &&
      (!needle ||
        s.student_id.includes(needle) ||
        s.name.toLowerCase().includes(needle)),
  );

  if (r.isLoading || assessments.isLoading || scores.isLoading)
    return <span className="loading loading-spinner" />;
  const err = r.error || assessments.error || scores.error;
  if (err) return <div className="alert alert-error">{errMsg(err)}</div>;

  const exportCsv = () => {
    const map = scores.data!;
    downloadCsv(`${owner}_individual_scores.csv`, [
      ['student_id', 'name', 'section', ...cols.map((a) => a.name)],
      ...rows.map((s) => [
        s.student_id,
        s.name,
        s.section,
        ...cols.map((a) => fmtNum(map.get(`${s.id}|${a.id}`)?.value)),
      ]),
    ]);
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <input
          className="input input-sm w-56"
          placeholder="Search ID or name"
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
        <span className="text-sm text-base-content/60">
          {rows.length} students
          {editable && ' · click a cell to edit, empty = delete'}
        </span>
        <button className="btn btn-ghost btn-sm ml-auto" onClick={exportCsv}>
          Export CSV
        </button>
      </div>

      <ErrorAlert error={error} onClose={() => setError('')} />

      {cols.length === 0 ? (
        <p className="text-base-content/60">
          No {ownerLabel(owner)} individual assessments yet.{' '}
          <Link to={`/staff/assessments?owner=${owner}`} className="link">
            Create one
          </Link>{' '}
          or upload a CSV.
        </p>
      ) : (
        <div className="max-h-[75vh] overflow-auto rounded-box bg-base-100 shadow-sm">
          <table className="table table-pin-rows table-pin-cols table-xs">
            <thead>
              <tr>
                <th>Student</th>
                <td>Sec</td>
                {cols.map((a) => (
                  <td key={a.id} className="text-center">
                    <AssessmentHeader a={a} />
                  </td>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.id} className="hover:bg-base-200">
                  <th className="font-normal whitespace-nowrap">
                    <span className="font-mono">{s.student_id}</span>{' '}
                    <span className="text-base-content/70">{s.name}</span>
                  </th>
                  <td>{s.section}</td>
                  {cols.map((a) => (
                    <td key={a.id} className="p-0 text-center">
                      <IndividualCell
                        owner={owner}
                        student={s}
                        assessment={a}
                        score={scores.data!.get(`${s.id}|${a.id}`)}
                        editable={editable}
                        onError={setError}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function AssessmentHeader({ a }: { a: Assessment }) {
  return (
    <span
      className={a.visible_to_student ? '' : 'opacity-50'}
      title={
        a.visible_to_student ? 'Visible to students' : 'Hidden from students'
      }
    >
      {a.name}
      {a.max ? (
        <span className="font-normal opacity-60"> /{fmtNum(a.max)}</span>
      ) : null}
      {!a.visible_to_student && ' 🚫'}
    </span>
  );
}

function IndividualCell({
  owner,
  student,
  assessment,
  score,
  editable,
  onError,
}: {
  owner: ScoreOwner;
  student: User;
  assessment: Assessment;
  score: IndividualScore | undefined;
  editable: boolean;
  onError: (m: string) => void;
}) {
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const text = fmtNum(score?.value);

  if (!editable) {
    return (
      <span className="block px-2" title={score?.note}>
        {text}
      </span>
    );
  }

  const save = async (el: HTMLInputElement) => {
    const v = el.value.trim();
    if (v === text) return;
    const n = Number(v);
    if (v !== '' && !Number.isFinite(n)) {
      onError(`"${v}" is not a number`);
      el.value = text;
      return;
    }
    setSaving(true);
    const col = pb.collection('individual_scores');
    try {
      let next: IndividualScore | undefined;
      if (v === '') {
        if (score) await col.delete(score.id);
      } else if (score) {
        next = await col.update<IndividualScore>(score.id, { value: n });
      } else {
        next = await col.create<IndividualScore>({
          student: student.id,
          assessment: assessment.id,
          value: n,
        });
      }
      qc.setQueryData<Map<string, IndividualScore>>(
        scoreKeys.individual(owner),
        (old) => {
          const m = new Map(old);
          const key = `${student.id}|${assessment.id}`;
          if (next) m.set(key, next);
          else m.delete(key);
          return m;
        },
      );
    } catch (e) {
      onError(errMsg(e));
      el.value = text;
    } finally {
      setSaving(false);
    }
  };

  return (
    <input
      key={text}
      defaultValue={text}
      inputMode="decimal"
      disabled={saving}
      title={score?.note}
      className="input input-ghost input-xs w-16 text-center"
      onBlur={(e) => void save(e.currentTarget)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          e.currentTarget.value = text;
          e.currentTarget.blur();
        }
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// Project: projects × components of one project assessment
// ---------------------------------------------------------------------------

function ProjectGrid({ owner, editable }: { owner: Owner; editable: boolean }) {
  const r = useRoster();
  const assessments = useAssessments();
  const components = useComponents();
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState<{
    project: Project;
    component: AssessmentComponent;
  } | null>(null);
  const [renaming, setRenaming] = useState<Project | null>(null);
  const [grading, setGrading] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [sort, setSort] = useState<'none' | 'desc' | 'asc'>('none');

  const projectAssessments = (assessments.data ?? []).filter(
    (a) => a.owner === owner && a.kind === 'project',
  );
  const assessment =
    projectAssessments.find((a) => a.id === params.get('a')) ??
    projectAssessments[0];
  const scores = useProjectScores(assessment?.id);
  const comps = (assessment && components.data?.get(assessment.id)) ?? [];
  const projects = r.projects.filter((p) => p.owner === owner);

  if (r.isLoading || assessments.isLoading || components.isLoading)
    return <span className="loading loading-spinner" />;
  const err = r.error || assessments.error || components.error || scores.error;
  if (err) return <div className="alert alert-error">{errMsg(err)}</div>;

  if (!assessment) {
    return (
      <p className="text-base-content/60">
        No {owner} project assessments yet.{' '}
        <Link to={`/staff/assessments?owner=${owner}`} className="link">
          Create one
        </Link>{' '}
        or upload a project CSV.
      </p>
    );
  }

  // Display-only totals: visible components only, so they match the student view.
  const visibleComps = comps.filter((c) => c.visible_to_student);
  const totals = new Map(
    projects.map((p) => [
      p.id,
      sumScores(
        visibleComps.map((c) => scores.data?.get(`${p.id}|${c.id}`)?.value),
      ),
    ]),
  );
  const sortKey = (p: Project) => {
    const t = totals.get(p.id)!;
    return t.numeric > 0 ? t.total : null;
  };
  const rows =
    sort === 'none'
      ? projects
      : [...projects].sort((a, b) => {
          const x = sortKey(a);
          const y = sortKey(b);
          if (x === null || y === null)
            return x === y ? 0 : x === null ? 1 : -1;
          return sort === 'desc' ? y - x : x - y;
        });
  // Averages over the projects that have a number (empty / letters skipped).
  const avg = (sum: number, n: number) =>
    n ? fmtNum(Math.round((sum / n) * 100) / 100) : '';
  const compAverage = (c: AssessmentComponent) => {
    const s = sumScores(
      projects.map((p) => scores.data?.get(`${p.id}|${c.id}`)?.value),
    );
    return avg(s.total, s.numeric);
  };
  const scored = [...totals.values()].filter((t) => t.numeric > 0);
  const totalAverage = avg(
    scored.reduce((s, t) => s + t.total, 0),
    scored.length,
  );
  const max = assessment.max;

  // Project and Total columns stay put while scrolling sideways. The Project
  // cell has a fixed width (w-56 = inner w-50 + table-sm padding) so Total
  // can be pinned right after it at left-56.
  const pinProject = 'sticky left-0 w-56 min-w-56 max-w-56 bg-base-100';
  const pinTotal =
    'sticky left-56 border-r border-base-300 bg-base-100 text-right whitespace-nowrap';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="select select-sm w-64"
          value={assessment.id}
          onChange={(e) =>
            setParams(
              (p) => {
                p.set('a', e.target.value);
                return p;
              },
              { replace: true },
            )
          }
        >
          {projectAssessments.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
              {a.visible_to_student ? '' : ' (hidden)'}
            </option>
          ))}
        </select>
        <span className="text-sm text-base-content/60">
          {projects.length} projects
          {editable &&
            ' · click a project to grade all its components, a cell to edit one'}
        </span>
      </div>

      {comps.length === 0 ? (
        <p className="text-base-content/60">
          This assessment has no components yet.{' '}
          <Link to={`/staff/assessments?owner=${owner}`} className="link">
            Add components
          </Link>
          .
        </p>
      ) : scores.isLoading ? (
        <span className="loading loading-spinner" />
      ) : (
        <div className="flex flex-col gap-1">
          <TopScrollbar target={box} />
          <div
            ref={box}
            className="max-h-[75vh] overflow-auto rounded-box bg-base-100 shadow-sm"
          >
            <table className="table table-pin-rows table-sm">
              <thead>
                <tr>
                  <th className={pinProject}>Project</th>
                  <th className={pinTotal}>
                    <button
                      type="button"
                      className="cursor-pointer hover:underline"
                      title="Visible components only. Click to sort."
                      onClick={() =>
                        setSort(
                          sort === 'none'
                            ? 'desc'
                            : sort === 'desc'
                              ? 'asc'
                              : 'none',
                        )
                      }
                    >
                      Total
                      {max ? (
                        <span className="font-normal opacity-60">
                          {' '}
                          /{fmtNum(max)}
                        </span>
                      ) : null}
                      {sort === 'desc' ? ' ↓' : sort === 'asc' ? ' ↑' : ''}
                    </button>
                  </th>
                  {comps.map((c) => (
                    <th
                      key={c.id}
                      className={c.visible_to_student ? '' : 'opacity-50'}
                    >
                      {c.name}
                      {!c.visible_to_student && ' 🚫'}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id} className="align-top">
                    <td
                      className={`${pinProject} ${editable ? 'cursor-pointer hover:bg-base-200' : ''}`}
                      title={
                        editable ? 'Click to grade this project' : undefined
                      }
                      onClick={() => editable && setGrading(p.id)}
                    >
                      <div className="w-50 truncate font-semibold">
                        {p.code}
                      </div>
                      <div
                        className="w-50 truncate text-xs text-base-content/60"
                        title={p.name}
                      >
                        {p.name} · {r.membersOf.get(p.id)?.length ?? 0} members
                      </div>
                    </td>
                    <td className={pinTotal}>
                      <TotalCell sum={totals.get(p.id)!} max={max} />
                    </td>
                    {comps.map((c) => {
                      const s = scores.data?.get(`${p.id}|${c.id}`);
                      return (
                        <td
                          key={c.id}
                          className={`min-w-40 ${editable ? 'cursor-pointer hover:bg-base-200' : ''}`}
                          onClick={() =>
                            editable && setEditing({ project: p, component: c })
                          }
                        >
                          <div className="font-semibold">{s?.value}</div>
                          <ul className="list-disc pl-4 text-xs text-base-content/70">
                            {(s?.comments ?? []).map((cm, i) => (
                              <li key={i}>{cm}</li>
                            ))}
                          </ul>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th className={pinProject}>Average</th>
                  <th className={pinTotal}>{totalAverage}</th>
                  {comps.map((c) => (
                    <th
                      key={c.id}
                      className={c.visible_to_student ? '' : 'opacity-50'}
                    >
                      {compAverage(c)}
                    </th>
                  ))}
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {grading && rows.some((p) => p.id === grading) && (
        <ProjectGradeDialog
          assessment={assessment}
          comps={comps}
          order={rows}
          projectId={grading}
          onNavigate={setGrading}
          members={(p) => r.membersOf.get(p.id)?.length ?? 0}
          scores={scores.data}
          onRename={setRenaming}
          onClose={() => setGrading(null)}
        />
      )}
      {editing && (
        <ProjectCellDialog
          assessment={assessment}
          project={editing.project}
          component={editing.component}
          score={scores.data?.get(
            `${editing.project.id}|${editing.component.id}`,
          )}
          onClose={() => setEditing(null)}
        />
      )}
      {renaming && (
        <RenameProjectDialog
          project={renaming}
          onClose={() => setRenaming(null)}
        />
      )}
    </div>
  );
}

/**
 * Grade one project on every component of the assessment, one under the other.
 * Built for live presentations: each field saves when it loses focus, and the
 * modal keeps the rest of the grid out of reach. Prev / Next step through the
 * projects in the grid's current order.
 */
function ProjectGradeDialog({
  assessment,
  comps,
  order,
  projectId,
  onNavigate,
  members,
  scores,
  onRename,
  onClose,
}: {
  assessment: Assessment;
  comps: AssessmentComponent[];
  order: Project[];
  projectId: string;
  onNavigate: (id: string) => void;
  members: (p: Project) => number;
  scores: Map<string, ProjectScore> | undefined;
  onRename: (p: Project) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Saves in flight, and the fields whose last save failed (by cell key).
  const pending = useRef(new Set<Promise<boolean>>());
  const [saving, setSaving] = useState(0);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const failures = useRef(new Map<string, string>());
  // a copy of failures for rendering (the ref is read right after awaiting)
  const [failed, setFailed] = useState(new Map<string, string>());
  const showFailures = () => setFailed(new Map(failures.current));

  const index = order.findIndex((p) => p.id === projectId);
  const project = order[index];
  const prev = order[index - 1];
  const next = order[index + 1];

  const visibleComps = comps.filter((c) => c.visible_to_student);
  const total = sumScores(
    visibleComps.map((c) => scores?.get(`${project.id}|${c.id}`)?.value),
  );

  const track = (key: string, label: string, p: Promise<boolean>) => {
    pending.current.add(p);
    setSaving(pending.current.size);
    p.then(
      (changed) => {
        if (failures.current.delete(key)) showFailures();
        if (changed) setSavedAt(new Date());
      },
      (err) => {
        failures.current.set(key, `${label}: ${errMsg(err)}`);
        showFailures();
      },
    ).finally(() => {
      pending.current.delete(p);
      setSaving(pending.current.size);
    });
  };

  /** Save the focused field, wait for every save, then leave if all went well. */
  const leave = async (then: () => void) => {
    (document.activeElement as HTMLElement | null)?.blur();
    await Promise.allSettled([...pending.current]);
    if (
      failures.current.size > 0 &&
      !confirm('Some fields could not be saved and will be lost. Leave anyway?')
    )
      return;
    failures.current.clear();
    showFailures();
    then();
  };

  const go = (p: Project | undefined) =>
    p &&
    void leave(() => {
      onNavigate(p.id);
      box.current?.scrollTo({ top: 0 });
    });

  return (
    <dialog
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      className="modal"
      onCancel={(e) => {
        // Esc: save the field being typed in before closing
        e.preventDefault();
        void leave(onClose);
      }}
    >
      <div className="modal-box flex max-h-[90vh] max-w-2xl flex-col gap-0 overflow-hidden p-0">
        <div className="flex flex-col gap-1 border-b border-base-300 p-4">
          <div className="flex items-start gap-2">
            <div className="mr-auto min-w-0">
              <h3 className="flex items-center gap-1 text-lg font-bold">
                <span>
                  {project.owner}-{project.code}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-xs"
                  title="Rename project"
                  onClick={() => onRename(project)}
                >
                  ✏️
                </button>
              </h3>
              <div className="truncate text-sm text-base-content/60">
                {project.name} · {members(project)} members
              </div>
            </div>
            <div className="join">
              <button
                type="button"
                className="btn join-item btn-sm"
                disabled={!prev}
                title={prev ? `${prev.owner}-${prev.code}` : undefined}
                onClick={() => go(prev)}
              >
                ← Prev
              </button>
              <span className="btn join-item pointer-events-none btn-sm font-normal">
                {index + 1} / {order.length}
              </span>
              <button
                type="button"
                className="btn join-item btn-sm"
                disabled={!next}
                title={next ? `${next.owner}-${next.code}` : undefined}
                onClick={() => go(next)}
              >
                Next →
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between text-sm">
            <span className="text-base-content/70">{assessment.name}</span>
            <span className="flex items-center gap-2">
              Total
              <TotalCell sum={total} max={assessment.max} />
              {assessment.max ? (
                <span className="text-base-content/60">
                  / {fmtNum(assessment.max)}
                </span>
              ) : null}
            </span>
          </div>
        </div>

        <div
          ref={box}
          className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4"
        >
          {comps.map((c, i) => {
            const key = `${project.id}|${c.id}`;
            return (
              <GradeField
                key={key}
                cellKey={key}
                assessmentId={assessment.id}
                project={project}
                component={c}
                score={scores?.get(key)}
                autoFocus={i === 0}
                failed={failed.has(key)}
                track={track}
              />
            );
          })}
        </div>

        <div className="flex flex-col gap-2 border-t border-base-300 p-4">
          {[...failed.values()].map((m) => (
            <div key={m} className="alert alert-error alert-soft py-2 text-sm">
              {m}
            </div>
          ))}
          <div className="flex items-center gap-2">
            <span className="mr-auto text-xs text-base-content/60">
              {saving > 0 ? (
                <>
                  <span className="loading loading-spinner loading-xs" />{' '}
                  Saving…
                </>
              ) : savedAt ? (
                `Saved ${savedAt.toLocaleTimeString()}`
              ) : (
                'Each field saves when you leave it · Enter jumps to the next value'
              )}
            </span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => void leave(onClose)}
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </dialog>
  );
}

/** One component's value and comments inside ProjectGradeDialog. */
function GradeField({
  cellKey,
  assessmentId,
  project,
  component,
  score,
  autoFocus,
  failed,
  track,
}: {
  cellKey: string;
  assessmentId: string;
  project: Project;
  component: AssessmentComponent;
  score: ProjectScore | undefined;
  autoFocus: boolean;
  failed: boolean;
  track: (key: string, label: string, p: Promise<boolean>) => void;
}) {
  const qc = useQueryClient();
  const [value, setValue] = useState(score?.value ?? '');
  const [comments, setComments] = useState<string[]>(
    score?.comments?.length ? score.comments : [''],
  );
  const [focusLast, setFocusLast] = useState(false);
  // Refs so a save always sends the latest text, and saves run one at a time
  // (a create must finish before the next save can update that record).
  const draft = useRef({ value, comments });
  const recordId = useRef(score?.id);
  const snapshot = (v: string, cs: string[]) =>
    JSON.stringify([v.trim(), cs.map((c) => c.trim()).filter(Boolean)]);
  const lastSaved = useRef(snapshot(score?.value ?? '', score?.comments ?? []));
  const chain = useRef<Promise<unknown>>(Promise.resolve());

  const update = (v: string, cs: string[]) => {
    draft.current = { value: v, comments: cs };
    setValue(v);
    setComments(cs);
  };

  const save = () => {
    const run = async () => {
      const v = draft.current.value.trim();
      const clean = draft.current.comments.map((c) => c.trim()).filter(Boolean);
      const snap = snapshot(v, clean);
      if (snap === lastSaved.current) return false;
      const col = pb.collection('project_scores');
      let rec: ProjectScore | undefined;
      if (!v && clean.length === 0) {
        if (recordId.current) await col.delete(recordId.current);
        recordId.current = undefined;
      } else if (recordId.current) {
        rec = await col.update<ProjectScore>(recordId.current, {
          value: v,
          comments: clean,
        });
      } else {
        rec = await col.create<ProjectScore>({
          project: project.id,
          component: component.id,
          value: v,
          comments: clean,
        });
        recordId.current = rec.id;
      }
      lastSaved.current = snap;
      qc.setQueryData<Map<string, ProjectScore>>(
        scoreKeys.project(assessmentId),
        (old) => {
          const m = new Map(old);
          if (rec) m.set(cellKey, rec);
          else m.delete(cellKey);
          return m;
        },
      );
      void qc.invalidateQueries({ queryKey: ['project_scores', 'all'] });
      return true;
    };
    const p = chain.current.then(run);
    chain.current = p.catch(() => {});
    track(cellKey, component.name, p);
  };

  return (
    <div
      className={`flex flex-col gap-1 rounded-box border p-3 ${failed ? 'border-error' : 'border-base-300'}`}
    >
      <label className="flex items-center gap-3">
        <span
          className={`mr-auto font-semibold ${component.visible_to_student ? '' : 'opacity-60'}`}
        >
          {component.name}
          {!component.visible_to_student && (
            <span className="font-normal text-xs"> 🚫 hidden</span>
          )}
        </span>
        <input
          className="input input-sm w-32 text-right"
          data-grade-value
          value={value}
          maxLength={50}
          placeholder="value"
          autoFocus={autoFocus}
          onChange={(e) => update(e.target.value, draft.current.comments)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            const all = [
              ...(e.currentTarget
                .closest('dialog')
                ?.querySelectorAll<HTMLInputElement>('[data-grade-value]') ??
                []),
            ];
            const nextInput = all[all.indexOf(e.currentTarget) + 1];
            if (nextInput) nextInput.focus();
            else e.currentTarget.blur();
          }}
        />
      </label>
      {comments.map((c, i) => (
        <div key={i} className="flex gap-1">
          <textarea
            className="textarea textarea-sm min-h-0 w-full"
            rows={1}
            placeholder="comment"
            value={c}
            autoFocus={focusLast && i === comments.length - 1}
            onChange={(e) =>
              update(
                draft.current.value,
                draft.current.comments.map((x, j) =>
                  j === i ? e.target.value : x,
                ),
              )
            }
            onBlur={save}
          />
          <button
            type="button"
            className="btn btn-ghost btn-sm text-error"
            title="Remove comment"
            tabIndex={-1}
            onClick={() => {
              update(
                draft.current.value,
                draft.current.comments.filter((_, j) => j !== i),
              );
              save();
            }}
          >
            ✕
          </button>
        </div>
      ))}
      <button
        type="button"
        className="btn btn-ghost btn-xs self-start"
        tabIndex={-1}
        onClick={() => {
          setFocusLast(true);
          update(draft.current.value, [...draft.current.comments, '']);
        }}
      >
        + comment
      </button>
    </div>
  );
}

/** Sum of the visible components, with warnings for gaps and over-max. */
function TotalCell({ sum, max }: { sum: ScoreSum; max: number }) {
  const count = sum.numeric + sum.bad + sum.empty;
  if (sum.numeric === 0 && sum.bad === 0) {
    return <span className="text-base-content/40">–</span>;
  }
  const over = !!max && sum.total > max;
  return (
    <div className="flex flex-col items-end">
      <span
        className={`font-semibold ${over ? 'text-error' : ''}`}
        title={over ? `Over the max of ${fmtNum(max)}` : undefined}
      >
        {sum.bad > 0 && (
          <span
            className="mr-1 cursor-help text-warning"
            title={`${sum.bad} non-numeric value${sum.bad > 1 ? 's' : ''} ignored`}
          >
            ⚠
          </span>
        )}
        {fmtNum(sum.total)}
      </span>
      {sum.empty > 0 && (
        <span
          className="text-xs text-base-content/50"
          title="Components with a value / visible components"
        >
          ({count - sum.empty}/{count})
        </span>
      )}
    </div>
  );
}

function ProjectCellDialog({
  assessment,
  project,
  component,
  score,
  onClose,
}: {
  assessment: Assessment;
  project: Project;
  component: AssessmentComponent;
  score: ProjectScore | undefined;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const [value, setValue] = useState(score?.value ?? '');
  const [comments, setComments] = useState<string[]>(
    score?.comments?.length ? score.comments : [''],
  );
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    const clean = comments.map((c) => c.trim()).filter(Boolean);
    const col = pb.collection('project_scores');
    try {
      if (!value.trim() && clean.length === 0) {
        if (score) await col.delete(score.id);
      } else if (score) {
        await col.update(score.id, { value: value.trim(), comments: clean });
      } else {
        await col.create({
          project: project.id,
          component: component.id,
          value: value.trim(),
          comments: clean,
        });
      }
      // this assessment's grid and the "all" table
      await qc.invalidateQueries({ queryKey: ['project_scores'] });
      onClose();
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
          {project.owner}-{project.code} · {assessment.name} › {component.name}
        </h3>
        {error && (
          <div className="alert alert-error alert-soft text-sm">{error}</div>
        )}
        <label className="flex flex-col gap-1">
          <span className="text-sm">
            Value (number or letter, e.g. 8.5, B+)
          </span>
          <input
            className="input w-40"
            value={value}
            maxLength={50}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-sm">Comments</span>
          {comments.map((c, i) => (
            <div key={i} className="flex gap-1">
              <textarea
                className="textarea textarea-sm w-full"
                rows={2}
                value={c}
                onChange={(e) =>
                  setComments(
                    comments.map((x, j) => (j === i ? e.target.value : x)),
                  )
                }
              />
              <button
                type="button"
                className="btn btn-ghost btn-sm text-error"
                onClick={() => setComments(comments.filter((_, j) => j !== i))}
              >
                ✕
              </button>
            </div>
          ))}
          <button
            type="button"
            className="btn btn-ghost btn-sm self-start"
            onClick={() => setComments([...comments, ''])}
          >
            + comment
          </button>
        </div>
        <p className="text-xs text-base-content/60">
          Empty value and no comments deletes this cell.
        </p>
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
