# React

React is a JavaScript library for building user interfaces.

For work under `compiler/`, read [compiler/AGENTS.md](compiler/AGENTS.md)
and use its workflows. The instructions below apply outside `compiler/`.

## Project Structure

| Directory | Purpose |
|-----------|---------|
| `/packages/` | Publishable packages (react, react-dom, scheduler, etc.) |
| `/scripts/` | Build, test, and development scripts |
| `/fixtures/` | Test applications for manual testing |
| `/compiler/` | React Compiler (separate sub-project) |

## Key Packages

| Package | Purpose |
|---------|---------|
| `react` | Core React library |
| `react-dom` | DOM renderer |
| `react-reconciler` | Core reconciliation algorithm |
| `scheduler` | Cooperative scheduling |
| `react-server-dom-*` | Server Components |
| `react-devtools-*` | Developer Tools |
| `react-refresh` | Fast Refresh runtime |

## Requirements

- Use Yarn only. If Node.js is missing, stop and ask the user to install it.
- Leave builds to CI unless the user requests a local build. Do not download builds.

## Workflows

Follow [verify](.agents/skills/verify/SKILL.md) before committing.
Run commands from the repository root.

Each workflow is a Markdown file. If your tool doesn't support skills, read
the file and follow its steps. References such as `/test www` mean to
follow the `test` workflow with `www` as `$ARGUMENTS`. If delegation is
unavailable, run the checks yourself.

| Workflow | Purpose |
|----------|---------|
| [fix](.agents/skills/fix/SKILL.md) | Lint and format code |
| [test](.agents/skills/test/SKILL.md) | Run tests across release channels |
| [flow](.agents/skills/flow/SKILL.md) | Type check with Flow |
| [flags](.agents/skills/flags/SKILL.md) | Compare feature flag values |
| [feature-flags](.agents/skills/feature-flags/SKILL.md) | Add flags and debug gated tests |
| [extract-errors](.agents/skills/extract-errors/SKILL.md) | Update error codes |
