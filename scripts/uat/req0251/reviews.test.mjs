import test from "node:test";
import assert from "node:assert/strict";
import { reviewTasks } from "./reviews.mjs";

const capabilities=[{capability_id:"source.metadata",action:"read",view:"metric_binding"}];
const grant={grant_id:"g",revision:1,subject_account_uid:"reader",capabilities,
  scope:{object_keys:["demo|main|orders|orders"],connection_ids:["demo"]}};
const policy={mode:"enforced",migration_tasks:[{task_id:"old",prior_grant_id:"g",capabilities}],
  duty_grants:[{grant_id:"g",subject_account_uid:"reader",revision:1,capabilities,
    scope:{connection_ids:["demo"],object_keys:["demo|main|orders|orders"]}}]};

test("the second metric assignment skips semantically unchanged duties regardless of key order",()=>{
  assert.deepEqual(reviewTasks(policy,[grant]),{task_checks:[]});
});
test("changing or dropping the grant still needs an explicit task decision",()=>{
  const scope={...grant.scope,object_keys:["demo|main|other|other"]};
  for(const grants of [[{...grant,scope}],[]]) {
    assert.deepEqual(reviewTasks(policy,grants).task_checks,
      [{task_id:"old",stop_remaining:true,grant_ids:grants.map(g=>g.grant_id)}]);
  }
});
