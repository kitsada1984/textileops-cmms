import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { DataLoadErrorBanner } from './DataLoadErrorBanner'
import { reportDataLoadError, resetDataLoadErrors } from '../../stores/dataLoadErrors'

describe('DataLoadErrorBanner', () => {
  afterEach(() => {
    resetDataLoadErrors()
  })

  it('renders nothing when every read succeeded', () => {
    resetDataLoadErrors()
    const { container } = render(<DataLoadErrorBanner />)
    expect(container).toBeEmptyDOMElement()
  })

  it('renders a failed read instead of a silent empty page and retries it', () => {
    resetDataLoadErrors()
    const retry = vi.fn()
    reportDataLoadError('workorders', { token: {}, message: 'network down', retry })

    render(<DataLoadErrorBanner />)

    expect(screen.getByRole('alert')).toHaveTextContent('โหลดข้อมูลไม่สำเร็จ')
    expect(screen.getByText(/ใบสั่งงาน: network down/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /ลองใหม่/ }))
    expect(retry).toHaveBeenCalledTimes(1)
  })
})
