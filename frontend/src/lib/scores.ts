import { useQuery, useQueryClient } from '@tanstack/react-query';

import {
  type Assessment,
  type AssessmentComponent,
  type IndividualScore,
  type ProjectScore,
  type ScoreOwner,
  pb,
} from './pb';

export const scoreKeys = {
  assessments: ['assessments'] as const,
  components: ['components'] as const,
  individual: (owner: ScoreOwner) => ['individual_scores', owner] as const,
  project: (assessmentId: string) => ['project_scores', assessmentId] as const,
};

/** Invalidate everything score-related (after imports or setup edits). */
export function useInvalidateScores() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      [
        scoreKeys.assessments,
        scoreKeys.components,
        ['individual_scores'],
        ['project_scores'],
      ].map((k) => qc.invalidateQueries({ queryKey: k })),
    );
}

const byOrder = <T extends { order: number; created: string }>(a: T, b: T) =>
  a.order - b.order || a.created.localeCompare(b.created);

/** All assessments (all owners; a few dozen records). */
export function useAssessments() {
  return useQuery({
    queryKey: scoreKeys.assessments,
    queryFn: async () =>
      (await pb.collection('assessments').getFullList<Assessment>()).sort(
        byOrder,
      ),
  });
}

/** All components, grouped by assessment id. */
export function useComponents() {
  return useQuery({
    queryKey: scoreKeys.components,
    queryFn: async () => {
      const list = (
        await pb
          .collection('assessment_components')
          .getFullList<AssessmentComponent>()
      ).sort(byOrder);
      const byAssessment = new Map<string, AssessmentComponent[]>();
      for (const c of list) {
        byAssessment.set(c.assessment, [
          ...(byAssessment.get(c.assessment) ?? []),
          c,
        ]);
      }
      return byAssessment;
    },
  });
}

/** Individual scores of one owner, keyed "studentId|assessmentId". */
export function useIndividualScores(owner: ScoreOwner) {
  return useQuery({
    queryKey: scoreKeys.individual(owner),
    queryFn: async () => {
      const list = await pb
        .collection('individual_scores')
        .getFullList<IndividualScore>({
          filter: pb.filter('assessment.owner = {:owner}', { owner }),
          batch: 1000,
        });
      return new Map(list.map((s) => [`${s.student}|${s.assessment}`, s]));
    },
  });
}

/** Project scores of one project assessment, keyed "projectId|componentId". */
export function useProjectScores(assessmentId: string | undefined) {
  return useQuery({
    queryKey: scoreKeys.project(assessmentId ?? ''),
    enabled: !!assessmentId,
    queryFn: async () => {
      const list = await pb
        .collection('project_scores')
        .getFullList<ProjectScore>({
          filter: pb.filter('component.assessment = {:a}', {
            a: assessmentId,
          }),
          batch: 1000,
        });
      return new Map(list.map((s) => [`${s.project}|${s.component}`, s]));
    },
  });
}

/** Format a number without trailing zeros (8.50 → 8.5). */
export function fmtNum(n: number | null | undefined): string {
  if (n === null || n === undefined) return '';
  return String(Math.round(n * 1000) / 1000);
}

export interface ScoreSum {
  /** Sum of the numeric values. */
  total: number;
  /** How many values were numbers. */
  numeric: number;
  /** How many were filled in but not numbers (e.g. "B+", "8,5"). */
  bad: number;
  /** How many were empty or missing. */
  empty: number;
}

/**
 * Add up project score values (free text). Display only: totals are not
 * stored anywhere.
 */
export function sumScores(values: (string | null | undefined)[]): ScoreSum {
  const r: ScoreSum = { total: 0, numeric: 0, bad: 0, empty: 0 };
  for (const raw of values) {
    const v = (raw ?? '').trim();
    if (!v) {
      r.empty++;
      continue;
    }
    const n = Number(v);
    if (Number.isFinite(n)) {
      r.total += n;
      r.numeric++;
    } else {
      r.bad++;
    }
  }
  return r;
}

/** Every project score (all owners), keyed "projectId|componentId". */
export function useAllProjectScores() {
  return useQuery({
    queryKey: ['project_scores', 'all'],
    queryFn: async () => {
      const list = await pb
        .collection('project_scores')
        .getFullList<ProjectScore>({ batch: 1000 });
      return new Map(list.map((s) => [`${s.project}|${s.component}`, s]));
    },
  });
}
