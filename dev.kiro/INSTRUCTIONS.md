# kiro-ask

Gives the agent an `ask_user` MCP tool for structured clarifying questions. Kiro shows each question
as an input form ("Input requested"). The user can pick one or several options, type their own
answer, add notes, and Submit, Elaborate or Cancel on a final review form. The tool returns
normalized JSON answers.

Use it when you would otherwise guess at a consequential or ambiguous choice. Batch the questions
into one call and mark the option you would pick with `recommended: true`. The `ask` skill has the
full guidance.

Form controls: ←/→ cycle a single-select, Space toggles a checkbox, Enter edits or advances,
Ctrl+S submits, Esc cancels the whole ask, Decline skips the current question.
