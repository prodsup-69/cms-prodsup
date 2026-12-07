import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';

import { OwnerTabs } from '../../components/OwnerTabs';
import { useUser } from '../../lib/auth';
import { downloadCsv, parseCsvFile } from '../../lib/csv';
import { useOwnerParam } from '../../lib/owner';
import { type Owner, errMsg, pb } from '../../lib/pb';
import { useInvalidateScores } from '../../lib/scores';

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

const PROJECT_COLUMNS = [
  'project',
  'assessment',
  'component',
  'value',
  'comment',
] as const;

const badge: Record<Status, string> = {
  new: 'badge-success',
  changed: 'badge-info',
  unchanged: 'badge-ghost',
  error: 'badge-error',
};

export default function ScoreUploadPage() {
  const user = useUser();
  const [chosenOwner, setOwner] = useOwnerParam();
  // instructors upload only their own scores; admins pick
  const owner: Owner = user?.is_admin
    ? chosenOwner
    : (user?.instructor_code as Owner);
  const [params, setParams] = useSearchParams();
  const kind: Kind =
    params.get('kind') === 'project' ? 'project' : 'individual';
  const invalidate = useInvalidateScores();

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
        const missing = PROJECT_COLUMNS.filter(
          (c) => c !== 'comment' && c !== 'value' && !headers.includes(c),
        );
        if (missing.length) {
          throw new Error(
            `Missing columns: ${missing.join(', ')}. Found: ${headers.join(', ')}`,
          );
        }
        const unknown = headers.filter(
          (h) => !(PROJECT_COLUMNS as readonly string[]).includes(h),
        );
        if (unknown.length) {
          throw new Error(`Unknown columns: ${unknown.join(', ')}`);
        }
        data = { rows };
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
              {k}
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
          />
        ) : (
          <span className="badge badge-lg">{owner}</span>
        )}
      </div>

      <div className="card bg-base-100 shadow-sm">
        <div className="card-body gap-2 text-sm">
          {kind === 'individual' ? (
            <p>
              Wide format: <code>student_id</code> then one column per{' '}
              <b>{owner}</b> individual assessment, matched by name (e.g.{' '}
              <code>student_id,Quiz 1,Quiz 2,Attendance,Total</code>). Values
              must be numbers.
            </p>
          ) : (
            <p>
              Long format: <code>{PROJECT_COLUMNS.join(',')}</code>.{' '}
              <code>project</code> is the <b>{owner}</b> project code (G26).
              Repeat a (project, assessment, component) row to add more
              comments. Values may be numbers or letters (8.5, B+). Comments
              already stored are not added twice.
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
            <button
              className="btn btn-ghost btn-sm"
              onClick={() =>
                kind === 'individual'
                  ? downloadCsv(`${owner}_individual_template.csv`, [
                      ['student_id', 'Quiz 1', 'Quiz 2', 'Attendance', 'Total'],
                      ['650610748', '8', '7.5', '10', '85'],
                    ])
                  : downloadCsv(`${owner}_project_template.csv`, [
                      [...PROJECT_COLUMNS],
                      [
                        'G26',
                        'ERPNext/NodeRED',
                        'ERPNext',
                        'A',
                        'Good master data',
                      ],
                      ['G26', 'ERPNext/NodeRED', 'ERPNext', '', 'Missing BOM'],
                      [
                        'G26',
                        'ERPNext/NodeRED',
                        'NodeRED',
                        '8.5',
                        'Dashboard works',
                      ],
                    ])
              }
            >
              Download template
            </button>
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
