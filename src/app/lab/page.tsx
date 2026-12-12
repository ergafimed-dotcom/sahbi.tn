import { LabShell } from "@/components/lab/LabShell";
import { getStickerData } from "@/lib/landing-data";

export default async function LabPage() {
  const data = await getStickerData();
  return <LabShell data={data} />;
}
