// Minimal logger. Callers must never pass secrets or personal data (docs/STANDARDS.md §4).
// Only the error's name, code and message are kept, so stack traces and attached
// request data never reach the logs.

type LogContext = Record<string, string | number | boolean | null | undefined>;

function describeError(error: unknown): LogContext {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return {
      name: error.name,
      message: error.message,
      code: typeof code === "string" ? code : undefined,
    };
  }
  if (typeof error === "object" && error !== null) {
    const { code, message } = error as { code?: unknown; message?: unknown };
    return {
      code: typeof code === "string" ? code : undefined,
      message: typeof message === "string" ? message : undefined,
    };
  }
  return { message: String(error) };
}

export const logger = {
  info(event: string, context: LogContext = {}) {
    console.info(JSON.stringify({ level: "info", event, ...context }));
  },
  warn(event: string, context: LogContext = {}) {
    console.warn(JSON.stringify({ level: "warn", event, ...context }));
  },
  error(event: string, error: unknown, context: LogContext = {}) {
    console.error(
      JSON.stringify({
        level: "error",
        event,
        ...context,
        error: describeError(error),
      }),
    );
  },
};
