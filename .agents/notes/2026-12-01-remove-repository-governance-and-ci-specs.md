# Remove DeepSeek repository governance and CI specs

The repository no longer carries DeepSeek's GitHub governance automation or tests that only pin CI YAML.

- Deleted `.github/issue-management`, `.github/review-ownership` and `.github/stale-pull-requests` with their workflows: `issue-lifecycle`, `issue-policy`, `stale-pull-requests`, `weighted-approval` and `weighted-approval-review-event`. Their `test:approval-policy`, `test:issue-management` and `test:stale-pull-requests` scripts and gates, and the blame-scoring step in `ci-python.yml`, went with them.
- Deleted the `Policy` merge checks (`pr-check-on-head-branch`, `pr-check-after-approve`, `pr-check-on-base-branch`), which called the private `deepseek-harness-check` action, and `scripts/pre-merge-check.ts`, which only that check ran.
- Deleted `scripts/tests/ci-master-platforms.spec.ts` and the unused `scripts/desktop-archive-workflow-test.ts` helper. `scripts/ci-verified-download.spec.ts` stays: it tests a shell library that CI still runs.
- Deleted `pi-ai-provider-e2e.yml`; the provider e2e tests remain runnable locally. `e2e.yml` lost its nightly schedule and still runs on push, trusted pull requests and manual dispatch.
- Deleted the two process decisions that documented the review-status and weighted-approval automation.
