// Las demos de solo lectura, una por rubro (las de src/business/demos.ts):
// las crea a diario en producción el workflow "Demo" (prisma/demo.mts) y en
// local el seed. Cada una se crea aparte: si el slug o los correos de una ya
// son de algo real, esa no se toca, las demás se crean igual y al final falla
import type { PrismaClient } from '@prisma/client';
import { DEMO_SLUGS, type DemoKind } from '../src/business/demos.ts';
import { BEAUTY, BEAUTY_DEMO } from './beauty-business.mts';
import { COURTS_DEMO, createCourtsBusiness } from './courts-business.mts';
import {
  assertOnlyDemoData,
  createBusiness,
  DEMO,
  removeBusiness,
  type BusinessSpec,
} from './demo-business.mts';
import { DENTAL, DENTAL_DEMO } from './dental-business.mts';
import { createExampleBusiness } from './example-business.mts';
import { MECHANIC, MECHANIC_DEMO } from './mechanic-business.mts';

type Create = (prisma: PrismaClient, spec: BusinessSpec) => Promise<unknown>;

export const DEMOS: Record<DemoKind, { spec: BusinessSpec; create: Create }> = {
  HAIR: { spec: DEMO, create: createBusiness },
  BEAUTY: {
    spec: BEAUTY_DEMO,
    create: (prisma, spec) => createExampleBusiness(prisma, spec, BEAUTY),
  },
  DENTAL: {
    spec: DENTAL_DEMO,
    create: (prisma, spec) => createExampleBusiness(prisma, spec, DENTAL),
  },
  MECHANIC: {
    spec: MECHANIC_DEMO,
    create: (prisma, spec) => createExampleBusiness(prisma, spec, MECHANIC),
  },
  COURTS: { spec: COURTS_DEMO, create: createCourtsBusiness },
};

// Crea (o vuelve a crear) cada demo, sin tocar nada que no sea suyo
export async function recreateDemos(prisma: PrismaClient) {
  const failed: string[] = [];
  for (const [kind, { spec, create }] of Object.entries(DEMOS)) {
    if (spec.slug !== DEMO_SLUGS[kind as DemoKind] || !spec.demo) {
      throw new Error(`La demo de ${kind} no tiene el slug ${DEMO_SLUGS[kind as DemoKind]}`);
    }
    try {
      await assertOnlyDemoData(prisma, spec);
      await removeBusiness(prisma, spec);
      await create(prisma, spec);
      console.log(`Demo lista en /${spec.slug}`);
    } catch (e) {
      // Solo el mensaje: nunca datos de personas en el registro del workflow
      console.error(`No se pudo crear /${spec.slug}: ${(e as Error).message}`);
      failed.push(spec.slug);
    }
  }
  if (failed.length) {
    throw new Error(`Demos sin crear: ${failed.map((s) => `/${s}`).join(', ')}`);
  }
}
