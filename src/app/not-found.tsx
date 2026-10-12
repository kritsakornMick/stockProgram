import Link from "next/link";

// The 404 page. The same page answers an id that does not exist and one that belongs to somebody
// else, so it never reveals which of the two it was.
export default function NotFound() {
  return (
    <main
      className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center gap-4 px-4 py-16 text-center"
      data-testid="not-found"
    >
      <p className="font-mono text-5xl font-bold">404</p>
      <h1 className="text-2xl font-bold">ไม่พบหน้านี้</h1>
      <p className="text-base text-muted-foreground">
        หน้านี้ไม่มีอยู่ หรือคุณไม่มีสิทธิ์เปิดดู
      </p>
      <Link
        href="/"
        className="inline-flex min-h-11 items-center text-base font-semibold text-info underline"
      >
        กลับหน้าแรก
      </Link>
    </main>
  );
}
