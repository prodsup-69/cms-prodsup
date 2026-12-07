import PocketBase, { ClientResponseError, type RecordModel } from 'pocketbase';

// Same origin in production (served from pb_public); Vite proxies /api in dev.
export const pb = new PocketBase(import.meta.env.VITE_BACKEND_URL || '/');
// React Query de-duplicates requests itself; SDK auto-cancel would abort them.
pb.autoCancellation(false);

export const OWNERS = ['NR', 'AC', 'SR'] as const;
export type Owner = (typeof OWNERS)[number];

export interface User extends RecordModel {
  email: string;
  name: string;
  role: 'student' | 'instructor';
  is_admin: boolean;
  instructor_code: Owner | '';
  student_id: string;
  section: string;
  password_set: boolean;
}

export interface Project extends RecordModel {
  owner: Owner;
  code: string;
  name: string;
  section: string;
}

export interface Member extends RecordModel {
  student: string;
  project: string;
  owner: Owner;
}

const hasThai = /[฀-๿]/;

/** Human-readable message from an API error. */
export function errMsg(e: unknown, fallback?: string): string {
  if (e instanceof ClientResponseError) {
    if (e.status === 0) return 'เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ / Cannot reach server';
    let m: string = e.response?.message || e.message;
    // PocketBase appends "." to every message; drop it for Thai text
    if (hasThai.test(m)) m = m.replace(/\.$/, '');
    const fieldErrors = Object.entries(e.response?.data ?? {})
      .map(([k, v]) => `${k}: ${(v as { message?: string })?.message ?? ''}`)
      .join(', ');
    if (fallback && e.status === 400 && !hasThai.test(m) && !fieldErrors) {
      return fallback;
    }
    return fieldErrors ? `${m} (${fieldErrors})` : m;
  }
  return e instanceof Error ? e.message : String(e);
}

export type AssessmentKind = 'individual' | 'project';

export interface Assessment extends RecordModel {
  owner: Owner;
  kind: AssessmentKind;
  name: string;
  visible_to_student: boolean;
  created: string;
  order: number;
  max: number;
  description: string;
}

export interface AssessmentComponent extends RecordModel {
  assessment: string;
  name: string;
  visible_to_student: boolean;
  created: string;
  order: number;
}

export interface IndividualScore extends RecordModel {
  student: string;
  assessment: string;
  value: number;
  note: string;
}

export interface ProjectScore extends RecordModel {
  project: string;
  component: string;
  value: string;
  comments: string[] | null;
}

/** Admins write any owner's scores; instructors only their own. */
export function canWrite(user: User | null, owner: Owner): boolean {
  return !!user && (user.is_admin || user.instructor_code === owner);
}

export interface PeerLevel {
  score: number;
  th: string;
  en: string;
}

export interface PeerRound extends RecordModel {
  owner: Owner;
  title: string;
  is_open: boolean;
  levels: PeerLevel[] | null;
  created: string;
}

export interface PeerReview extends RecordModel {
  round: string;
  project: string;
  reviewer: string;
  reviewee: string;
  score: number;
  comment: string;
  updated: string;
}
