import { Link } from 'react-router';

import { useUser } from '../../lib/auth';

export default function StudentHome() {
  const user = useUser();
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
      <div className="card bg-base-100 shadow-sm">
        <div className="card-body">
          <h2 className="card-title">คะแนนของฉัน</h2>
          <p className="text-base-content/70">
            สวัสดี {user?.name} ({user?.student_id}) คะแนนจะแสดงที่นี่เร็ว ๆ นี้
          </p>
        </div>
      </div>
    </div>
  );
}
