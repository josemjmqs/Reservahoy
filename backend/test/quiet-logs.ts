import { Logger } from '@nestjs/common';

// Las pruebas recorren a propósito los caminos de error (Mercado Pago caído,
// correo que falla), y el Logger de Nest los imprimía con su stack: unas 60
// líneas por corrida que no dicen nada cuando todo pasa. Una prueba que espía
// Logger.prototype.warn/error sigue viendo las llamadas. Para verlos al
// depurar: TEST_LOGS=1 npm test
if (!process.env.TEST_LOGS) Logger.overrideLogger(false);
