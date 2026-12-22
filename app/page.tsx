import { getImageProps } from "next/image";
import { familyIconProps } from "@/components/ui/FamilyIcons";
import WelcomePage from "./WelcomePage";

function WelcomeIcon({ name }: { name: "home" | "members" }) {
  const { props } = getImageProps(familyIconProps(name));
  return <picture className="contents"><img {...props} alt="" /></picture>;
}

// The two CSS crops use one responsive source. Compute its srcset at build
// time and let the browser share the eager request across both windows.
export default function HomePage() {
  const { props } = getImageProps({
    src: "/welcome-home-main.webp?v=p14",
    sizes: "(max-height: 510px) and (min-width: 570px) and (orientation: landscape) min(42vw, 20rem), (max-height: 44rem) min(100vw, 20rem), min(100vw, 28rem)",
    fill: true,
    alt: "",
    loading: "eager",
    fetchPriority: "high",
    className: "object-cover",
  });
  return (
    <WelcomePage artwork={<picture><img {...props} alt="" /></picture>}
      createIcon={<WelcomeIcon name="home" />} joinIcon={<WelcomeIcon name="members" />} />
  );
}
