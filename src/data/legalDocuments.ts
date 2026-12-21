export type LegalTab = 'terminos' | 'privacidad'

export interface LegalSection {
  id: string
  titulo: string
  parrafos: string[]
}

export const LEGAL_DOCS_META = {
  version: '1.0',
  ultimaActualizacion: '21/12/2026',
  producto: 'AlPaso POS',
  prestador: 'JBP Studios',
  jurisdiccion: 'República Argentina',
} as const

export const TERMINOS_SECCIONES: LegalSection[] = [
  {
    id: 'objeto',
    titulo: '1. Objeto y alcance del servicio',
    parrafos: [
      'AlPaso POS es una plataforma de software como servicio (SaaS) diseñada para la gestión comercial de kioscos, almacenes, librerías, veterinarias, bazares y comercios minoristas. Incluye punto de venta, control de caja, catálogo, stock, clientes, proveedores, reportes y módulos opcionales según el plan contratado.',
      'El acceso o uso de la aplicación implica la aceptación plena de estos Términos y Condiciones y de la Política de Privacidad vigente.',
    ],
  },
  {
    id: 'cuentas',
    titulo: '2. Cuentas, roles y custodia de accesos',
    parrafos: [
      'Cada comercio cliente cuenta con un entorno aislado con usuarios de rol Dueño, Cajero o Visor. El titular del comercio es el único responsable de administrar los permisos de su personal, resguardar sus contraseñas y mantener confidencial el PIN de supervisor.',
      'Toda operación registrada con las credenciales de un usuario autorizado se considera realizada por cuenta y responsabilidad del comercio titular.',
    ],
  },
  {
    id: 'suscripcion',
    titulo: '3. Suscripción, vencimientos y suspensión',
    parrafos: [
      'El servicio se presta bajo modalidad de abono mensual o período de prueba acordado al momento del alta. Los precios vigentes y medios de pago se informan a través de la administración comercial y el canal oficial de soporte.',
      'Ante el vencimiento del período pago, la cuenta podrá pasar a estado de solo lectura o acceso pausado hasta acreditarse la renovación. Durante un plazo razonable de cortesía los datos históricos del comercio se conservan para facilitar la reactivación o exportación.',
    ],
  },
  {
    id: 'offline',
    titulo: '4. Operación offline y respaldos del comercio',
    parrafos: [
      'AlPaso POS incorpora mecanismos de continuidad operativa ante cortes temporales de internet mediante almacenamiento local en el dispositivo. La sincronización definitiva requiere restablecer la conexión desde el mismo equipo y navegador sin borrar los datos locales antes de completar el envío.',
      'Se recomienda exportar respaldos periódicos de catálogo, cierres y reportes desde la plataforma. El prestador realiza copias de resguardo de la infraestructura en la nube, pero no responde por pérdidas derivadas del borrado manual del navegador, daños físicos del equipo o cortes prolongados sin sincronización.',
    ],
  },
  {
    id: 'arca',
    titulo: '5. Comprobantes internos y facturación electrónica ARCA',
    parrafos: [
      'Los tickets internos (comprobante X) emitidos por el sistema son documentos no fiscales de control interno y no reemplazan la facturación fiscal obligatoria cuando corresponde emitirla.',
      'En los comercios que habiliten el módulo de Facturación Electrónica ARCA, la emisión de comprobantes con CAE depende de la delegación de relaciones web (wsfe) otorgada por el contribuyente, la correcta carga de sus datos impositivos y punto de venta, y la disponibilidad de los servicios de ARCA. El titular del comercio es exclusivamente responsable frente a los organismos fiscales por la veracidad de sus datos, alícuotas, comprobantes emitidos y declaraciones juradas.',
    ],
  },
  {
    id: 'demos',
    titulo: '6. Comercios de demostración',
    parrafos: [
      'Las cuentas de demostración públicas tienen finalidad exclusivamente ilustrativa y utilizan datos ficticios. Pueden ser reiniciadas o depuradas en cualquier momento sin previo aviso. Está prohibido ingresar datos personales reales, información confidencial o registrar operaciones reales en entornos de demostración.',
    ],
  },
  {
    id: 'responsabilidad',
    titulo: '7. Disponibilidad, soporte y limitación de responsabilidad',
    parrafos: [
      'El prestador realiza esfuerzos razonables para mantener la continuidad, seguridad y mejora evolutiva de la plataforma. Sin embargo, el servicio se provee "tal cual" y no se garantiza ausencia absoluta de interrupciones causadas por proveedores de internet, infraestructura de terceros, servicios gubernamentales (ARCA), navegadores o periféricos locales (impresoras térmicas, lectoras de códigos o balanzas).',
      'En ningún caso el prestador será responsable por daños indirectos, pérdida de ventas o lucro cesante. La responsabilidad máxima acumulada frente a un reclamo directo quedará limitada al importe efectivamente abonado por el cliente durante el último mes de suscripción.',
    ],
  },
  {
    id: 'ley',
    titulo: '8. Modificaciones y ley aplicable',
    parrafos: [
      'Estos Términos podrán actualizarse para reflejar mejoras técnicas o requisitos normativos, indicando siempre la fecha de última actualización. La relación se rige por las leyes de la República Argentina.',
    ],
  },
]

