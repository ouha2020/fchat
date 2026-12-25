import * as icons from "./familyIconSources";

type IconProps = { className?: string };

function FamilyIcon({ src, className }: IconProps & { src: string }) {
  return (
    <picture className="contents">
      <img src={src} width={64} height={64} alt="" aria-hidden="true" draggable={false}
        decoding="sync" className={`shrink-0 object-contain ${className ?? "h-8 w-8"}`} />
    </picture>
  );
}

export function HomeIcon(props: IconProps) { return <FamilyIcon src={icons.home} {...props} />; }
export function CalendarDaysIcon(props: IconProps) { return <FamilyIcon src={icons.calendar} {...props} />; }
export function UsersIcon(props: IconProps) { return <FamilyIcon src={icons.members} {...props} />; }
export function UserIcon(props: IconProps) { return <FamilyIcon src={icons.profile} {...props} />; }
export function PhotoIcon(props: IconProps) { return <FamilyIcon src={icons.photo} {...props} />; }
export function MapPinIcon(props: IconProps) { return <FamilyIcon src={icons.location} {...props} />; }
export function LockClosedIcon(props: IconProps) { return <FamilyIcon src={icons.whisper} {...props} />; }
export function PlusIcon(props: IconProps) { return <FamilyIcon src={icons.plus} {...props} />; }
export function MicrophoneIcon(props: IconProps) { return <FamilyIcon src={icons.microphone} {...props} />; }
