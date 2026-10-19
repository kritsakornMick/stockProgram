"use client";

import { SearchIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// A search box for a GET filter form: a label above, a search icon inside, and a clear button
// ("ล้างคำค้นหา") once something is typed. Clearing empties the box and keeps the focus there; the
// form is sent as usual with its own button. The input keeps the plain textbox role, so its name
// is exactly the label.
export function SearchField({
  id,
  name = "q",
  label = "ค้นหา",
  defaultValue = "",
  placeholder,
  maxLength = 100,
  className,
}: {
  id: string;
  name?: string;
  label?: string;
  defaultValue?: string;
  placeholder?: string;
  maxLength?: number;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [filled, setFilled] = useState(defaultValue !== "");

  function clear() {
    if (!input.current) return;
    input.current.value = "";
    setFilled(false);
    input.current.focus();
  }

  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={id} className="text-[14px] font-semibold">
        {label}
      </label>
      <div className="relative">
        <SearchIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          ref={input}
          id={id}
          name={name}
          defaultValue={defaultValue}
          placeholder={placeholder}
          maxLength={maxLength}
          autoComplete="off"
          enterKeyHint="search"
          onChange={(event) => setFilled(event.target.value !== "")}
          className="pr-11 pl-10"
        />
        {filled ? (
          <button
            type="button"
            onClick={clear}
            aria-label="ล้างคำค้นหา"
            title="ล้างคำค้นหา"
            className="absolute top-1/2 right-0 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:right-1 md:size-9"
          >
            <XIcon className="size-4" aria-hidden="true" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
