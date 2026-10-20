"use client";

import { SearchIcon, SlidersHorizontalIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

// The filter bar of a list or report: a GET form in one white card. On a desktop everything sits in
// one tidy row (quick date ranges above it): the fields, the search box, the primary "แสดง" button and
// a secondary action such as "ส่งออก Excel". On a phone the search box and the buttons stay visible
// and the other fields fold into a "ตัวกรอง" panel, so the list starts higher on the screen. Folded
// fields are only hidden, so they are still sent with the form. One DOM for both sizes.
export function FilterBar({
  action,
  method = "get",
  onSubmit,
  hidden,
  presets,
  fields,
  search,
  activeCount = 0,
  submitLabel = "แสดง",
  extra,
  className,
}: {
  action: string;
  method?: "get" | "post";
  onSubmit?: import("react").FormEventHandler<HTMLFormElement>;
  // Hidden inputs that keep the other parameters (for example the tab).
  hidden?: ReactNode;
  // Quick date ranges (links), shown above the fields.
  presets?: ReactNode;
  // The fields that fold away on a phone (dates, status, owner ...).
  fields?: ReactNode;
  search?: ReactNode;
  // How many of the folded fields differ from their defaults (shown on the "ตัวกรอง" button).
  activeCount?: number;
  submitLabel?: string;
  extra?: ReactNode;
  className?: string;
}) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  return (
    <form
      method={method}
      onSubmit={onSubmit}
      action={action}
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border bg-card p-3 md:p-4",
        className,
      )}
    >
      {hidden}
      {presets ? (
        // On a desktop the quick ranges and the secondary action share the top row; on a phone
        // this row dissolves (display: contents) so the action can go to the bottom of the bar.
        <div className="contents md:flex md:items-center md:justify-between md:gap-3">
          <div className="order-1 -mx-3 [scrollbar-width:none] overflow-x-auto px-3 md:order-none md:mx-0 md:overflow-visible md:px-0">
            {presets}
          </div>
          {extra ? (
            <div className="order-3 flex md:order-none [&>*]:flex-1 md:[&>*]:flex-none">
              {extra}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="order-2 flex flex-col gap-3 md:order-none md:flex-row md:flex-wrap md:items-end">
        {fields ? (
          <div
            id={panelId}
            className={cn(
              "order-3 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end md:order-none md:flex",
              open ? "flex" : "hidden",
            )}
          >
            {fields}
          </div>
        ) : null}
        {search ? (
          <div className="order-1 min-w-0 md:order-none md:w-72 lg:w-80">
            {search}
          </div>
        ) : null}
        <div className="order-2 flex gap-2 md:order-none md:contents">
          {fields ? (
            <Button
              type="button"
              variant="secondary"
              className="flex-1 md:hidden"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpen((value) => !value)}
            >
              <SlidersHorizontalIcon aria-hidden="true" />
              ตัวกรอง
              {activeCount > 0 ? (
                <span className="inline-flex min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-[13px] leading-6 text-primary-foreground tabular-nums">
                  {activeCount}
                </span>
              ) : null}
            </Button>
          ) : null}
          <Button type="submit" className="flex-1 md:flex-none">
            <SearchIcon aria-hidden="true" />
            {submitLabel}
          </Button>
          {/* Without quick ranges or folded fields the secondary action fits next to the main
              button on a phone; on a desktop it moves to the end of the row. */}
          {extra && !presets && !fields ? (
            <div className="flex flex-1 md:ml-auto md:flex-none [&>*]:flex-1 md:[&>*]:flex-none">
              {extra}
            </div>
          ) : null}
        </div>
        {extra && !presets && fields ? (
          <div className="order-4 flex md:order-none md:ml-auto [&>*]:flex-1 md:[&>*]:flex-none">
            {extra}
          </div>
        ) : null}
      </div>
    </form>
  );
}

// A labelled field of the filter bar (a date, a select ...): a short label above the control.
export function FilterField({
  label,
  htmlFor,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={htmlFor} className="text-[14px] font-semibold">
        {label}
      </label>
      {children}
    </div>
  );
}
