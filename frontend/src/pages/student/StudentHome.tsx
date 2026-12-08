import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';

import { useUser } from '../../lib/auth';
import { errMsg, pb } from '../../lib/pb';
import { fmtNum, sumScores } from '../../lib/scores';

interface MyScores {
  status: {
    unlocked: boolean;
    evalGuard: boolean;
    evalOK: boolean;
    peerGuard: boolean;
    peerOK: boolean;
  };
  owners: {
    owner: string;
    instructorName: string;
    individual: {
      name: string;
      max: number;
      description: string;
      value: number | null;
      note: string;
    }[];
    projects: {
      code: string;
      name: string;
      assessments: {
        name: string;
        max: number;
        description: string;
        components: { name: string; value: string; comments: string[] }[];
      }[];
    }[];
  }[];
}

export default function StudentHome() {
  const user = useUser();
  const q = useQuery({
    queryKey: ['me', 'scores'],
    queryFn: () => pb.send<MyScores>('/api/me/scores', {}),
  });

  return (
    <div className="flex flex-col gap-4">
      {user && !user.password_set && (
        <div role="alert" className="alert alert-info alert-soft">
          <span>ตั้งรหัสผ่านไว้ ครั้งต่อไปจะเข้าสู่ระบบได้ทันทีโดยไม่ต้องรอรหัสทางอีเมล</span>
          <Link to="/set-password" className="btn btn-sm">
            ตั้งรหัสผ่าน
          </Link>
        </div>
      )}

      <div className="flex items-end justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">คะแนนของฉัน</h1>
          <p className="text-sm text-base-content/70">
            {user?.name} ({user?.student_id})
          </p>
        </div>
        <button
          className="btn btn-ghost btn-sm"
          disabled={q.isFetching}
          onClick={() => void q.refetch()}
        >
          รีเฟรช
        </button>
      </div>

      {q.isLoading && <span className="loading loading-spinner" />}
      {q.error && (
        <div className="alert alert-error alert-soft">{errMsg(q.error)}</div>
      )}
      {q.data &&
        (q.data.status.unlocked ? (
          <ScoreTabs owners={q.data.owners} />
        ) : (
          <LockChecklist status={q.data.status} />
        ))}
    </div>
  );
}

