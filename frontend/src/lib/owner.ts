import { useSearchParams } from 'react-router';

import { useUser } from './auth';
import { OWNERS, type ScoreOwner } from './pb';

/**
 * Selected owner from ?owner=, limited to `allowed` (instructors by default;
 * pages about individual scores also allow COURSE). Anything else falls back
 * to the user's own code.
 */
export function useOwnerParam<T extends ScoreOwner = (typeof OWNERS)[number]>(
  allowed: readonly T[] = OWNERS as unknown as readonly T[],
): [T, (o: T) => void] {
  const user = useUser();
  const [params, setParams] = useSearchParams();
  const owner =
    allowed.find((o) => o === params.get('owner')) ??
    ((user?.instructor_code || 'NR') as T);
  const set = (o: T) =>
    setParams(
      (p) => {
        p.set('owner', o);
        return p;
      },
      { replace: true },
    );
  return [owner, set];
}
