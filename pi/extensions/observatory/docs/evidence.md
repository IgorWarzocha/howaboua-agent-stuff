# What Observatory counts, and how

## Read the evidence

- **Error** means an explicit error marker, failed nested trace or recorded script error.
- **Nonzero exit** means a recorded nonzero subprocess result without an explicit error marker. A search with no matches can legitimately produce one.
- **No final result** means the index has a call without a matched result, or only a partial nested trace. It does not mean the call is still running. **Unclassified result** means the retained evidence does not establish an outcome.
- Error rates use completed results: OK, error and nonzero exit. Missing and unclassified results are excluded.

Timestamps use your browser's local timezone and date format, with the timezone shown. Daily graphs and date filters use UTC calendar days so their selections match the indexed counts.

Direct tools, nested tools and native Code Mode model operations have separate scopes. The default view includes all three, with `models.classify` and `models.generateImages` labelled as model operations rather than tools. Pi records their target model, status, duration and reported cost, but not their inputs or outputs. All calls includes wrappers and their children, which can report the same failure. Counts describe recorded observations, not independent attempts. Aborted calls recorded as errors remain errors. A tool successfully reporting another agent's status is not itself a failed or blocked execution.

Native Pi session receipts provide nested names, arguments when retained, and outcomes, but no result content. Observatory's live observations enrich those receipts when available. Matching Code Mode traces are counted once using their recorded Pi call identities; their associated live results remain available in call details. Earlier sessions without live observations retain explicit result gaps. Unmatched observations stay visible in index diagnostics rather than being guessed into another call.

Model attribution comes from the initiating assistant message, including the originating cell for known nested continuations. Dates and ordering use the initiating call time where known, not measured completion time. Backend model snapshots and extension versions are not inferred from current installations. Missing attribution stays unknown.

Identical copied history is deduplicated across forked sessions. Historical calls and relative skill paths retain their original project, even when the fork runs elsewhere. Missing ancestry leaves the project unknown. A session view includes calls in its copied history, with their latest indexed outcomes. Repeated nested snapshots update the same call instead of adding calls. Neighbouring messages show file chronology, not proof of recovery or necessarily the active branch.

Search matches word prefixes in tool names and error messages. It does not search full arguments or outputs. Selecting an error message filters its exact stored pattern, tool and model. Use **Clear pattern** to remove that pattern filter.

Charts show the top six tools and models. Their tables include up to 100 of each. Error and exit tables each show up to 30 patterns. Activity covers up to 90 calendar days ending on the latest indexed day in the selection. Gaps between recorded days show zero indexed calls. The four plotted outcomes share a count scale. Total and OK counts remain available below the graph for each selected day. Hover a day to preview its exact totals, each outcome and error rate. Click or use arrow keys to select the day, then select a count to inspect its matching calls. Date filters use UTC, with the Until date included.


## Index coverage

During live monitoring, the indexer checks file metadata every two seconds and consumes appended bytes. Unchanged scans do not write to the index. During backfill it yields between file batches to discover new sessions and active tails. Complete lines and their cursor commit together. A partially written final line is saved until its remaining bytes arrive. After a crash, only uncommitted work may be read again.

Index diagnostics, below the Overview charts, reports malformed lines, unmatched results, wrappers without saved traces and reported trace drops. A wrapper without traces might not have called a tool at all. Drop counts are reported snapshots and can overlap across continuations. None of these counters proves complete nested visibility.

Indexes created before source-backed storage rebuild automatically once when the updated server starts. Only the derived core index is replaced. Source files and custom-tab databases are not deleted. Later starts resume the saved indexing cursors, including after an interrupted rebuild. If an older server is still running, stop it and reopen Observatory to start the updated version.

Historical skill scans run in bounded background batches. These updates preserve indexing cursors and read only the source records they need.

Binary attachments are omitted from indexed details. Strings are capped at 131,072 characters, details at 524,288 characters and neighbouring message excerpts at 32,768 characters. Live arguments and results are each capped at 128 KiB, with truncation marked. JSONL lines over 32 MiB are skipped and reported. Existing source-side truncation cannot be recovered.

The built-in indexer never modifies source files. If a file is replaced, shortened or detectably rewritten behind its cursor, indexing that file stops and the dashboard reports it. Indexed statistics remain available, but details whose source is missing or changed are reported as unavailable. Stop the server and use `--rebuild` to index the current files afresh. Append-only histories are the supported incremental path. Symlinked files and subdirectories are not followed.

## Commands and skills

With the extension loaded, Observatory records submitted extension commands, skills and prompt templates through Pi's editor. Standard Pi controls such as `/new` and `/quit`, and unknown slash names, are excluded. It stores command names without arguments. Editor submissions made by automation count too. RPC and non-interactive input are not recorded by this hook.

Command observations and loaded-resource inventories are stored in `observatory/events`, separately from Pi's session files. Command recording starts when the editor observer attaches. Earlier command usage cannot be recovered from ordinary session history.

While the extension is loaded, public Pi tool events also record tool source metadata and bounded nested arguments and results in those sidecars. Call details show the captured evidence. This works with ordinary tools and native Code Mode as well as PCC. Pausing the viewer stops collection, not event recording in Pi.

Skill tracking does not require Better Skills. Observatory recognises ordinary file-reader inputs and literal shell reads within known `.pi/skills`, `.pi/agent/skills` and `.agents/skills` locations. Custom and package locations require recorded loaded-skill inventory or structured receipts. An arbitrary project's `SKILL.md` does not qualify. Files read under an identified `SKILL.md` directory count as references. Flat Markdown skills match only their own file. Relative paths use the recorded working directory, never the viewer's directory. These are inferred reads, shown separately from confirmed structured receipts. A request identifies intended access, not proof that every byte reached the agent.

Historical reads are recovered from recorded calls and recognisable Skills tool outputs in the background. Output inventories are not themselves reads. The Skills view labels counts and rankings as partial until both history scans finish. Dynamic scripts, unresolved paths, hidden file access and missing arguments cannot be reliably attributed. Path mentions, listings and searches are not counted as skill reads. An empty count means no recorded use, not proof that a capability was never used. User skill commands never count as agent reads, and disabling those commands does not establish whether agents can access skills.
