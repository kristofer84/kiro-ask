// Pure logic for the ask_user tool: input validation, elicitation form
// building, and answer normalization. No I/O; the transport lives in index.mjs.
//
// Kiro's elicitation form renderer (kiro-cli 3.12.1, verified by probe):
//   - string + oneOf[{const,title}] / enum  -> cycler (◂ value ▸), titles shown
//   - boolean                               -> checkbox
//   - string / integer / number             -> text input, min/max validated
//   - default                               -> prefilled
//   - type:array (enum or anyOf items)      -> NOT rendered, silently dropped
// So multi-select is one boolean per option, and option descriptions go in the
// form message because the cycler shows titles only.

export const TOOL_NAME = 'ask_user';

export const inputSchema = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Optional short title for the whole ask.' },
    questions: {
      type: 'array',
      minItems: 1,
      maxItems: 10,
      description: 'Questions, asked one per form in order (like tabs), then a review step.',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Stable id, echoed back in answers.' },
          header: { type: 'string', description: 'Optional short tab label (a few words).' },
          prompt: { type: 'string', description: 'The question text.' },
          options: {
            type: 'array',
            maxItems: 12,
            items: {
              type: 'object',
              properties: {
                label: { type: 'string' },
                description: { type: 'string' },
                recommended: { type: 'boolean', description: 'Marks the option "(recommended)". Never preselects.' },
              },
              required: ['label'],
            },
          },
          multiSelect: { type: 'boolean', description: 'Allow several options. Default false.' },
          allowOther: { type: 'boolean', description: 'Offer a "Type your own" free-text answer. Default true.' },
          optionNotes: { type: 'boolean', description: 'Offer a note field per option. Default false.' },
          required: { type: 'boolean', description: 'Single-select only: an option must be picked. Default false.' },
        },
        required: ['id', 'prompt'],
      },
    },
    review: { type: 'boolean', description: 'Show the Submit/Elaborate/Cancel review step. Default true.' },
  },
  required: ['questions'],
};

export const TOOL_DESCRIPTION = [
  'Ask the user structured questions instead of guessing.',
  'Each question shows as a form with single- or multi-select options, an optional "(recommended)" marker',
  '(never preselected), an optional "Type your own" answer and an optional note. A final review step lets the',
  'user Submit, Elaborate (send notes back for you to address before finalizing) or Cancel.',
  'Returns JSON: {status: submitted|elaborate|cancelled|unsupported, answers: [{id, selected[], other, note, optionNotes, skipped}]}.',
  'Batch related questions in one call. If status is elaborate, address the notes, then ask again.',
].join(' ');

const OTHER = 'other';
const NOTE = 'note';
const CHOICE = 'choice';
const optKey = (i) => `o${i + 1}`;
const optNoteKey = (i) => `note_o${i + 1}`;
const markLabel = (o) => (o.recommended ? `${o.label} (recommended)` : o.label);

/** Validate tool arguments. Returns {questions, title, review} or throws Error. */
export function validateInput(args) {
  if (!args || typeof args !== 'object') throw new Error('arguments must be an object');
  const qs = args.questions;
  if (!Array.isArray(qs) || qs.length === 0) throw new Error('questions must be a non-empty array');
  if (qs.length > 10) throw new Error('at most 10 questions per ask');
  const seen = new Set();
  const questions = qs.map((q, n) => {
    if (!q || typeof q !== 'object') throw new Error(`questions[${n}] must be an object`);
    const id = typeof q.id === 'string' && q.id.trim() ? q.id.trim() : null;
    if (!id) throw new Error(`questions[${n}].id is required`);
    if (seen.has(id)) throw new Error(`duplicate question id "${id}"`);
    seen.add(id);
    if (typeof q.prompt !== 'string' || !q.prompt.trim()) throw new Error(`questions[${n}].prompt is required`);
    if (!Array.isArray(q.options ?? [])) throw new Error(`questions[${n}].options must be an array`);
    const options = (q.options ?? []).map((o, i) => {
      if (!o || typeof o.label !== 'string' || !o.label.trim()) throw new Error(`questions[${n}].options[${i}].label is required`);
      return { label: o.label.trim(), description: typeof o.description === 'string' ? o.description : '', recommended: o.recommended === true };
    });
    if (options.length > 12) throw new Error(`questions[${n}] has more than 12 options`);
    const labels = new Set(options.map((o) => o.label));
    if (labels.size !== options.length) throw new Error(`questions[${n}] has duplicate option labels`);
    const allowOther = q.allowOther !== false;
    if (options.length === 0 && !allowOther) throw new Error(`questions[${n}] needs options or allowOther`);
    return {
      id,
      header: typeof q.header === 'string' ? q.header.trim() : '',
      prompt: q.prompt.trim(),
      options,
      multiSelect: q.multiSelect === true && options.length > 0,
      allowOther,
      optionNotes: q.optionNotes === true && options.length > 0,
      required: q.required === true && options.length > 0 && q.multiSelect !== true,
    };
  });
  return { questions, title: typeof args.title === 'string' ? args.title.trim() : '', review: args.review !== false };
}

