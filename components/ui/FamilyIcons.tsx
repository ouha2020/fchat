type IconProps = { className?: string };
export function familyIconProps(name: string, className?: string) {
  return {
    src: `/ui-icons/sprout/${name}.png`, width: 96, height: 96, sizes: "32px", alt: "",
    "aria-hidden": true, draggable: false, className: `shrink-0 object-contain ${className ?? "h-8 w-8"}`,
  } as const;
}
function FamilyIcon({ name, className }: IconProps & { name: string }) {
  const props = familyIconProps(name, className);
  // Fixed 32px public icons only. Keep the default Next optimizer candidates
  // through 4x density without loading the general Image component per route.
  const url = (width: number) => `/_next/image?url=${encodeURIComponent(props.src)}&w=${width}&q=75`;
  const srcSet = [32, 48, 64, 96, 128].map(width => `${url(width)} ${width}w`).join(", ");
  return (
    <picture className="contents">
      <img {...props} alt="" decoding="async" loading="lazy" srcSet={srcSet} src={url(96)} />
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
