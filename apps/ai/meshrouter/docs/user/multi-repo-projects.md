# Projects with several repositories

A single MeshRouter project can span multiple Git repositories so one chat can read and edit all of them. This supports:

- A plain folder containing multiple repositories (e.g. `shop/api` and `shop/web`)
- A repository paired with external sibling repositories anywhere on disk
- A repository with Git submodules

The project folder itself does not need to be a Git repository.

## Discovery and configuration

MeshRouter automatically discovers every Git repository inside the project folder—one level down, plus one level deeper inside non-repo folders (such as `src/` or `packages/`). Cloned or deleted repos update automatically; worktrees of other repos are ignored. View covered repos in the phone app's **Settings → Projects → Repositories**.

- **Add external folders**: Import entries from a `.code-workspace` file, or run `meshrouter project add <path> --track <folder>`. Added folders are per computer (up to 128 folders per project); removing one never deletes files.
- **Ignore a repository**: Add relative paths to `meshrouter.json` in the project folder (applies on every computer):

```json
{
  "ignoreRepositories": ["vendor/big"]
}
```

- **Submodules**: Checked out automatically when creating a worktree. If checkout fails, run `git submodule update --init` in the chat folder. Modified submodules appear as their own repository for diffs and Git actions, while the parent shows the updated pin.

## Review, commit, and open pull requests

- **Turn diffs**: Each turn groups changed files by repository. In the Diff pane (web/Mac), **Uncommitted**, **Changes**, and **Commits** read one repository at a time via the repository picker. See [Review turn changes](./source-control.md#review-turn-changes).
- To commit, push, or open a PR on web and Mac, expand a repository in the chat details card. If it has no buttons, [turn on Git actions](./source-control.md#show-git-actions). If the list is hidden, turn on **Repositories** too. On mobile, open **Git controls**. Use **Other repositories…** to include untouched repos. PRs link under their own repository.

## Worktree chats

**New worktree** creates a chat folder matching the project layout, giving each selected repository its own worktree on the chat's branch.

- Choose repositories from the repositories control next to the workspace picker before sending (all repos are selected by default when there are 8 or fewer; none when more; repos with no commits are excluded).
- Add more repositories to a running chat from **Other repositories…** (web/Mac) or the mobile Git sheet.
- Each repository branches from the chat's base branch if it has one, otherwise its own default branch.
- In a plain project folder, files outside repositories are linked (shared) rather than copied—editing them affects all chats.

### Custom worktree layout

For custom workspace generation (e.g., per-thread build dirs or submodule setup), declare `worktreeLayout` in the project folder's `meshrouter.json`:

```json
{
  "worktreeLayout": {
    "create": "./scripts/new-workspace.sh",
    "remove": "./scripts/remove-workspace.sh"
  }
}
```

`create` runs in the project folder (10-minute timeout, serialized per project) with these environment variables:

| Variable                     | Value                                         |
| ---------------------------- | --------------------------------------------- |
| `MESH_PROJECT_ROOT`          | The project folder.                           |
| `MESH_WORKTREE_ROOT`         | Empty folder to populate for this chat.       |
| `MESH_WORKTREE_PROJECT_PATH` | Target path for the project folder inside it. |
| `MESH_WORKTREE_BRANCH`       | The chat's branch name.                       |
| `MESH_WORKTREE_BASE`         | Base branch, or empty if none.                |
| `MESH_WORKTREE_REPOSITORIES` | Selected repositories, one path per line.     |

Requirements for layout scripts:

- Create linked worktrees on `MESH_WORKTREE_BRANCH` via `git worktree add` (clones or other branches are rejected).
- `create` must be idempotent (if re-run when a folder is missing, check out the existing branch). Failed `create` runs roll back created checkouts.
- `remove` (optional) runs before MeshRouter cleans up and should handle partially missing folders and delete generated files.

Example (`sh`) for a single repo that also initializes submodules:

```json
{
  "worktreeLayout": {
    "create": "(git worktree add \"$MESH_WORKTREE_PROJECT_PATH\" \"$MESH_WORKTREE_BRANCH\" 2>/dev/null || git worktree add -b \"$MESH_WORKTREE_BRANCH\" \"$MESH_WORKTREE_PROJECT_PATH\" ${MESH_WORKTREE_BASE:-HEAD}) && git -C \"$MESH_WORKTREE_PROJECT_PATH\" submodule update --init"
  }
}
```

#### Command approval and security

MeshRouter prompts you to approve the exact `create` and `remove` command strings on web/Mac before running them (changing approvals requires `terminal:operate`). Approvals are stored per computer and invalidated if the command string in `meshrouter.json` changes.

- Unapproved commands block worktree creation from mobile, scheduled tasks, and agents.
- Agents can never approve commands and must be in **Full access** to trigger `worktreeLayout` or worktree-creation setup scripts.
- Administrators can disable layout commands with [`worktreeLayoutCommands`](./managed-policy.md#other-capabilities).

## Rewind and limits

- **Rewind**: Restores every repository with an earlier snapshot. Plain-folder files outside repositories and repositories with no earlier snapshot keep their current contents (the rewind reports any skipped repos).
- **Limits**: Git actions run one repository at a time; only the project folder's `meshrouter.json` is read; the Diff pane repository picker and plain-folder base branch field are web/Mac only.
