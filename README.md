# kiro-ask

A structured ask tool for Kiro CLI. The agent calls `ask_user` with a batch of questions and gets
normalized answers back, instead of guessing. Tested on kiro-cli 3.12.1.

It is inspired by [`@eko24ive/pi-ask`](https://github.com/eko24ive/pi-ask) for Pi (credit to its
author for the idea and the interaction model). kiro-ask is an independent implementation and is
not affiliated with or endorsed by pi-ask or its author.

It is a Kiro power (Agent Plugins 1.1.0) with a zero-dependency Node stdio MCP server. Answers are
collected with MCP `elicitation/create` (form mode), which the Kiro TUI shows as an
"Input requested" form.

## Features

- Single-select and multi-select questions, several questions per call
- `recommended` marker on an option (a label only, never a preselection)
- Free-form "type your own" answer, per-question notes, optional per-option notes
- Review step with Submit / Elaborate / Cancel and an optional final note
- Bundled `ask` skill that tells the agent when and how to ask
- No dependencies

## Install

```bash
git clone https://github.com/kristofer84/kiro-ask
kiro-cli powers install ./kiro-ask
```

Requires Node >=22 on `PATH`. To remove it: `kiro-cli powers uninstall kiro-ask`.

## Usage

Ask the agent something ambiguous, or tell it to use `ask_user`. The agent sends all open
questions in one call. Each question appears as its own form, in order
(`Question n/N · header` stands in for tabs), followed by a review form.

Form controls: ←/→ cycle a single-select, Space toggles a checkbox, Enter edits or advances,
Ctrl+S submits, Esc cancels the whole ask, Decline skips the current question.

The tool returns:

```json
{ "status": "submitted | elaborate | cancelled | unsupported | error",
  "answers": [{ "id": "db", "selected": ["Postgres"], "other": null, "note": null,
                "optionNotes": {}, "skipped": false }],
  "note": "optional final note from review" }
```

## How it maps pi-ask features

| pi-ask feature | kiro-ask (elicitation form) |
|---|---|
| Single-select | `string` + `oneOf[{const,title}]`, shown as a ◂ value ▸ cycler |
| Multi-select | one `boolean` checkbox per option |
| Recommended option | `(recommended)` suffix on the option title, never a `default` |
| Option descriptions | listed in the form message (the cycler shows titles only) |
| Type your own | optional `other` string field (`allowOther`, default on) |
| Question note | optional `note` string field |
| Option notes | `note_o<n>` string field per option (`optionNotes: true`) |
| Review step | `action` field: submit / elaborate / cancel, default submit |

Esc on any form cancels the whole ask. Decline on a question marks it `skipped`.

## Limits

- Kiro's form renderer silently drops `type: array` fields, so multi-select is one checkbox per
  option rather than a single list.
- No `@`-file references, previews or keymaps, and no settings. The form UI is Kiro's.
- The tool needs a client that advertises `capabilities.elicitation`. Kiro (TUI and ACP v3) does.
  Without it the tool returns `unsupported`.
- Over ACP, Kiro forwards the form as a `_kiro/mcp/elicitation` request. A client that does not
  answer it gets `cancel`.
- `KIRO_ASK_TIMEOUT_MS` (default 30 min) bounds how long one form waits before it counts as
  cancelled.

## Custom agents

An agent with a restricted `tools` list does not see MCP tools, so the list has to include the
server. The reference form would be `@power-kiro-ask-ask`. **This is untested.** I tried it with
throwaway agents on kiro-cli 3.12.1 (`--no-interactive`), and the tool did not show up with that
reference or with `@ask`, `@kiro-ask`, `@power-kiro-ask` or `@<server>/ask_user`. The default agent
did not list it in that mode either, so the test was inconclusive rather than a confirmed
failure. If you find the right reference, please open an issue. An agent without a `tools`
restriction needs no change.

## Development

```bash
npm test
```

The pure logic (validation, form building, answer normalization) is in `server/ask.mjs`. The MCP
stdio transport is in `server/index.mjs`.

## Contributing

Issues and PRs are welcome. This is a small side project, so replies may be slow.

## License

[MIT](LICENSE)
