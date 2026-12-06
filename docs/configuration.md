# Configuration and file layout

## .levi.json

levi keeps its state in `.levi.json` at the project root. There is nothing to configure by hand: `init` and `update` write it. Commit it.

```json
{
  "version": "0.1.0",
  "targets": ["claude", "codex"],
  "usecases": {
    "brainstorming": {
      "files": {
        ".claude/skills/levi-brainstorming/SKILL.md": "3b1f...e9",
        ".claude/skills/levi-brainstorming/...": "..."
      }
    }
  },
  "router": { "files": { ".claude/skills/levi/SKILL.md": "a07c...41" } },
  "team": { "files": { ".claude/agents/levi-pm.md": "5d22...b0" } }
}
```

| Field | Meaning |
|---|---|
| `version` | The package version that last wrote the file |
| `targets` | Installed platforms (`claude`, `codex`, or both); older configs default to Claude |
| `usecases.<id>.files` | Each file written for that usecase: its project-relative path and the SHA-256 of the content when levi wrote it |
| `router.files` | Files of the generated `levi` entry point |
| `team.files` | The team agent files |

The hash is how `update` tells your edits from untouched files. A path that is not listed in `.levi.json` is not managed by levi, and `update` will not overwrite or delete it.

Do not edit the hashes. Changing one makes `update` misjudge the file. To release a file from levi, see [Customization](customization.md#keeping-a-file-out-of-levi's-control).

A `tools` field left by earlier versions is ignored and dropped on the next `init` or `update`.

Configs from early versions listed files as an array without hashes. They still load; every file in such a config that differs from the kit counts as changed by you until you run `levi update --force`, after which hashes are recorded. See [Troubleshooting](troubleshooting.md).

## Where files are written

### Skills

`.claude/skills/levi/` is the entry point and `.claude/skills/levi-<usecase>/` holds each usecase.

Codex reads the corresponding entry point and usecases from `.agents/skills/`.

A usecase skill folder holds its `SKILL.md`, references and scripts. Claude Code also gets `scripts/quota-check.mjs` for the [quota guard](unattended-runs.md). Codex gets `scripts/codex-checkpoint.mjs` for [checkpoint recovery](codex.md) and follows the manual steps in `SKILL.md`.

### Subagents

`.claude/agents/levi-<usecase>-<role>.md`, Markdown with frontmatter. Team agents follow the same pattern without the usecase: `levi-<role>`, for example `.claude/agents/levi-pm.md`.

Codex agents are TOML files in `.codex/agents/`.

## Manual-only flag

Every levi skill is installed so Claude Code never triggers it on its own: the installed `SKILL.md` frontmatter carries `disable-model-invocation: true`.

For Codex, each skill has `agents/openai.yaml` with `allow_implicit_invocation: false`.

This is why the entry point reads a usecase's `SKILL.md` by path rather than calling it through a skill tool: manual-only skills cannot be called that way.

## How agent fields are converted

Usecase and team agent source files use a small neutral format. The installer converts it to Claude Code frontmatter or Codex TOML.

| Field | Values | Claude Code | Codex |
|---|---|---|---|
| `tools` | `read`, `edit`, `execute`, `web`; omit for the defaults | `Read, Grep, Glob` / `Edit, Write` / `Bash` / `WebFetch, WebSearch` | Uses the Codex tool configuration |
| `model` | `strong`, `standard`, `fast`; omit to inherit | `opus` / `sonnet` / `haiku` | Omitted. The agent inherits the Codex model |
| `effort` | `low`, `medium`, `high`, `xhigh`, `max`; omit to inherit | `effort:` as is | `model_reasoning_effort` (`max` maps to `xhigh`) |

In Claude Code, an explicit `tools` list also cuts off MCP tools. That is why `levi-developer` and `levi-qa` leave `tools` out: they may need a browser or other MCP servers.

The default effort is `xhigh` for `levi-pm` and `levi-teamlead`, `high` for `levi-developer`, and `medium` for `levi-designer` and `levi-qa`. Claude Code uses the `strong` tier for the first three roles and `standard` for the other two. When QA writes or revises test cases, or the designer draws or corrects a design without an approved basis, both targets request `high` effort for that call. Claude Code also requests the `strong` tier. Codex sets only `reasoning_effort` and inherits the model.

## Leftovers from earlier versions

Earlier versions could also install for GitHub Copilot. `levi update` removes obsolete tracked files for targets outside the current install, including legacy Codex files in a Claude-only install. It keeps and reports files you edited.

## Work folders

Not part of the install. The usecases and team write their working files into your project while they run, by default under `docs/levi/<slug>/`, and usecase deliverables into their own folder (for example `docs/brainstorming/`). See [The team](team.md#the-work-folder).
