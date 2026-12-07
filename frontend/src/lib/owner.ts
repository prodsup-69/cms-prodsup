import { useSearchParams } from 'react-router';

import { useUser } from './auth';
import { OWNERS, type Owner } from './pb';

/** Selected owner from ?owner=, defaulting to the user's own code. */
export function useOwnerParam(): [Owner, (o: Owner) => void] {
  const user = useUser();
  const [params, setParams] = useSearchParams();
  const owner = (OWNERS.find((o) => o === params.get('owner')) ??
    (user?.instructor_code || 'NR')) as Owner;
  const set = (o: Owner) =>
    setParams(
      (p) => {
        p.set('owner', o);
        return p;
      },
      { replace: true },
    );
  return [owner, set];
}
