import type { Config } from 'jest';

// Cobertura de las pruebas unitarias y de integración juntas (npm run
// test:cov, en el job `integration` del CI). Solo se mide la lógica: los
// servicios y las reglas puras. Lo que conecta las rutas con los servicios
// (controllers, módulos, DTO, el guard y la estrategia de la sesión) no se
// puede cargar en Jest mientras @nestjs/throttler sea CommonJS (ver
// CLAUDE.md) y lo prueban las e2e (api-isolation.spec.ts), que esto no mide.
const config: Config = {
  projects: ['<rootDir>/jest.config.ts', '<rootDir>/test/jest-int.json'],
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.spec.ts',
    '!src/**/*.int-spec.ts',
    '!src/**/*.controller.ts',
    '!src/**/*.module.ts',
    '!src/**/dto/**',
    '!src/auth/jwt-auth.guard.ts',
    '!src/auth/jwt.strategy.ts',
    '!src/main.ts',
    '!src/instrument.ts',
    '!src/app.service.ts',
    '!src/prisma/prisma.service.ts',
    // Ayuda para las pruebas de avisos push
    '!src/push/testing.ts',
    '!src/storage/testing.ts',
    // Mercado Pago simulado, para las pruebas de los cobros
    '!src/payments/testing.ts',
  ],
  coverageDirectory: '<rootDir>/coverage',
  // La tabla por archivo (unas 90 líneas) solo en el CI, donde se lee el log
  // completo; en local basta el resumen. Para ver qué archivo bajó:
  // coverage/coverage-summary.json, o CI=1 npm run test:cov
  coverageReporters: process.env.CI
    ? ['text-summary', 'text', 'json-summary']
    : ['text-summary', 'json-summary'],
  // Un poco bajo lo que hay hoy: si una regla nueva llega sin pruebas, baja
  // y el CI falla. Al sumar pruebas, subirlo
  coverageThreshold: {
    global: { statements: 96, branches: 90, functions: 97, lines: 97 },
  },
};

export default config;
