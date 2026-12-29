// The three kinds of stock document.
export type Kind = "in" | "out" | "adjust";

export const KIND_LABELS: Record<Kind, string> = {
  in: "รับเข้า",
  out: "เบิกออก",
  adjust: "ปรับยอด",
};