function LockChecklist({ status }: { status: MyScores['status'] }) {
  const items = [
    status.evalGuard && {
      label: 'ส่งหลักฐานการประเมินอาจารย์และกระบวนวิชา',
      done: status.evalOK,
    },
    status.peerGuard && {
      label: 'ประเมินเพื่อนร่วมกลุ่ม (peer review)',
      done: status.peerOK,
      to: '/me/peer',
    },
  ].filter((x) => !!x) as { label: string; done: boolean; to?: string }[];

  return (
    <div className="card bg-base-100 shadow-sm">
      <div className="card-body">
        <h2 className="card-title">🔒 ยังดูคะแนนไม่ได้</h2>
        <p className="text-base-content/70">
          ทำรายการด้านล่างให้ครบก่อน แล้วคะแนนจะแสดงที่หน้านี้
        </p>
        <ul className="flex flex-col gap-2">
          {items.map((it) => (
            <li key={it.label} className="flex items-center gap-2">
              <span
                className={`badge ${it.done ? 'badge-success' : 'badge-warning'}`}
              >
                {it.done ? 'เสร็จแล้ว' : 'ยังไม่เสร็จ'}
              </span>
              {it.to && !it.done ? (
                <Link to={it.to} className="link">
                  {it.label}
                </Link>
              ) : (
                it.label
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function ScoreTabs({ owners }: { owners: MyScores['owners'] }) {
  const [active, setActive] = useState(0);

  if (owners.length === 0) {
    return (
      <div className="card bg-base-100 shadow-sm">
        <div className="card-body text-base-content/70">ยังไม่มีคะแนนที่ประกาศ</div>
      </div>
    );
  }
  const o = owners[Math.min(active, owners.length - 1)];

  return (
    <div className="flex flex-col gap-3">
      <div role="tablist" className="tabs tabs-box">
        {owners.map((x, i) => (
          <button
            key={x.owner}
            role="tab"
            className={`tab ${x === o ? 'tab-active' : ''}`}
            onClick={() => setActive(i)}
          >
            {x.owner === 'COURSE'
              ? 'ภาพรวมรายวิชา'
              : x.instructorName
                ? `อ.${x.instructorName}`
                : x.owner}
          </button>
        ))}
      </div>

      {o.individual.length > 0 && (
        <div className="card bg-base-100 shadow-sm">
          <div className="card-body gap-2 p-4">
            <h2 className="font-semibold">คะแนนรายบุคคล</h2>
            <table className="table table-sm">
              <tbody>
                {o.individual.map((it) => (
                  <tr key={it.name}>
                    <td>
                      <div>{it.name}</div>
                      {it.description && (
                        <div className="text-xs whitespace-pre-line text-base-content/60">
                          {it.description}
                        </div>
                      )}
                      {it.note && (
                        <div className="text-xs text-info">{it.note}</div>
                      )}
                    </td>
                    <td className="text-right whitespace-nowrap">
                      <span className="text-lg font-semibold">
                        {it.value === null ? '–' : fmtNum(it.value)}
                      </span>
                      {it.max ? (
                        <span className="text-base-content/60">
                          {' '}
                          / {fmtNum(it.max)}
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {o.projects.map((p) => (
        <ProjectCard key={`${o.owner}-${p.code}`} project={p} />
      ))}
    </div>
  );
}

type MyProject = MyScores['owners'][number]['projects'][number];

/**
 * Sum of the components shown (the API only sends visible ones). Display only.
 * Not shown when nothing is scored yet or when a value is not a number (e.g. B+).
 */
function ProjectTotal({
  assessment: a,
}: {
  assessment: MyProject['assessments'][number];
}) {
  const s = sumScores(a.components.map((c) => c.value));
  if (s.numeric === 0 || s.bad > 0) return null;
  return (
    <div className="flex items-center gap-2 border-t-2 border-base-300 pt-2">
      <span className="font-medium">รวม</span>
      {s.empty > 0 && (
        <span className="text-xs text-base-content/60">
          (ให้คะแนนแล้ว {s.numeric}/{a.components.length} หัวข้อ)
        </span>
      )}
      <span className="ml-auto whitespace-nowrap">
        <span className="text-lg font-semibold">{fmtNum(s.total)}</span>
        {a.max ? (
          <span className="text-base-content/60"> / {fmtNum(a.max)}</span>
        ) : null}
      </span>
    </div>
  );
}

/** Comments start collapsed: tap a row to open its comments, or show all. */
function ProjectCard({ project: p }: { project: MyProject }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const keys = p.assessments.flatMap((a) =>
    a.components
      .filter((c) => c.comments.length > 0)
      .map((c) => `${a.name}|${c.name}`),
  );
  const allOpen = keys.length > 0 && keys.every((k) => open.has(k));
  const toggle = (k: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  return (
    <div className="card bg-base-100 shadow-sm">
      <div className="card-body gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto font-semibold">
            โปรเจกต์กลุ่ม {p.code}
            {p.name && (
              <span className="font-normal text-base-content/70">
                {' '}
                · {p.name}
              </span>
            )}
          </h2>
          {keys.length > 0 && (
            <button
              className="btn btn-ghost btn-xs"
              onClick={() => setOpen(allOpen ? new Set() : new Set(keys))}
            >
              {allOpen ? 'ซ่อนความคิดเห็นทั้งหมด' : 'แสดงความคิดเห็นทั้งหมด'}
            </button>
          )}
        </div>
        {p.assessments.length === 0 && (
          <p className="text-sm text-base-content/60">
            ยังไม่มีคะแนนโปรเจกต์ที่ประกาศ
          </p>
        )}
        {p.assessments.map((a) => (
          <div key={a.name} className="flex flex-col gap-1">
            <div className="font-medium">
              {a.name}
              {a.max ? (
                <span className="font-normal text-base-content/60">
                  {' '}
                  (เต็ม {fmtNum(a.max)})
                </span>
              ) : null}
            </div>
            {a.description && (
              <div className="text-xs whitespace-pre-line text-base-content/60">
                {a.description}
              </div>
            )}
            <ul className="flex flex-col divide-y divide-base-200">
              {a.components.map((c) => {
                const k = `${a.name}|${c.name}`;
                const has = c.comments.length > 0;
                const isOpen = open.has(k);
                const row = (
                  <>
                    <span>{c.name}</span>
                    <span className="ml-auto flex items-center gap-2">
                      {has && (
                        <span
                          className={`badge badge-sm ${isOpen ? 'badge-info' : 'badge-ghost'}`}
                          title="ความคิดเห็น"
                        >
                          💬 {c.comments.length}
                        </span>
                      )}
                      <span className="font-semibold">{c.value || '–'}</span>
                    </span>
                  </>
                );
                return (
                  <li key={c.name} className="py-1">
                    {has ? (
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 rounded py-1 text-left hover:bg-base-200"
                        aria-expanded={isOpen}
                        onClick={() => toggle(k)}
                      >
                        {row}
                      </button>
                    ) : (
                      <div className="flex items-center gap-2 py-1">{row}</div>
                    )}
                    {has && isOpen && (
                      <ul className="mt-1 mb-1 list-disc pl-5 text-sm whitespace-pre-line text-base-content/70">
                        {c.comments.map((cm, i) => (
                          <li key={i}>{cm}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
            <ProjectTotal assessment={a} />
          </div>
        ))}
      </div>
    </div>
  );
}
