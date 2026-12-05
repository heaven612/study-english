import {
  Anchor,
  Bug,
  CloudLightning,
  Cog,
  Compass,
  Music,
  Rocket,
  Zap,
} from 'lucide-react';
import type { BiomeId, SkinConfig } from '../types/game';

export function ExplorerAvatarSvg({ skin, size = 64 }: { skin: SkinConfig; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 80 80"
      fill="none"
      aria-label={skin.name}
      className="shrink-0"
    >
      {/* Subtle audio halo ring */}
      <circle cx="40" cy="40" r="34" stroke={skin.primaryColor} strokeOpacity="0.28" strokeWidth="2" />
      <circle cx="40" cy="40" r="27" fill="#0B1222" />

      {/* Skin-specific accessory */}
      {skin.id === 'diver' && (
        <path
          d="M22 36 A18 18 0 0 1 58 36"
          stroke="#67E8F9"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      )}
      {skin.id === 'jungle' && (
        <polygon points="15,34 26,28 26,46" fill="#84CC16" />
      )}
      {skin.id === 'racer' && (
        <rect x="16" y="30" width="9" height="20" rx="3" fill="#FB923C" />
      )}
      {skin.id === 'astronaut' && (
        <circle cx="42" cy="36" r="18" stroke="#E0E7FF" strokeWidth="2.2" strokeDasharray="4 3" />
      )}

      {/* Main kinetic torso */}
      <rect
        x="26"
        y="22"
        width="30"
        height="34"
        rx="9"
        fill="#111B30"
        stroke={skin.primaryColor}
        strokeWidth="3"
      />
      {/* Visor */}
      <rect x="40" y="29" width="13" height="9" rx="3.5" fill={skin.visorColor} />
      {/* Legs */}
      <line x1="35" y1="56" x2="29" y2="66" stroke={skin.primaryColor} strokeWidth="4" strokeLinecap="round" />
      <line x1="47" y1="56" x2="53" y2="66" stroke={skin.primaryColor} strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
}

export function BiomeIcon({ biome, color, size = 20 }: { biome: BiomeId; color: string; size?: number }) {
  const props = { size, style: { color }, strokeWidth: 2 };
  switch (biome) {
    case 'ocean':
      return <Anchor {...props} />;
    case 'factory':
      return <Cog {...props} />;
    case 'camp':
      return <Compass {...props} />;
    case 'skate':
      return <Zap {...props} />;
    case 'storm':
      return <CloudLightning {...props} />;
    case 'jungle':
      return <Bug {...props} />;
    case 'music':
      return <Music {...props} />;
    case 'galaxy':
      return <Rocket {...props} />;
  }
}
