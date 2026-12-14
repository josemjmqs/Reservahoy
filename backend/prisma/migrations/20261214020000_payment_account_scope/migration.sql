-- Los permisos que entregó Mercado Pago. Las cuentas ya conectadas quedan en
-- NULL (no se sabe: se renuevan los tokens para saberlo); las nuevas parten en
-- '' y al conectar se guarda lo que informó Mercado Pago
ALTER TABLE "PaymentAccount" ADD COLUMN "scope" TEXT;
ALTER TABLE "PaymentAccount" ALTER COLUMN "scope" SET DEFAULT '';
