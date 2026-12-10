'use strict';
function order(fields = {}) {
  const day = fields.fch_registro || '2026-07-15';
  return {
    orden_aduana: '2026 / 00000001', fch_registro: day, periodo_mes: day.slice(0,7),
    anio: +day.slice(0,4), mes: +day.slice(5,7), semana: 29, gestor_pdv: 'Gestor A',
    sede: 'CENTRO', reg: '10', tipo_regimen:'IMPO', tipo_producto:'AEREOS', cliente:'Empresa prueba',
    cliente_ajustado:'Empresa prueba', orden_con_transporte: null, canal:'Verde', estado_orden:'07 FACTURADA',
    consultas_tecnicas:0, teus:0, ...fields
  };
}
function sample() {
  return [
    order({ fch_registro: '2024-11-30', orden_aduana:'24/1' }),
    order({ fch_registro: '2025-07-15', orden_aduana:'25/1' }),
    order({ fch_registro: '2025-11-30', orden_aduana:'25/2' }),
    order({ consultas_tecnicas:2, orden_con_transporte:'SI' }),
    order({ consultas_tecnicas:2, orden_con_transporte:'SI' }),
    order({ fch_registro:'2026-08-04', orden_aduana:'26/2', sede:'NORTE', tipo_regimen:'EXPO', reg:'40', tipo_producto:'CONGELADOS', gestor_pdv:'Gestor B' }),
    order({ fch_registro:'2026-11-30', orden_aduana:'26/3', sede:'SUR', tipo_producto:null, puntaje_sur:125, orden_con_transporte:'NO' }),
    order({ fch_registro:'2026-11-30', orden_aduana:'26/4', gestor_pdv:'GESTOR DEMO 01' }),
    order({ fch_registro:'2026-11-30', orden_aduana:'26/5', gestor_pdv:null })
  ];
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
module.exports = { order, sample, delay };
