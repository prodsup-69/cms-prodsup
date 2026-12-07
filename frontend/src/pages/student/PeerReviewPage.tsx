import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { type PeerLevel, errMsg, pb } from '../../lib/pb';

interface MyRound {
  id: string;
  title: string;
  owner: string;
  levels: PeerLevel[];
  projectCode: string;
  projectName: string;
  teammates: {
    id: string;
    name: string;
    student_id: string;
    score: number | null;
    comment: string;
  }[];
  done: boolean;
}

export default function PeerReviewPage() {
  const q = useQuery({
    queryKey: ['me', 'peer'],
    queryFn: () => pb.send<MyRound[]>('/api/me/peer', {}),
  });

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-bold">ประเมินเพื่อนร่วมกลุ่ม</h1>
        <p className="text-sm text-base-content/70">
          ให้คะแนนการมีส่วนร่วมของเพื่อนแต่ละคนในกลุ่ม (0–4) ผลการประเมินเป็นความลับ
          เพื่อนจะไม่เห็นคะแนนที่คุณให้ <b>ส่งได้ครั้งเดียว แก้ไขภายหลังไม่ได้</b>
        </p>
      </div>

      {q.isLoading && <span className="loading loading-spinner" />}
      {q.error && (
        <div className="alert alert-error alert-soft">{errMsg(q.error)}</div>
      )}
      {q.data?.length === 0 && (
        <div className="card bg-base-100 shadow-sm">
          <div className="card-body text-base-content/70">
            ตอนนี้ไม่มีการประเมินเพื่อนที่ต้องทำ
          </div>
        </div>
      )}
      {q.data?.map((r) => (
        <RoundForm key={r.id} round={r} />
      ))}
    </div>
  );
}

type Draft = Record<string, { score: number | null; comment: string }>;

function RoundForm({ round }: { round: MyRound }) {
  const qc = useQueryClient();
  // only teammates not reviewed yet are editable; given reviews are final
  const pending = round.teammates.filter((t) => t.score === null);
  const [draft, setDraft] = useState<Draft>({});
  const [confirming, setConfirming] = useState(false);

  const missing = pending.filter((t) => draft[t.id]?.score == null);

  const save = useMutation({
    mutationFn: () =>
      pb.send(`/api/me/peer/${round.id}`, {
        method: 'POST',
        body: {
          reviews: pending.map((t) => ({
            reviewee: t.id,
            score: draft[t.id]?.score,
            comment: draft[t.id]?.comment ?? '',
          })),
        },
      }),
    onSettled: async () => {
      setConfirming(false);
      setDraft({});
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['me', 'peer'] }),
        qc.invalidateQueries({ queryKey: ['me', 'scores'] }),
      ]);
    },
  });

  const set = (id: string, v: Partial<Draft[string]>) => {
    setConfirming(false);
    setDraft((d) => ({
      ...d,
      [id]: { ...(d[id] ?? { score: null, comment: '' }), ...v },
    }));
  };
  const levelText = (score: number | null | undefined) =>
    round.levels.find((l) => l.score === score)?.th;

  return (
    <div className="card bg-base-100 shadow-sm">
      <div className="card-body gap-3 p-4">
        <div className="flex flex-wrap items-start gap-2">
          <div className="mr-auto">
            <h2 className="font-semibold">{round.title}</h2>
            <div className="text-sm text-base-content/70">
              กลุ่ม {round.projectCode}
              {round.projectName && ` · ${round.projectName}`}
            </div>
          </div>
          {round.teammates.length > 0 && (
            <span
              className={`badge ${round.done ? 'badge-success' : 'badge-warning'}`}
            >
              {round.done ? 'ประเมินครบแล้ว' : 'ยังประเมินไม่ครบ'}
            </span>
          )}
        </div>

        {round.teammates.length === 0 ? (
          <p className="text-sm text-base-content/70">
            ไม่มีเพื่อนร่วมกลุ่มให้ประเมินในรอบนี้
          </p>
        ) : (
          <>
            {pending.length > 0 && (
              <details className="collapse-arrow collapse border border-base-300 bg-base-200/40">
                <summary className="collapse-title text-sm font-medium">
                  ความหมายของคะแนน
                </summary>
                <div className="collapse-content">
                  <ul className="flex flex-col gap-1 text-sm">
                    {round.levels.map((l) => (
                      <li key={l.score}>
                        <span className="font-semibold">{l.score}</span> –{' '}
                        {l.th}
                      </li>
                    ))}
                  </ul>
                </div>
              </details>
            )}

            <ul className="flex flex-col divide-y divide-base-200">
              {round.teammates.map((t) => {
                const done = t.score !== null;
                const d = draft[t.id];
                return (
                  <li key={t.id} className="flex flex-col gap-2 py-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{t.name}</span>
                      <span className="font-mono text-sm text-base-content/60">
                        {t.student_id}
                      </span>
                      {done && (
                        <span className="badge badge-sm badge-success ml-auto">
                          ส่งแล้ว
                        </span>
                      )}
                    </div>
                    {done ? (
                      <div className="text-sm text-base-content/70">
                        <span className="font-semibold">{t.score}</span> –{' '}
                        {levelText(t.score)}
                        {t.comment && (
                          <div className="mt-1 whitespace-pre-line">
                            “{t.comment}”
                          </div>
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="join">
                          {[0, 1, 2, 3, 4].map((s) => (
                            <button
                              key={s}
                              type="button"
                              className={`btn join-item btn-sm w-12 ${d?.score === s ? 'btn-primary' : ''}`}
                              onClick={() => set(t.id, { score: s })}
                            >
                              {s}
                            </button>
                          ))}
                        </div>
                        {levelText(d?.score) && (
                          <div className="text-sm text-base-content/70">
                            {levelText(d?.score)}
                          </div>
                        )}
                        <textarea
                          className="textarea textarea-sm w-full"
                          rows={2}
                          maxLength={2000}
                          placeholder="ความคิดเห็น (ไม่บังคับ)"
                          value={d?.comment ?? ''}
                          onChange={(e) =>
                            set(t.id, { comment: e.target.value })
                          }
                        />
                      </>
                    )}
                  </li>
                );
              })}
            </ul>

            {save.error && (
              <div className="alert alert-error alert-soft">
                {errMsg(save.error)}
              </div>
            )}
            {pending.length > 0 &&
              (confirming ? (
                <div role="alert" className="alert alert-warning alert-soft">
                  <span>ยืนยันการส่ง? เมื่อส่งแล้วจะแก้ไขคะแนนและความคิดเห็นไม่ได้</span>
                  <div className="flex gap-2">
                    <button
                      className="btn btn-sm"
                      disabled={save.isPending}
                      onClick={() => setConfirming(false)}
                    >
                      กลับไปแก้ไข
                    </button>
                    <button
                      className="btn btn-sm btn-primary"
                      disabled={save.isPending}
                      onClick={() => save.mutate()}
                    >
                      {save.isPending && (
                        <span className="loading loading-spinner loading-sm" />
                      )}
                      ยืนยันส่ง
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    className="btn btn-primary"
                    disabled={missing.length > 0}
                    onClick={() => {
                      save.reset();
                      setConfirming(true);
                    }}
                  >
                    ส่งการประเมิน
                  </button>
                  {missing.length > 0 && (
                    <span className="text-sm text-base-content/70">
                      ให้คะแนนให้ครบทุกคนก่อน (เหลือ {missing.length} คน)
                    </span>
                  )}
                </div>
              ))}
          </>
        )}
      </div>
    </div>
  );
}
