import { type FormEvent, useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router';

import { homePath, useUser } from '../lib/auth';
import { type User, errMsg, pb } from '../lib/pb';

const RESEND_SECONDS = 45;
const PENDING_KEY = 'otp-pending';

interface Pending {
  email: string;
  otpId: string;
  sentAt: number;
}

// Kept in sessionStorage: on phones the page often reloads while the
// student switches to the mail app to copy the code.
function loadPending(): Pending | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(PENDING_KEY) ?? 'null');
    return p && Date.now() - p.sentAt < 10 * 60_000 ? p : null;
  } catch {
    return null;
  }
}

export default function LoginPage() {
  const user = useUser();
  const navigate = useNavigate();
  const [pending, setPending] = useState<Pending | null>(loadPending);
  const [email, setEmail] = useState(pending?.email ?? '');
  const [mode, setMode] = useState<'code' | 'password'>('code');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!pending) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [pending]);

  if (user) return <Navigate to={homePath(user)} replace />;

  const cleanEmail = email.trim().toLowerCase();
  const wait = pending
    ? Math.max(0, RESEND_SECONDS - Math.floor((now - pending.sentAt) / 1000))
    : 0;

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }

  function afterLogin() {
    sessionStorage.removeItem(PENDING_KEY);
    navigate(homePath(pb.authStore.record as User), { replace: true });
  }

  const requestCode = () =>
    run(async () => {
      try {
        const res = await pb.collection('users').requestOTP(cleanEmail);
        const p = { email: cleanEmail, otpId: res.otpId, sentAt: Date.now() };
        sessionStorage.setItem(PENDING_KEY, JSON.stringify(p));
        setPending(p);
        setNow(Date.now());
        setCode('');
      } catch (e) {
        setError(errMsg(e));
      }
    });

  const submitCode = (e: FormEvent) => {
    e.preventDefault();
    if (!pending) return;
    void run(async () => {
      try {
        await pb.collection('users').authWithOTP(pending.otpId, code.trim());
        afterLogin();
      } catch (err) {
        setError(errMsg(err, 'รหัสไม่ถูกต้องหรือหมดอายุ กรุณาลองใหม่'));
      }
    });
  };

  const submitEmail = (e: FormEvent) => {
    e.preventDefault();
    if (mode === 'code') {
      void requestCode();
      return;
    }
    void run(async () => {
      try {
        await pb.collection('users').authWithPassword(cleanEmail, password);
        afterLogin();
      } catch (err) {
        setError(
          errMsg(
            err,
            'อีเมลหรือรหัสผ่านไม่ถูกต้อง (ถ้ายังไม่เคยตั้งรหัสผ่าน ให้เข้าสู่ระบบด้วยรหัสทางอีเมล)',
          ),
        );
      }
    });
  };

  const changeEmail = () => {
    sessionStorage.removeItem(PENDING_KEY);
    setPending(null);
    setError('');
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-base-200 p-4">
      <div className="card w-full max-w-sm bg-base-100 shadow">
        <div className="card-body gap-4">
          <div>
            <h1 className="text-xl font-bold">ProdSup 255217</h1>
            <p className="text-sm text-base-content/70">
              เข้าสู่ระบบด้วยอีเมล @cmu.ac.th
            </p>
          </div>

          {error && (
            <div role="alert" className="alert alert-error alert-soft text-sm">
              {error}
            </div>
          )}

          {!pending ? (
            <form onSubmit={submitEmail} className="flex flex-col gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-sm">อีเมล</span>
                <input
                  type="email"
                  required
                  autoFocus
                  autoComplete="username"
                  className="input w-full"
                  placeholder="firstname_l@cmu.ac.th"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>

              {mode === 'password' && (
                <label className="flex flex-col gap-1">
                  <span className="text-sm">รหัสผ่าน</span>
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    className="input w-full"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </label>
              )}

              <button className="btn btn-primary" disabled={busy}>
                {busy && <span className="loading loading-spinner" />}
                {mode === 'code' ? 'ส่งรหัสเข้าสู่ระบบทางอีเมล' : 'เข้าสู่ระบบ'}
              </button>

              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setMode(mode === 'code' ? 'password' : 'code');
                  setError('');
                }}
              >
                {mode === 'code'
                  ? 'ตั้งรหัสผ่านแล้ว? เข้าสู่ระบบด้วยรหัสผ่าน'
                  : 'ลืมรหัสผ่าน / ยังไม่มีรหัสผ่าน? ใช้รหัสทางอีเมล'}
              </button>
            </form>
          ) : (
            <form onSubmit={submitCode} className="flex flex-col gap-3">
              <p className="text-sm">
                ส่งรหัส 6 หลักไปที่ <b>{pending.email}</b> แล้ว
                <br />
                <span className="text-base-content/70">
                  อีเมลอาจใช้เวลาสักครู่ (ตรวจสอบกล่อง Spam ด้วย) รหัสใช้ได้ 10 นาที
                </span>
              </p>
              <input
                inputMode="numeric"
                autoComplete="one-time-code"
                required
                autoFocus
                maxLength={6}
                className="input w-full text-center font-mono text-2xl tracking-[0.5em]"
                placeholder="______"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              />
              <button
                className="btn btn-primary"
                disabled={busy || code.length !== 6}
              >
                {busy && <span className="loading loading-spinner" />}
                เข้าสู่ระบบ
              </button>
              <div className="flex justify-between">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={changeEmail}
                >
                  เปลี่ยนอีเมล
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy || wait > 0}
                  onClick={() => void requestCode()}
                >
                  {wait > 0 ? `ส่งรหัสอีกครั้ง (${wait})` : 'ส่งรหัสอีกครั้ง'}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
