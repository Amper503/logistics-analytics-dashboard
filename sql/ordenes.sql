SELECT a.*
FROM demo.analytics_orders AS a
WHERE a.fch_registro >= @desde AND a.fch_registro < DATEADD(day, 1, @hasta)
ORDER BY a.fch_registro, a.orden_aduana;
