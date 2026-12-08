import { useMemo, useState } from 'react';

import { downloadCsv } from '../../lib/csv';
import { type Owner, type ScoreOwner, errMsg } from '../../lib/pb';
import { useRoster } from '../../lib/roster';
import {
  fmtNum,
  useAllProjectScores,
  useAssessments,
  useComponents,
  useIndividualScores,
} from '../../lib/scores';

/** Tab-separated text, quoted where needed, so Excel pastes into columns. */
function toTsv(rows: string[][]): string {
  return rows
    .map((r) =>
      r
        .map((c) => (/[\t\n\r"]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c))
        .join('\t'),
    )
    .join('\r\n');
}

/**
 * The upload sheet built from live data (right column names, all students or
 * projects), to copy into Excel, fill in, save as CSV and upload.
 */
export default function PrepareSheet({
  kind,
  owner,
  assessmentName,
}: {
  kind: 'individual' | 'project';
  owner: ScoreOwner;
  /** project sheets: the assessment the columns belong to */
  assessmentName: string;
}) {
  const [fill, setFill] = useState(true);
  const [copied, setCopied] = useState('');
  const sheet =
    kind === 'individual' ? (
      <IndividualSheet owner={owner} fill={fill} onCopied={setCopied} />
    ) : (
      <ProjectSheet
        owner={owner as Owner} // project sheets are instructor-only
        assessmentName={assessmentName}
        fill={fill}
        onCopied={setCopied}
      />
    );

  return (
    <div className="card bg-base-100 shadow-sm">
      <div className="card-body gap-2 text-sm">
        <h2 className="font-semibold">1. Prepare the sheet</h2>
        <p>
          <b>Copy table</b>, paste into cell A1 of an empty Excel sheet, fill in
          or change values, then <b>Save As → CSV UTF-8</b> and upload it below.
          {kind === 'individual' &&
            ' To add a new assessment, add a column with its name. The name and section columns are for reference only and are ignored on upload.'}
          {kind === 'project' &&
            ' One row per project. Several comments in one cell: one per line (Alt+Enter). To add a component, add a column with its name (and optionally "<name> comment"). Edit the name column to rename projects (empty keeps the current name); the members column is for reference only.'}
        </p>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            className="checkbox checkbox-sm"
            checked={fill}
            onChange={(e) => setFill(e.target.checked)}
          />
          Fill in current values (unchanged cells show as &quot;unchanged&quot;
          on upload)
        </label>
        {sheet}
        {copied && <span className="text-success">{copied}</span>}
      </div>
    </div>
  );
}

function SheetTable({
  rows,
  filename,
  onCopied,
  children,
}: {
  rows: string[][];
  filename: string;
  onCopied: (msg: string) => void;
  children?: React.ReactNode;
}) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(toTsv(rows));
      onCopied(
        `Copied ${rows.length - 1} rows × ${rows[0].length} columns. Paste into Excel cell A1.`,
      );
    } catch (e) {
      onCopied(`Copy failed: ${errMsg(e)}. Use Download CSV instead.`);
    }
  };
  const [header, ...body] = rows;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <button className="btn btn-primary btn-sm" onClick={() => void copy()}>
          Copy table
        </button>
        <button
          className="btn btn-ghost btn-sm"
          onClick={() => downloadCsv(filename, rows)}
        >
          Download CSV
        </button>
        <span className="text-base-content/60">
          {body.length} rows × {header.length} columns
        </span>
      </div>
      <div className="max-h-80 overflow-auto rounded-box border border-base-300">
        <table className="table table-pin-rows table-xs w-max">
          <thead>
            <tr>
              {header.map((h, i) => (
                <th key={i} className="font-mono">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {body.map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className="max-w-64 truncate" title={c}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function IndividualSheet({
  owner,
  fill,
  onCopied,
}: {
  owner: ScoreOwner;
  fill: boolean;
  onCopied: (msg: string) => void;
}) {
  const r = useRoster();
  const assessments = useAssessments();
  const scores = useIndividualScores(owner);
  const [section, setSection] = useState('');

  const sections = useMemo(
    () => [...new Set(r.students.map((s) => s.section).filter(Boolean))].sort(),
    [r.students],
  );
  const cols = (assessments.data ?? []).filter(
    (a) => a.owner === owner && a.kind === 'individual',
  );

  if (r.isLoading || assessments.isLoading || scores.isLoading)
    return <span className="loading loading-spinner" />;
  const err = r.error || assessments.error || scores.error;
  if (err) return <div className="text-error">{errMsg(err)}</div>;

  const rows = [
    ['student_id', 'name', 'section', ...cols.map((a) => a.name)],
    ...r.students
      .filter((s) => !section || s.section === section)
      .map((s) => [
        s.student_id,
        s.name,
        s.section,
        ...cols.map((a) =>
          fill ? fmtNum(scores.data?.get(`${s.id}|${a.id}`)?.value) : '',
        ),
      ]),
  ];

  return (
    <SheetTable
      rows={rows}
      filename={`${owner}_individual_scores.csv`}
      onCopied={onCopied}
    >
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
    </SheetTable>
  );
}

function ProjectSheet({
  owner,
  assessmentName,
  fill,
  onCopied,
}: {
  owner: Owner;
  assessmentName: string;
  fill: boolean;
  onCopied: (msg: string) => void;
}) {
  const r = useRoster();
  const assessments = useAssessments();
  const components = useComponents();
  const scores = useAllProjectScores();

  const queries = [r, assessments, components, scores];
  if (queries.some((q) => q.isLoading))
    return <span className="loading loading-spinner" />;
  const err = queries.map((q) => q.error).find(Boolean);
  if (err) return <div className="text-error">{errMsg(err)}</div>;

  const assessment = (assessments.data ?? []).find(
    (a) =>
      a.owner === owner && a.kind === 'project' && a.name === assessmentName,
  );
  const comps = (assessment && components.data?.get(assessment.id)) ?? [];
  const projects = r.projects.filter((p) => p.owner === owner);
  const studentById = new Map(r.students.map((s) => [s.id, s]));

  const rows: string[][] = [
    [
      'project',
      'name',
      'members',
      ...comps.flatMap((c) => [c.name, `${c.name} comment`]),
    ],
  ];
  for (const p of projects) {
    const members = (r.membersOf.get(p.id) ?? [])
      .map((m) => studentById.get(m.student)?.student_id)
      .filter(Boolean)
      .sort()
      .join(' ');
    rows.push([
      p.code,
      p.name,
      members,
      ...comps.flatMap((c) => {
        const s = fill ? scores.data?.get(`${p.id}|${c.id}`) : undefined;
        return [s?.value ?? '', (s?.comments ?? []).join('\n')];
      }),
    ]);
  }

  return (
    <>
      {projects.length === 0 && (
        <p className="text-warning">
          No {owner} projects yet: create them first (admin: Projects page or
          the student CSV import).
        </p>
      )}
      {!assessment && (
        <p className="text-base-content/60">
          New assessment: add one column per component (e.g. ERPNext, ERPNext
          comment, NodeRED) after the members column.
        </p>
      )}
      {assessment && comps.length === 0 && (
        <p className="text-base-content/60">
          &quot;{assessment.name}&quot; has no components yet: add a column per
          component in Excel, or add them on the Assessments page first.
        </p>
      )}
      <SheetTable
        rows={rows}
        filename={`${owner}_${assessmentName || 'project'}_scores.csv`.replace(
          /[\\/:*?"<>|]/g,
          '-',
        )}
        onCopied={onCopied}
      />
    </>
  );
}
