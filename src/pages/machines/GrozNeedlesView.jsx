import { useState, useMemo } from 'react'
import {
  Cpu,
  Layers,
  Search,
  X,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Factory,
  Sparkles,
  CheckCircle2,
} from 'lucide-react'
import {
  GROZ_CODE_GUIDE,
  GROZ_MANUFACTURER_ORDER,
  GROZ_MANUFACTURER_LABELS,
  buildGrozCatalogWithMachines,
} from '../../utils/grozNeedleCatalog'

const TYPE_BADGE_MAP = {
  S: { label: 'S (หน้าเดียว)', cls: 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800' },
  D: { label: 'D (สองหน้า)', cls: 'bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800' },
  'S.Jac.': { label: 'S.Jac. (แจ็คการ์ดหน้าเดียว)', cls: 'bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/60 dark:text-purple-300 dark:border-purple-800' },
  'D.Jac.': { label: 'D.Jac. (แจ็คการ์ดสองหน้า)', cls: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800' },
}

const MFR_COLOR_MAP = {
  Mayer: 'from-blue-600 to-indigo-700',
  Wellknit: 'from-emerald-600 to-teal-700',
  Pailung: 'from-amber-600 to-orange-700',
  'Day Fuh': 'from-purple-600 to-indigo-700',
  Terrot: 'from-rose-600 to-pink-700',
  BIAODA: 'from-slate-600 to-slate-800',
  SANTONI: 'from-cyan-600 to-sky-700',
  'TIEN YANG': 'from-teal-600 to-emerald-700',
}

function CodeBadge({ code, variant = 'cyl' }) {
  if (!code || !code.trim()) {
    return <span className="text-slate-300 dark:text-slate-600 text-[11px]">—</span>
  }
  const colorCls =
    variant === 'dial'
      ? 'bg-blue-50/90 text-blue-800 border-blue-200/80 dark:bg-blue-950/50 dark:text-blue-200 dark:border-blue-800'
      : variant === 'sinker'
        ? 'bg-amber-50/90 text-amber-900 border-amber-200/80 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800'
        : 'bg-emerald-50/90 text-emerald-900 border-emerald-200/80 dark:bg-emerald-950/50 dark:text-emerald-200 dark:border-emerald-800'

  return (
    <span
      className={`inline-block font-mono text-[11px] font-bold px-2 py-0.5 rounded-lg border whitespace-nowrap ${colorCls}`}
    >
      {code}
    </span>
  )
}

export default function GrozNeedlesView({ logic = null, machines: propMachines = null }) {
  const machines = propMachines || logic?.data || []
  const setDetailRec = logic?.setDetailRec || null

  const [selectedMfr, setSelectedMfr] = useState('ALL')
  const [selectedType, setSelectedType] = useState('ALL')
  const [selectedGauge, setSelectedGauge] = useState('ALL')
  const [searchQuery, setSearchQuery] = useState('')
  const [showGuide, setShowGuide] = useState(true)

  const { rows, stats } = useMemo(
    () => buildGrozCatalogWithMachines(machines),
    [machines]
  )

  const mfrCounts = useMemo(() => {
    const map = { ALL: stats.totalMachines }
    GROZ_MANUFACTURER_ORDER.forEach((m) => {
      map[m] = 0
    })
    rows.forEach((r) => {
      map[r.manufacturer] = (map[r.manufacturer] || 0) + r.mcs.length
    })
    return map
  }, [rows, stats.totalMachines])

  const gaugeOptions = useMemo(() => {
    const set = new Set(rows.map((r) => r.gauge))
    return Array.from(set).sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
  }, [rows])

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return rows.filter((r) => {
      if (selectedMfr !== 'ALL' && r.manufacturer !== selectedMfr) return false
      if (selectedType !== 'ALL' && r.type !== selectedType) return false
      if (selectedGauge !== 'ALL' && r.gauge !== selectedGauge) return false
      if (q) {
        const haystack = [
          r.manufacturer,
          GROZ_MANUFACTURER_LABELS[r.manufacturer] || '',
          r.model,
          r.type,
          r.gauge,
          r.dia,
          r.mcs.join(' '),
          r.dial_t1,
          r.dial_t2,
          r.cyl_t1,
          r.cyl_t2,
          r.cyl_t3,
          r.cyl_t4,
          r.sinker,
        ]
          .join(' ')
          .toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    })
  }, [rows, selectedMfr, selectedType, selectedGauge, searchQuery])

  const groupedByManufacturer = useMemo(() => {
    const groups = []
    GROZ_MANUFACTURER_ORDER.forEach((mfr) => {
      const mfrRows = filteredRows.filter((r) => r.manufacturer === mfr)
      if (mfrRows.length > 0) {
        const mcCount = mfrRows.reduce((sum, r) => sum + r.mcs.length, 0)
        groups.push({
          manufacturer: mfr,
          label: GROZ_MANUFACTURER_LABELS[mfr] || mfr,
          mcCount,
          rows: mfrRows,
        })
      }
    })
    return groups
  }, [filteredRows])

  const hasActiveFilter =
    selectedMfr !== 'ALL' || selectedType !== 'ALL' || selectedGauge !== 'ALL' || Boolean(searchQuery.trim())

  const clearFilters = () => {
    setSelectedMfr('ALL')
    setSelectedType('ALL')
    setSelectedGauge('ALL')
    setSearchQuery('')
  }

  return (
    <div className="groz-needles-view space-y-4" data-testid="groz-needles-view">
      {/* ── 1. TOP KPI SUMMARY CARDS ─────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="card p-3.5 sm:p-4 flex items-center justify-between border border-slate-200 dark:border-slate-800">
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">ผู้ผลิตเครื่องจักร</div>
            <div className="text-lg sm:text-xl font-black mt-0.5 text-blue-600 dark:text-blue-400 font-mono">
              {stats.manufacturersCount} <span className="text-xs font-normal text-slate-400">บริษัท</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-2xl bg-blue-500/10 text-blue-600 flex items-center justify-center font-bold shrink-0">
            <Factory size={18} />
          </div>
        </div>

        <div className="card p-3.5 sm:p-4 flex items-center justify-between border border-slate-200 dark:border-slate-800">
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">รุ่น & สเปกเครื่องจักร</div>
            <div className="text-lg sm:text-xl font-black mt-0.5 text-indigo-600 dark:text-indigo-400 font-mono">
              {stats.modelGroupsCount} <span className="text-xs font-normal text-slate-400">กลุ่มรุ่น</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-2xl bg-indigo-500/10 text-indigo-600 flex items-center justify-center font-bold shrink-0">
            <Layers size={18} />
          </div>
        </div>

        <div className="card p-3.5 sm:p-4 flex items-center justify-between border border-slate-200 dark:border-slate-800">
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">เครื่องจักรทั้งหมด</div>
            <div className="text-lg sm:text-xl font-black mt-0.5 text-emerald-600 dark:text-emerald-400 font-mono">
              {stats.totalMachines} <span className="text-xs font-normal text-slate-400">เครื่อง</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-2xl bg-emerald-500/10 text-emerald-600 flex items-center justify-center font-bold shrink-0">
            <Cpu size={18} />
          </div>
        </div>

        <div className="card p-3.5 sm:p-4 flex items-center justify-between border border-slate-200 dark:border-slate-800">
          <div>
            <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">รหัสเข็ม/ซิงเกอร์ Groz</div>
            <div className="text-lg sm:text-xl font-black mt-0.5 text-amber-600 dark:text-amber-400 font-mono">
              {stats.uniqueGrozCodesCount} <span className="text-xs font-normal text-slate-400">รหัส</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-2xl bg-amber-500/10 text-amber-600 flex items-center justify-center font-bold shrink-0">
            <Sparkles size={18} />
          </div>
        </div>
      </div>

      {/* ── 2. GROZ-BECKERT CODE DECODER GUIDE (COLLAPSIBLE) ─── */}
      <div className="card border border-indigo-200/80 dark:border-indigo-900/60 overflow-hidden">
        <button
          type="button"
          onClick={() => setShowGuide((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between bg-gradient-to-r from-indigo-50/80 via-white to-sky-50/70 dark:from-slate-800 dark:to-slate-900 text-left cursor-pointer"
        >
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
              <BookOpen size={15} />
            </div>
            <div>
              <h3 className="text-xs sm:text-sm font-black text-slate-800 dark:text-slate-100">
                💡 คู่มือวิธีอ่านรหัสเข็ม & ซิงเกอร์บริษัท Groz-Beckert (VO · WO · VOTA · LS · LC · SNK)
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                สรุปความหมายตัวอักษรและตัวเลขบนกล่องเข็ม Groz-Beckert เพื่อให้ช่างและสโตร์เทียบสเปกได้ทันที
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center gap-1 shrink-0">
            {showGuide ? (
              <>
                <ChevronUp size={14} />
                <span className="hidden sm:inline">พับคู่มือ</span>
              </>
            ) : (
              <>
                <ChevronDown size={14} />
                <span className="hidden sm:inline">เปิดดูคู่มือ</span>
              </>
            )}
          </span>
        </button>

        {showGuide && (
          <div className="p-3.5 sm:p-4 border-t border-indigo-100 dark:border-slate-800 bg-white dark:bg-slate-900 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {GROZ_CODE_GUIDE.map((g) => (
              <div
                key={g.code}
                className="p-3 rounded-xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 flex flex-col gap-1"
              >
                <div className="flex items-center gap-2">
                  <span className={`font-mono text-xs font-black px-2 py-0.5 rounded-md border ${g.badgeClass}`}>
                    {g.code}
                  </span>
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-100">{g.title}</span>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">{g.desc}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── 3. FILTER & SEARCH TOOLBAR ─────────────────── */}
      <div className="card p-4 border border-slate-200 dark:border-slate-800 space-y-3">
        {/* Row 1: Manufacturer Pills */}
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
            1) เลือกผู้ผลิตเครื่องจักร (Manufacturer)
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedMfr('ALL')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                selectedMfr === 'ALL'
                  ? 'bg-slate-800 text-white shadow-xs'
                  : 'bg-slate-100 hover:bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
            >
              <span>ทุกผู้ผลิต</span>
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-black/15 font-mono">
                {mfrCounts.ALL}
              </span>
            </button>

            {GROZ_MANUFACTURER_ORDER.map((mfr) => (
              <button
                key={mfr}
                type="button"
                onClick={() => setSelectedMfr(mfr)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${
                  selectedMfr === mfr
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'bg-slate-100 hover:bg-indigo-50 text-slate-700 hover:text-indigo-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <span>{mfr}</span>
                <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-black/10 font-mono">
                  {mfrCounts[mfr] || 0}
                </span>
              </button>
            ))}
          </div>
        </div>

        {/* Row 2: Type Pills + Gauge Select + Search Input */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { key: 'ALL', label: 'ทุกประเภท' },
              { key: 'S', label: 'S (หน้าเดียว)' },
              { key: 'D', label: 'D (สองหน้า)' },
              { key: 'S.Jac.', label: 'S.Jac.' },
              { key: 'D.Jac.', label: 'D.Jac.' },
            ].map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setSelectedType(t.key)}
                className={`px-2.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
                  selectedType === t.key
                    ? 'bg-blue-600 text-white shadow-2xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                {t.label}
              </button>
            ))}

            <select
              aria-label="กรองตามเกจ"
              value={selectedGauge}
              onChange={(e) => setSelectedGauge(e.target.value)}
              className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer"
            >
              <option value="ALL">ทุกเกจ (All Gauges)</option>
              {gaugeOptions.map((g) => (
                <option key={g} value={g}>
                  เกจ {g}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1 lg:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหารหัสเข็ม (เช่น WO146, VO-LS105), รุ่น, หรือเบอร์เครื่อง..."
                className="w-full pl-9 pr-8 py-1.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-xs focus:bg-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
            </div>

            {hasActiveFilter && (
              <button
                type="button"
                onClick={clearFilters}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-rose-50 text-rose-600 hover:bg-rose-100 border border-rose-200 transition cursor-pointer shrink-0 flex items-center gap-1"
              >
                <X size={13} />
                <span>ล้างตัวกรอง</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── 4. GROUPED TABLES BY MANUFACTURER ─────────────────── */}
      {groupedByManufacturer.length === 0 ? (
        <div className="card p-12 text-center text-slate-400 border border-slate-200 dark:border-slate-800">
          <Layers className="w-10 h-10 mx-auto mb-2 opacity-40" />
          <p className="font-bold text-slate-600 dark:text-slate-300">ไม่พบรุ่นเครื่องหรือรหัสเข็มที่ค้นหา</p>
          <p className="text-xs mt-1">ลองเปลี่ยนคำค้นหา หรือกดปุ่ม "ล้างตัวกรอง"</p>
        </div>
      ) : (
        groupedByManufacturer.map((group) => (
          <div
            key={group.manufacturer}
            className="card border border-slate-200 dark:border-slate-800 overflow-hidden shadow-xs"
            data-testid={`groz-mfr-section-${group.manufacturer}`}
          >
            {/* Manufacturer Section Header */}
            <div
              className={`px-4 py-3 bg-gradient-to-r ${
                MFR_COLOR_MAP[group.manufacturer] || 'from-slate-700 to-slate-900'
              } text-white flex flex-wrap items-center justify-between gap-2`}
            >
              <div className="flex items-center gap-2.5">
                <Factory size={18} className="shrink-0" />
                <h4 className="text-sm sm:text-base font-black tracking-tight">
                  ผู้ผลิต: {group.label}
                </h4>
              </div>
              <div className="flex items-center gap-2 text-xs font-bold">
                <span className="px-2.5 py-0.5 rounded-full bg-white/20 backdrop-blur-xs">
                  {group.rows.length} กลุ่มรุ่น
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-black/25 font-mono">
                  รวม {group.mcCount} เครื่อง
                </span>
              </div>
            </div>

            {/* Table */}
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700">
                    <th className="p-3 whitespace-nowrap">รุ่นเครื่องจักร (Model)</th>
                    <th className="p-3 whitespace-nowrap text-center">ประเภท / เกจ · นิ้ว</th>
                    <th className="p-3 min-w-[180px]">รหัสเครื่องจักร (MC)</th>
                    <th className="p-3 whitespace-nowrap bg-blue-50/40 dark:bg-blue-950/20 text-blue-900 dark:text-blue-300">
                      Dial ขาหน้า (T1)
                    </th>
                    <th className="p-3 whitespace-nowrap bg-blue-50/40 dark:bg-blue-950/20 text-blue-900 dark:text-blue-300">
                      Dial ขาหลัง (T2)
                    </th>
                    <th className="p-3 whitespace-nowrap bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-300">
                      Cylinder ขา 1 (T1)
                    </th>
                    <th className="p-3 whitespace-nowrap bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-300">
                      Cylinder ขา 2 (T2)
                    </th>
                    <th className="p-3 whitespace-nowrap bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-300">
                      Cylinder ขา 3 (T3)
                    </th>
                    <th className="p-3 whitespace-nowrap bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-300">
                      Cylinder ขา 4 (T4)
                    </th>
                    <th className="p-3 whitespace-nowrap bg-amber-50/40 dark:bg-amber-950/20 text-amber-900 dark:text-amber-300">
                      ซิงเกอร์ (Sinker)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {group.rows.map((row) => {
                    const typeInfo = TYPE_BADGE_MAP[row.type] || {
                      label: row.type,
                      cls: 'bg-slate-100 text-slate-700 border-slate-200',
                    }
                    return (
                      <tr
                        key={row.id}
                        className="hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition align-top"
                      >
                        {/* Model */}
                        <td className="p-3 font-mono font-black text-slate-800 dark:text-slate-100 whitespace-nowrap">
                          {row.model}
                        </td>

                        {/* Type / Gauge / Dia */}
                        <td className="p-3 text-center whitespace-nowrap">
                          <div className="flex flex-col items-center gap-1">
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${typeInfo.cls}`}>
                              {typeInfo.label}
                            </span>
                            <div className="flex items-center gap-1 text-[11px] font-bold text-slate-700 dark:text-slate-300">
                              <span className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 font-mono text-indigo-700 dark:text-indigo-300">
                                {row.gauge}
                              </span>
                              <span className="text-slate-400">·</span>
                              <span className="font-mono text-slate-500">{row.dia}</span>
                            </div>
                          </div>
                        </td>

                        {/* Machine Codes */}
                        <td className="p-3">
                          <div className="flex flex-wrap gap-1">
                            {row.machineRecords.map(({ mc, record }) =>
                              record && setDetailRec ? (
                                <button
                                  key={mc}
                                  type="button"
                                  onClick={() => setDetailRec(record)}
                                  className="px-2 py-0.5 rounded-md font-mono text-[11px] font-bold bg-slate-100 hover:bg-indigo-100 text-slate-800 hover:text-indigo-700 dark:bg-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition cursor-pointer"
                                  title={`คลิกเพื่อดูรายละเอียดเครื่อง ${mc}`}
                                >
                                  {mc}
                                </button>
                              ) : (
                                <span
                                  key={mc}
                                  className="px-2 py-0.5 rounded-md font-mono text-[11px] font-bold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
                                >
                                  {mc}
                                </span>
                              )
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-1">
                            รวม {row.mcs.length} เครื่อง
                          </div>
                        </td>

                        {/* Dial T1 & T2 */}
                        <td className="p-3 bg-blue-50/15 dark:bg-blue-950/10">
                          <CodeBadge code={row.dial_t1} variant="dial" />
                        </td>
                        <td className="p-3 bg-blue-50/15 dark:bg-blue-950/10">
                          <CodeBadge code={row.dial_t2} variant="dial" />
                        </td>

                        {/* Cylinder T1 - T4 */}
                        <td className="p-3 bg-emerald-50/15 dark:bg-emerald-950/10">
                          <CodeBadge code={row.cyl_t1} variant="cyl" />
                        </td>
                        <td className="p-3 bg-emerald-50/15 dark:bg-emerald-950/10">
                          <CodeBadge code={row.cyl_t2} variant="cyl" />
                        </td>
                        <td className="p-3 bg-emerald-50/15 dark:bg-emerald-950/10">
                          <CodeBadge code={row.cyl_t3} variant="cyl" />
                        </td>
                        <td className="p-3 bg-emerald-50/15 dark:bg-emerald-950/10">
                          <CodeBadge code={row.cyl_t4} variant="cyl" />
                        </td>

                        {/* Sinker */}
                        <td className="p-3 bg-amber-50/15 dark:bg-amber-950/10">
                          <CodeBadge code={row.sinker} variant="sinker" />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ))
      )}
    </div>
  )
}
