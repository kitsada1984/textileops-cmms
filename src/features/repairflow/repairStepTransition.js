// Step transition identity + enter-animation contract for the scan flow.
// View key MUST change only when the visible step changes, so the enter
// animation replays on navigation but never on silent realtime reloads or
// during initial data hydration.

export function getRepairViewKey({ needleReqId, step, reqId, activeAction, done } = {}) {
  const effectiveStep = step || (reqId ? 'view' : '')
  return [
    needleReqId || '',
    effectiveStep,
    reqId || '',
    activeAction || '',
    done ? 'done' : '',
  ].join('|')
}

export const REPAIR_STEP_ANIM_CSS = `
@keyframes repairStepIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
.repair-step-enter { animation: repairStepIn 180ms cubic-bezier(0.16, 1, 0.3, 1); }
@media (prefers-reduced-motion: reduce) { .repair-step-enter { animation: none; } }
`
