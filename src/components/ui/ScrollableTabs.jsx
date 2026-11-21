import React from 'react';

/**
 * ScrollableTabs: Horizontal scrollable pill tab bar optimized for mobile touch and desktop navigation.
 *
 * @param {Array<{ id: string, label: string, icon?: React.ReactNode, count?: number|string, badge?: number|string }>} tabs - Array of tab definitions
 * @param {string} activeTab - Currently selected tab id
 * @param {(tabId: string) => void} onChange - Callback triggered on tab switch
 * @param {string} className - Additional CSS classes for container
 * @param {'default'|'sm'} size - Tab size ('default' min-h 44px, 'sm' min-h 36px)
 */
export function ScrollableTabs({
  tabs = [],
  activeTab,
  onChange,
  className = '',
  size = 'default',
}) {
  return (
    <div
      className={`tab-strip ${className}`.trim()}
      role="tablist"
      style={{ WebkitOverflowScrolling: 'touch' }}
    >
      {tabs.map((tab) => {
        const isActive = activeTab === tab.id;
        const count = tab.count ?? tab.badge;
        const sizeClass = size === 'sm' ? 'text-[11px] py-1.5 px-3 min-h-[36px]' : '';

        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange && onChange(tab.id)}
            className={`tab-pill flex-1 min-w-[150px] sm:min-w-[180px] h-11 justify-center whitespace-nowrap text-center ${isActive ? 'tab-pill-active' : ''} ${sizeClass}`.trim()}
          >
            {tab.icon && <span className="shrink-0 flex items-center">{tab.icon}</span>}
            <span className="whitespace-nowrap">{tab.label}</span>
            {count !== undefined && count !== null && (
              <span className={`tab-pill-badge shrink-0 ${isActive ? 'bg-white/20 text-white' : ''}`.trim()}>
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export default ScrollableTabs;
