// Small-screen version of the family in the welcome artwork. The name is
// rendered as text beside the mark, so the symbol is purely decorative.
export default function FamilyChatMark({ width, height }: { width: number; height: number }) {
  return (
    <svg width={width} height={height} viewBox="0 0 64 64" fill="none" aria-hidden="true" focusable="false">
      <path
        d="M11 47.5C6.5 43 4 37.1 4 30.7 4 17 16.4 6 32 6s28 11 28 24.7S47.6 55.4 32 55.4c-4.8 0-9.3-1-13.3-2.9C14 56 10.2 57.6 6 58c3.6-4.2 4.9-7.4 5-10.5Z"
        stroke="#719739" strokeWidth="3.8" strokeLinejoin="round"
      />
      <g fill="#96AE50">
        <circle cx="23.6" cy="21.1" r="5.6" />
        <circle cx="40.8" cy="23.1" r="5.3" />
        <path d="M11 37.8c1.2-6.1 6.2-9.6 12.2-9.6 2 0 3.7.5 5.1 1.4a6.7 6.7 0 0 0-1.1 10.1 12 12 0 0 0-6.9 8A22.7 22.7 0 0 1 11 37.8Zm42 .1a12.5 12.5 0 0 0-17.1-8.1 6.7 6.7 0 0 1 .9 9.9 12 12 0 0 1 6.9 8 22.7 22.7 0 0 0 9.3-9.8Z" />
      </g>
      <g fill="#EAA83F">
        <circle cx="32" cy="35" r="4.5" />
        <path d="M22.5 48.7a9.7 9.7 0 0 1 19 0 27 27 0 0 1-19 0Z" />
      </g>
    </svg>
  );
}
