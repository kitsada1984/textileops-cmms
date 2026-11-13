import { useState, useRef, useEffect, useCallback } from 'react'
import { createPortal } from 'react-dom'
import {
  SlidersHorizontal,
  ArrowUp,
  ArrowDown,
  X,
  Check,
  Filter,
  Search,
  CalendarDays,
  Hash,
} from 'lucide-react'
import { EMPTY_FILTER_SORT, getActiveFilterCount, isFilterValueActive, optionLabel, optionValue } from '../../utils/filterSort'

export const INIT_FS = EMPTY_FILTER_SORT
const MOBILE_QUERY = '(max-width: 640px)'

function cloneFilterSort(next = INIT_FS) {
  const sort = next?.sort || INIT_FS.sort
  const filters = next?.filters || {}
  return {
    sort: { key: sort.key || '', dir: sort.dir || 'asc' },
    filters: Object.fromEntries(
      Object.entries(filters).map(([key, val]) => [
        key,
        Array.isArray(val) ? [...val] : val && typeof val === 'object' ? { ...val } : val,
      ])
    ),
  }
}

export default function FilterSortPanel({ cols, columns, value = INIT_FS, onChange }) {
  const panelCols = cols ?? columns ?? []
  const [open, setOpen] = useState(false)
  const [draftValue, setDraftValue] = useState(() => cloneFilterSort(value))
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(MOBILE_QUERY).matches
      : false
  )
  const ref = useRef(null)
  const buttonRef = useRef(null)
  const panelRef = useRef(null)
  const [btnCoords, setBtnCoords] = useState(null)

  const updateCoords = useCallback(() => {
    if (buttonRef.current) {
      const r = buttonRef.current.getBoundingClientRect()
      setBtnCoords({
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
        width: r.width,
        height: r.height,
      })
    }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const mq = window.matchMedia(MOBILE_QUERY)
    const update = () => setIsMobile(mq.matches)
    update()
    mq.addEventListener?.('change', update)
    return () => mq.removeEventListener?.('change', update)
  }, [])

  const cancelChanges = useCallback(() => {
    setDraftValue(cloneFilterSort(value))
    setOpen(false)
  }, [value])

  useEffect(() => {
    if (!open) return
    const h = (e) => {
      if (ref.current && ref.current.contains(e.target)) return
      if (buttonRef.current && buttonRef.current.contains(e.target)) return
      if (panelRef.current && panelRef.current.contains(e.target)) return
      cancelChanges()
    }
    document.addEventListener('pointerdown', h)
    return () => document.removeEventListener('pointerdown', h)
  }, [open, cancelChanges])

  useEffect(() => {
    if (!open) return
    updateCoords()
    const handleScrollOrResize = () => updateCoords()
    window.addEventListener('resize', handleScrollOrResize)
    window.addEventListener('scroll', handleScrollOrResize, true)
    return () => {
      window.removeEventListener('resize', handleScrollOrResize)
      window.removeEventListener('scroll', handleScrollOrResize, true)
    }
  }, [open, updateCoords])

  useEffect(() => {
    if (!open) setDraftValue(cloneFilterSort(value))
  }, [open, value])

  useEffect(() => {
    if (!open || !isMobile) return undefined
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = prev }
  }, [open, isMobile])

  const activeValue = open ? draftValue : value
  const sort = activeValue?.sort ?? { key: '', dir: 'asc' }
  const filters = activeValue?.filters ?? {}
  const sortable = panelCols.filter(c => c.sortable)
  const filterable = panelCols.filter(c => c.filter)
  const filterActive = getActiveFilterCount(filters)
  const total = filterActive + (sort.key ? 1 : 0)

  const openPanel = () => {
    setDraftValue(cloneFilterSort(value))
    updateCoords()
    setOpen(true)
  }
  const commitChanges = () => {
    onChange?.(cloneFilterSort(draftValue))
    setOpen(false)
  }
  const updateDraft = (partial) => setDraftValue(prev => ({ ...prev, ...partial }))
  const setSort = (key) => updateDraft({ sort: { key, dir: sort.dir || 'asc' } })
  const setDir = (dir) => updateDraft({ sort: { ...sort, dir } })
  const setFilter = (key, val) => updateDraft({ filters: { ...filters, [key]: val } })
  const clearAll = () => setDraftValue(cloneFilterSort(INIT_FS))

  const toggleOpt = (key, opt, multi = true) => {
    if (!multi) {
      const cur = filters[key]
      setFilter(key, String(cur) === String(opt) ? '' : opt)
      return
    }
    const cur = Array.isArray(filters[key]) ? filters[key] : []
    setFilter(key, cur.map(String).includes(String(opt)) ? cur.filter(v => String(v) !== String(opt)) : [...cur, opt])
  }

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => open ? cancelChanges() : openPanel()}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 8,
          padding: '9px 14px',
          borderRadius: 14,
          fontSize: 13,
          fontWeight: 800,
          cursor: 'pointer',
          outline: 'none',
          whiteSpace: 'nowrap',
          flexShrink: 0,
          flexWrap: 'nowrap',
          minHeight: 44,
          transition: 'all 160ms ease',
          border: `1px solid ${total > 0 ? 'var(--accent)' : open ? 'var(--accent)' : 'var(--border)'}`,
          background: total > 0
            ? 'linear-gradient(135deg, rgba(37,99,235,0.08) 0%, rgba(79,70,229,0.06) 100%)'
            : open ? 'var(--bg-thead)' : 'var(--bg-card)',
          color: total > 0 ? 'var(--accent)' : 'var(--text-700)',
          boxShadow: total > 0
            ? '0 4px 14px rgba(37,99,235,0.15)'
            : '0 1px 3px rgba(0,0,0,0.04)',
        }}
      >
        <SlidersHorizontal size={15} style={{ flexShrink: 0 }} />
        <span style={{ whiteSpace: 'nowrap', display: 'inline-block' }}>ตัวกรอง</span>
        {total > 0 && (
          <span style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            minWidth: 20,
            height: 20,
            borderRadius: 999,
            padding: '0 6px',
            background: 'var(--accent)',
            color: '#fff',
            fontSize: 11,
            fontWeight: 900,
            lineHeight: 1,
            flexShrink: 0,
            whiteSpace: 'nowrap',
          }}>
            {total}
          </span>
        )}
      </button>

      {typeof document !== 'undefined' && document.body && open ? createPortal(
        <>
          {isMobile && (
            <div
              aria-hidden="true"
              onClick={cancelChanges}
              style={{
                position: 'fixed',
                inset: 0,
                zIndex: 9998,
                background: 'rgba(0,0,0,0.4)',
                backdropFilter: 'blur(4px)',
              }}
            />
          )}
          <div ref={panelRef} style={panelStyle(isMobile, btnCoords)}>
            <div style={{ height: 3, background: 'var(--accent-gradient)' }} />

            <div style={{
              padding: isMobile ? '14px 14px 12px' : '16px 18px 14px',
              flex: '1 1 auto',
              minHeight: 0,
              overflowY: 'auto',
              WebkitOverflowScrolling: 'touch',
            }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 900, color: 'var(--text-900)' }}>ตัวกรองข้อมูล</div>
                  <div style={{ fontSize: 11, color: 'var(--text-500)', marginTop: 2 }}>
                    ค้นให้แคบลงด้วยคอลัมน์ วันที่ ตัวเลข สถานะ และข้อความ
                  </div>
                </div>
                {isMobile && (
                  <button type="button" onClick={cancelChanges} style={closeStyle()}>
                    <X size={14} />
                  </button>
                )}
              </div>

              {sortable.length > 0 && (
                <section style={sectionStyle()}>
                  <SectionTitle icon={<ArrowUp size={13} />} label="เรียงลำดับ" tone="var(--accent)" />
                  <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr auto auto', gap: 8 }}>
                    <select
                      className="select"
                      value={sort.key}
                      onChange={e => setSort(e.target.value)}
                      style={{ minHeight: 40, fontSize: 12, fontWeight: 700 }}
                    >
                      <option value="">เลือกคอลัมน์</option>
                      {sortable.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
                    </select>
                    <DirButton active={Boolean(sort.key && sort.dir === 'asc')} disabled={!sort.key} onClick={() => setDir('asc')} icon={<ArrowUp size={13} />} label="น้อย" />
                    <DirButton active={Boolean(sort.key && sort.dir === 'desc')} disabled={!sort.key} onClick={() => setDir('desc')} icon={<ArrowDown size={13} />} label="มาก" />
                  </div>
                </section>
              )}

              <section style={{ ...sectionStyle(), marginTop: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                  <SectionTitle icon={<Filter size={13} />} label="เงื่อนไขกรองข้อมูล" tone="var(--accent)" />
                  {filterActive > 0 && (
                    <button type="button" onClick={clearAll} style={miniClearStyle()}>
                      <X size={10} /> ล้างเงื่อนไข
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {filterable.map(col => {
                    const val = filters[col.key]
                    return (
                      <FilterField
                        key={col.key}
                        col={col}
                        value={val}
                        onChange={nextVal => setFilter(col.key, nextVal)}
                        onToggle={toggleOpt}
                      />
                    )
                  })}
                </div>
              </section>
            </div>

            <div style={footerStyle(isMobile)}>
              <button type="button" onClick={cancelChanges} style={secondaryActionStyle(isMobile)}>
                ยกเลิก
              </button>
              <button type="button" onClick={commitChanges} style={confirmActionStyle(isMobile)}>
                {total > 0 ? `นำไปใช้ (${total})` : 'นำไปใช้'}
              </button>
            </div>
          </div>
        </>,
        document.body
      ) : null}
    </div>
  )
}

function SectionTitle({ icon, label, tone = 'var(--text-600)' }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8, fontSize: 11, fontWeight: 900, color: tone, letterSpacing: '0.04em' }}>
      {icon}
      <span>{label}</span>
    </div>
  )
}

