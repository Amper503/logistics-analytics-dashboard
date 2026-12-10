'use strict';
function computeOrderPdv(row) {
  const quantity = Math.max(1, Number(row.teus) || 0);
  const score = Number((quantity * 10).toFixed(2));
  return { ...row, cantidad_pdv: quantity, tarifa_pdv: 10,
    extra_transporte_pdv: 0, puntos_consultas_pdv: 0, pdv: score,
    es_cliente_demo_impo: false };
}
module.exports = { computeOrderPdv };
