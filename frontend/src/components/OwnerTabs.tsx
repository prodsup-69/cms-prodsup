import { OWNERS, type ScoreOwner, ownerLabel } from '../lib/pb';

export function OwnerTabs<T extends ScoreOwner>({
  owner,
  onChange,
  count,
  owners = OWNERS as unknown as readonly T[],
}: {
  owner: T;
  onChange: (o: T) => void;
  count?: (o: T) => number;
  /** tabs to show (instructors by default) */
  owners?: readonly T[];
}) {
  return (
    <div role="tablist" className="tabs tabs-box">
      {owners.map((o) => (
        <button
          key={o}
          role="tab"
          className={`tab ${o === owner ? 'tab-active' : ''}`}
          onClick={() => onChange(o)}
        >
          {ownerLabel(o)}
          {count && (
            <span className="ml-1 text-xs opacity-60">({count(o)})</span>
          )}
        </button>
      ))}
    </div>
  );
}

export function ErrorAlert({
  error,
  onClose,
}: {
  error: string;
  onClose: () => void;
}) {
  if (!error) return null;
  return (
    <div role="alert" className="alert alert-error alert-soft">
      <span>{error}</span>
      <button className="btn btn-ghost btn-xs" onClick={onClose}>
        ✕
      </button>
    </div>
  );
}
