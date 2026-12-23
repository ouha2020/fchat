import { getImageProps } from "next/image";
import { HomeIcon, UsersIcon } from "@/components/ui/FamilyIcons";
import welcomeIcons from "./welcome-icons.json";
import WelcomePage from "./WelcomePage";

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
      createIcon={<HomeIcon inlineSrc={welcomeIcons.home} />}
      joinIcon={<UsersIcon inlineSrc={welcomeIcons.members} />} />
  );
}
