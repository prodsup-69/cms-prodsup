import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { RecordModel } from 'pocketbase';
import { type ReactNode, useState } from 'react';
import { Link } from 'react-router';

import { ErrorAlert } from '../../components/OwnerTabs';
import { errMsg, pb } from '../../lib/pb';
import { usePeerRounds } from '../../lib/peer';

interface Settings extends RecordModel {
  eval_guard_enabled: boolean;
  peer_guard_enabled: boolean;
}

type GuardKey = 'eval_guard_enabled' | 'peer_guard_enabled';

const settingsKey = ['settings'] as const;
const lockedKey = ['students', 'locked'] as const;

export default function SettingsPage() {
  const qc = useQueryClient();
  const [error, setError] = useState('');
  const rounds = usePeerRounds();

  const settings = useQuery({
    queryKey: settingsKey,
    queryFn: () => pb.collection('settings').getFirstListItem<Settings>(''),
  });
  // scores_unlocked is recomputed server-side when settings are saved
  const locked = useQuery({
    queryKey: lockedKey,
    queryFn: async () => {
      const [all, lockedList] = await Promise.all([
        pb.collection('users').getList(1, 1, { filter: 'role = "student"' }),
        pb.collection('users').getList(1, 1, {
          filter: 'role = "student" && scores_unlocked = false',
        }),
      ]);
      return { total: all.totalItems, locked: lockedList.totalItems };
    },
  });

  const save = useMutation({
    mutationFn: (v: Partial<Record<GuardKey, boolean>>) =>
      pb.collection('settings').update<Settings>(settings.data!.id, v),
    onSuccess: (s) => {
      qc.setQueryData(settingsKey, s);
      void qc.invalidateQueries({ queryKey: lockedKey });
      void qc.invalidateQueries({ queryKey: ['students'] });
    },
    onError: (e) => setError(errMsg(e)),
  });

  if (settings.isLoading) return <span className="loading loading-spinner" />;
  if (settings.error)
    return <div className="alert alert-error">{errMsg(settings.error)}</div>;
  const s = settings.data!;

  const openRounds = (rounds.data ?? []).filter((r) => r.is_open);

  const toggle = (key: GuardKey, label: string) => {
    const next = !s[key];
    if (
      next &&
      !confirm(
        `Turn on the ${label}? Students who have not finished it will see the lock checklist instead of their scores.`,
      )
    )
      return;
    save.mutate({ [key]: next });
  };

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">Settings</h1>
      <p className="text-sm text-base-content/70">
        Guards lock students&apos; scores until they have done something. A
        student sees their scores only when every guard that is on is satisfied.
        Saving recomputes every student&apos;s lock immediately.
      </p>

      <ErrorAlert error={error} onClose={() => setError('')} />

      <div className="stats bg-base-100 shadow-sm">
        <div className="stat">
          <div className="stat-title">Students locked now</div>
          <div
            className={`stat-value ${locked.data?.locked ? 'text-warning' : ''}`}
          >
            {locked.data ? locked.data.locked : '…'}
          </div>
          <div className="stat-desc">
            of {locked.data?.total ?? '…'} students
          </div>
        </div>
      </div>

      <GuardCard
        title="Peer review guard"
        on={s.peer_guard_enabled}
        busy={save.isPending}
        onToggle={() => toggle('peer_guard_enabled', 'peer review guard')}
      >
        Locks scores until the student has reviewed every current teammate in{' '}
        <b>every active round</b>. Students with no project of a round&apos;s
        instructor, or alone in their project, owe nothing for that round.{' '}
        {openRounds.length === 0 ? (
          <span className="text-warning">
            No round is active, so this guard locks nobody right now.
          </span>
        ) : (
          <span>
            Active rounds:{' '}
            {openRounds.map((r) => `${r.owner} "${r.title}"`).join(', ')}.
          </span>
        )}{' '}
        <Link to="/staff/peer" className="link">
          Manage rounds
        </Link>
      </GuardCard>

      <GuardCard
        title="Instructor-evaluation guard"
        on={s.eval_guard_enabled}
        busy={save.isPending}
        onToggle={() =>
          toggle('eval_guard_enabled', 'instructor-evaluation guard')
        }
      >
        Locks scores until the student&apos;s evaluation screenshots (course,
        NR, AC, SR) are approved.{' '}
        <span className="font-semibold text-error">
          Not built yet (phase 4): turning this on locks every student, with no
          way for them to unlock.
        </span>
      </GuardCard>
    </div>
  );
}

function GuardCard({
  title,
  on,
  busy,
  onToggle,
  children,
}: {
  title: string;
  on: boolean;
  busy: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="card bg-base-100 shadow-sm">
      <div className="card-body flex-row items-start gap-4 p-4">
        <input
          type="checkbox"
          className="toggle toggle-success mt-1"
          checked={on}
          disabled={busy}
          onChange={onToggle}
        />
        <div className="flex flex-col gap-1">
          <div className="font-semibold">
            {title}{' '}
            <span
              className={`badge badge-sm ${on ? 'badge-success' : 'badge-ghost'}`}
            >
              {on ? 'on' : 'off'}
            </span>
          </div>
          <p className="text-sm text-base-content/70">{children}</p>
        </div>
      </div>
    </div>
  );
}
