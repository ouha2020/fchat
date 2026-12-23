import { preload } from "react-dom";

type IconName = "home" | "calendar" | "members" | "profile" | "photo" | "location" | "whisper" | "plus" | "microphone";
type IconProps = { className?: string; inlineSrc?: string };

// Share the candidates so the browser reuses the same request at each density.
function iconSource(name: IconName) {
  const path = encodeURIComponent(`/ui-icons/sprout/${name}.png`);
  const url = (width: number) => `/_next/image?url=${path}&w=${width}&q=75`;
  const srcSet = [32, 48, 64, 96, 128].map(width => `${url(width)} ${width}w`).join(", ");
  return { sizes: "32px", srcSet, src: url(96) };
}

export function preloadFamilyIcons(...names: IconName[]) {
  for (const name of names) {
    const { src, srcSet, sizes } = iconSource(name);
    preload(src, { as: "image", imageSrcSet: srcSet, imageSizes: sizes });
  }
}

function FamilyIcon({ name, className, inlineSrc }: IconProps & { name: IconName }) {
  const source = inlineSrc ? { src: inlineSrc } : iconSource(name);
  return (
    <picture className="contents">
      <img {...source} width={96} height={96} alt="" aria-hidden="true" draggable={false}
        decoding="sync" loading="eager" className={`shrink-0 object-contain ${className ?? "h-8 w-8"}`} />
    </picture>
  );
}
export function HomeIcon(props: IconProps) { return <FamilyIcon name="home" {...props} />; }
export function CalendarDaysIcon(props: IconProps) { return <FamilyIcon name="calendar" {...props} />; }
export function UsersIcon(props: IconProps) { return <FamilyIcon name="members" {...props} />; }
export function UserIcon(props: IconProps) { return <FamilyIcon name="profile" {...props} />; }
export function PhotoIcon(props: IconProps) { return <FamilyIcon name="photo" {...props} />; }
export function MapPinIcon(props: IconProps) { return <FamilyIcon name="location" {...props} />; }
export function LockClosedIcon(props: IconProps) { return <FamilyIcon name="whisper" {...props} />; }
export function PlusIcon(props: IconProps) { return <FamilyIcon name="plus" {...props} />; }
export function MicrophoneIcon(props: IconProps) { return <FamilyIcon name="microphone" {...props} />; }
