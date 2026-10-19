import { uploadProof } from "@/features/shipments/proof-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return uploadProof(request, (await context.params).id);
}