export const PRIVACIDAD_SECCIONES: LegalSection[] = [
  {
    id: 'alcance',
    titulo: '1. Alcance y marco normativo (Ley 25.326)',
    parrafos: [
      'Esta Política de Privacidad describe cómo AlPaso POS (JBP Studios) recopila, utiliza y protege los datos personales y comerciales tratados a través de la aplicación, en cumplimiento de la Ley N° 25.326 de Protección de Datos Personales de la República Argentina y normas complementarias.',
    ],
  },
  {
    id: 'datos',
    titulo: '2. Datos que tratamos',
    parrafos: [
      'Datos de cuenta y comercio: nombre del comercio, rubro, dirección, teléfono, correo electrónico de acceso, nombre y rol de usuarios internos, y datos de suscripción.',
      'Datos operativos del negocio: catálogo de productos, precios, movimientos de stock, ventas, arqueos de caja, proveedores y, en caso de que el comercio utilice cuentas corrientes, nombre, teléfono o DNI/CUIT de sus clientes.',
      'Datos fiscales opcionales: CUIT, razón social, condición frente al IVA y punto de venta para comercios que habilitan facturación electrónica ARCA.',
    ],
  },
  {
    id: 'finalidad',
    titulo: '3. Finalidad del tratamiento',
    parrafos: [
      'Los datos se utilizan exclusivamente para prestar el servicio contratado, autenticar sesiones, sincronizar información entre dispositivos del mismo comercio, emitir comprobantes y brindar soporte técnico.',
      'No vendemos, alquilamos ni cedemos bases de datos de comercios o clientes a terceros con fines publicitarios ni comerciales ajenos a la prestación del sistema.',
    ],
  },
  {
    id: 'seguridad',
    titulo: '4. Almacenamiento, aislamiento y medidas de seguridad',
    parrafos: [
      'La información se aloja en infraestructura cloud con cifrado en tránsito (HTTPS/TLS) y aislamiento lógico por comercio mediante políticas de seguridad a nivel de fila (Row Level Security). Las credenciales y secretos operativos se resguardan en el servidor y nunca se exponen en el navegador.',
      'Para la operación offline, la aplicación guarda temporalmente una caché local acotada en el navegador del dispositivo (sin almacenar precios de costo privados en caché local).',
    ],
  },
  {
    id: 'derechos',
    titulo: '5. Derechos del titular (Acceso, Rectificación y Supresión)',
    parrafos: [
      'El titular de los datos personales tiene derecho a solicitar el acceso, actualización, rectificación o supresión de sus datos personales a través del canal oficial de soporte del sistema.',
      'Antes de solicitar la baja definitiva de una cuenta comercial, el titular puede exportar su catálogo, movimientos y reportes desde los módulos de exportación de la aplicación.',
    ],
  },
  {
    id: 'aaip',
    titulo: '6. Órgano de control (Disposición AAIP)',
    parrafos: [
      'La Agencia de Acceso a la Información Pública, en su carácter de Órgano de Control de la Ley N° 25.326, tiene la atribución de atender las denuncias y reclamos que interpongan quienes resulten afectados en sus derechos por incumplimiento de las normas vigentes en materia de protección de datos personales.',
    ],
  },
]
