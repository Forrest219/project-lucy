// REQ-0259 uses localized user-facing feedback. Check the public reason and
// compare both complete results, normalizing only the request-local trace.
export function assertContextDenialParity(denied, unknown, canary) {
  function normalize(reply) {
    const result = reply.body?.result;
    const feedback = result?.data?.feedback;
    const trace = feedback?.traceId;
    if (!reply.res?.ok || reply.body?.error || result?.isError !== true ||
        result.data?.reason !== "context_not_available" || feedback?.category !== "authorization" ||
        typeof trace !== "string" || !/^trace_[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(trace) ||
        !feedback.userAction?.includes(trace) || !result.content?.[0]?.text?.includes(trace)) {
      throw new Error("wiki_read must return a structured context_not_available denial");
    }
    if (reply.text.includes(canary) || JSON.stringify(reply.body).includes(canary)) {
      throw new Error("unauthorized wiki_read leaked the page body");
    }
    return JSON.stringify(result).replaceAll(trace, "<trace>");
  }
  if (normalize(denied) !== normalize(unknown)) {
    throw new Error("unauthorized and unknown wiki_read responses must be identical");
  }
}
