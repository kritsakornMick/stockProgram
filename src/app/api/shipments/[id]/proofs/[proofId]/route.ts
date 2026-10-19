import { openProof, removeProof } from "@/features/shipments/proof-service";

type Context = { params: Promise<{ id: string; proofId: string }> };
export async function GET(_request: Request, context: Context) {
  const { id, proofId } = await context.params;
  return openProof(id, proofId);
}
export async function DELETE(request: Request, context: Context) {
  const { id, proofId } = await context.params;
  return removeProof(request, id, proofId);
}
