import { useEffect, useState, type ReactNode } from 'react';

/** Initials for an avatar chip, e.g. "Sam Rivera" → "SR". */
function initialsOf(name: string | null | undefined): string {
  if (!name) return '?';
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

/**
 * Round staff avatar: the person's Google profile picture (profiles.photo_url,
 * saved at sign-in) when there is one, otherwise their initials. Falls back to
 * initials if the picture fails to load. `className` sets size, colors and
 * text style exactly as the old initials chip did, so swapping it in keeps
 * the same look.
 */
export function Avatar({
  name,
  photoUrl,
  className = '',
  fallback,
}: {
  name: string | null | undefined;
  photoUrl?: string | null;
  className?: string;
  /** What to show instead of initials when there's no photo (e.g. "#" for a group). */
  fallback?: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [photoUrl]);
  const showPhoto = !!photoUrl && !failed;

  return (
    <span className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-full ${className}`}>
      {showPhoto ? (
        <img
          src={photoUrl}
          alt=""
          aria-hidden
          // Google profile pictures can refuse to load when a referrer is sent.
          referrerPolicy="no-referrer"
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        fallback ?? initialsOf(name)
      )}
    </span>
  );
}
