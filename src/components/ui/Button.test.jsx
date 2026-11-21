import { describe, it, expect } from 'vitest';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { Button, ButtonGroup } from './Button';

describe('Button Design System Component', () => {
  it('renders default button with standard classes', () => {
    render(<Button>บันทึกข้อมูล</Button>);
    const btn = screen.getByRole('button', { name: /บันทึกข้อมูล/i });
    expect(btn).toBeInTheDocument();
    expect(btn.className).toContain('btn-primary');
  });

  it('renders tile button with 56px tile classes', () => {
    render(<Button size="tile" variant="secondary">เมนูหลัก</Button>);
    const btn = screen.getByRole('button', { name: /เมนูหลัก/i });
    expect(btn).toBeInTheDocument();
    expect(btn.className).toContain('btn-tile-secondary');
    expect(btn.querySelector('.btn-tile-text')).toBeInTheDocument();
  });

  it('renders 5-tier scale sizes correctly (ADR 0017)', () => {
    const { rerender } = render(<Button size="xl">XL Action</Button>);
    expect(screen.getByRole('button', { name: /XL Action/i }).className).toContain('btn-tile-primary');

    rerender(<Button size="lg">LG Standard</Button>);
    expect(screen.getByRole('button', { name: /LG Standard/i }).className).toContain('btn-primary');

    rerender(<Button size="md">MD Action</Button>);
    expect(screen.getByRole('button', { name: /MD Action/i }).className).toContain('btn-md');

    rerender(<Button size="xs">XS Micro</Button>);
    expect(screen.getByRole('button', { name: /XS Micro/i }).className).toContain('btn-xs');

    rerender(<Button size="close" aria-label="Close dialog" />);
    expect(screen.getByRole('button', { name: /Close dialog/i }).className).toContain('btn-close');

    rerender(<Button size="stepper" aria-label="Increment" />);
    expect(screen.getByRole('button', { name: /Increment/i }).className).toContain('btn-stepper');
  });

  it('renders compact table button with btn-sm', () => {
    render(<Button size="sm" variant="danger">ลบแถว</Button>);
    const btn = screen.getByRole('button', { name: /ลบแถว/i });
    expect(btn).toBeInTheDocument();
    expect(btn.className).toContain('btn-sm');
  });

  it('renders 40x40 icon button with btn-icon', () => {
    render(<Button size="icon" aria-label="QR Code" icon={<span data-testid="qr-icon">QR</span>} />);
    const btn = screen.getByRole('button', { name: /qr code/i });
    expect(btn).toBeInTheDocument();
    expect(btn.className).toContain('btn-icon');
    expect(screen.getByTestId('qr-icon')).toBeInTheDocument();
  });

  it('automatically applies tile size when inside ButtonGroup', () => {
    render(
      <ButtonGroup>
        <Button>ปุ่มที่ 1</Button>
        <Button variant="outline">ปุ่มที่ 2</Button>
      </ButtonGroup>
    );

    const btn1 = screen.getByRole('button', { name: /ปุ่มที่ 1/i });
    const btn2 = screen.getByRole('button', { name: /ปุ่มที่ 2/i });

    expect(btn1.className).toContain('btn-tile-primary');
    expect(btn2.className).toContain('btn-tile-outline');
  });

  it('renders ButtonGroup with responsive grid classes', () => {
    const { container } = render(
      <ButtonGroup columns={4} gap="lg">
        <Button>1</Button>
      </ButtonGroup>
    );
    const group = container.firstChild;
    expect(group.className).toContain('grid-cols-2');
    expect(group.className).toContain('sm:grid-cols-3');
    expect(group.className).toContain('md:grid-cols-4');
    expect(group.className).toContain('gap-4');
  });
});