function FilterField({ col, value, onChange, onToggle }) {
  const type = col?.filter?.type || 'text'
  const active = isFilterValueActive(value)
  const options = col.filter?.opts || col.filter?.options || []

  return (
    <div style={{
      border: '1px solid var(--border-subtle)',
      background: 'var(--bg-card)',
      borderRadius: 14,
      padding: '10px 12px',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <FieldIcon type={type} active={active} />
          <span style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-900)' }}>{col.label}</span>
        </div>
        {active && (
          <button
        type="button"
        onClick={() => onChange(type === 'select' ? [] : type === 'number' || type === 'date' ? {} : '')}
            style={miniClearStyle()}
          >
            <X size={10} /> ล้าง
          </button>
        )}
      </div>

      {type === 'select' && (() => {
        const multi = col.filter.multi !== false
        // ตัวเลือกน้อยกว่า 5 รายการ → ใช้การ์ดกดเลือกได้หลายรายการ / ตั้งแต่ 5 ขึ้นไป → ดรอปดาวน์ลิสต์
        const useChips = multi && options.length > 0 && options.length < 5
        const selectedSingleVal = Array.isArray(value) ? (value.length === 1 ? value[0] : '') : (value || '')
        const selectedList = Array.isArray(value) ? value.map(String) : (value ? [String(value)] : [])

        if (useChips) {
          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              {/* การ์ดตัวเลือก (กดเลือกได้หลายรายการ) */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {options.map((opt) => {
                  const ov = String(optionValue(opt))
                  const ol = optionLabel(opt)
                  const selected = selectedList.includes(ov)
                  return (
                    <button
                      key={String(ov)}
                      type="button"
                      onClick={() => onToggle(col.key, ov, true)}
                      aria-pressed={selected}
                      aria-label={`ตัวเลือก ${ol}`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '6px 11px',
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: 700,
                        cursor: 'pointer',
                        transition: 'all 120ms ease',
                        border: selected ? '1.5px solid #10b981' : '1px solid var(--border, #e2e8f0)',
                        background: selected ? 'rgba(16,185,129,0.14)' : 'var(--bg-input, #f8fafc)',
                        color: selected ? '#059669' : 'var(--text-700, #334155)',
                      }}
                    >
                      {selected ? '✓ ' : ''}{ol}
                    </button>
                  )
                })}
              </div>

              {/* Optional Free Text Search */}
              <input
                className="input text-xs"
                type="text"
                value={Array.isArray(value) ? value.join(', ') : (value || '')}
                onChange={(e) => onChange(e.target.value)}
                placeholder={`หรือพิมพ์ระบุคำค้นหา ${col.label}...`}
                style={{ fontSize: 12, minHeight: 34 }}
              />
            </div>
          )
        }

        return (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            {/* Dropdown List (<select>) */}
            <select
              className="select text-xs w-full font-medium"
              value={selectedSingleVal}
              onChange={(e) => {
                const val = e.target.value
                if (!val) {
                  onChange(col.filter.multi !== false ? [] : '')
                } else {
                  onChange(col.filter.multi !== false ? [val] : val)
                }
              }}
              style={{ minHeight: 38, fontSize: 12 }}
              aria-label={`ดรอปดาวน์ลิสต์ ${col.label}`}
            >
              <option value="">— เลือกจากดรอปดาวน์ลิสต์ ({col.label}) —</option>
              {options.map((opt) => {
                const ov = optionValue(opt)
                const ol = optionLabel(opt)
                return (
                  <option key={String(ov)} value={String(ov)}>
                    {ol}
                  </option>
                )
              })}
            </select>

            {/* Optional Free Text Search */}
            <input
              className="input text-xs"
              type="text"
              value={Array.isArray(value) ? value.join(', ') : (value || '')}
              onChange={(e) => onChange(e.target.value)}
              placeholder={`หรือพิมพ์ระบุคำค้นหา ${col.label}...`}
              style={{ fontSize: 12, minHeight: 34 }}
            />
          </div>
        )
      })()}

      {type === 'number' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <input className="input" type="number" value={value?.min || ''} onChange={e => onChange({ ...(value || {}), min: e.target.value })} placeholder="ต่ำสุด" />
          <input className="input" type="number" value={value?.max || ''} onChange={e => onChange({ ...(value || {}), max: e.target.value })} placeholder="สูงสุด" />
        </div>
      )}

      {type === 'date' && (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <input className="input" type="date" value={value?.from || ''} onChange={e => onChange({ ...(value || {}), from: e.target.value })} />
          <input className="input" type="date" value={value?.to || ''} onChange={e => onChange({ ...(value || {}), to: e.target.value })} />
        </div>
      )}

      {!['select', 'number', 'date'].includes(type) && (
        <input
          className="input"
          type="text"
          value={value || ''}
          onChange={e => onChange(e.target.value)}
          placeholder={`ค้นหา ${col.label}...`}
        />
      )}
    </div>
  )
}

