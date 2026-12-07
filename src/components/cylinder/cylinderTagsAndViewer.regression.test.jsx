import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import CylinderTagView from './CylinderTagView'
import CylinderMachineTagView from './CylinderMachineTagView'
import { buildDesktopViewerHtml } from '../../utils/pdfDesktopViewer'

describe('Cylinder Tags (#21) & pdfDesktopViewer @import (#27)', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('#21a: CylinderTagView never renders "NaN เล่ม" for formatted/unit Needle strings', () => {
    const cylComma = {
      id: 'c1',
      Serial_NOW: 'SN-1',
      Diameter: '30',
      Gauge: '28',
      Needle: '2,400',
      Machine_Ref: 'Spare-GMK1',
    }
    const { rerender } = render(<CylinderTagView cylinders={[cylComma]} />)
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument()
    expect(screen.getByText('2,400 เล่ม')).toBeInTheDocument()

    rerender(
      <CylinderTagView
        cylinders={[{ ...cylComma, id: 'c2', Needle: '2400 เล่ม' }]}
      />
    )
    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument()
    expect(screen.getByText('2,400 เล่ม')).toBeInTheDocument()
  })

  it('#21b: CylinderMachineTagView does not overwrite manual machine selection when realtime cylinders array updates', () => {
    const cylindersV1 = [
      { id: 'c1', NewMC: 'MC-01', Serial_NOW: 'SN-1', Machine_Ref: 'In-use-GMK1' },
      { id: 'c2', NewMC: 'MC-02', Serial_NOW: 'SN-2', Machine_Ref: 'In-use-GMK1' },
    ]
    const { rerender } = render(
      <CylinderMachineTagView cylinders={cylindersV1} selectedCylinder={cylindersV1[0]} />
    )
    const printableTag = document.getElementById('printable-machine-tag')
    expect(printableTag).toHaveTextContent('MC-01')

    // User switches machine via next/selector button to MC-02
    fireEvent.click(screen.getByTitle('เครื่องถัดไป'))
    expect(printableTag).toHaveTextContent('MC-02')

    // Realtime updates cylinders list while parent still passes selectedCylinder=cylindersV1[0]
    const cylindersV2 = cylindersV1.map((c) => ({ ...c }))
    rerender(
      <CylinderMachineTagView cylinders={cylindersV2} selectedCylinder={cylindersV1[0]} />
    )
    expect(printableTag).toHaveTextContent('MC-02')
  })

  it('#27: pdfDesktopViewer emits @import rules before base CSS rules inside <style>', () => {
    vi.spyOn(document, 'styleSheets', 'get').mockReturnValue([
      {
        href: 'https://cdn.example.com/theme.css',
        get cssRules() {
          throw new DOMException('Blocked by CORS', 'SecurityError')
        },
      },
    ])

    const html = buildDesktopViewerHtml({
      title: 'Test Report',
      contentHtml: '<div>Body</div>',
    })
    const styleStart = html.indexOf('<style>')
    const importIdx = html.indexOf('@import url("https://cdn.example.com/theme.css");', styleStart)
    const resetRuleIdx = html.indexOf('*, *::before, *::after', styleStart)
    expect(importIdx).toBeGreaterThan(styleStart)
    expect(importIdx).toBeLessThan(resetRuleIdx)
  })
})
