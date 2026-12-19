import { render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { WebBuilderConfigProvider, useWebBuilderConfig } from './WebBuilderConfigContext'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
}))

vi.mock('../api/entities', async (importOriginal) => {
  const orig = await importOriginal()
  return { ...orig, AppConfigAPI: { ...(orig.AppConfigAPI || {}), list: mocks.list } }
})
vi.mock('../api/realtimeSync', () => ({ useRealtimeTables: () => {} }))
vi.mock('./AuthContext', () => ({ useAuth: () => ({ user: { id: 'admin', role: 'admin' } }) }))

function Probe() {
  const { loaded, loadError, menus } = useWebBuilderConfig()
  return (
    <div>
      <span data-testid="loaded">{String(loaded)}</span>
      <span data-testid="error">{loadError?.message || ''}</span>
      <span data-testid="menus">{menus.length}</span>
    </div>
  )
}

describe('WebBuilderConfigContext malformed config recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('marks the config loaded and exposes an error when the stored JSON is malformed', async () => {
    mocks.list.mockResolvedValue([
      { id: 'cfg-1', key: 'web_builder_config', value: '{not-json', updated_at: 'V1' },
    ])

    render(<WebBuilderConfigProvider><Probe /></WebBuilderConfigProvider>)

    await waitFor(() => expect(screen.getByTestId('loaded')).toHaveTextContent('true'))
    expect(screen.getByTestId('menus')).toHaveTextContent('0')
    expect(screen.getByTestId('error')).toHaveTextContent('รูปแบบการตั้งค่าเมนูในฐานข้อมูลเสียหาย')
  })

  it('loads valid menus and clears the error', async () => {
    mocks.list.mockResolvedValue([
      { id: 'cfg-1', key: 'web_builder_config', value: JSON.stringify([{ id: 'm1', route: '/machines', columns: [] }]), updated_at: 'V2' },
    ])

    render(<WebBuilderConfigProvider><Probe /></WebBuilderConfigProvider>)

    await waitFor(() => expect(screen.getByTestId('loaded')).toHaveTextContent('true'))
    expect(screen.getByTestId('menus')).toHaveTextContent('1')
    expect(screen.getByTestId('error')).toHaveTextContent('')
  })
})
