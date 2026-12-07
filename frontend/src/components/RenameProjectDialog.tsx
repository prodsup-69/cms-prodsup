import { type FormEvent, useState } from 'react';

import { type Project, errMsg, pb } from '../lib/pb';
import { useInvalidateRoster } from '../lib/roster';

/** Edit one project's name. Instructors may rename their own projects; admins any. */
export default function RenameProjectDialog({
  project,
  onClose,
}: {
  project: Project;
  onClose: () => void;
}) {
  const invalidate = useInvalidateRoster();
  const [name, setName] = useState(project.name ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      // send only `name`: non-admins may not touch code/owner/section
      await pb.collection('projects').update(project.id, { name: name.trim() });
      await invalidate();
      onClose();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={(el) => {
        if (el && !el.open) el.showModal();
      }}
      className="modal"
      onClose={onClose}
    >
      <form onSubmit={submit} className="modal-box flex flex-col gap-3">
        <h3 className="text-lg font-bold">
          {project.owner}-{project.code} · project name
        </h3>
        {error && (
          <div className="alert alert-error alert-soft text-sm">{error}</div>
        )}
        <label className="flex flex-col gap-1">
          <span className="text-sm">Name / topic</span>
          <input
            className="input w-full"
            value={name}
            maxLength={200}
            autoFocus
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="modal-action">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy}>
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
