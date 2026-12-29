# Developing in Private

A project develops in private, in public, or in both. This practice is for the work in a private repository, which is open only to the project's own members. It covers the work of a primary: its integration branch, its CI runs, its checks and its landing. Work in a public repository follows Developing in Public.

A primary is the agent that orchestrates one initiative. It starts a worker for each piece of work, and lands their pull requests (PRs).

* The integration branch - the initiative has one integration branch, from main. Each worker opens a draft PR against it, never against main. The PR says "Refs #N" for its issue. The worker's branch takes the integration branch's changes by merge, never main's.
* Merges - the primary merges each worker's PR into the integration branch, with a merge commit named "Merge #N". The merge needs no full run on the PR's head, and no yes from the project's owner.
* Done - a piece of work is done when its PR merges into the integration branch.
* CI runs - the integration branch runs the repository's full CI on a PR from the branch into main. Nobody merges that PR. The primary fixes what each run finds, and does not wait on a run. The PR stays a draft, so a merge into the integration branch starts no run. The primary marks it ready to start a run. While it is ready, nothing merges into the integration branch, since each merge cancels the run.
* Commit messages - a commit or a PR that changes more than one project names the project at the start of each item, such as `config - a rule for imports`, or gives each project a section with its name. Its public repository gets only the items that name the project.
* Checks - each run on that PR runs every check of the repository.
* Landing - the whole integration lands on main as one squashed commit, on the word of the project's owner.
