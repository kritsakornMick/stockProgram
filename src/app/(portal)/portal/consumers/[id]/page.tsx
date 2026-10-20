import { ConsumerPage } from "@/features/consumers/components/consumer-page";
export const metadata = { title: "ฐานข้อมูลผู้บริโภค · Pinnacle Express" };
export default function Page(props: { params: Promise<{ id: string }> }) {
  return <ConsumerPage screen="member" portal params={props.params} />;
}
