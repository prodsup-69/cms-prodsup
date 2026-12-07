import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';

import {
  type Member,
  OWNERS,
  type Owner,
  type Project,
  type User,
  pb,
} from './pb';

export const rosterKeys = {
  students: ['students'] as const,
  instructors: ['instructors'] as const,
  projects: ['projects'] as const,
  members: ['members'] as const,
};

export function useInvalidateRoster() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      Object.values(rosterKeys).map((k) =>
        qc.invalidateQueries({ queryKey: k }),
      ),
    );
}

/** Sort by student ID, numeric-aware (so 9-digit and shorter IDs order correctly). */
export const byStudentId = (a: User, b: User) =>
  a.student_id.localeCompare(b.student_id, undefined, { numeric: true });

/** Students, projects and memberships, with lookups. ~200 students: load all. */
export function useRoster() {
  const students = useQuery({
    queryKey: rosterKeys.students,
    queryFn: async () =>
      (
        await pb.collection('users').getFullList<User>({
          filter: 'role = "student"',
        })
      ).sort(byStudentId),
  });
  const projects = useQuery({
    queryKey: rosterKeys.projects,
    queryFn: () =>
      pb.collection('projects').getFullList<Project>({ sort: 'owner,code' }),
  });
  const members = useQuery({
    queryKey: rosterKeys.members,
    queryFn: () => pb.collection('project_members').getFullList<Member>(),
  });

  const derived = useMemo(() => {
    const projectById = new Map((projects.data ?? []).map((p) => [p.id, p]));
    // studentId → owner → membership
    const memberOf = new Map<string, Partial<Record<Owner, Member>>>();
    // projectId → members
    const membersOf = new Map<string, Member[]>();
    for (const m of members.data ?? []) {
      memberOf.set(m.student, { ...memberOf.get(m.student), [m.owner]: m });
      membersOf.set(m.project, [...(membersOf.get(m.project) ?? []), m]);
    }
    const unassigned = Object.fromEntries(
      OWNERS.map((o) => [
        o,
        (students.data ?? []).filter((s) => !memberOf.get(s.id)?.[o]),
      ]),
    ) as Record<Owner, User[]>;
    return { projectById, memberOf, membersOf, unassigned };
  }, [projects.data, members.data, students.data]);

  return {
    students: students.data ?? [],
    projects: projects.data ?? [],
    members: members.data ?? [],
    ...derived,
    isLoading: students.isLoading || projects.isLoading || members.isLoading,
    error: students.error || projects.error || members.error,
  };
}