/** Build the elicitation/create params for question n (0-based) of total. */
export function buildQuestionForm(q, n, total, title = '') {
  const tab = `Question ${n + 1}/${total}${q.header ? ` · ${q.header}` : ''}`;
  const lines = [title ? `${title} – ${tab}` : tab, '', q.prompt];
  // Multi-select checkboxes already show title + description; listing them in the
  // message too pushes the prompt past Kiro's message height (it truncates).
  if (q.options.length && !q.multiSelect) {
    lines.push('');
    q.options.forEach((o, i) => lines.push(`${i + 1}. ${markLabel(o)}${o.description ? ` – ${o.description}` : ''}`));
    lines.push('', 'Select one.');
  } else if (q.multiSelect) {
    lines.push('', 'Select all that apply.');
  }
  const properties = {};
  const required = [];
  if (q.options.length && q.multiSelect) {
    q.options.forEach((o, i) => {
      properties[optKey(i)] = { type: 'boolean', title: markLabel(o), ...(o.description ? { description: o.description } : {}) };
    });
  } else if (q.options.length) {
    properties[CHOICE] = {
      type: 'string',
      title: 'Answer',
      oneOf: q.options.map((o, i) => ({ const: optKey(i), title: markLabel(o) })),
    };
    if (q.required) required.push(CHOICE);
  }
  if (q.allowOther) properties[OTHER] = { type: 'string', title: 'Type your own', description: q.options.length ? 'Optional free-form answer.' : 'Your answer.' };
  if (q.optionNotes) q.options.forEach((o, i) => { properties[optNoteKey(i)] = { type: 'string', title: `Note on: ${o.label}` }; });
  properties[NOTE] = { type: 'string', title: 'Note (optional)', description: 'Context for this question.' };
  return { mode: 'form', message: lines.join('\n'), requestedSchema: { type: 'object', properties, ...(required.length ? { required } : {}) } };
}

const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** Normalize one elicitation result for question q into an answer record. */
export function normalizeAnswer(q, result) {
  const base = { id: q.id, selected: [], other: null, note: null, optionNotes: {}, skipped: false };
  if (!result || result.action !== 'accept') return { ...base, skipped: true };
  const c = result.content && typeof result.content === 'object' ? result.content : {};
  if (q.multiSelect) {
    base.selected = q.options.filter((_, i) => c[optKey(i)] === true).map((o) => o.label);
  } else if (typeof c[CHOICE] === 'string') {
    const i = q.options.findIndex((_, k) => optKey(k) === c[CHOICE]);
    if (i >= 0) base.selected = [q.options[i].label];
  }
  if (q.allowOther) base.other = str(c[OTHER]);
  base.note = str(c[NOTE]);
  if (q.optionNotes) q.options.forEach((o, i) => { const v = str(c[optNoteKey(i)]); if (v) base.optionNotes[o.label] = v; });
  return base;
}

function summarize(questions, answers) {
  return questions.map((q, n) => {
    const a = answers[n];
    if (a.skipped) return `• ${q.header || q.id}: (skipped)`;
    const parts = [...a.selected];
    if (a.other) parts.push(`"${a.other}"`);
    let line = `• ${q.header || q.id}: ${parts.length ? parts.join(', ') : '(no answer)'}`;
    if (a.note) line += `\n    note: ${a.note}`;
    for (const [k, v] of Object.entries(a.optionNotes)) line += `\n    note on ${k}: ${v}`;
    return line;
  }).join('\n');
}

export function buildReviewForm(questions, answers, title = '') {
  return {
    mode: 'form',
    message: `${title ? `${title} – ` : ''}Review\n\n${summarize(questions, answers)}`,
    requestedSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          title: 'Action',
          oneOf: [
            { const: 'submit', title: 'Submit' },
            { const: 'elaborate', title: 'Elaborate (ask the agent to address notes first)' },
            { const: 'cancel', title: 'Cancel' },
          ],
          default: 'submit',
        },
        note: { type: 'string', title: 'Final note (optional)' },
      },
      required: ['action'],
    },
  };
}

/**
 * Run the full ask flow. `elicit(params)` must resolve to an MCP ElicitResult
 * ({action: accept|decline|cancel, content?}). Esc (cancel) on any form aborts;
 * Decline on a question skips it.
 */
export async function runAsk(args, elicit) {
  const { questions, title, review } = validateInput(args);
  const answers = [];
  for (let n = 0; n < questions.length; n++) {
    const res = await elicit(buildQuestionForm(questions[n], n, questions.length, title));
    if (!res || res.action === 'cancel') return { status: 'cancelled', answers: [...answers, ...questions.slice(n).map((q) => normalizeAnswer(q, null))] };
    answers.push(normalizeAnswer(questions[n], res));
  }
  if (!review) return { status: 'submitted', answers };
  const r = await elicit(buildReviewForm(questions, answers, title));
  if (!r || r.action !== 'accept') return { status: 'cancelled', answers };
  const action = r.content?.action;
  const out = { status: action === 'elaborate' ? 'elaborate' : action === 'cancel' ? 'cancelled' : 'submitted', answers };
  const fn = str(r.content?.note);
  if (fn) out.note = fn;
  return out;
}
