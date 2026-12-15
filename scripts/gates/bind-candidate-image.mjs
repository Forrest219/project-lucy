// Reuse the authenticated build job outputs, never guess a repository from the signed identity.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseCandidateImageRef, assertImageIdentity } from "./verify-candidate-runtime.mjs";

export function resolveDigest(refs, repository) {
  if (!repository || !Array.isArray(refs)) throw new Error("missing repository or digest list");
  const matches = refs.filter(ref => ref.startsWith(repository + "@"));
  if (matches.length !== 1) throw new Error("expected one exact repository digest");
  const parsed = parseCandidateImageRef(matches[0]);
  if (parsed.repository !== repository || parsed.ref !== matches[0]) throw new Error("noncanonical reference");
  return parsed.digest;
}

export function bindCandidate(env, candidate, configId, docker) {
  const { ref, repository, digest } = parseCandidateImageRef(env.IMAGE_REF);
  if (ref !== env.IMAGE_REF || repository !== env.IMAGE_REPOSITORY || digest !== env.DIGEST ||
      digest !== candidate.imageDigest || !/^[0-9a-f]{40}$/.test(env.GITHUB_SHA ?? "") ||
      env.GITHUB_SHA !== candidate.gitSha || !env.KTX_VERSION || env.KTX_VERSION !== candidate.ktxVersion ||
      candidate.platform !== "linux/amd64" || !/^sha256:[0-9a-f]{64}$/.test(configId)) {
    throw new Error("candidate outputs and identity evidence disagree");
  }
  docker(["pull", "--quiet", "--platform", "linux/amd64", ref]);
  const [image] = JSON.parse(docker(["image", "inspect", ref]));
  assertImageIdentity({ expectedRef: ref, repoDigests: image.RepoDigests,
    architecture: image.Architecture, os: image.Os });
  if (image.Id !== configId) throw new Error("pulled config ID differs from gated image");
  // Only a local Compose alias. The seed step must also verify the running container.
  docker(["tag", configId, "project-lucy:demo"]);
  return digest;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "resolve") {
    console.log(resolveDigest(JSON.parse(readFileSync(0, "utf8")), process.argv[3]));
  } else {
    const candidate = JSON.parse(readFileSync("release/candidate-identity.json", "utf8"));
    const config = readFileSync("release/image-config-id.txt", "utf8").trim();
    const digest = bindCandidate(process.env, candidate, config,
      args => execFileSync("docker", args, { encoding: "utf8", timeout: 600000 }));
    console.log("Verified candidate", digest, "config", config);
  }
}
