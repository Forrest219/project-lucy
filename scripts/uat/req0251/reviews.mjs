import { isDeepStrictEqual } from "node:util";

// Isolated UAT only. Use with a known fixture in which every unassigned task may be explicitly stopped.
export function reviewTasks(policy, grants) {
  if (!policy.migration_tasks) return {};
  const task_checks = policy.migration_tasks.filter(t => !t.prior_grant_id ||
    !grants.some(g=>g.grant_id===t.prior_grant_id && isDeepStrictEqual(g,
      policy.duty_grants.find(old=>old.grant_id===t.prior_grant_id)
    ))
  ).map(t=>({
    task_id:t.task_id, stop_remaining:true,
    grant_ids:grants.filter(g => g.capabilities.some(a=>t.capabilities.some(b=>
      a.capability_id===b.capability_id && a.action===b.action && a.view===b.view
    ))).map(g=>g.grant_id).sort()
  }));
  return {task_checks,...(policy.mode==='legacy'?{acknowledged_unavailable_digest:policy.unavailable_digest}:{})};
}
