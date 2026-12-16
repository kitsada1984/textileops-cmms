import { Edit3, Eye, PackageCheck, Trash2 } from 'lucide-react'

export function SpareRequestRow({ req, canEdit = true, canDelete = true, setSelectedSpareReq, setPrepareModalOpen, setSelectedEditReq, setEditSpareModalOpen, setSelectedDeleteReq, setDeleteAckReturned, setDeleteConfirmModalOpen }) {
  const dial = req.tracks_requested?.dial || {};
  const cyl = req.tracks_requested?.cylinder || {};
  return (
                            <tr key={req.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/60 transition">
                              <td className="p-3.5 text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                {new Date(req.created_at).toLocaleString('th-TH', {
                                  dateStyle: 'short',
                                  timeStyle: 'short',
                                })}
                              </td>
                              <td className="p-3.5 font-mono text-xs font-bold text-indigo-700 dark:text-indigo-400">
                                {req.request_no || req.id}
                              </td>
                              <td className="p-3.5">
                                <div className="font-bold text-slate-800 dark:text-slate-100">{req.machine_mc || '—'}</div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                                  {req.gauge && <span className="text-sky-600 dark:text-sky-400 font-semibold">{req.gauge}</span>}
                                  {req.cylinder_serial && <span> · SN: {req.cylinder_serial}</span>}
                                </div>
                              </td>
                              <td className="p-3.5 text-xs text-slate-700 dark:text-slate-200">
                                <div className="font-semibold">{req.technician_name}</div>
                                <span className="text-[11px] text-slate-500 dark:text-slate-400">{req.shift}</span>
                              </td>
                              <td className="p-3.5">
                                <div className="flex flex-wrap gap-1 max-w-xs">
                                  {dial.single > 0 && <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 text-[11px] font-bold">Dial Single: {dial.single}</span>}
                                  {dial.t1 > 0 && <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 text-[11px] font-bold">Dial T1: {dial.t1}</span>}
                                  {dial.t2 > 0 && <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 text-[11px] font-bold">Dial T2: {dial.t2}</span>}
                                  {(dial.singker > 0 || dial.sinker > 0) && <span className="px-1.5 py-0.5 rounded bg-blue-50 dark:bg-blue-500/15 text-blue-700 dark:text-blue-300 text-[11px] font-bold">Dial Singker: {dial.singker || dial.sinker}</span>}
                                  {cyl.t1 > 0 && <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold">Cyl T1: {cyl.t1}</span>}
                                  {cyl.t2 > 0 && <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold">Cyl T2: {cyl.t2}</span>}
                                  {cyl.t3 > 0 && <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold">Cyl T3: {cyl.t3}</span>}
                                  {cyl.t4 > 0 && <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[11px] font-bold">Cyl T4: {cyl.t4}</span>}
                                </div>
                              </td>
                              <td className="p-3.5 text-xs text-slate-600 dark:text-slate-300 max-w-xs">
                                {req.request_comment ? (
                                  <p className="line-clamp-2 italic text-amber-800 dark:text-amber-300 bg-amber-50/60 dark:bg-amber-500/10 p-1 rounded">
                                    "{req.request_comment}"
                                  </p>
                                ) : (
                                  <span className="text-slate-300 dark:text-slate-600">-</span>
                                )}
                              </td>
                              <td className="p-3.5 whitespace-nowrap">
                                {req.status === 'PENDING' && (
                                  <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-500/30">
                                    ⏳ รอจัดเตรียม
                                  </span>
                                )}
                                {req.status === 'PREPARED' && (
                                  <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-blue-100 dark:bg-blue-500/15 text-blue-800 dark:text-blue-300 border border-blue-300 dark:border-blue-500/30">
                                    📦 เตรียมแล้ว (รอรับ)
                                  </span>
                                )}
                                {req.status === 'COMPLETED' && (
                                  <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-500/30">
                                    ✅ รับเข็มเรียบร้อย
                                  </span>
                                )}
                                {req.status === 'DELETING' && (
                                  <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-bold bg-rose-100 dark:bg-rose-500/15 text-rose-800 dark:text-rose-300 border border-rose-300 dark:border-rose-500/30">
                                    ⏳ กำลังถูกลบ (กู้คืนรายการค้าง)
                                  </span>
                                )}
                              </td>
                              <td className="p-3.5 text-center whitespace-nowrap">
                                <div className="inline-flex items-center gap-1.5 justify-center">
                                  {req.status === 'PENDING' ? (
                                    canEdit && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSelectedSpareReq(req)
                                          setPrepareModalOpen(true)
                                        }}
                                        className="inline-flex items-center space-x-1 px-2.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-xl text-xs font-bold shadow-xs transition cursor-pointer"
                                        title="จัดเตรียมเข็มและตัดสต็อกออกจากคลัง"
                                      >
                                        <PackageCheck className="w-3.5 h-3.5" />
                                        <span>จัดเตรียม</span>
                                      </button>
                                    )
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedSpareReq(req)
                                        setPrepareModalOpen(true)
                                      }}
                                      className="inline-flex items-center space-x-1 px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-xl text-xs font-semibold transition cursor-pointer"
                                      title="ดูรายละเอียดการตัดสต็อก"
                                    >
                                      <Eye className="w-3.5 h-3.5" />
                                      <span>ดูข้อมูล</span>
                                    </button>
                                  )}

                                  {canEdit && req.status !== 'DELETING' && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedEditReq(req)
                                        setEditSpareModalOpen(true)
                                      }}
                                      className="inline-flex items-center space-x-1 px-2.5 py-1.5 bg-blue-50 dark:bg-blue-500/15 hover:bg-blue-100 dark:hover:bg-blue-500/25 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-500/30 rounded-xl text-xs font-semibold transition cursor-pointer"
                                      title="แก้ไขข้อมูลใบเบิกเข็ม"
                                    >
                                      <Edit3 className="w-3.5 h-3.5" />
                                      <span>แก้ไข</span>
                                    </button>
                                  )}

                                  {canDelete && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setSelectedDeleteReq(req)
                                        setDeleteAckReturned(false)
                                        setDeleteConfirmModalOpen(true)
                                      }}
                                      className="inline-flex items-center space-x-1 px-2.5 py-1.5 bg-rose-50 dark:bg-rose-500/15 hover:bg-rose-100 dark:hover:bg-rose-500/25 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 rounded-xl text-xs font-semibold transition cursor-pointer"
                                      title={req.issued_items?.length > 0 ? "ลบใบเบิกและคืนเข็มเข้าคลังสต็อกอัตโนมัติ" : "ลบใบเบิก"}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      <span>ลบ</span>
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
  )
}
