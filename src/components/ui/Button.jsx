import React, { createContext, useContext } from 'react';

const ButtonGroupContext = createContext(null);

/**
 * Button variants and size classes mapping (5-Tier Button Scale - ADR 0017)
 */
const VARIANT_CLASSES = {
  primary: {
    tile: 'btn-tile-primary',
    default: 'btn-primary',
    outline: 'btn-outline',
    md: 'btn-md bg-blue-600 text-white hover:bg-blue-700 shadow-xs',
    sm: 'btn-sm bg-blue-600 text-white hover:bg-blue-700',
    xs: 'btn-xs bg-blue-600 text-white hover:bg-blue-700 shadow-2xs',
    icon: 'text-blue-600 bg-blue-50 hover:bg-blue-100 border-blue-200 dark:bg-blue-950/40 dark:text-blue-400 dark:border-blue-800',
  },
  secondary: {
    tile: 'btn-tile-secondary',
    default: 'btn-outline',
    outline: 'btn-outline',
    md: 'btn-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700',
    sm: 'btn-sm bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
    xs: 'btn-xs bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700',
    icon: 'text-slate-600 bg-slate-100 hover:bg-slate-200 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  },
  outline: {
    tile: 'btn-tile-outline',
    default: 'btn-outline',
    outline: 'btn-outline',
    md: 'btn-md btn-outline',
    sm: 'btn-sm btn-outline',
    xs: 'btn-xs border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800',
    icon: 'text-slate-600 bg-white hover:bg-slate-100 border-slate-300 dark:bg-slate-900 dark:text-slate-300 dark:border-slate-700',
  },
  danger: {
    tile: 'btn-tile-danger',
    default: 'btn-danger',
    outline: 'btn-outline border-rose-300 text-rose-600 hover:bg-rose-50 dark:border-rose-800 dark:text-rose-400',
    md: 'btn-md bg-rose-600 text-white hover:bg-rose-700 shadow-xs',
    sm: 'btn-sm bg-rose-600 text-white hover:bg-rose-700',
    xs: 'btn-xs bg-rose-600 text-white hover:bg-rose-700 shadow-2xs',
    icon: 'text-rose-600 bg-rose-50 hover:bg-rose-100 border-rose-200 dark:bg-rose-950/40 dark:text-rose-400 dark:border-rose-800',
  },
  success: {
    tile: 'btn-tile-success',
    default: 'btn-success',
    outline: 'btn-outline border-emerald-300 text-emerald-600 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-400',
    md: 'btn-md bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs',
    sm: 'btn-sm bg-emerald-600 text-white hover:bg-emerald-700',
    xs: 'btn-xs bg-emerald-600 text-white hover:bg-emerald-700 shadow-2xs',
    icon: 'text-emerald-600 bg-emerald-50 hover:bg-emerald-100 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-400 dark:border-emerald-800',
  },
};

/**
 * Standard Button Component adhering to the GemmaKnit Button Design System Contract (ADR 0015 & ADR 0017)
 */
export const Button = React.forwardRef(function Button(
  {
    variant = 'primary',
    size,
    icon,
    iconRight,
    fullWidth = false,
    className = '',
    children,
    as: Component = 'button',
    type = 'button',
    ...props
  },
  ref
) {
  const groupContext = useContext(ButtonGroupContext);
  
  // Resolve size: if inside ButtonGroup, defaults to 'tile' (56px) unless overridden
  const resolvedSize = size || (groupContext ? 'tile' : 'default');
  
  let baseClass = '';
  if (resolvedSize === 'tile' || resolvedSize === 'xl') {
    const variantMap = VARIANT_CLASSES[variant] || VARIANT_CLASSES.primary;
    baseClass = variantMap.tile;
  } else if (resolvedSize === 'md') {
    const variantMap = VARIANT_CLASSES[variant] || VARIANT_CLASSES.primary;
    baseClass = variantMap.md;
  } else if (resolvedSize === 'sm') {
    const variantMap = VARIANT_CLASSES[variant] || VARIANT_CLASSES.primary;
    baseClass = variantMap.sm;
  } else if (resolvedSize === 'xs') {
    const variantMap = VARIANT_CLASSES[variant] || VARIANT_CLASSES.primary;
    baseClass = variantMap.xs;
  } else if (resolvedSize === 'close') {
    baseClass = 'btn-close';
  } else if (resolvedSize === 'stepper') {
    baseClass = 'btn-stepper';
  } else if (resolvedSize === 'icon') {
    const variantMap = VARIANT_CLASSES[variant] || VARIANT_CLASSES.primary;
    baseClass = `btn-icon ${variantMap.icon}`;
  } else {
    // 'default' or 'lg' (44px)
    const variantMap = VARIANT_CLASSES[variant] || VARIANT_CLASSES.primary;
    baseClass = variantMap.default;
  }

  const widthClass = fullWidth && resolvedSize !== 'tile' && resolvedSize !== 'xl' ? 'w-full' : '';
  const combinedClasses = `${baseClass} ${widthClass} ${className}`.trim();

  // If size is tile or default with text children, wrap in text clamp container
  const renderChildren = () => {
    if (!children) return null;
    if ((resolvedSize === 'tile' || resolvedSize === 'xl') && typeof children === 'string') {
      return <span className="btn-tile-text">{children}</span>;
    }
    return children;
  };

  return (
    <Component
      ref={ref}
      type={Component === 'button' ? type : undefined}
      className={combinedClasses}
      {...props}
    >
      {icon && <span className="shrink-0 flex items-center">{icon}</span>}
      {renderChildren()}
      {iconRight && <span className="shrink-0 flex items-center">{iconRight}</span>}
    </Component>
  );
});

/**
 * ButtonGroup container component managing CSS Grid layout across viewports
 */
export function ButtonGroup({
  columns = 'responsive',
  gap = 'md',
  className = '',
  children,
  ...props
}) {
  const gapClasses = {
    sm: 'gap-2',
    md: 'gap-3', // 12px
    lg: 'gap-4', // 16px
  };

  let colClasses = 'btn-group';
  if (columns === 2) {
    colClasses = 'grid grid-cols-2';
  } else if (columns === 3) {
    colClasses = 'grid grid-cols-2 sm:grid-cols-3';
  } else if (columns === 4) {
    colClasses = 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4';
  }

  const appliedGap = gapClasses[gap] || gapClasses.md;
  const combinedClasses = `${colClasses} ${appliedGap} ${className}`.trim();

  return (
    <ButtonGroupContext.Provider value={{ isInGroup: true }}>
      <div className={combinedClasses} role="group" {...props}>
        {children}
      </div>
    </ButtonGroupContext.Provider>
  );
}

export default Button;
