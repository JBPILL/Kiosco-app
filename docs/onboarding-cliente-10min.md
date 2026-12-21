# Checklist de Alta Comercial de Nuevo Cliente (10 Minutos)

Guía operativa estandarizada para habilitar un comercio nuevo en **AlPaso POS** de forma limpia, repetible y sin olvidos.

---

## Bloque 1 · Alta del Comercio en `/admin` (Min 0–2)
- [ ] Ingresar al panel Super-Admin (`/admin`) → **+ Nuevo Kiosco / Comercio**.
- [ ] Cargar datos reales del comercio:
  - Nombre comercial, Rubro (`KIOSCO`, `LIBRERIA`, `VETERINARIA`, `DIETETICA`, `BAZAR`, `ELECTRONICA`), Dirección y Teléfono/WhatsApp.
  - Nombre, Email y contraseña temporal del **Dueño**.
  - Plan contratado y días de vigencia (ej. `30` días o `7/15` días de prueba).
- [ ] Verificar capacidades operativas del comercio en `/admin`:
  - Activar **Envases retornables** y/o **Devoluciones en efectivo** solo si el comercio las necesita.
  - Confirmar que el comercio aparece en estado `ACTIVO`.
- [ ] Verificar que en `/admin → Configuración de Cobro y Soporte` estén cargados el WhatsApp oficial de soporte, Alias MP y CBU vigentes.

## Bloque 2 · Puesto de Caja y Periféricos (Min 2–5)
- [ ] Abrir la URL de AlPaso POS en **Google Chrome o Microsoft Edge** en la PC del mostrador.
- [ ] Instalar como aplicación de escritorio (**PWA**: ícono "Instalar AlPaso POS" en la barra de direcciones) para arranque directo y soporte offline.
- [ ] Iniciar sesión con la cuenta del Dueño y pedirle definir su **contraseña personal** (o enviar enlace de recuperación).
- [ ] Ajustar en **Configuración**:
  - Tema visual (Claro crema / Oscuro) y tamaño de fuente (`Compacto`, `Normal`, `Grande` o `Extra Grande`).
  - **Ancho de ticketera térmica** (`58mm` u `80mm`) y apertura automática de cajón si usa puerto serie/USB.
- [ ] Hacer una **prueba rápida de hardware**:
  - Escanear 1 código de barras con la lectora USB en el POS (debe disparar búsqueda o alta rápida sin hacer clic extra).
  - Imprimir 1 ticket de prueba en la ticketera térmica.

## Bloque 3 · Catálogo Inicial, Usuarios y Primer Turno (Min 5–8)
- [ ] Cargar los primeros productos en **Catálogo**:
  - Opción A: importar lista Excel/CSV existente desde **Herramientas → Importar**.
  - Opción B: sembrar base inicial con **Catálogo Kiosco** o **Catálogo Librería** y ajustar precios con **Subir Precios en %**.
- [ ] Marcar los 10–20 productos más vendidos como **Favoritos** para acceso de 1 clic en el POS.
- [ ] Si trabajan empleados, crear usuarios **Cajero** desde **Configuración → Usuarios** y definir el **PIN de supervisor** (para descuentos protegidos y devoluciones).
- [ ] Abrir el primer turno en **Caja → Abrir Turno** con el cambio inicial del cajón y registrar una venta de prueba (luego anularla si es necesario para dejar la caja en cero).

## Bloque 4 · Facturación Electrónica ARCA (Opcional · Min 8–10)
*(Completar solo si el cliente contrata facturación electrónica ARCA Producción)*
- [ ] Solicitar al titular o su contador los datos fiscales: **CUIT (11 dígitos)**, Razón Social, Condición IVA (`MONOTRIBUTO` o `RESPONSABLE_INSCRIPTO`), Inicio de Actividades y **Número de Punto de Venta Web Services (`CAE`)**.
- [ ] Pedir al titular que delegue el servicio web **`wsfe`** (Facturación Electrónica) en ARCA con Clave Fiscal al computador fiscal SaaS de JBP Studios:
  - **CUIT representante:** `20415005963`
  - **Alias / Servicio:** `AlPasoPOSProd202612` → `wsfe`
- [ ] Dar de alta el emisor en `/admin → Facturación ARCA` y validar estado de relación.
- [ ] Emitir 1 factura de control (y su Nota de Crédito correspondiente) verificando **CAE de 14 dígitos**, **Vto. CAE** y **QR oficial de ARCA** en PDF A4 y ticket térmico.

---

## Plantilla de Bienvenida por WhatsApp (Copiar y Pegar)

> ¡Hola **[Nombre]**! Bienvenido/a a **AlPaso POS** 🙌
>
> Ya quedó habilitado el acceso para **[Nombre del Comercio]**:
> - **Acceso al sistema:** `https://[TU-DOMINIO]`
> - **Usuario Dueño:** `[email]`
> - **Clave inicial:** `[clave-temporal]` *(te recomendamos cambiarla desde "¿Olvidaste tu contraseña?" al ingresar)*
>
> **Accesos útiles:**
> - Atajos y ayuda dentro del sistema: sección **Soporte** (o tecla `F1`).
> - Términos y Condiciones: `https://[TU-DOMINIO]/terminos`
> - Política de Privacidad: `https://[TU-DOMINIO]/privacidad`
>
> Ante cualquier duda con la ticketera, la lectora o la carga de productos, escribime directo por este WhatsApp. ¡Éxitos con las ventas!
