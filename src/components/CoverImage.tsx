import { useState } from "react";

function initials(title: string): string {
  const words = title.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return (words.slice(0, 2).map((w) => w[0]).join("") || "?").toUpperCase();
}

function hue(title: string): number {
  let h = 0;
  for (let i = 0; i < title.length; i++) h = (h * 31 + title.charCodeAt(i)) % 360;
  return h;
}

/** Portrait 3:4 cover with a generated gradient placeholder fallback. */
export default function CoverImage({
  src,
  title,
  className = "",
  textClass = "text-4xl",
}: {
  src: string | null;
  title: string;
  className?: string;
  textClass?: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const showImg = src && failedSrc !== src;
  const h = hue(title);
  return (
    <div className={`aspect-[3/4] overflow-hidden rounded-lg border border-line bg-panel ${className}`}>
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
          className={`flex h-full w-full items-center justify-center font-bold text-white/70 ${textClass}`}
          style={{ background: `linear-gradient(135deg, hsl(${h} 45% 28%), hsl(${(h + 50) % 360} 50% 14%))` }}
        >
          {initials(title)}
        </div>
      )}
    </div>
  );
}
