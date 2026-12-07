import { useQuery, useQueryClient } from '@tanstack/react-query';

import { type PeerReview, type PeerRound, pb } from './pb';

export const peerKeys = {
  rounds: ['peer_rounds'] as const,
  reviews: (roundId: string) => ['peer_reviews', roundId] as const,
};

export function useInvalidatePeer() {
  const qc = useQueryClient();
  return () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: peerKeys.rounds }),
      qc.invalidateQueries({ queryKey: ['peer_reviews'] }),
    ]);
}

/** All rounds (all owners; a handful of records), newest first. */
export function usePeerRounds() {
  return useQuery({
    queryKey: peerKeys.rounds,
    queryFn: () =>
      pb.collection('peer_rounds').getFullList<PeerRound>({ sort: '-created' }),
  });
}

/** Reviews of one round. */
export function usePeerReviews(roundId: string | undefined) {
  return useQuery({
    queryKey: peerKeys.reviews(roundId ?? ''),
    enabled: !!roundId,
    queryFn: () =>
      pb.collection('peer_reviews').getFullList<PeerReview>({
        filter: pb.filter('round = {:r}', { r: roundId }),
        batch: 1000,
      }),
  });
}
