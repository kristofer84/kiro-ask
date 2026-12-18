---
name: ask
description: Ask the user structured clarifying questions with the ask_user tool instead of guessing. Use when a choice is ambiguous, consequential, or has several reasonable answers, and you would otherwise pick one silently.
---

# Ask instead of guessing

## When to ask

- The request is ambiguous and the readings lead to different work.
- A decision is consequential or hard to reverse (data model, public API, deletion, dependency choice).
- Several options are reasonable and the user's preference is unknown.

Do not ask about things you can find out yourself (read the code, run a command), or about trivial,
easily reversed details. Make the call there and state the assumption.

## How to ask

1. Collect every open question for the current step and send them in one `ask_user` call. Each
   question gets its own form, shown in order, and a review step comes at the end.
2. Give each question a stable `id`, a one-line `prompt` and a short `header` (2–3 words).
3. Offer 2–5 concrete `options` with a one-line `description` each. Set `recommended: true` on
   the option you would choose. The marker never preselects, so the user still picks.
4. Set `multiSelect: true` only when several answers can apply together.
5. Leave `allowOther` at its default (true) unless the options cover every case. Set
   `optionNotes: true` only when per-option caveats are likely.
6. Leave `review` at true for anything consequential. Use `review: false` for a single quick question.

## Using the result

The tool returns `{status, answers: [{id, selected[], other, note, optionNotes, skipped}], note?}`.

- `submitted`: act on the answers. `other` overrides or adds to `selected`, and notes are constraints.
- `elaborate`: the user wants you to respond to their notes first. Answer them in chat, then call
  `ask_user` again with refined questions.
- `cancelled`: stop and ask in chat what they want instead. Do not proceed on your own guesses.
- `unsupported`: the client cannot show forms. Ask the same questions as a short numbered list in chat.
- A `skipped` answer means the user declined that question. Use your recommended default and say so.
