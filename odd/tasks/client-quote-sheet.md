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

**S7 — Cotizaciones modificables.** Textual: «Las cotizaciones también necesito poder modificarlas,
agregar, hacer cualquier cosa con la cotización después de que esté creada, al día siguiente o lo que
sea.» Decisión del dueño: la cotización **conserva su folio y se sobreescribe**, sin versiones; todo
es editable, como si fuera un borrador. Se registra y se muestra la **fecha de última modificación**.
Hoy es imposible: la tabla solo tiene `grant select` y una RPC de inserción
(`supabase/migrations/202610210001_calc3d_storage.sql:63,65`), sin política `for update`. Requiere
una RPC `calc3d_update_quote` que conserve el número y revalide y recalcule los montos en el
servidor igual que hoy, con revisión optimista como la que ya usan las marcas
(`src/data/supabase.mjs:252`).

**S8 — Botón de borrar.** Textual: «Necesito que las cotizaciones, así como se actualizan, también
tengan un botón de borrar.» Borrado real, no anulación: la fila desaparece del historial y de la
base. Pide confirmación nombrando el folio y el cliente, y advierte que no se puede deshacer. El
borrado **queda registrado en la bitácora de actividad** que el proyecto ya tiene para las
inserciones (`supabase/migrations/202610270002_calc3d_activity_audit.sql:73`), de modo que se sepa
que ese folio existió y cuándo se borró. El correlativo no retrocede: un folio borrado queda
consumido.

**S9 — El PDF solo con la cotización guardada.** Textual: «Y el generar PDF que solo salga cuando
trates de modificarla», precisado como: «El botón de "Generar PDF" solo está habilitado cuando ya
está guardado.» El botón permanece **visible pero deshabilitado** mientras la cotización no tenga
folio, con su razón a la vista; se habilita en cuanto lo tiene, sea recién guardada o abierta desde
el historial. Esto **deroga S5**: el botón ya no guarda, porque solo actúa sobre una cotización que
ya existe. En consecuencia desaparece la causa del defecto de folios duplicados (L5) y sobra el
estado en memoria que lo evitaba.

**S10 — Los datos del cliente al cierre del formulario.** Textual: «Necesito que los datos del
cliente queden en la columna donde se está haciendo el cálculo, ya que ahora, como los muestra,
distorsiona mucho el formulario. Puede estar en la parte de abajo donde está dando el cálculo, ya
que eso es un dato que solo es opcional.» Hoy `#client-details` vive dentro de `.purpose-pair`
(`index.html:41-42`), que ocupa media fila: al expandirse, sus tres campos se apilan dentro de esa
media columna y empujan la fila entera. Los datos del cliente son opcionales, no entran en ningún
cálculo y solo alimentan la hoja impresa, así que pertenecen al cierre del formulario, junto a
Guardar y al PDF: el flujo real es calcular, ajustar el precio, identificar al cliente y emitir. Los
tres campos caben en una fila de tres columnas sin competir con ninguna grilla de cálculo. Decisión
del dueño entre tres ubicaciones propuestas (cierre del formulario, panel de cálculo, diálogo).

## Tasks

- T1 · S6 · Campos de contacto del taller en Configuración, con su persistencia. — commit:
- T2 · S2, S3, S4 · Hoja de cotización para el cliente: markup de impresión y CSS `@media print`. — commit: f017d84
- T3 · S1 · Nombre de archivo vía `document.title`, restaurado tras imprimir. — commit: f017d84
- T4 · S5 · El botón PDF guarda y luego imprime. — commit: 882a4a8, 00b0a74 · **derogada por S9**
- T5 · S7, S8 · Migración: RPC `calc3d_update_quote` y `calc3d_delete_quote`, `updated_at`, auditoría del borrado, y la capa de datos. — commit:
- T6 · S7 · Botón «Editar» en el historial y flujo de modificación en el formulario. — commit:
- T7 · S8 · Botón «Borrar» con su confirmación. — commit:
- T8 · S9 · El botón PDF deshabilitado sin folio; retirar el guardado automático y el estado en memoria. — commit:
- T9 · S10 · Mover los datos del cliente fuera de `.purpose-pair`, al cierre del formulario. — commit:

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

**L5 — Defecto bloqueante detectado por verificación independiente.** Con S5 implementada, cada clic
en el botón PDF acuñaba un folio nuevo: dos clics sin editar nada producían `COT-000001` y
`COT-000002` byte-idénticos, diez reimpresiones quemaban diez folios, y cancelar el diálogo consumía
un número sin papel. Mitigado en `882a4a8` recordando la cotización registrada. S9 lo elimina de
raíz: si el PDF solo actúa sobre una cotización ya guardada, no hay nada que guardar al imprimir.

**L6 — Pedido del dueño, textual:** «Necesito que las cotizaciones, así como se actualizan, también
tengan un botón de borrar. Y el generar PDF que solo salga cuando trates de modificarla.»
Precisión posterior: «El botón de "Generar PDF" solo está habilitado cuando ya está guardado.»

**L7 — Decisiones del dueño sobre modificar y borrar:** modificar conserva el folio y sobreescribe,
sin versiones, con fecha de modificación visible; borrar es borrado real con confirmación que nombra
folio y cliente; el borrado queda en la bitácora de actividad; el PDF queda visible pero
deshabilitado mientras no haya folio.

**L8 — Ubicación de los datos del cliente.** El dueño reportó que distorsionan el formulario y
propuso llevarlos al panel del cálculo, pidiendo también un análisis. Se le ofrecieron tres
ubicaciones con sus consecuencias: cierre del formulario, panel de cálculo (que es fijo y con
scroll propio, de modo que competiría con el resumen por el alto visible) y diálogo. Eligió el
cierre del formulario.
