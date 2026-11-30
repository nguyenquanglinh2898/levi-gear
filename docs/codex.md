# Codex support

Install Codex files with `levi init --tools codex`, or install both targets with
`levi init --tools claude,codex`. On an existing Claude install, selecting Codex
adds it without removing Claude. `levi update` preserves the selected targets and
customized files.

Use `$levi <request>` to choose a usecase, or `$levi-<usecase> <request>` to
select one. Restart Codex if the installed skills or agents do not appear.
Multi-agent support and the capabilities required by the usecase must be enabled.
QA needs a working app and an E2E runner or browser for UI cases.

Codex workflows save a checkpoint under `docs/levi-runs/`. Code review saves it
outside the project in the system temporary directory because review must not
change the project. To continue an interrupted run, invoke `$levi` and give the
checkpoint path. If there are multiple incomplete runs, select the intended run.
Check the working tree and any locked tests before continuing.

The checkpoint records the latest reported stage and next action. Before
continuing, verify the current files and any in-progress work; a checkpoint does
not prove that a subagent completed. Do not start a second coordinator while the
original is still active. The checkpoint helper prevents simultaneous writes;
an abandoned `.lock` directory requires investigation before removal.
