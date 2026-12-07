import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

import { ErrorAlert, OwnerTabs } from '../../components/OwnerTabs';
import { useUser } from '../../lib/auth';
import { downloadCsv } from '../../lib/csv';
import { useOwnerParam } from '../../lib/owner';
import {
  type PeerLevel,
  type PeerReview,
  type PeerRound,
  type User,
  canWrite,
  errMsg,
  pb,
} from '../../lib/pb';
import {
  useInvalidatePeer,
  usePeerReviews,
  usePeerRounds,
} from '../../lib/peer';
import { byStudentId, useRoster } from '../../lib/roster';
import { fmtNum } from '../../lib/scores';

export default function PeerPage() {
  const user = useUser();
  const [owner, setOwner] = useOwnerParam();
  const [params, setParams] = useSearchParams();
  const rounds = usePeerRounds();
  const invalidate = useInvalidatePeer();
  const [error, setError] = useState('');
  const editable = canWrite(user, owner);

  const ownerRounds = (rounds.data ?? []).filter((r) => r.owner === owner);
  const selected =
    ownerRounds.find((r) => r.id === params.get('round')) ?? ownerRounds[0];
  const select = (id: string) =>
    setParams(
      (p) => {
        p.set('round', id);
        return p;
      },
      { replace: true },
    );

  const update = useMutation({
    mutationFn: (v: { id: string; data: Partial<PeerRound> }) =>
      pb.collection('peer_rounds').update(v.id, v.data),
    onSuccess: () => invalidate(),
    onError: (e) => setError(errMsg(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => pb.collection('peer_rounds').delete(id),
    onSuccess: () => invalidate(),
    onError: (e) => setError(errMsg(e)),
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-2xl font-bold">Peer review</h1>
        <OwnerTabs
          owner={owner}
          onChange={setOwner}
          count={(o) => (rounds.data ?? []).filter((r) => r.owner === o).length}
        />
      </div>
      <p className="text-sm text-base-content/70">
        A round covers one instructor's projects. While a round is <b>active</b>
        , students review every current teammate (0–4 + optional comment) in one
        submission, and reviews are <b>final</b>. If a teammate joins later,
        only the newcomer needs reviewing. With the peer guard on, a student's
        scores stay locked until they have reviewed all teammates in every
        active round. Leave a round active to keep that incentive; use{' '}
        <b>Reset</b> in the matrix to let a student submit again.
      </p>

      <ErrorAlert error={error} onClose={() => setError('')} />
      {rounds.isLoading && <span className="loading loading-spinner" />}
      {rounds.error && (
        <div className="alert alert-error">{errMsg(rounds.error)}</div>
      )}

      {editable && (
        <NewRoundForm
          owner={owner}
          onSaved={(r) => {
            void invalidate();
            select(r.id);
          }}
        />
      )}

      {ownerRounds.length > 0 && (
        <div className="card bg-base-100 shadow-sm">
          <div className="card-body p-2">
            <table className="table table-sm">
              <tbody>
                {ownerRounds.map((r) => (
                  <tr
                    key={r.id}
                    className={r.id === selected?.id ? 'bg-base-200' : ''}
                  >
                    <td>
                      <button
                        className="link link-hover font-medium"
                        onClick={() => select(r.id)}
                      >
                        {r.title}
                      </button>
                    </td>
                    <td>
                      <span
                        className={`badge badge-sm ${r.is_open ? 'badge-success' : 'badge-ghost'}`}
                      >
                        {r.is_open ? 'active' : 'inactive'}
                      </span>
                    </td>
                    <td className="text-right whitespace-nowrap">
                      {editable && (
                        <>
                          <button
                            className="btn btn-xs"
                            disabled={update.isPending}
                            onClick={() => {
                              if (
                                r.is_open &&
                                !confirm(
                                  `Deactivate "${r.title}"? Students no longer see it, and it stops counting for the peer guard (students who have not reviewed get their scores back).`,
                                )
                              )
                                return;
                              update.mutate({
                                id: r.id,
                                data: { is_open: !r.is_open },
                              });
                            }}
                          >
                            {r.is_open ? 'Deactivate' : 'Activate'}
                          </button>{' '}
                          <button
                            className="btn btn-ghost btn-xs text-error"
                            disabled={remove.isPending}
                            onClick={() => {
                              if (
                                confirm(
                                  `Delete round "${r.title}" and all its reviews?`,
                                )
                              )
                                remove.mutate(r.id);
                            }}
                          >
                            Delete
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {!rounds.isLoading && ownerRounds.length === 0 && (
        <p className="text-base-content/60">No {owner} rounds yet.</p>
      )}

      {selected && (
        <RoundDetail key={selected.id} round={selected} editable={editable} />
      )}
    </div>
  );
}

function NewRoundForm({
  owner,
  onSaved,
}: {
  owner: string;
  onSaved: (r: PeerRound) => void;
}) {
  const [title, setTitle] = useState('');
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const r = await pb
        .collection('peer_rounds')
        .create<PeerRound>({ owner, title, is_open: false });
      setTitle('');
      onSaved(r);
    } catch (err) {
      setError(errMsg(err));
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-semibold">New {owner} round:</span>
      <input
        className="input input-sm w-80"
        placeholder={`${owner} project — final peer review`}
        required
        value={title}
        onChange={(e) => setTitle(e.target.value)}
      />
      <button className="btn btn-sm">Add (inactive)</button>
      {error && <span className="text-sm text-error">{error}</span>}
    </form>
  );
}

// ---------------------------------------------------------------------------

interface StudentRow {
  student: User;
  projectCode: string;
  required: number; // current teammates
  done: number; // of those, reviewed
  received: number[];
  given: number;
}

function RoundDetail({
  round,
  editable,
}: {
  round: PeerRound;
  editable: boolean;
}) {
  const r = useRoster();
  const reviews = usePeerReviews(round.id);
  const [showLevels, setShowLevels] = useState(false);
  const invalidate = useInvalidatePeer();
  const [resetError, setResetError] = useState('');
  const resetMut = useMutation({
    mutationFn: (s: User) =>
      pb.send(`/api/peer/rounds/${round.id}/reviews/${s.id}`, {
        method: 'DELETE',
      }),
    onSuccess: () => invalidate(),
    onError: (e) => setResetError(errMsg(e)),
  });
  const reset = (s: User) => {
    if (
      confirm(
        `Reset ${s.student_id} ${s.name}? All reviews this student gave in "${round.title}" are deleted and they must submit again.`,
      )
    )
      resetMut.mutate(s);
  };

  const owner = round.owner;
  const data = useMemo(() => {
    const studentById = new Map(r.students.map((s) => [s.id, s]));
    const review = new Map<string, PeerReview>(); // reviewer|reviewee
    const received = new Map<string, number[]>();
    const given = new Map<string, number>();
    for (const rv of reviews.data ?? []) {
      review.set(`${rv.reviewer}|${rv.reviewee}`, rv);
      received.set(rv.reviewee, [
        ...(received.get(rv.reviewee) ?? []),
        rv.score,
      ]);
      given.set(rv.reviewer, (given.get(rv.reviewer) ?? 0) + 1);
    }
    const projects = r.projects
      .filter((p) => p.owner === owner)
      .map((p) => ({
        project: p,
        members: (r.membersOf.get(p.id) ?? [])
          .map((m) => studentById.get(m.student))
          .filter((s): s is User => !!s)
          .sort(byStudentId),
      }));
    const rows: StudentRow[] = [];
    for (const { project, members } of projects) {
      for (const s of members) {
        const mates = members.filter((m) => m.id !== s.id);
        rows.push({
          student: s,
          projectCode: project.code,
          required: mates.length,
          done: mates.filter((m) => review.has(`${s.id}|${m.id}`)).length,
          received: received.get(s.id) ?? [],
          given: given.get(s.id) ?? 0,
        });
      }
    }
    rows.sort((a, b) => byStudentId(a.student, b.student));
    return { studentById, review, projects, rows };
  }, [r.students, r.projects, r.membersOf, reviews.data, owner]);

  if (r.isLoading || reviews.isLoading)
    return <span className="loading loading-spinner" />;
  if (r.error || reviews.error)
    return (
      <div className="alert alert-error">
        {errMsg(r.error || reviews.error)}
      </div>
    );

  const needed = data.rows.filter((x) => x.required > 0);
  const missing = needed.filter((x) => x.done < x.required);
  const noProject = r.unassigned[round.owner];

  const exportReviews = () => {
    const name = (id: string) => data.studentById.get(id);
    const projectCode = new Map(r.projects.map((p) => [p.id, p.code]));
    downloadCsv(`${round.owner}_peer_reviews.csv`, [
      [
        'project',
        'reviewer_id',
        'reviewer_name',
        'reviewee_id',
        'reviewee_name',
        'score',
        'comment',
        'updated',
      ],
      ...[...(reviews.data ?? [])]
        .sort(
          (a, b) =>
            (projectCode.get(a.project) ?? '').localeCompare(
              projectCode.get(b.project) ?? '',
            ) ||
            (name(a.reviewer)?.student_id ?? '').localeCompare(
              name(b.reviewer)?.student_id ?? '',
            ),
        )
        .map((rv) => [
          projectCode.get(rv.project) ?? '',
          name(rv.reviewer)?.student_id ?? '',
          name(rv.reviewer)?.name ?? '',
          name(rv.reviewee)?.student_id ?? '',
          name(rv.reviewee)?.name ?? '',
          String(rv.score),
          rv.comment,
          rv.updated,
        ]),
    ]);
  };
  const exportAverages = () =>
    downloadCsv(`${round.owner}_peer_averages.csv`, [
      [
        'student_id',
        'name',
        'section',
        'project',
        'reviews_received',
        'average_received',
        'teammates',
        'reviewed_teammates',
      ],
      ...data.rows.map((x) => [
        x.student.student_id,
        x.student.name,
        x.student.section,
        x.projectCode,
        String(x.received.length),
        x.received.length ? fmtNum(avg(x.received)) : '',
        String(x.required),
        String(x.done),
      ]),
    ]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-xl font-semibold">{round.title}</h2>
        <button className="btn btn-sm" onClick={() => setShowLevels((v) => !v)}>
          Levels
        </button>
        <button className="btn btn-sm" onClick={exportReviews}>
          Export reviews CSV
        </button>
        <button className="btn btn-sm" onClick={exportAverages}>
          Export averages CSV
        </button>
      </div>

      {showLevels && <LevelsEditor round={round} editable={editable} />}
      <ErrorAlert error={resetError} onClose={() => setResetError('')} />

      <div className="stats bg-base-100 shadow-sm">
        <div className="stat">
          <div className="stat-title">Students to review</div>
          <div className="stat-value">{needed.length}</div>
          <div className="stat-desc">in a project with ≥ 1 teammate</div>
        </div>
        <div className="stat">
          <div className="stat-title">Finished</div>
          <div className="stat-value text-success">
            {needed.length - missing.length}
          </div>
        </div>
        <div className="stat">
          <div className="stat-title">Not finished</div>
          <div className={`stat-value ${missing.length ? 'text-warning' : ''}`}>
            {missing.length}
          </div>
        </div>
        <div className="stat">
          <div className="stat-title">Reviews</div>
          <div className="stat-value">{reviews.data?.length ?? 0}</div>
        </div>
      </div>

      {noProject.length > 0 && (
        <div className="alert alert-soft">
          {noProject.length} students have no {round.owner} project: nothing is
          required from them in this round.
        </div>
      )}

      {missing.length > 0 && (
        <div className="card bg-base-100 shadow-sm">
          <div className="card-body py-4">
            <h3 className="font-semibold">
              Not finished{' '}
              <span className="text-warning">({missing.length})</span>
            </h3>
            <ul className="grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
              {missing.map((x) => (
                <li key={x.student.id} className="flex gap-2">
                  <span className="font-mono">{x.student.student_id}</span>
                  <span className="truncate">{x.student.name}</span>
                  <span className="ml-auto whitespace-nowrap text-base-content/60">
                    {x.projectCode} · {x.done}/{x.required}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="grid gap-3 lg:grid-cols-2">
        {data.projects
          .filter((p) => p.members.length > 0)
          .map(({ project, members }) => (
            <ProjectMatrix
              key={project.id}
              code={project.code}
              name={project.name}
              members={members}
              review={data.review}
              rows={data.rows}
              onReset={editable ? reset : undefined}
            />
          ))}
      </div>
    </div>
  );
}

const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

function ProjectMatrix({
  code,
  name,
  members,
  review,
  rows,
  onReset,
}: {
  code: string;
  name: string;
  members: User[];
  review: Map<string, PeerReview>;
  rows: StudentRow[];
  onReset?: (s: User) => void;
}) {
  const rowOf = new Map(rows.map((x) => [x.student.id, x]));
  const comments = members.flatMap((reviewer) =>
    members
      .map((reviewee) => review.get(`${reviewer.id}|${reviewee.id}`))
      .filter((rv): rv is PeerReview => !!rv && !!rv.comment)
      .map((rv) => ({ reviewer, reviewee: rv.reviewee, comment: rv.comment })),
  );
  const short = (s: User) => s.student_id.slice(-3);
  const byId = new Map(members.map((m) => [m.id, m]));

  return (
    <div className="card bg-base-100 shadow-sm">
      <div className="card-body gap-2 p-4">
        <div className="font-bold">
          {code}
          {name && (
            <span className="font-normal text-base-content/70"> · {name}</span>
          )}
        </div>
        {members.length < 2 ? (
          <p className="text-sm text-base-content/60">
            Only one member: nothing to review.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-xs">
              <thead>
                <tr>
                  <th>reviewer ↓ / reviewee →</th>
                  {members.map((m) => (
                    <th key={m.id} className="text-center" title={m.name}>
                      {short(m)}
                    </th>
                  ))}
                  <th className="text-right">done</th>
                  {onReset && <th />}
                </tr>
              </thead>
              <tbody>
                {members.map((reviewer) => {
                  const row = rowOf.get(reviewer.id);
                  return (
                    <tr key={reviewer.id}>
                      <td className="max-w-48 truncate" title={reviewer.name}>
                        <span className="font-mono">{short(reviewer)}</span>{' '}
                        {reviewer.name}
                      </td>
                      {members.map((reviewee) => {
                        if (reviewee.id === reviewer.id)
                          return (
                            <td key={reviewee.id} className="bg-base-200" />
                          );
                        const rv = review.get(`${reviewer.id}|${reviewee.id}`);
                        return (
                          <td
                            key={reviewee.id}
                            className="text-center"
                            title={rv?.comment || undefined}
                          >
                            {rv ? (
                              <>
                                {rv.score}
                                {rv.comment && (
                                  <sup className="text-info">*</sup>
                                )}
                              </>
                            ) : (
                              <span className="text-base-content/30">·</span>
                            )}
                          </td>
                        );
                      })}
                      <td
                        className={`text-right ${row && row.done < row.required ? 'text-warning' : 'text-success'}`}
                      >
                        {row?.done}/{row?.required}
                      </td>
                      {onReset && (
                        <td className="text-right">
                          {!!row?.given && (
                            <button
                              className="btn btn-ghost btn-xs text-error"
                              title="Delete this student's reviews in the round so they can submit again"
                              onClick={() => onReset(reviewer)}
                            >
                              Reset
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
                <tr className="font-semibold">
                  <td>average received</td>
                  {members.map((m) => {
                    const got = rowOf.get(m.id)?.received ?? [];
                    return (
                      <td key={m.id} className="text-center">
                        {got.length ? fmtNum(avg(got)) : ''}
                      </td>
                    );
                  })}
                  <td />
                  {onReset && <td />}
                </tr>
              </tbody>
            </table>
          </div>
        )}
        {comments.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-base-content/70">
              Comments ({comments.length})
            </summary>
            <ul className="mt-1 flex flex-col gap-1">
              {comments.map((c, i) => (
                <li key={i}>
                  <span className="font-mono text-base-content/60">
                    {short(c.reviewer)} → {short(byId.get(c.reviewee)!)}
                  </span>{' '}
                  <span className="whitespace-pre-line">{c.comment}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </div>
  );
}

function LevelsEditor({
  round,
  editable,
}: {
  round: PeerRound;
  editable: boolean;
}) {
  const invalidate = useInvalidatePeer();
  const [levels, setLevels] = useState<PeerLevel[]>(round.levels ?? []);
  const [msg, setMsg] = useState('');
  const save = useMutation({
    mutationFn: () => pb.collection('peer_rounds').update(round.id, { levels }),
    onSuccess: () => {
      setMsg('Saved.');
      void invalidate();
    },
    onError: (e) => setMsg(errMsg(e)),
  });
  const set = (score: number, v: Partial<PeerLevel>) =>
    setLevels((ls) => ls.map((l) => (l.score === score ? { ...l, ...v } : l)));

  return (
    <div className="card bg-base-100 shadow-sm">
      <div className="card-body gap-2 p-4">
        <h3 className="font-semibold">
          Level descriptions (shown to students in Thai)
        </h3>
        <table className="table table-sm">
          <thead>
            <tr>
              <th className="w-8">Score</th>
              <th>TH</th>
              <th>EN</th>
            </tr>
          </thead>
          <tbody>
            {levels.map((l) => (
              <tr key={l.score}>
                <td className="font-semibold">{l.score}</td>
                <td>
                  <input
                    className="input input-sm w-full"
                    value={l.th}
                    disabled={!editable}
                    onChange={(e) => set(l.score, { th: e.target.value })}
                  />
                </td>
                <td>
                  <input
                    className="input input-sm w-full"
                    value={l.en}
                    disabled={!editable}
                    onChange={(e) => set(l.score, { en: e.target.value })}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {editable && (
          <div className="flex items-center gap-2">
            <button
              className="btn btn-sm btn-primary"
              disabled={save.isPending}
              onClick={() => {
                setMsg('');
                save.mutate();
              }}
            >
              Save levels
            </button>
            <span className="text-xs text-base-content/60">
              An empty description falls back to the default text.
            </span>
            {msg && <span className="text-sm">{msg}</span>}
          </div>
        )}
      </div>
    </div>
  );
}
