import * as React from "react";
import { Input as InputPrimitive } from "@base-ui/react/input";
import { cn } from "cn";

// 44px tall (56px with inputSize="lg" on scan pages), 1px border, charcoal focus ring (DESIGN §6).
function Input({
  className,
  type,
  inputSize = "default",
  ...props
}: Omit<React.ComponentProps<"input">, "size"> & {
  inputSize?: "default" | "lg";
}) {
  return (
    <InputPrimitive
      type={type}
      data-slot="input"
      className={cn(
        "w-full min-w-0 rounded-md border border-input bg-card px-3 text-base text-foreground transition-colors outline-none file:inline-flex file:h-8 file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-70 aria-invalid:border-danger",
        inputSize === "lg" ? "h-14 text-lg" : "h-11",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
