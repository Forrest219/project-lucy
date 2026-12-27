import type { QueryClient } from "@tanstack/react-query";

/**
 * Cancel an in-flight read (for example a hover prefetch) before invalidating
 * it, so a pre-mutation response cannot arrive later, clear the invalidation
 * and become fresh again.
 */
export function cancelAndInvalidateQueries(
  queryClient: QueryClient,
  queryKey: readonly unknown[]
): Promise<void> {
  return queryClient.cancelQueries({ queryKey }).then(() =>
    queryClient.invalidateQueries({ queryKey })
  );
}
