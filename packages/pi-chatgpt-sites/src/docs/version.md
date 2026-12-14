# Versions

`version.list` paginates saved candidates. `version.get` inspects an opaque `version_id`; use the user-facing version number in prose.

`version.save` saves source without deployment. `version.publish_private` saves and then deploys in one call. Before publishing, you MUST know the user's request covers production publication and the selected account's access is owner-only. If access is unknown, read `site.get` first.

Both routes require committed `.openai/hosting.json` and a clean Git worktree, including untracked files. They push exact HEAD without running repository hooks. Caller-supplied `commit_sha`, `archive` and `publish_on_push` are rejected. An auto-publishing credential is refused before push.

Both actions rely on a remote build. You cannot upload a build archive with `sites`. You MUST NOT substitute a local tar path, fake `file_id` or `download_url`, or an invented upload endpoint. If deployment requires a matching archive for a source-only version, report that you cannot upload it here. Static-only Sites remain valid builds.

Use `deployment.deploy` for an existing saved version. If `version.publish_private` fails after saving and returns `saved_version_id`, resolve the cause and pass that ID as `version_id` to `deployment.deploy` instead of saving again. After `site_not_owner_only`, reread `site.get`. You MUST NOT change access or silently fall back to shared deployment.
