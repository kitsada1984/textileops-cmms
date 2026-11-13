import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { PMTabNav } from './pmTabNav'

describe('PMTabNav component', () => {
  const defaultProps = {
    activeTab: 'plan',
    setActiveTab: vi.fn(),
    displayRows: [{ id: '1' }, { id: '2' }],
  }

  it('renders all 5 slide menu tabs with horizontal tab-strip container', () => {
    const { container } = render(<PMTabNav {...defaultProps} />)

    const tabStrip = container.querySelector('.tab-strip')
    expect(tabStrip).toBeInTheDocument()
    expect(tabStrip.className).toContain('tab-strip')

    const tabs = screen.getAllByRole('button')
    expect(tabs).toHaveLength(5)

    expect(screen.getByRole('button', { name: /^แผน PM/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /ประวัติเช็คศูนย์/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /สภาพเข็ม/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Log PM/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /แผนรายเดือน/i })).toBeInTheDocument()
  })

  it('applies tab-pill-active to the active tab', () => {
    render(<PMTabNav {...defaultProps} activeTab="center_check" />)

    const activeTab = screen.getByRole('button', { name: /ประวัติเช็คศูนย์/i })
    expect(activeTab.className).toContain('tab-pill-active')

    const inactiveTab = screen.getByRole('button', { name: /^แผน PM/i })
    expect(inactiveTab.className).not.toContain('tab-pill-active')
  })

  it('triggers setActiveTab callback when a tab is clicked', () => {
    const setActiveTab = vi.fn()
    render(<PMTabNav {...defaultProps} setActiveTab={setActiveTab} />)

    fireEvent.click(screen.getByRole('button', { name: /สภาพเข็ม/i }))
    expect(setActiveTab).toHaveBeenCalledWith('needle')

    fireEvent.click(screen.getByRole('button', { name: /แผนรายเดือน/i }))
    expect(setActiveTab).toHaveBeenCalledWith('monthly_schedule')
  })

  it('renders displayRows count badge on plan tab', () => {
    render(<PMTabNav {...defaultProps} displayRows={[{ id: '1' }, { id: '2' }, { id: '3' }]} />)

    expect(screen.getByText('3')).toBeInTheDocument()
  })
})
