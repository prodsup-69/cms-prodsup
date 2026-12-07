import { type FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router';

import { homePath, useUser } from '../lib/auth';
import { type User, errMsg, pb } from '../lib/pb';

export default function SetPasswordPage() {
  const user = useUser();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const en = user?.role === 'instructor';

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await pb.send<{ token: string; record: User }>(
        '/api/me/password',
        {
          method: 'POST',
          body: { password, passwordConfirm: confirm },
        },
      );
      // the old token is invalid after a password change
      pb.authStore.save(res.token, res.record);
      navigate(homePath(res.record), { replace: true });
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-base-200 p-4">
      <form
        onSubmit={submit}
        className="card w-full max-w-sm bg-base-100 shadow"
      >
        <div className="card-body gap-3">
          <h1 className="text-xl font-bold">
            {en ? 'Set password' : 'ตั้งรหัสผ่าน'}
          </h1>
          <p className="text-sm text-base-content/70">
            {en
              ? 'Next time you can log in with email + password, without waiting for a code.'
              : 'ครั้งต่อไปเข้าสู่ระบบด้วยอีเมลและรหัสผ่านได้เลย ไม่ต้องรอรหัสทางอีเมล (ลืมรหัสผ่านเมื่อไหร่ ก็เข้าด้วยรหัสทางอีเมลแล้วตั้งใหม่ได้)'}
          </p>
          {error && (
            <div role="alert" className="alert alert-error alert-soft text-sm">
              {error}
            </div>
          )}
          <input
            type="email"
            hidden
            readOnly
            autoComplete="username"
            value={user?.email ?? ''}
          />
          <label className="flex flex-col gap-1">
            <span className="text-sm">
              {en
                ? 'New password (min 8 characters)'
                : 'รหัสผ่านใหม่ (อย่างน้อย 8 ตัวอักษร)'}
            </span>
            <input
              type="password"
              required
              minLength={8}
              maxLength={71}
              autoComplete="new-password"
              className="input w-full"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-sm">
              {en ? 'Confirm password' : 'ยืนยันรหัสผ่าน'}
            </span>
            <input
              type="password"
              required
              autoComplete="new-password"
              className="input w-full"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </label>
          <button className="btn btn-primary" disabled={busy}>
            {busy && <span className="loading loading-spinner" />}
            {en ? 'Save' : 'บันทึก'}
          </button>
          <Link to={homePath(user)} className="btn btn-ghost btn-sm">
            {en ? 'Cancel' : 'ยกเลิก'}
          </Link>
        </div>
      </form>
    </div>
  );
}
