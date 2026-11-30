import { X } from "lucide-react";
import { useState } from "react";

import { Input } from "@/components/ui";

/** Chips input: type a skill and press Enter or comma to add it. */
export function SkillsInput({
  id,
  value,
  onChange,
  max = 10,
}: {
  id: string;
  value: string[];
  onChange: (skills: string[]) => void;
  max?: number;
}) {
  const [draft, setDraft] = useState("");
  const add = (text = draft) => {
    const s = text.trim().replace(/,$/, "").slice(0, 64);
    if (s && !value.some((v) => v.toLowerCase() === s.toLowerCase()) && value.length < max) onChange([...value, s]);
    setDraft("");
  };
  return (
    <div>
      {value.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Added skills">
          {value.map((s) => (
            <li key={s} className="inline-flex items-center gap-1 rounded-full bg-brand-50 py-0.5 pr-1 pl-2.5 text-xs font-semibold text-brand-700">
              {s}
              <button
                type="button"
                onClick={() => onChange(value.filter((v) => v !== s))}
                className="rounded-full p-0.5 hover:bg-brand-100"
                aria-label={`Remove skill ${s}`}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <Input
        id={id}
        value={draft}
        disabled={value.length >= max}
        placeholder={value.length >= max ? `Up to ${max} skills` : "e.g. unit conversion, then press Enter"}
        onChange={(e) => {
          if (e.target.value.endsWith(",")) add(e.target.value);
          else setDraft(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          } else if (e.key === "Backspace" && !draft && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => add()}
      />
    </div>
  );
}
