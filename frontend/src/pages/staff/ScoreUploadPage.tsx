import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';

import { OwnerTabs } from '../../components/OwnerTabs';
import { useUser } from '../../lib/auth';
import { parseCsvFile } from '../../lib/csv';
import { useOwnerParam } from '../../lib/owner';
import {
  OWNERS,
  type Owner,
  SCORE_OWNERS,
  type ScoreOwner,
  errMsg,
  ownerLabel,
  pb,
} from '../../lib/pb';
import { useAssessments, useInvalidateScores } from '../../lib/scores';
import PrepareSheet from './PrepareSheet';

type Kind = 'individual' | 'project';
type Status = 'new' | 'changed' | 'unchanged' | 'error';

interface ImportResult {
  rows: {
    line: number;
    key: string;
    name: string;
    status: Status;
    changes: string[];
    errors: string[];
  }[];
  missing: string[];
  createMissing: boolean;
  summary: Record<Status, number>;
  committed: boolean;
}

const NEW = '__new__';

const badge: Record<Status, string> = {
  new: 'badge-success',
  changed: 'badge-info',
  unchanged: 'badge-ghost',
  error: 'badge-error',
};

export default function ScoreUploadPage() {
  const user = useUser();
  const [params, setParams] = useSearchParams();
  const kind: Kind =
    params.get('kind') === 'project' ? 'project' : 'individual';
  // course scores are individual only
  const owners: readonly ScoreOwner[] =
    kind === 'project' ? OWNERS : SCORE_OWNERS;
  const [chosenOwner, setOwner] = useOwnerParam(owners);
  // instructors upload only their own scores; admins pick (course included)
  const owner: ScoreOwner = user?.is_admin
    ? chosenOwner
    : (user?.instructor_code as Owner);
  const invalidate = useInvalidateScores();
  const assessments = useAssessments();
  const projectAssessments = (assessments.data ?? []).filter(
    (a) => a.owner === owner && a.kind === 'project',
  );
  // project sheets hold one assessment: an existing one, or a new name
  const [picked, setPicked] = useState('');
  const [newName, setNewName] = useState('');
  const isNew = picked === NEW;
  const assessmentName = isNew
    ? newName.trim()
    : ((
        projectAssessments.find((a) => a.id === picked) ?? projectAssessments[0]
      )?.name ?? '');

  const [fileName, setFileName] = useState('');
  const [payload, setPayload] = useState<object | null>(null);
  const [createMissing, setCreateMissing] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [filter, setFilter] = useState<Status | 'all'>('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const reset = () => {
    setResult(null);
    setPayload(null);
    setFileName('');
    setError('');
    setCreateMissing(false);
  };

  const send = async (data: object, create: boolean, commit: boolean) => {
    setBusy(true);
    setError('');
    try {
      const res = await pb.send<ImportResult>(`/api/scores/import/${kind}`, {
        method: 'POST',
        body: { ...data, owner, createMissing: create, commit },
      });
      setResult(res);
      if (commit) await invalidate();
    } catch (e) {
      const data = (e as { response?: ImportResult }).response;
      if (data?.rows) setResult(data);
      else setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (file: File | undefined) => {
    reset();
    if (!file) return;
    setFileName(file.name);
    try {
      const { headers, rows } = await parseCsvFile(file);
      let data: object;
      if (kind === 'individual') {
        if (!headers.includes('student_id')) {
          throw new Error(
            `Missing "student_id" column. Found: ${headers.join(', ')}`,
          );
        }
        data = { columns: headers, rows };
      } else {
        if (!assessmentName) {
          throw new Error(
            'Pick the project assessment (or type a new name) first.',
          );
        }
        if (!headers.includes('project')) {
          throw new Error(
            `Missing "project" column. Found: ${headers.join(', ')}`,
          );
        }
        data = { assessment: assessmentName, columns: headers, rows };
      }
      setPayload(data);
      await send(data, false, false);
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const shown =
    result?.rows.filter((r) => filter === 'all' || r.status === filter) ?? [];
  const toWrite = result ? result.summary.new + result.summary.changed : 0;
  const needsCreate = !!result && result.missing.length > 0;
  const canCommit =
    !!result &&
    !!payload &&
    !busy &&
    result.summary.error === 0 &&
    (!needsCreate || createMissing) &&
    (toWrite > 0 || (needsCreate && createMissing));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-2xl font-bold">Upload scores</h1>
        <div role="tablist" className="tabs tabs-box">
          {(['individual', 'project'] as const).map((k) => (
            <button
              key={k}
              role="tab"
              className={`tab ${k === kind ? 'tab-active' : ''}`}
              onClick={() => {
                reset();
                setParams(
                  (p) => {
                    p.set('kind', k);
                    return p;
                  },
                  { replace: true },
                );
              }}
            >
              {k === 'individual'
                ? 'Individual scores CSV'
                : 'Project scores CSV'}
            </button>
          ))}
        </div>
        {user?.is_admin ? (
          <OwnerTabs
            owner={owner}
            onChange={(o) => {
              reset();
              setOwner(o);
            }}
            owners={owners}
          />
        ) : (
          <span className="badge badge-lg">{ownerLabel(owner)}</span>
        )}
      </div>

      {kind === 'project' && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-semibold">{owner} project assessment:</span>
          <select
            className="select select-sm w-64"
            value={
              isNew
                ? NEW
                : (projectAssessments.find((a) => a.name === assessmentName)
                    ?.id ?? '')
            }
            onChange={(e) => {
              reset();
              setPicked(e.target.value);
            }}
          >
            {projectAssessments.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
            <option value={NEW}>+ New assessment…</option>
          </select>
          {(isNew || projectAssessments.length === 0) && (
            <input
              className="input input-sm w-64"
              placeholder="New assessment name"
              value={newName}
              onChange={(e) => {
                reset();
                setPicked(NEW);
                setNewName(e.target.value);
              }}
            />
          )}
          <span className="text-base-content/60">
            One sheet = one assessment. Columns are its components.
          </span>
        </div>
      )}

      <PrepareSheet kind={kind} owner={owner} assessmentName={assessmentName} />

      <div className="card bg-base-100 shadow-sm">
        <div className="card-body gap-2 text-sm">
          <h2 className="font-semibold">2. Upload the CSV</h2>
          {kind === 'individual' ? (
            <p>
              Wide format: <code>student_id</code> then one column per{' '}
              <b>{ownerLabel(owner)}</b> individual assessment, matched by name
              (e.g. <code>student_id,Quiz 1,Quiz 2,Attendance,Total</code>).
              Values must be numbers. Columns <code>name</code>,{' '}
              <code>section</code> and <code>project</code> are ignored.
            </p>
          ) : (
            <p>
              Wide format for <b>{assessmentName || '(pick an assessment)'}</b>:{' '}
              <code>project</code> (the {owner} project code, e.g. G26), then
              one column per component (values may be numbers or letters: 8.5,
              B+), each optionally followed by a{' '}
              <code>&lt;component&gt; comment</code> column. Several comments in
              one cell: one per line (Alt+Enter in Excel). Comments already
              stored are not added twice. A non-empty <code>name</code> cell
              renames the project (empty keeps the current name); the{' '}
              <code>members</code> column is ignored.
            </p>
          )}
          <p>
            <b>Empty cells change nothing</b> (never delete). New assessments
            are created <b>hidden</b>: release them on the{' '}
            <Link to={`/staff/assessments?owner=${owner}`} className="link">
              Assessments
            </Link>{' '}
            page. Nothing is written until you press <b>Commit</b>.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="file"
              accept=".csv,text/csv"
              className="file-input file-input-sm"
              onChange={(e) => {
                void onFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        </div>
      </div>

      {error && (
        <div role="alert" className="alert alert-error alert-soft">
          {error}
        </div>
      )}
      {busy && <span className="loading loading-spinner" />}

      {result && (
        <>
          {needsCreate && !result.committed && (
            <div className="alert alert-warning alert-soft flex-col items-start text-sm">
              <div>
                Not found for {owner}: <b>{result.missing.join(', ')}</b>
              </div>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="checkbox checkbox-sm"
                  checked={createMissing}
                  onChange={(e) => setCreateMissing(e.target.checked)}
                />
                Create them on commit (hidden from students). Otherwise fix the
                names in the CSV.
              </label>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{fileName}</span>
            {(['all', 'new', 'changed', 'unchanged', 'error'] as const).map(
              (s) => (
                <button
                  key={s}
                  className={`btn btn-xs ${filter === s ? 'btn-active' : 'btn-ghost'}`}
                  onClick={() => setFilter(s)}
                >
                  {s} ({s === 'all' ? result.rows.length : result.summary[s]})
                </button>
              ),
            )}
            <div className="ml-auto flex gap-2">
              {result.committed ? (
                <span className="alert alert-success alert-soft py-1">
                  Committed: {toWrite} rows written
                  {result.missing.length
                    ? `, created ${result.missing.length} assessments/components`
                    : ''}
                </span>
              ) : (
                <button
                  className="btn btn-primary btn-sm"
                  disabled={!canCommit}
                  onClick={() =>
                    payload && void send(payload, createMissing, true)
                  }
                >
                  Commit {toWrite} rows
                </button>
              )}
            </div>
          </div>

          {result.summary.error > 0 && (
            <div className="alert alert-warning alert-soft text-sm">
              Fix the {result.summary.error} error rows in the CSV and upload
              again.
            </div>
          )}

          <div className="overflow-x-auto rounded-box bg-base-100 shadow-sm">
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>Line</th>
                  <th>{kind === 'individual' ? 'Student ID' : 'Cell'}</th>
                  <th>Name</th>
                  <th>Status</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={`${r.line}|${r.key}`}>
                    <td>{r.line}</td>
                    <td className="font-mono whitespace-nowrap">{r.key}</td>
                    <td>{r.name}</td>
                    <td>
                      <span className={`badge badge-sm ${badge[r.status]}`}>
                        {r.status}
                      </span>
                    </td>
                    <td>
                      {r.errors.map((e) => (
                        <div key={e} className="text-error">
                          {e}
                        </div>
                      ))}
                      {r.changes.map((c) => (
                        <div key={c}>{c}</div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
