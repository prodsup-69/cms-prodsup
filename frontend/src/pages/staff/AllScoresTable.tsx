import { useMemo, useState } from 'react';

import { downloadCsv } from '../../lib/csv';
import {
  SCORE_OWNERS,
  type ScoreOwner,
  type User,
  errMsg,
  ownerLabel,
} from '../../lib/pb';
import { useRoster } from '../../lib/roster';
import {
  fmtNum,
  useAllProjectScores,
  useAssessments,
  useComponents,
  useIndividualScores,
} from '../../lib/scores';

/** One column of the wide table. */
interface Col {
  key: string;
  owner: ScoreOwner;
  label: string;
  hidden: boolean; // not visible to students
  /** cell text (and tooltip) for a student */
  get: (s: User) => { text: string; title?: string };
}

/**
 * Every score of every student in one wide, read-only table:
 * per instructor → project code, individual assessments, project components
 * (the value of the student's project).
 */
export default function AllScoresTable() {
  const r = useRoster();
  const assessments = useAssessments();
  const components = useComponents();
  // one query per owner, shared with the individual view's cache
  const nr = useIndividualScores('NR');
  const ac = useIndividualScores('AC');
  const sr = useIndividualScores('SR');
  const course = useIndividualScores('COURSE');
  const projectScores = useAllProjectScores();
  const [scope, setScope] = useState<ScoreOwner | 'all'>('all');
  const [q, setQ] = useState('');
  const [section, setSection] = useState('');

  const indiv = useMemo(
    () => ({ COURSE: course.data, NR: nr.data, AC: ac.data, SR: sr.data }),
    [course.data, nr.data, ac.data, sr.data],
  );

  const cols = useMemo(() => {
    const out: Col[] = [];
    const owners = scope === 'all' ? SCORE_OWNERS : [scope];
    for (const owner of owners) {
      // course scores are individual only: no project column
      const projectOf = (s: User) => {
        const m =
          owner === 'COURSE' ? undefined : r.memberOf.get(s.id)?.[owner];
        return m ? r.projectById.get(m.project) : undefined;
      };
      if (owner !== 'COURSE') {
        out.push({
          key: `${owner}|project`,
          owner,
          label: 'Project',
          hidden: false,
          get: (s) => ({ text: projectOf(s)?.code ?? '' }),
        });
      }
      const list = (assessments.data ?? []).filter((a) => a.owner === owner);
      for (const a of list.filter((a) => a.kind === 'individual')) {
        out.push({
          key: a.id,
          owner,
          label: a.max ? `${a.name} /${fmtNum(a.max)}` : a.name,
          hidden: !a.visible_to_student,
          get: (s) => {
            const sc = indiv[owner]?.get(`${s.id}|${a.id}`);
            return { text: fmtNum(sc?.value), title: sc?.note || undefined };
          },
        });
      }
      for (const a of list.filter((a) => a.kind === 'project')) {
        for (const c of components.data?.get(a.id) ?? []) {
          out.push({
            key: c.id,
            owner,
            label: `${a.name} › ${c.name}`,
            hidden: !a.visible_to_student || !c.visible_to_student,
            get: (s) => {
              const p = projectOf(s);
              const sc = p && projectScores.data?.get(`${p.id}|${c.id}`);
              return {
                text: sc?.value ?? '',
                title: sc?.comments?.length
                  ? sc.comments.join('\n')
                  : undefined,
              };
            },
          });
        }
      }
    }
    return out;
  }, [
    scope,
    r.memberOf,
    r.projectById,
    assessments.data,
    components.data,
    indiv,
    projectScores.data,
  ]);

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

  const queries = [
    r,
    assessments,
    components,
    course,
    nr,
    ac,
    sr,
    projectScores,
  ];
  if (queries.some((x) => x.isLoading))
    return <span className="loading loading-spinner" />;
  const err = queries.map((x) => x.error).find(Boolean);
  if (err) return <div className="alert alert-error">{errMsg(err)}</div>;

  // header groups: consecutive columns of the same owner
  const groups = (scope === 'all' ? SCORE_OWNERS : [scope])
    .map((o) => ({
      owner: o,
      span: cols.filter((c) => c.owner === o).length,
    }))
    // e.g. no course assessments yet
    .filter((g) => g.span > 0);

  const exportCsv = () =>
    downloadCsv(`all_scores${scope === 'all' ? '' : `_${scope}`}.csv`, [
      [
        'student_id',
        'name',
        'section',
        ...cols.map((c) => `${ownerLabel(c.owner)} ${c.label}`),
      ],
      ...rows.map((s) => [
        s.student_id,
        s.name,
        s.section,
        ...cols.map((c) => c.get(s).text),
      ]),
    ]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <select
          className="select select-sm w-40"
          value={scope}
          onChange={(e) => setScope(e.target.value as ScoreOwner | 'all')}
        >
          <option value="all">All (course + instructors)</option>
          {SCORE_OWNERS.map((o) => (
            <option key={o} value={o}>
              {ownerLabel(o)} only
            </option>
          ))}
        </select>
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
          {rows.length} students · {cols.length} columns · read-only (hover a
          project cell for comments, 🚫 = hidden from students)
        </span>
        <button className="btn btn-ghost btn-sm ml-auto" onClick={exportCsv}>
          Export CSV
        </button>
      </div>

      {/* scrolls both ways; header rows and the student column stay pinned */}
      <div className="max-h-[75vh] overflow-auto rounded-box bg-base-100 shadow-sm">
        <table className="table table-xs w-max">
          <thead className="sticky top-0 z-20 bg-base-100">
            <tr>
              <th
                rowSpan={2}
                className="sticky left-0 z-30 bg-base-100 align-bottom"
              >
                Student
              </th>
              <th rowSpan={2} className="align-bottom">
                Sec
              </th>
              {groups.map((g) => (
                <th
                  key={g.owner}
                  colSpan={g.span}
                  className="border-l border-base-300 text-center text-sm"
                >
                  {ownerLabel(g.owner)}
                </th>
              ))}
            </tr>
            <tr>
              {cols.map((c, i) => (
                <th
                  key={c.key}
                  className={`max-w-40 text-center font-medium whitespace-normal ${
                    i === 0 || cols[i - 1].owner !== c.owner
                      ? 'border-l border-base-300'
                      : ''
                  } ${c.hidden ? 'opacity-50' : ''}`}
                >
                  {c.label}
                  {c.hidden && ' 🚫'}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id} className="hover:bg-base-200">
                <th className="sticky left-0 z-10 bg-base-100 font-normal whitespace-nowrap">
                  <span className="font-mono">{s.student_id}</span>{' '}
                  <span className="text-base-content/70">{s.name}</span>
                </th>
                <td>{s.section}</td>
                {cols.map((c, i) => {
                  const v = c.get(s);
                  return (
                    <td
                      key={c.key}
                      title={v.title}
                      className={`text-center whitespace-nowrap ${
                        i === 0 || cols[i - 1].owner !== c.owner
                          ? 'border-l border-base-300'
                          : ''
                      } ${v.title ? 'underline decoration-dotted' : ''}`}
                    >
                      {v.text}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
