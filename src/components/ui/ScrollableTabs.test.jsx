import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { ScrollableTabs } from './ScrollableTabs';

describe('ScrollableTabs Component', () => {
  const mockTabs = [
    { id: 'tab1', label: 'รายการใบสั่งงาน & เปิดงาน', count: 20 },
    { id: 'tab2', label: 'แจ้งซ่อม (Repair Requests)' },
    { id: 'tab3', label: 'แดชบอร์ด & สรุป KPI' },
  ];

  it('renders all tab buttons with labels and badges', () => {
    render(<ScrollableTabs tabs={mockTabs} activeTab="tab1" onChange={() => {}} />);

    expect(screen.getByRole('tab', { name: /รายการใบสั่งงาน & เปิดงาน/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /แจ้งซ่อม \(Repair Requests\)/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /แดชบอร์ด & สรุป KPI/i })).toBeInTheDocument();
    expect(screen.getByText('20')).toBeInTheDocument();
  });

  it('marks active tab with tab-pill-active class and aria-selected', () => {
    render(<ScrollableTabs tabs={mockTabs} activeTab="tab1" onChange={() => {}} />);

    const activeBtn = screen.getByRole('tab', { name: /รายการใบสั่งงาน & เปิดงาน/i });
    expect(activeBtn).toHaveAttribute('aria-selected', 'true');
    expect(activeBtn.className).toContain('tab-pill-active');

    const inactiveBtn = screen.getByRole('tab', { name: /แจ้งซ่อม \(Repair Requests\)/i });
    expect(inactiveBtn).toHaveAttribute('aria-selected', 'false');
    expect(inactiveBtn.className).not.toContain('tab-pill-active');
  });

  it('fires onChange callback with clicked tab id', () => {
    const handleChange = vi.fn();
    render(<ScrollableTabs tabs={mockTabs} activeTab="tab1" onChange={handleChange} />);

    const secondTab = screen.getByRole('tab', { name: /แจ้งซ่อม \(Repair Requests\)/i });
    fireEvent.click(secondTab);

    expect(handleChange).toHaveBeenCalledTimes(1);
    expect(handleChange).toHaveBeenCalledWith('tab2');
  });

  it('renders with small size class when size="sm"', () => {
    render(<ScrollableTabs tabs={mockTabs} activeTab="tab1" size="sm" onChange={() => {}} />);

    const activeBtn = screen.getByRole('tab', { name: /รายการใบสั่งงาน & เปิดงาน/i });
    expect(activeBtn.className).toContain('min-h-[36px]');
  });
});
