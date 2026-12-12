-- Con qué rol queda quien acepta la invitación (docs/plan-recepcion.md)
ALTER TABLE "MemberInvitation" ADD COLUMN "role" "MemberRole" NOT NULL DEFAULT 'OWNER';
