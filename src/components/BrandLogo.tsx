interface BrandLogoProps {
  variant?: 'mark' | 'full';
  className?: string;
}

export function BrandLogo({ variant = 'full', className }: BrandLogoProps) {
  return (
    <img
      src={variant === 'mark' ? '/isked-mark.png' : '/isked-logo.png'}
      alt="iSked"
      className={className ?? (variant === 'mark' ? 'h-10 w-10' : 'h-32 w-auto')}
    />
  );
}
