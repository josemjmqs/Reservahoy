-- Un bloqueo de día completo cubre la jornada (docs/plan-medianoche.md): con
-- un horario pasada la medianoche no termina a medianoche, así que se guarda
-- que es de día completo. Los anteriores se siguen reconociendo por empezar y
-- terminar a medianoche (isAllDay)
ALTER TABLE "TimeBlock" ADD COLUMN "allDay" BOOLEAN NOT NULL DEFAULT false;
