import React, {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { z } from "zod";
import { defineComponent } from "@openuidev/react-lang";

/**
 * Interactive inputs: the one path by which a human hands *structured* data
 * back to the agent. A Form collects its descendant fields' values on submit; a
 * Choice records a single value on click. The browser batches them with the
 * human's comments into the feedback prompt they copy and paste to the agent.
 */

type R = { props: any; renderNode: (v: unknown) => React.ReactNode };

/** What the browser installs so a form can reach the server. */
export type SubmitFn = (payload: {
  data: Record<string, unknown>;
  summary: string;
  statementId?: string;
}) => Promise<void> | void;

const SubmitCtx = createContext<SubmitFn | null>(null);
export const SubmitProvider = SubmitCtx.Provider;

type FormCtx = {
  set: (name: string, value: unknown) => void;
  values: Record<string, unknown>;
  /** Fields lock once the values are on their way to the agent. */
  done: boolean;
};
const FormCtx = createContext<FormCtx | null>(null);

/**
 * Binds one field to its enclosing Form. Outside a Form the field still works
 * but its value goes nowhere — the guide tells the agent to wrap fields in one.
 */
function useField<T>(name: string, initial: T): [T, (v: T) => void, boolean] {
  const form = useContext(FormCtx);
  const [local, setLocal] = useState<T>(initial);
  const seed = form?.set;
  // Read through a ref: a re-render that changes `initial` must not re-seed and
  // clobber what the human has already typed into the field.
  const initialRef = useRef(initial);
  initialRef.current = initial;
  // Seed the form with the field's default so an untouched field still submits.
  useEffect(() => {
    seed?.(name, initialRef.current);
  }, [name, seed]);
  const value = form && name in form.values ? (form.values[name] as T) : local;
  const set = (v: T) => {
    setLocal(v);
    form?.set(name, v);
  };
  return [value, set, form?.done ?? false];
}

const labelCls = "mb-1 block text-sm font-medium text-slate-700 dark:text-slate-200";
const fieldCls =
  "w-full rounded-lg border border-black/10 bg-white px-3 py-2 text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none disabled:opacity-60 dark:border-white/10 dark:bg-slate-800 dark:text-slate-100";

/** Marks a subtree the comment layer must not swallow clicks from. */
function Field({ children }: { children: React.ReactNode }) {
  return <div data-lumen-input>{children}</div>;
}

const summarize = (data: Record<string, unknown>): string => {
  const parts = Object.entries(data).map(([k, v]) => `${k}: ${JSON.stringify(v)}`);
  return parts.length ? `Submitted — ${parts.join(", ")}` : "Submitted an empty form";
};

/* -------------------------------------------------------------------- form */

const Form = defineComponent({
  name: "Form",
  description:
    "A form whose fields the human fills in and submits back to you. Wrap TextInput/Textarea/Select/Checkbox/RadioGroup/Slider fields in it; on submit their values are recorded and reach you in the pasted feedback as structured `data` keyed by each field's `name`. Use this to ask for input instead of asking in prose.",
  props: z.object({
    children: z.array(z.any()).describe("The fields, and any explanatory components"),
    submitLabel: z.string().optional().describe('Button text, default "Submit"'),
    title: z.string().optional(),
    description: z.string().optional().describe("Muted line under the title"),
  }),
  component: ({ props, renderNode, statementId }: R & { statementId?: string }) => {
    const submit = useContext(SubmitCtx);
    const [values, setValues] = useState<Record<string, unknown>>({});
    const [done, setDone] = useState(false);
    const [busy, setBusy] = useState(false);

    const set = React.useCallback(
      (name: string, value: unknown) =>
        setValues((v) => (Object.is(v[name], value) ? v : { ...v, [name]: value })),
      [],
    );
    const ctx = React.useMemo(() => ({ set, values, done }), [set, values, done]);

    const onSubmit = async (e: React.FormEvent) => {
      e.preventDefault();
      if (done || busy || !submit) return;
      setBusy(true);
      try {
        await submit({ data: values, summary: summarize(values), statementId });
        setDone(true);
      } finally {
        setBusy(false);
      }
    };

    return (
      <FormCtx.Provider value={ctx}>
        <form
          onSubmit={onSubmit}
          data-lumen-input
          className="flex flex-col gap-4 rounded-xl border border-black/10 bg-white p-5 dark:border-white/10 dark:bg-slate-900"
        >
          {(props.title || props.description) && (
            <div>
              {props.title && (
                <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                  {props.title}
                </h3>
              )}
              {props.description && (
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {props.description}
                </p>
              )}
            </div>
          )}
          {Array.isArray(props.children)
            ? props.children.map((c: unknown, i: number) => (
                <React.Fragment key={i}>{renderNode(c)}</React.Fragment>
              ))
            : null}
          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={done || busy || !submit}
              className="inline-flex items-center justify-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {done ? "✓ Recorded" : busy ? "Recording…" : (props.submitLabel ?? "Submit")}
            </button>
            {done && (
              <span className="text-sm text-emerald-600 dark:text-emerald-400">
                Recorded — copy the feedback for your agent when you're done.
              </span>
            )}
          </div>
        </form>
      </FormCtx.Provider>
    );
  },
});

/* ------------------------------------------------------------------ fields */

const TextInput = defineComponent({
  name: "TextInput",
  description:
    "A single-line text field inside a Form. `name` is the key its value arrives under.",
  props: z.object({
    name: z.string().describe("Key this value is submitted under"),
    label: z.string().optional(),
    placeholder: z.string().optional(),
    value: z.string().optional().describe("Initial value"),
  }),
  component: ({ props }: R) => {
    const id = useId();
    const [value, set, done] = useField(props.name, props.value ?? "");
    return (
      <Field>
        {props.label && (
          <label htmlFor={id} className={labelCls}>
            {props.label}
          </label>
        )}
        <input
          id={id}
          type="text"
          value={value}
          disabled={done}
          placeholder={props.placeholder}
          onChange={(e) => set(e.target.value)}
          className={fieldCls}
        />
      </Field>
    );
  },
});

const Textarea = defineComponent({
  name: "Textarea",
  description: "A multi-line text field inside a Form.",
  props: z.object({
    name: z.string().describe("Key this value is submitted under"),
    label: z.string().optional(),
    placeholder: z.string().optional(),
    value: z.string().optional(),
    rows: z.number().optional().describe("Default 4"),
  }),
  component: ({ props }: R) => {
    const id = useId();
    const [value, set, done] = useField(props.name, props.value ?? "");
    return (
      <Field>
        {props.label && (
          <label htmlFor={id} className={labelCls}>
            {props.label}
          </label>
        )}
        <textarea
          id={id}
          value={value}
          rows={props.rows ?? 4}
          disabled={done}
          placeholder={props.placeholder}
          onChange={(e) => set(e.target.value)}
          className={`${fieldCls} resize-y`}
        />
      </Field>
    );
  },
});

const Select = defineComponent({
  name: "Select",
  description: "A dropdown inside a Form. `options` is an array of strings.",
  props: z.object({
    name: z.string().describe("Key this value is submitted under"),
    options: z.array(z.string()),
    label: z.string().optional(),
    value: z.string().optional().describe("Initially selected option"),
  }),
  component: ({ props }: R) => {
    const id = useId();
    const options: string[] = props.options ?? [];
    const [value, set, done] = useField(props.name, props.value ?? options[0] ?? "");
    return (
      <Field>
        {props.label && (
          <label htmlFor={id} className={labelCls}>
            {props.label}
          </label>
        )}
        <select
          id={id}
          value={value}
          disabled={done}
          onChange={(e) => set(e.target.value)}
          className={fieldCls}
        >
          {options.map((o, i) => (
            <option key={i} value={o}>
              {o}
            </option>
          ))}
        </select>
      </Field>
    );
  },
});

const Checkbox = defineComponent({
  name: "Checkbox",
  description: "A checkbox inside a Form. Submits a boolean under `name`.",
  props: z.object({
    name: z.string().describe("Key this value is submitted under"),
    label: z.string(),
    checked: z.boolean().optional().describe("Initially checked"),
  }),
  component: ({ props }: R) => {
    const [value, set, done] = useField(props.name, props.checked ?? false);
    return (
      <Field>
        <label className="flex cursor-pointer items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200">
          <input
            type="checkbox"
            checked={!!value}
            disabled={done}
            onChange={(e) => set(e.target.checked)}
            className="h-4 w-4 rounded border-black/20 text-indigo-600 focus:ring-indigo-400 dark:border-white/20"
          />
          {props.label}
        </label>
      </Field>
    );
  },
});

const RadioGroup = defineComponent({
  name: "RadioGroup",
  description:
    "A set of mutually exclusive options inside a Form. `options` is an array of strings; the chosen one is submitted under `name`.",
  props: z.object({
    name: z.string().describe("Key this value is submitted under"),
    options: z.array(z.string()),
    label: z.string().optional(),
    value: z.string().optional().describe("Initially selected option"),
  }),
  component: ({ props }: R) => {
    const options: string[] = props.options ?? [];
    const [value, set, done] = useField(props.name, props.value ?? options[0] ?? "");
    return (
      <Field>
        {props.label && <span className={labelCls}>{props.label}</span>}
        <div className="flex flex-col gap-1.5">
          {options.map((o, i) => (
            <label
              key={i}
              className="flex cursor-pointer items-center gap-2.5 text-sm text-slate-700 dark:text-slate-200"
            >
              <input
                type="radio"
                name={props.name}
                value={o}
                checked={value === o}
                disabled={done}
                onChange={() => set(o)}
                className="h-4 w-4 border-black/20 text-indigo-600 focus:ring-indigo-400 dark:border-white/20"
              />
              {o}
            </label>
          ))}
        </div>
      </Field>
    );
  },
});

const Slider = defineComponent({
  name: "Slider",
  description: "A numeric range slider inside a Form. Submits a number under `name`.",
  props: z.object({
    name: z.string().describe("Key this value is submitted under"),
    label: z.string().optional(),
    min: z.number().optional().describe("Default 0"),
    max: z.number().optional().describe("Default 100"),
    step: z.number().optional().describe("Default 1"),
    value: z.number().optional().describe("Initial value, default `min`"),
  }),
  component: ({ props }: R) => {
    const id = useId();
    const min = props.min ?? 0;
    const max = props.max ?? 100;
    const [value, set, done] = useField(props.name, props.value ?? min);
    return (
      <Field>
        <div className="mb-1 flex items-baseline justify-between">
          {props.label && (
            <label htmlFor={id} className={labelCls}>
              {props.label}
            </label>
          )}
          <span className="text-sm tabular-nums text-slate-500 dark:text-slate-400">
            {value}
          </span>
        </div>
        <input
          id={id}
          type="range"
          min={min}
          max={max}
          step={props.step ?? 1}
          value={Number(value)}
          disabled={done}
          onChange={(e) => set(Number(e.target.value))}
          className="w-full accent-indigo-600"
        />
      </Field>
    );
  },
});

/* ------------------------------------------------------------------ choice */

const Choice = defineComponent({
  name: "Choice",
  description:
    "A row of buttons that each record their value on click — no Form needed. Use it to ask a decision (approve/reject, pick a branch). The clicked value reaches you in the pasted feedback as `data` under `name`.",
  props: z.object({
    options: z
      .array(
        z.object({
          label: z.string(),
          value: z.string().optional().describe("Defaults to `label`"),
          tone: z.enum(["primary", "secondary", "danger"]).optional(),
        }),
      )
      .describe("Array of { label, value?, tone? }"),
    question: z.string().optional().describe("Prompt shown above the buttons"),
    name: z.string().optional().describe('Key the value arrives under, default "choice"'),
  }),
  component: ({ props, statementId }: R & { statementId?: string }) => {
    const submit = useContext(SubmitCtx);
    const [chosen, setChosen] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const key = props.name || "choice";
    const tones: Record<string, string> = {
      primary: "bg-indigo-600 text-white hover:bg-indigo-500",
      secondary:
        "bg-slate-100 text-slate-800 hover:bg-slate-200 dark:bg-slate-700 dark:text-slate-100 dark:hover:bg-slate-600",
      danger: "bg-rose-600 text-white hover:bg-rose-500",
    };

    const pick = async (opt: { label: string; value?: string }) => {
      if (chosen || busy || !submit) return;
      const value = opt.value ?? opt.label;
      setBusy(true);
      try {
        await submit({
          data: { [key]: value },
          summary: `Chose "${opt.label}"`,
          statementId,
        });
        setChosen(opt.label);
      } finally {
        setBusy(false);
      }
    };

    return (
      <div data-lumen-input className="flex flex-col gap-2">
        {props.question && (
          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
            {props.question}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {(props.options ?? []).map((o: any, i: number) => (
            <button
              key={i}
              type="button"
              disabled={!!chosen || busy || !submit}
              onClick={() => pick(o)}
              className={`inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed ${
                tones[o.tone ?? "secondary"]
              } ${chosen && chosen !== o.label ? "opacity-40" : ""} ${
                chosen === o.label ? "ring-2 ring-indigo-400 ring-offset-1" : ""
              }`}
            >
              {chosen === o.label ? `✓ ${o.label}` : o.label}
            </button>
          ))}
          {chosen && (
            <span className="text-sm text-emerald-600 dark:text-emerald-400">
              Recorded — copy the feedback for your agent when you're done.
            </span>
          )}
        </div>
      </div>
    );
  },
});

export const INPUT_COMPONENTS = [
  Form,
  TextInput,
  Textarea,
  Select,
  Checkbox,
  RadioGroup,
  Slider,
  Choice,
];

export const INPUT_COMPONENT_NAMES = INPUT_COMPONENTS.map((c) => c.name);