function FieldIcon({ type, active }) {
  const color = active ? 'var(--accent)' : 'var(--text-400)'
  const icon = type === 'select'
    ? <Filter size={12} />
    : type === 'number'
      ? <Hash size={12} />
      : type === 'date'
        ? <CalendarDays size={12} />
        : <Search size={12} />
  return (
    <span style={{
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: 22,
      height: 22,
      borderRadius: 8,
      color,
      background: active ? 'rgba(37,99,235,0.12)' : 'var(--bg-thead)',
    }}>
      {icon}
    </span>
  )
}

function panelStyle(isMobile, btnCoords) {
  if (isMobile) {
    return {
      position: 'fixed',
      left: 12,
      right: 12,
      bottom: 12,
      maxHeight: 'calc(100dvh - 24px)',
      zIndex: 9999,
      display: 'flex',
      flexDirection: 'column',
      background: 'var(--bg-card)',
      border: '1px solid var(--border)',
      borderRadius: 22,
      boxShadow: '0 26px 72px rgba(0,0,0,0.34), 0 8px 22px rgba(15,23,42,0.12)',
      overflow: 'hidden',
    }
  }

  const winWidth = typeof window !== 'undefined' ? window.innerWidth : 1200
  const winHeight = typeof window !== 'undefined' ? window.innerHeight : 800
  const panelWidth = Math.min(440, winWidth - 32)

  let left = btnCoords ? btnCoords.left : 16
  if (left + panelWidth > winWidth - 16) {
    left = Math.max(16, winWidth - panelWidth - 16)
  }
  if (left < 16) left = 16

  const btnBottom = btnCoords ? btnCoords.bottom : 100
  const btnTop = btnCoords ? btnCoords.top : 50
  const spaceBelow = winHeight - btnBottom
  const spaceAbove = btnTop
  const preferAbove = spaceBelow < 420 && spaceAbove > spaceBelow

  const top = preferAbove ? undefined : btnBottom + 8
  const bottom = preferAbove ? Math.max(16, winHeight - btnTop + 8) : undefined
  const maxHeight = preferAbove
    ? Math.min(680, spaceAbove - 24)
    : Math.min(680, spaceBelow - 24)

  return {
    position: 'fixed',
    top: top !== undefined ? `${top}px` : undefined,
    bottom: bottom !== undefined ? `${bottom}px` : undefined,
    left: `${left}px`,
    width: `${panelWidth}px`,
    maxHeight: `${maxHeight}px`,
    zIndex: 9999,
    display: 'flex',
    flexDirection: 'column',
    background: 'var(--bg-card)',
    border: '1px solid var(--border)',
    borderRadius: 22,
    boxShadow: '0 26px 72px rgba(15,23,42,0.22), 0 8px 24px rgba(15,23,42,0.12)',
    overflow: 'hidden',
  }
}

