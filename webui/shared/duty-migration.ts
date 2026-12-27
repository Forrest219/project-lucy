/** Rendering and server verification use the same complete task-to-grant matches.
 * These are impact projections only. A review never grants any capability. */
type Tuple = { capability_id: string; action: string; view: string };
type Grant = { grant_id: string; capabilities: Tuple[] };
export type DutyMigrationTask = {
  task_id: string; title: string; routes: string[]; capabilities: Tuple[];
  prior_grant_id?: string;
};

export function recipients<T extends Grant>(task: DutyMigrationTask, grants: T[]) {
  return grants.filter(g => g.capabilities.some(c => task.capabilities.some(t =>
    c.capability_id === t.capability_id && c.action === t.action && c.view === t.view)));
}
export function taskCheck(task: DutyMigrationTask, grants: Grant[]) {
  return { task_id:task.task_id, grant_ids:recipients(task, grants).map(g=>g.grant_id).sort(), stop_remaining:true };
}
