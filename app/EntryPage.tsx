import { getImageProps } from "next/image";
import { WELCOME_ARTWORK } from "@/components/ui/FamilyPortrait";
import WelcomePage, { type EntryPanel } from "./WelcomePage";

// Generate responsive sources on the server. Only the collapsed view needs the illustration.
export default function EntryPage({ initialPanel }: { initialPanel?: EntryPanel }) {
  const { props } = getImageProps({
    src: WELCOME_ARTWORK,
    sizes: "(max-height: 700px) min(100vw, 48svh), (max-width: 448px) 100vw, 448px",
    fill: true,
    alt: "",
    loading: "eager",
    fetchPriority: "high",
    className: "object-cover",
  });
  return (
    <WelcomePage initialPanel={initialPanel}
      artwork={<picture><img {...props} alt="" /></picture>} />
  );
}
