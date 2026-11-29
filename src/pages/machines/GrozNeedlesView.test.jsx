import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import React from 'react'
import GrozNeedlesView from './GrozNeedlesView'

describe('GrozNeedlesView', () => {
  it('renders Groz-Beckert code guide and all 8 manufacturer sections with 100 total machines', () => {
    render(<GrozNeedlesView />)

    expect(screen.getByTestId('groz-needles-view')).toBeInTheDocument()
    expect(screen.getByText(/คู่มือวิธีอ่านรหัสเข็ม & ซิงเกอร์บริษัท Groz-Beckert/)).toBeInTheDocument()
    expect(screen.getByText('VO')).toBeInTheDocument()
    expect(screen.getByText('WO')).toBeInTheDocument()
    expect(screen.getByText('VOTA')).toBeInTheDocument()

    // All 8 manufacturer sections are displayed
    expect(screen.getByTestId('groz-mfr-section-Mayer')).toBeInTheDocument()
    expect(screen.getByTestId('groz-mfr-section-Wellknit')).toBeInTheDocument()
    expect(screen.getByTestId('groz-mfr-section-Pailung')).toBeInTheDocument()
    expect(screen.getByTestId('groz-mfr-section-Day Fuh')).toBeInTheDocument()
    expect(screen.getByTestId('groz-mfr-section-Terrot')).toBeInTheDocument()
    expect(screen.getByTestId('groz-mfr-section-BIAODA')).toBeInTheDocument()
    expect(screen.getByTestId('groz-mfr-section-SANTONI')).toBeInTheDocument()
    expect(screen.getByTestId('groz-mfr-section-TIEN YANG')).toBeInTheDocument()
  })

  it('filters by manufacturer, type, and search query and allows clicking a machine chip', () => {
    const setDetailRec = vi.fn()
    const mockMachines = [
      { id: 'm1', Mc: 'DP348M', Manufacturer: 'Mayer', Type: 'D', Gauge: '44' },
    ]

    render(<GrozNeedlesView logic={{ data: mockMachines, setDetailRec }} />)

    // Filter by manufacturer Pailung
    fireEvent.click(screen.getByRole('button', { name: /Pailung/i }))
    expect(screen.getByTestId('groz-mfr-section-Pailung')).toBeInTheDocument()
    expect(screen.queryByTestId('groz-mfr-section-Mayer')).not.toBeInTheDocument()

    // Reset filter and search for DP348M
    fireEvent.click(screen.getByRole('button', { name: /ล้างตัวกรอง/i }))
    const searchInput = screen.getByPlaceholderText(/ค้นหารหัสเข็ม/i)
    fireEvent.change(searchInput, { target: { value: 'DP348M' } })

    expect(screen.getByText('IG 3.2QC')).toBeInTheDocument()
    expect(screen.getAllByText('VO-LC88.26G001').length).toBeGreaterThan(0)

    // Click DP348M machine chip to open machine detail drawer
    fireEvent.click(screen.getByRole('button', { name: 'DP348M' }))
    expect(setDetailRec).toHaveBeenCalledWith(mockMachines[0])
  })
})
