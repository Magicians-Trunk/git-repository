# Contribute

This project is part of The Magicians Trunk. Its code is also in The Magicians Trunk's own repository, and Copybara keeps the two in step.

## Issues and Pull Requests

Only members of the Magicians-Trunk organization can open issues and pull requests in this repository, or comment on them. Everyone can read it and fork it. To report a security problem, see SECURITY.md.

## Check a Change

CI runs each of these checks on a pull request that is ready for review. A draft pull request gets only the format check, the lint, the type check, the slop check and knip. Run them from the repository's root.

1. Install Vite+, which gives you the `vp` command. On macOS or Linux, run `curl -fsSL https://vite.plus | bash`. On Windows, run `irm https://vite.plus/ps1 | iex` in PowerShell. Then open a new shell.
2. Install the dependencies: `vp install`
3. Check the format: `vp fmt --check`
4. Run the lint: `vp run lint`
5. Check the types: `vp run typecheck`
6. Run the tests: `vp run test`
7. Build the project: `vp run build`
8. Run the slop check: `vp run slop:check`
9. Find the dependencies that nothing uses: `vp run knip`

CI also scans the repository's whole history for secrets, with gitleaks.
