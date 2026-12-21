import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { LegalDocumentsModal } from './LegalDocumentsModal'
import { LegalPublicPage } from '../../pages/LegalPublicPage'

describe('Paquete legal mínimo (Términos y Política de Privacidad)', () => {
  it('muestra Términos y permite alternar a Política de Privacidad con cláusula Ley 25.326 / AAIP', () => {
    const onClose = vi.fn()
    render(<LegalDocumentsModal isOpen onClose={onClose} initialTab="terminos" />)

    expect(screen.getByText('Documentación Legal')).toBeTruthy()
    expect(screen.getByText(/comprobante X/i)).toBeTruthy()
    expect(screen.getByText(/delegación de relaciones web \(wsfe\)/i)).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: 'Política de Privacidad' }))
    expect(screen.getByText(/Agencia de Acceso a la Información Pública/i)).toBeTruthy()
    expect(screen.getAllByText(/Ley N° 25\.326/i).length).toBeGreaterThanOrEqual(2)

    fireEvent.click(screen.getByText('Cerrar'))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('renderiza la página pública de Privacidad sin requerir login y enlaza a Términos', () => {
    render(
      <MemoryRouter initialEntries={['/privacidad']}>
        <LegalPublicPage tipo="privacidad" />
      </MemoryRouter>
    )

    expect(screen.getByRole('heading', { name: /Política de Privacidad/i })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Ver Términos y Condiciones/i })).toBeTruthy()
  })
})
