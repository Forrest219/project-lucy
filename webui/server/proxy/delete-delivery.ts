/** DELETE acknowledgement requires both KTX completion and durable response delivery.
 * Keep the actual gate failure authoritative even when KTX returned 200. */
export function deleteDeliveryError(
  failure: string | undefined, status: number, complete: boolean, sentStatus: number, finished: boolean
): string | undefined {
  if (failure) return failure;
  if (!complete || !finished || status !== sentStatus) return "delete_delivery_unverified";
  if (status < 200 || status >= 300) return `upstream_status=${status}`;
  return undefined;
}
