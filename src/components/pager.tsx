import { LinkButton } from "@/components/link-button";
import { hrefWith } from "@/lib/params";

export function Pager({
  path,
  params,
  page,
  hasNext,
}: {
  path: string;
  params: Record<string, string | number | null | undefined>;
  page: number;
  hasNext: boolean;
}) {
  if (page === 1 && !hasNext) return null;
  return (
    <nav
      aria-label="เปลี่ยนหน้า"
      className="mt-4 flex items-center justify-between gap-3"
    >
      {page > 1 ? (
        <LinkButton
          variant="secondary"
          href={hrefWith(path, { ...params, page: page > 2 ? page - 1 : null })}
        >
          หน้าก่อน
        </LinkButton>
      ) : (
        <span />
      )}
      <span className="text-base text-muted-foreground">หน้า {page}</span>
      {hasNext ? (
        <LinkButton
          variant="secondary"
          href={hrefWith(path, { ...params, page: page + 1 })}
        >
          หน้าถัดไป
        </LinkButton>
      ) : (
        <span />
      )}
    </nav>
  );
}
