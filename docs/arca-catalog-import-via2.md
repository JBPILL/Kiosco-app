# Vía 2 — Importación Controlada por Operador de Catálogos Oficiales ARCA

## Objetivo
Habilitar la importación auditable y *fail-closed* de los catálogos oficiales de ARCA (`FEParamGetTiposIva` y `FEParamGetCondicionIvaReceptor`) tanto en Staging (`HOMOLOGACION`, ref `acoyfwwmhaeruciyedri`) como en Producción (`PRODUCCION`, ref `lllkjnqpltnwvxzphncr`), **sin depender del aprovisionamiento de AWS ni del microservicio `services/independent-attestation-authority/`**.

El código y los tests de `services/independent-attestation-authority/` permanecen intactos en el repositorio.

## Controles Fail-Closed Aplicados (`scripts/fiscal/import-catalog-operator.mjs`)
1. **Validación estricta de esquema:**
   - `condiciones`: 1..100 entradas con `id` entero único (`1..99`), `descripcion` limpia y `comprobantes` dentro de `{1, 3, 6, 8, 11, 13}`.
   - `alicuotas`: 1..100 entradas con `id` entero único (`1..99`) y `descripcion` limpia.
2. **Pin anti-cruce de entorno y proyecto:**
   - `HOMOLOGACION` exige `projectRef === 'acoyfwwmhaeruciyedri'`.
   - `PRODUCCION` exige `projectRef === 'lllkjnqpltnwvxzphncr'`.
   - Cualquier mezcla falla cerrado (`CATALOG_ENVIRONMENT_CROSS_MISMATCH` / `CATALOG_PROJECT_REF_MISMATCH`).
3. **Integridad criptográfica (`SHA-256`) y vigencia:**
   - `fuenteSha256` cubre `{ entorno, projectRef, revision, condiciones, alicuotas }` en JSON canónico.
   - `packageSha256` cubre el paquete completo incluyendo `operadorIdentidad`, `consultadoEn` y `venceEn`.
   - Cualquier alteración o catálogo vencido (`venceEn <= now`) es rechazado (`CATALOG_SHA256_MISMATCH` / `CATALOG_EXPIRED`).
4. **Inserción cerrada por defecto (`habilitado = false`):**
   - El SQL generado es idempotente e inserta siempre con `habilitado = false`.
   - La activación se ejecuta por separado tras revisión explícita (`habilitar_parametros_fiscales_produccion(revision, fuente_sha256)` en Producción).

## Uso Offline
```powershell
# 1. Verificar integridad del paquete generado tras consultar ARCA
node scripts/fiscal/import-catalog-operator.mjs --verify <paquete.json> --env PRODUCCION

# 2. Generar SQL determinístico offline (sin abrir conexiones)
node scripts/fiscal/import-catalog-operator.mjs --plan-sql <paquete.json> --env PRODUCCION --out <import.sql>
```
