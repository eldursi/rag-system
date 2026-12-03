# Research: a last-updated date for each GitLab file (2026-12-03)

Owner question: "if you could get the details of the file in 1 request you should be able to get some date
info in the same request". Sources: docs.gitlab.com `api/repository_files`, `api/commits`.

- The file read `GET /projects/:id/repository/files/:file_path?ref=` returns `blob_id`, `commit_id`,
  `content`, `content_sha256`, `encoding`, `execute_filemode`, `file_name`, `file_path`, `last_commit_id`,
  `ref`, `size`. `last_commit_id` is "SHA of the last commit that modified this file". No field is a date.
- The HEAD variant returns the same values as `X-Gitlab-*` headers. No header is a date.
- `GET /projects/:id/repository/commits/:sha` returns `committed_date` (and `authored_date`).
- `GET /projects/:id/repository/commits?path=<file>&ref_name=<ref>` returns the commits of 1 file, newest
  first: 1 call per file.
- The blame endpoint has dates per line range: too heavy for this.
- GraphQL (`Tree.lastCommit`): not verified in the docs; not used.

Choice: the file read gives `last_commit_id` at no extra cost. Read each distinct commit once per run and
cache it. A normal run changes few files, usually in 1 or a few commits, so it costs about 1 to a few extra
calls. A full first import costs at most 1 call per distinct last commit, never more than 1 per file.
Today most GitLab files have no `modified_at` (only files with a front-matter date); on dev a sample of 2
had none.