function closeStyle() {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 34,
    height: 34,
    borderRadius: 12,
    flexShrink: 0,
    cursor: 'pointer',
    color: 'var(--text-600)',
    background: 'var(--bg-thead)',
    border: '1px solid var(--border)',
  }
}

function DirButton({ active, disabled, onClick, icon, label }) {
  return (
    <button
        type="button"
        onClick={onClick}
      disabled={disabled}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 5,
        padding: '9px 11px',
        borderRadius: 12,
        fontSize: 11,
        fontWeight: 900,
        cursor: disabled ? 'not-allowed' : 'pointer',
        border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
        background: active ? 'var(--accent-gradient)' : 'var(--bg-card)',
        color: disabled ? 'var(--text-300)' : active ? '#fff' : 'var(--text-700)',
        boxShadow: active ? '0 4px 12px rgba(37,99,235,0.25)' : 'none',
      }}
    >
      {icon}{label}
    </button>
  )
}

function sectionStyle() {
  return {
    border: '1px solid var(--border-subtle)',
    background: 'var(--bg-thead)',
    borderRadius: 18,
    padding: 12,
  }
}

function footerStyle(isMobile) {
  return {
    display: 'grid',
    gridTemplateColumns: isMobile ? '1fr' : 'minmax(110px, 0.55fr) 1fr',
    gap: 8,
    padding: isMobile ? '12px 14px 14px' : '12px 18px 16px',
    borderTop: '1px solid var(--border-subtle)',
    background: 'var(--bg-card)',
    flexShrink: 0,
  }
}

