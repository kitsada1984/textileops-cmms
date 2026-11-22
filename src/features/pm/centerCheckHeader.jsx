import { Layers } from 'lucide-react'

export function CenterCheckHeader() {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div>
        <h1 className="text-xl sm:text-2xl font-black tracking-tight flex items-center gap-2" style={{ color: 'var(--text-900)' }}>
          <span className="p-2 rounded-2xl bg-teal-500/10 text-teal-600 dark:text-teal-400">
            <Layers size={22} />
          </span>
          <span>บันทึกประวัติการตั้งศูนย์เครื่องถักกลม</span>
        </h1>
        <p className="text-xs mt-1" style={{ color: 'var(--text-500)' }}>
          ตรวจสอบความเที่ยงตรง Cylinder, Cambox, Sinker, Dail และบันทึกผลต่างรอบเครื่องจักร
        </p>
      </div>
    </div>
  )
}
