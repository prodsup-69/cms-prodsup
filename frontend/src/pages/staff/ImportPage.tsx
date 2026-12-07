import { useState } from 'react';

import { downloadCsv, parseCsvFile } from '../../lib/csv';
import { errMsg, pb } from '../../lib/pb';
import { useInvalidateRoster } from '../../lib/roster';

const COLUMNS = [
  'student_id',
  'email',
  'name',
  'section',
  'NR_project',
  'AC_project',
  'SR_project',
] as const;

type Status = 'new' | 'changed' | 'unchanged' | 'error';

interface ImportResult {
  rows: {
    line: number;
    student_id: string;
    name: string;
    status: Status;
    changes: string[];
    errors: string[];
  }[];
  newProjects: string[] | null;
  summary: Record<Status, number>;
  committed: boolean;
}

const badge: Record<Status, string> = {
  new: 'badge-success',
  changed: 'badge-info',
  unchanged: 'badge-ghost',
  error: 'badge-error',
};

export default function ImportPage() {
  const invalidate = useInvalidateRoster();
  const [fileName, setFileName] = useState('');
  const [rows, setRows] = useState<Record<string, string>[] | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [filter, setFilter] = useState<Status | 'all'>('all');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const send = async (data: Record<string, string>[], commit: boolean) => {
    setBusy(true);
    setError('');
    try {
      const res = await pb.send<ImportResult>('/api/admin/roster/import', {
        method: 'POST',
        body: { rows: data, commit },
      });
      setResult(res);
      if (commit) await invalidate();
    } catch (e) {
      // a rejected commit still returns the per-row result
      const data = (e as { response?: ImportResult }).response;
      if (data?.rows) setResult(data);
      else setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (file: File | undefined) => {
    setResult(null);
    setRows(null);
    setError('');
    if (!file) return;
    setFileName(file.name);
    try {
      const { headers, rows } = await parseCsvFile(file);
      if (!headers.includes('student_id')) {
        throw new Error(
          `Missing "student_id" column. Found: ${headers.join(', ')}`,
        );
      }
      const unknown = headers.filter(
        (h) => !(COLUMNS as readonly string[]).includes(h),
      );
      if (unknown.length) {
        throw new Error(`Unknown columns: ${unknown.join(', ')}`);
      }
      setRows(rows);
      await send(rows, false);
    } catch (e) {
      setError(errMsg(e));
    }
  };

  const shown =
    result?.rows.filter((r) => filter === 'all' || r.status === filter) ?? [];
  const toWrite = result ? result.summary.new + result.summary.changed : 0;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">Import students &amp; projects</h1>

      <div className="card bg-base-100 shadow-sm">
        <div className="card-body gap-2 text-sm">
          <p>
            CSV columns: <code>{COLUMNS.join(',')}</code>. Students are matched
            by <code>student_id</code>. <b>Empty cells change nothing</b> (to
            add the AC rotation, upload just <code>student_id,AC_project</code>
            ). Missing projects are created. Nothing is written until you press{' '}
            <b>Commit</b>.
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
                downloadCsv('students_template.csv', [
                  [...COLUMNS],
                  [
                    '650610748',
                    'firstname_l@cmu.ac.th',
                    'ชื่อ นามสกุล',
                    '001',
                    'G26',
                    '',
                    '',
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
                  Committed: {toWrite} students written
                  {result.newProjects?.length
                    ? `, ${result.newProjects.length} projects created`
                    : ''}
                </span>
              ) : (
                <button
                  className="btn btn-primary btn-sm"
                  disabled={
                    busy || !rows || result.summary.error > 0 || toWrite === 0
                  }
                  onClick={() => rows && void send(rows, true)}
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
          {!!result.newProjects?.length && (
            <div className="text-sm">
              {result.committed ? 'Created' : 'Will create'} projects:{' '}
              {result.newProjects.join(', ')}
            </div>
          )}

          <div className="overflow-x-auto rounded-box bg-base-100 shadow-sm">
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>Line</th>
                  <th>Student ID</th>
                  <th>Name</th>
                  <th>Status</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.line}>
                    <td>{r.line}</td>
                    <td className="font-mono">{r.student_id}</td>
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