function footerButtonBase(isMobile) {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    minHeight: isMobile ? 42 : 40,
    padding: isMobile ? '10px 12px' : '9px 14px',
    borderRadius: 12,
    fontSize: 12,
    fontWeight: 900,
    lineHeight: 1.25,
    textAlign: 'center',
    whiteSpace: 'normal',
    cursor: 'pointer',
  }
}

function secondaryActionStyle(isMobile) {
  return {
    ...footerButtonBase(isMobile),
    color: 'var(--text-700)',
    background: 'var(--bg-thead)',
    border: '1px solid var(--border)',
  }
}

function confirmActionStyle(isMobile) {
  return {
    ...footerButtonBase(isMobile),
    color: '#fff',
    background: 'var(--accent-gradient)',
    border: '1px solid rgba(255,255,255,0.2)',
    boxShadow: '0 4px 16px rgba(37,99,235,0.3)',
  }
}

function miniClearStyle() {
  return {
    marginLeft: 'auto',
    display: 'inline-flex',
    alignItems: 'center',
    gap: 3,
    padding: '3px 8px',
    borderRadius: 999,
    fontSize: 10,
    fontWeight: 800,
    cursor: 'pointer',
    color: '#e11d48',
    background: '#fff1f2',
    border: '1px solid #fecdd3',
  }
}
