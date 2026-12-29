# K.A.R.E.N. Automation Operations

This directory documents the repository automation layer. It does not replace the K.A.R.E.N. application runtime.

## Workflows

| Workflow | Trigger | Responsibility |
|---|---|---|
| `karen-core.yml` | Push/PR to `main`, manual | Install committed dependencies, run TypeScript validation, Node test suite and production build |
| `karen-security.yml` | Push/PR to `main`, weekly schedule, manual | Pinned CodeQL v4 static analysis for JavaScript/TypeScript |
| `karen-ai-assistant.yml` | PR opened/updated; issue opened/edited | Gemini-assisted PR review and issue triage |
| `karen-system-monitor.yml` | Core CI completion; manual | Open/update a main-branch failure incident and close it after a later successful main-branch run |
| `snake.yml` | Existing workflow | Preserved unchanged; generates contribution animation |

## Dependency maintenance

Dependabot checks the text-based Bun lockfile and GitHub Actions weekly, grouping updates into bounded pull requests. Bun version-update support does not by itself guarantee complete transitive dependency security-alert coverage; review the repository's dependency graph and security alerts separately.

## Enable Gemini analysis

1. Open the repository **Settings → Secrets and variables → Actions**.
2. Add a repository secret named `GEMINI_API_KEY`.
3. Use a Google AI Studio API key with access to the configured model, `gemini-3.5-flash-lite`. The workflow calls the Gemini Developer API `generateContent` endpoint.
4. Open a new issue or create/update a pull request from a branch in this same repository to trigger analysis.

If the secret is absent, the AI workflow records a notice and safely skips model calls. Fork-originated pull requests are intentionally excluded so repository secrets are not exposed to untrusted contributors.

## Permission and safety boundaries

- CI and CodeQL receive only the permissions declared in their workflow files.
- The AI assistant reads PR diffs or issue text and posts a review/triage comment. It does not check out or execute PR code.
- The AI workflow grants `issues: write` for issue triage and `pull-requests: write` for PR conversation comments; it does not receive `contents: write`.
- Gemini requests use bounded retries for transient rate-limit/capacity/server responses (HTTP 429, 500, 502, 503, 504). Authentication and malformed-request errors are not retried.
- AI output is advisory. It cannot approve, merge, deploy, edit files, or run shell commands.
- The system monitor may create/update/close one tracked incident issue for failed/successful pushes to `main`.
- The existing contribution-snake workflow is not edited by this automation layer.

## Operational notes

- The committed `bun.lock` uses Bun lockfile format version 2. CI pins Bun 1.4.0, which supports this format, and runs `bun install --frozen-lockfile`; it does not rewrite the repository lockfile.
- A green workflow run is the evidence of execution. Creating a workflow file alone does not mean its checks have passed.
- CodeQL findings appear in the repository Security tab when GitHub code scanning is available for the repository.
