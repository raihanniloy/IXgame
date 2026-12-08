import { useState, type ReactNode } from "react";

function initials(title: string): string {
  const words = title.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return (words.slice(0, 2).map((w) => w[0]).join("") || "?").toUpperCase();
}

const GRADIENTS = [
  "linear-gradient(160deg, #FF2E9A 0%, #6A1BB5 55%, #12082C 100%)",
  "linear-gradient(160deg, #22E4FF 0%, #2B48D6 55%, #0B0A2A 100%)",
  "linear-gradient(170deg, #FFB03D 0%, #FF2E9A 45%, #3A0F5C 100%)",
  "linear-gradient(160deg, #A855F7 0%, #3B1D8F 55%, #0D0822 100%)",
  "linear-gradient(160deg, #3DFFC5 0%, #1C7FD6 50%, #0B0A2A 100%)",
  "linear-gradient(160deg, #FF5C7A 0%, #A01570 50%, #1A0730 100%)",
];

function pick(title: string): string {
  let h = 0;
  for (let i = 0; i < title.length; i++) h = (h * 31 + title.charCodeAt(i)) % 997;
  return GRADIENTS[h % GRADIENTS.length];
}

/** Portrait 3:4 cover with a neon gradient placeholder fallback. */
export default function CoverImage({
  src,
  title,
  className = "",
  textClass = "text-4xl",
  showInitials = true,
  children,
}: {
  src: string | null;
  title: string;
  className?: string;
  textClass?: string;
  showInitials?: boolean;
  /** Absolutely positioned overlay content (scanlines, title, badges). */
  children?: ReactNode;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImg = src && failedSrc !== src;
  return (
    <div
      className={`relative aspect-[3/4] overflow-hidden rounded-xl border border-white/10 bg-panel ${className}`}
    >
      {showImg ? (
        <img
          src={src}
          alt={title}
          loading="lazy"
          onError={() => setFailedSrc(src)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div
          className={`font-exo flex h-full w-full items-center justify-center font-black text-white/70 ${textClass}`}
          style={{ background: pick(title) }}
        >
          {showInitials ? initials(title) : null}
        </div>
      )}
      {children}
    </div>
  );
}
