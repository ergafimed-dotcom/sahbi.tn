import { StickerHome } from "@/components/lab/StickerHome";
import { getStickerData } from "@/lib/landing-data";

export default async function HomePage() {
  const data = await getStickerData();
  return <StickerHome data={data} />;
}
