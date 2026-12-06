# Codex support

Install Codex files with `levi init --tools codex`, or install both targets with
`levi init --tools claude,codex`. On an existing Claude install, selecting Codex
adds it without removing Claude. `levi update` preserves the selected targets and
customized files.

Use `$levi <request>` to choose a usecase, or `$levi-<usecase> <request>` to
select one. Restart Codex if the installed skills or agents do not appear.
Multi-agent support and the capabilities required by the usecase must be enabled.
In `create-feature` and `fix-bug`, QA writes test cases on every run. The opening
round asks whether to run browser tests and accepts a limited scope. QA needs a
working app and an E2E runner or browser when you choose to run UI cases.

The generated agent TOML inherits the Codex model. It sets only
`model_reasoning_effort` when the source declares `effort`, mapping `max` to
`xhigh`. QA uses `high` effort to write or revise test cases and its default
effort to run them. The designer uses `high` to draw and correct a design when
it has no approved basis. For these overrides the skill passes
`"reasoning_effort": "high"` and `"fork_turns": "none"` to `spawn_agent`.

Codex workflows save a checkpoint under `docs/levi-runs/`. Code review saves it
outside the project in the system temporary directory because review must not
change the project. To continue an interrupted run, invoke `$levi` and give the
checkpoint path. If there are multiple incomplete runs, select the intended run.
On resume the skill reads the checkpoint history and the run's saved choices
under `docs/levi/<slug>/choices/`. It restores the browser decision and any
scope from `user-browser-tests.md`, reuses the opening answers, and checks the
working tree and any locked tests before continuing.

The checkpoint records the latest reported stage and next action. Before
continuing, verify the current files and any in-progress work; a checkpoint does
not prove that a subagent completed. Do not start a second coordinator while the
original is still active. The checkpoint helper prevents simultaneous writes;
an abandoned `.lock` directory requires investigation before removal.
