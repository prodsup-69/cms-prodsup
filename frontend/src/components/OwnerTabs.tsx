import { OWNERS, type Owner } from '../lib/pb';

export function OwnerTabs({
  owner,
  onChange,
  count,
}: {
  owner: Owner;
  onChange: (o: Owner) => void;
  count?: (o: Owner) => number;
}) {
  return (
    <div role="tablist" className="tabs tabs-box">
      {OWNERS.map((o) => (
        <button
          key={o}
          role="tab"
          className={`tab ${o === owner ? 'tab-active' : ''}`}
          onClick={() => onChange(o)}
        >
          {o}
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
