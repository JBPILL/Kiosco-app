import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { Modal } from './Modal'
import { useFontSizeStore } from '../../stores/fontSizeStore'

afterEach(() => {
  cleanup()
  useFontSizeStore.getState().resetFontSize()
})

describe('Modal adaptativo y enlace con escala de fuente', () => {
  it('aplica clase adaptive-modal, variable --modal-max-w y subtítulo en header', () => {
    render(
      <Modal
        isOpen
        onClose={vi.fn()}
        title="Registrar Nuevo Producto"
        subtitle="Completá los datos del producto o escaneá el código."
        adaptive
        maxWidthRem={64}
      >
        <div>Contenido</div>
      </Modal>,
    )

    const dialog = screen.getByRole('dialog')
    expect(dialog.className).toContain('adaptive-modal')
    expect(dialog.style.getPropertyValue('--modal-max-w')).toBe('64rem')
    expect(screen.getByText('Completá los datos del producto o escaneá el código.')).toBeTruthy()
  })

  it('sincroniza data-font-size en html para las cuatro escalas de accesibilidad', () => {
    const store = useFontSizeStore.getState()
    for (const level of ['compacto', 'normal', 'grande', 'extra'] as const) {
      store.setFontSize(level)
      expect(document.documentElement.getAttribute('data-font-size')).toBe(level)
    }
  })
})
