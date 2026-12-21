# Retiro Comercial de Mercado Pago Point

## Decisión Operativa (21/12/2026)

El módulo de terminales físicas **Mercado Pago Point** queda **formalmente retirado de la oferta comercial de AlPaso POS**.

### Alcance del retiro
1. **Frontend comercial (`src/`):** ninguna pantalla, configuración ni modal de cobro expone integración con terminales Point. Los cobros electrónicos del mostrador se registran de forma ágil y directa como `Mercado Pago` (QR / alias) o `Tarjeta` / `Transferencia` sin depender de latencia ni emparejamiento de hardware propietario.
2. **Despliegues productivos (`kioskopos-production`):** las funciones heredadas `supabase/functions/point-*` (`point-start`, `point-quote`, `point-dispatch`, `point-process`, `point-webhook`) **no forman parte de los despliegues productivos** ni requieren secretos activos.
3. **Inmutabilidad de esquema SQL:** las migraciones históricas ya instaladas en `supabase/bootstrap/` no se alteran para preservar la verificación criptográfica SHA-256 de la cadena de base de datos.
4. **Distinción con Suscripciones SaaS (Punto 8):** el retiro de *Mercado Pago Point* aplica únicamente al posnet físico en mostrador; el cobro recurrente del abono mensual del software utiliza **Mercado Pago Suscripciones Online (Preapproval API)** mediante `billing-mp-subscribe` y `billing-mp-webhook`.
