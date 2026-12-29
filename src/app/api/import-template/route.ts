import { allowedUser } from "@/lib/auth";
import { excelResponse } from "@/lib/export";
import { buildImportTemplate } from "@/lib/import-file";
import { listCategories } from "@/lib/queries";

export async function GET() {
  if (!(await allowedUser({ admin: true }))) {
    return new Response(null, { status: 401 });
  }
  return excelResponse(
    await buildImportTemplate(await listCategories()),
    "products-template.xlsx",
  );
}
