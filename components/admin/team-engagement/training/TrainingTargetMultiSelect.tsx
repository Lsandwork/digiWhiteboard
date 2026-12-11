"use client";

type Option = { value: string; label: string };

export function TrainingTargetMultiSelect({
  label,
  options,
  selected,
  onChange
}: {
  label: string;
  options: readonly Option[];
  selected: string[];
  onChange: (next: string[]) => void;
}) {
  function toggle(value: string) {
    onChange(selected.includes(value) ? selected.filter((v) => v !== value) : [...selected, value]);
  }

  return (
    <fieldset className="text-sm border-0 p-0 m-0">
      <legend className="mb-1 font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2 max-h-36 overflow-y-auto p-2 border border-[var(--eg-border,#dbe4ee)] rounded-lg bg-white">
        {options.map((option) => (
          <label key={option.value} className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
            <input type="checkbox" checked={selected.includes(option.value)} onChange={() => toggle(option.value)} />
            {option.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}