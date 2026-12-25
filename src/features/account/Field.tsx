type Props = {
  label: string;
  note?: string;
  name: string;
  value: string;
  onValue: (v: string) => void;
  type?: "text" | "email" | "password";
  autoComplete: string;
  placeholder?: string;
  minLength?: number;
  maxLength: number;
  required?: boolean;
  /** 候補（datalist）の id */
  list?: string;
};

/** 断られた理由。無ければ何も出さない */
export const FieldError = ({ text }: { text: string }) =>
  text ? (
    <p class="field-error" role="alert">
      {text}
    </p>
  ) : null;

/** 見出しと説明の付いた1行の入力欄 */
export function Field({ label, note, onValue, type = "text", list, ...rest }: Props) {
  const input = { ...rest, class: "name-input", onInput: (e: { currentTarget: HTMLInputElement }) => onValue(e.currentTarget.value) };
  return (
    <label class="field">
      <span>{label}</span>
      {type === "password" ? <input type="password" {...input} /> : type === "email" ? <input type="email" {...input} /> : list ? <input type="text" list={list} {...input} /> : <input type="text" {...input} />}
      {note && <small>{note}</small>}
    </label>
  );
}
