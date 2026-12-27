import test from "node:test";
import assert from "node:assert/strict";
import { segmentShape } from "./mip-agent-replay.mjs";
import { summarize } from "./mip-segment-path.mjs";

test("classify without retaining actual segment names", () => {
  for (const [segments, shape] of [[undefined,"none"],[[],"none"],["a.b","other"],
    [[{}],"other"],[[".b"],"other"],[["a.b","c"],"bare"],[["a.b","a.c"],"qualified"]])
    assert.equal(segmentShape({segments}),shape);
});

test("recovery observations require a later successful qualified query in the same turn", () => {
  const bare = {shape:"bare",failed:true};
  const fixed = {shape:"qualified",failed:false};
  assert.equal(summarize([fixed,bare]).qualifiedRecovery,false);
  assert.equal(summarize([bare,{...fixed,failed:true}]).qualifiedRecovery,false);
  assert.equal(summarize([bare,fixed]).qualifiedRecovery,true);
  assert.deepEqual(summarize([bare,bare,fixed]).counts.bare,[2,2]);
});
