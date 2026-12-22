# Developing in Public

A project develops in private, in public, or in both. This practice is for the work in a project's public repository, which is open to everyone to read. It covers the work of a primary: its integration branch, its CI runs, its checks and its landing. Work in a private repository follows Developing in Private. A project that develops in both follows each practice in its own repository.

A primary is the agent that orchestrates one initiative. It starts a worker for each piece of work, and lands their pull requests (PRs). All that the primary and its workers write in the public repository is public.

* Workers - each worker works in a clone of the public repository, and opens its PR there.
* The integration branch - it is in the public repository, from its main. Each worker's PR targets it, and names the public issues.
* Merges and Done - as in Developing in Private. The primary fixes what each run finds, and does not wait on a run.
* Issues - the initiative's issues are in the public repository.
* CI runs - the public repository's checks, on runners that GitHub hosts.
* Checks - the CI workflow has read access to the repository, and no other permission. It runs on PRs and on pushes to main, never on `pull_request_target`, and it uses no secrets. Its checkout keeps the token out of the git config, since the steps after it run the code of the PR. Checks from forks wait for approval.
* Text - a PR, an issue, a commit message and a page have no link to a private repository or its issues. They have no private address and no local path. They name no item of a private plan, and no agent.
* Docs - the project's pages change in its own docs project, in the clone.
* Landing - the whole integration lands on the public main as one squashed commit, on the word of the project's owner.
