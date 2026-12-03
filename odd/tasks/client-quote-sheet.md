# Hoja de cotización para el cliente

Reemplaza el PDF actual —que imprime el panel de resumen completo, con el costeo interno del
dueño— por una hoja mínima dirigida al cliente, con folio, validez y un nombre de archivo que
permita identificar la cotización. Diseño aprobado: `design/quote-pdf/04-minima.html`.

## Specs

**S1 — Nombre de archivo identificable.** El dueño pidió, textual: «Cuando le dé a "Guardar", que
tenga un nombre inteligente donde guarde el número y todas estas ciertas cosas que me ayude a
identificar esa cotización.» El archivo descargado debe llamarse
`cotizacion-COT-000042-<trabajo>-<cliente>-<AAAA-MM-DD>.pdf`, con trabajo y cliente en kebab-case
sin tildes. Hoy `document.title` nunca se modifica (`src/app.mjs`, grep sin coincidencias), así que
todos los PDF salen con el mismo nombre. La vía es fijar `document.title` antes de `window.print()`
y restaurarlo después; no existe API para nombrar el archivo de otro modo.

**S2 — La hoja no expone el costeo interno.** Textual: «aparece mucha información en el PDF que al
cliente no le importa … Nada del detalle del costo mío, nada de eso, porque esto es para servir al
cliente.» Quedan fuera de la hoja impresa: Material, Electricidad, Desgaste, Imprevistos, Mano de
obra, Empaque, Otros costos, Costos históricos, sus porcentajes de participación, «Costo total»,
«Precio base», «Ganancia estimada», el multiplicador y el nombre de la impresora.

**S3 — Mínima y sin datos que el taller no tiene.** Textual: «No me gusta ninguno, porque das mucha
información del filamento. Das mucha información que no es necesaria. Yo no tengo "road". El nombre
me gustó, pero sin "road", sin dirección. Sí, algo más sencillo. Así como lo estás haciendo, que se
vea profesional, pero quitándole toda esa información que estás colocando.» Sin dirección, sin RUT,
sin moneda como campo, sin estado, sin courier ni ciudad.

**S4 — Contenido exacto de la hoja.** Encabezado con `Calc3D · TBEMA Impresión 3D`; folio
`COT-NNNNNN`; fecha de emisión y «Válida hasta» a 15 días; Cliente; Trabajo; descuento, recargo y
envío solo cuando su monto no es cero (el envío solo si lo paga el cliente); el precio final como
única cifra; «Valores en pesos chilenos. No incluye IVA.»; pie con nombre del taller, correo y
teléfono. **Sin material, sin marca, sin color, sin gramos** y **sin tiempo de impresión**: ninguna
mención de horas ni minutos en ninguna parte.

**S5 — Guardar antes de imprimir.** El folio `COT-` lo asigna el servidor al guardar
(`supabase/migrations/202610260002_calc3d_quote_integrity.sql:135`), de modo que un borrador no
tiene número. Decisión del dueño: el botón PDF guarda la cotización y recién después imprime, para
que todo PDF entregado quede registrado. Esto cambia el contrato que hoy afirma
`tests/e2e/quote-printout.pw.mjs:36` («imprimir no guarda»), que debe actualizarse a conciencia.

**S6 — Datos del taller configurables.** El correo y el teléfono del pie no existen hoy en la
aplicación. Deben vivir en Configuración, junto a las impresoras, y no estar escritos en el código.
Mientras no se carguen, la hoja omite la línea en vez de mostrar un marcador.

## Tasks

- T1 · S6 · Campos de contacto del taller en Configuración, con su persistencia. — commit:
- T2 · S2, S3, S4 · Hoja de cotización para el cliente: markup de impresión y CSS `@media print`. — commit:
- T3 · S1 · Nombre de archivo vía `document.title`, restaurado tras imprimir. — commit:
- T4 · S5 · El botón PDF guarda y luego imprime; actualizar `quote-printout.pw.mjs`. — commit:

## Log

**L1 — Pedido original del dueño, textual:**
«Necesito trabajar en el PDF. Cuando le dé a "Guardar", que tenga un nombre inteligente donde guarde
el número y todas estas ciertas cosas que me ayude a identificar esa cotización.
Lo otro, aparece mucha información en el PDF que al cliente no le importa. ¿Qué idea me das para que
ese PDF quede mejor? No sé si poner el tiempo de impresión. La cantidad de filamento, pero sin
mencionar solo el tipo de filamento y la cantidad de filamento. Nada del detalle del costo mío, nada
de eso, porque esto es para servir al cliente.»

**L2 — Decisiones tomadas por el dueño tras ver el mapeo:**
- El botón PDF guarda primero y después imprime (frente a imprimir un borrador marcado, o bloquear).
- Sin tiempo de impresión en la hoja: ni horas ni minutos, en ninguna parte.
- Validez de 15 días por defecto, calculada desde la emisión.

**L3 — Rechazo de las tres primeras direcciones.** Las tres inventaban datos que el taller no tiene
(RUT, dirección en Valparaíso, courier, ciudad) y añadían campos sin valor para el cliente («Moneda»,
«Estado»), además de un detalle de filamento excesivo. Se descartaron
`01-documento-formal.html`, `02-oferta-destacada.html` y `03-ficha-tecnica.html`.

**L4 — Dirección aprobada:** `design/quote-pdf/04-minima.html`. El dueño confirmó, además: sin
mención alguna del material, y al pie solo nombre del taller, correo y teléfono (sin RUT, sin
dirección). Los valores reales de correo y teléfono no fueron entregados: por eso S6 los lleva a
Configuración en vez de quemarlos en el código.
