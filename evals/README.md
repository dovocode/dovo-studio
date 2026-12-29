# Studio behavior checks

Run `node evals/run.mjs` from the checkout after installing dependencies and building the workspace
packages. The offline run calls the production search, mention, title, PR breakdown and tool schema
functions. It also checks lease scope, egress, Bug Capsule redaction, repeated errors, rollback,
Mission Program gates and Client Vault isolation. It compares each result with the exact expected
value in `fixtures.mjs` and `governance-fixtures.mjs`. A failure prints the case ID and the
differing values and exits with status 1.

Run `pnpm exec vp test --config scripts/ci/guardrails.config.ts evals/run.test.mjs` to test the
grader, including a deliberately reversed search result.

## Optional model checks

Set `DOVO_EVAL_URL` to the complete URL of a chat completions endpoint and `DOVO_EVAL_MODEL` to a
model available there. Run `node evals/run.mjs --live` to add two synthetic prompts. The endpoint
must accept requests without credentials from the runner. The first check expects a single valid
title mentioning drafts and offline use. The second requires a valid JSON tool call with the
requested action and file path. The grader never executes the returned tool call. Model results can
vary.
