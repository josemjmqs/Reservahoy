-- El correo del cliente pasa a ser opcional (docs/plan-reservas-panel.md): una
-- reserva anotada desde el panel puede no tenerlo
ALTER TABLE "Customer" ALTER COLUMN "email" DROP NOT NULL;
