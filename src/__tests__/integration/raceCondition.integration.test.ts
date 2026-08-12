import request from 'supertest';
process.env.TENANT_HOST_MAP = 'test_tenant.localhost=test_tenant';
process.env.TENANT_ALLOWED_HOSTS = 'test_tenant.localhost';
process.env.TENANT_ALLOWLIST = 'test_tenant';
import { app } from '../../app';
import { pool, setupTestDb, teardownTestDb } from './setup/testDbSetup';
import nock from 'nock';
import { PaymentStatusEnum, ReservationStatusEnum, PaymentMethodId, PaymentTypeEnum } from '../../domain/models/models';
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

// Imports for calling handlers directly (bypass HTTP for faster concurrency tests)
import { resolveInternalPaymentRecord, handlePaymentStatusChange } from '../../presentation/controllers/paymentController';
import { reconcileIfExpired } from '../../utils/reconciliation';
import { PaymentRepositorySQL } from '../../repositories/payment/PaymentRepositorySQL';
import { ReservationRepositorySQL } from '../../repositories/reservation/ReservationRepositorySQL';
import { paymentServiceFactory } from '../../repositories/payment/paymentServiceFactory';
import { reservationServiceFactory } from '../../repositories/reservation/reservationServiceFactory';
import { MercadoPagoProvider } from '../../infrastructure/payment/MercadoPagoProvider';
import { decrypt } from '../../utils/crypto';

jest.setTimeout(30000);

const privateKey = fs.readFileSync(path.join(__dirname, '../../../keys/id_rsa_priv.pem'), 'utf8');
const TENANT = 'test_tenant';

// Helpers
function makeAuthToken(userId: number): string {
  const token = jwt.sign(
    { sub: userId, role: 'BASIC', email: 'test@user.com', tenant: TENANT },
    privateKey,
    { algorithm: 'RS256', expiresIn: '1h' }
  );
  return `auth_token=${token}`;
}

function makeWebhookSignature(mpPaymentId: number): { ts: string; v1: string } {
  const ts = '12345';
  const manifest = `id:${mpPaymentId};ts:${ts};`;
  const v1 = crypto.createHmac('sha256', 'test_secret').update(manifest).digest('hex');
  return { ts, v1 };
}

async function createServicesForTenant(client: any) {
  await client.query(`SET search_path TO "${TENANT}", public`);

  const paymentRepo = new PaymentRepositorySQL(client);
  const reservationRepo = new ReservationRepositorySQL(client);

  // Read tenant payment config for provider
  const configResult = await client.query('SELECT * FROM "TenantPaymentProviderConfig" WHERE is_active LIMIT 1');
  const rawConfig = configResult.rows[0];
  const tenantConfig = { ...rawConfig };
  for (const col of ['access_token', 'webhook_secret'] as const) {
    if (tenantConfig[col]) tenantConfig[col] = decrypt(tenantConfig[col]);
  }

  const paymentProvider = new MercadoPagoProvider({
    accessToken: tenantConfig.access_token,
    frontendUrl: tenantConfig.frontend_url || 'http://localhost:5173',
    backendUrl: tenantConfig.backend_url || 'http://localhost:3001',
    tenant: TENANT,
  });

  const paymentService = paymentServiceFactory(paymentRepo, paymentProvider);
  const reservationService = reservationServiceFactory(reservationRepo);

  return { paymentRepo, reservationRepo, paymentService, reservationService, paymentProvider };
}

describe('Race Condition Tests (Phase 3)', () => {
  let seedData: any;
  let authToken: string;

  beforeAll(async () => {
    seedData = await setupTestDb();
    authToken = makeAuthToken(seedData.userId);
  });

  afterEach(async () => {
    nock.cleanAll();
    const client = await pool.connect();
    try {
      await client.query(`SET search_path TO "${TENANT}", public`);
      await client.query(`DELETE FROM "Payment"`);
      await client.query(`DELETE FROM "GuestData"`);
      await client.query(`DELETE FROM "Reservation"`);
    } finally {
      client.release();
    }
  });

  afterAll(async () => {
    nock.restore();
    await teardownTestDb();
  });

  // =========================================================================
  // TEST 1: Webhook duplicado simultÃ¡neo (mismo approved Ã— 2)
  // =========================================================================
  describe('Test 1: Webhook duplicado simultÃ¡neo', () => {
    it('no debe duplicar paymentRemaining cuando dos webhooks approved llegan simultÃ¡neamente', async () => {
      const ITERATIONS = 3;

      for (let iteration = 0; iteration < ITERATIONS; iteration++) {
        // Setup: create reservation + payment directly in DB
        const client = await pool.connect();
        let resId: number;
        let paymentId: number;
        try {
          await client.query(`SET search_path TO "${TENANT}", public`);

          const tomorrow = new Date();
          tomorrow.setDate(tomorrow.getDate() + 2);
          tomorrow.setHours(10 + iteration, 0, 0, 0);
          const end = new Date(tomorrow);
          end.setHours(11 + iteration, 0, 0, 0);

          const resQ = await client.query(
            `INSERT INTO "Reservation" (user_id, field_id, availability_id, start_datetime, end_datetime, final_price, status)
             VALUES ($1, $2, $3, $4, $5, 5000, 'PENDING') RETURNING id`,
            [seedData.userId, seedData.fieldId, seedData.availabilityId, tomorrow.toISOString(), end.toISOString()]
          );
          resId = resQ.rows[0].id;

          const payQ = await client.query(
            `INSERT INTO "Payment" (reservation_id, amount, method_id, status, type, processing_started_at, provider_checkout_id)
             VALUES ($1, 1500, 2, 'PROCESSING', 'deposit', $2, 'pref_123') RETURNING id`,
            [resId, new Date().toISOString()]
          );
          paymentId = payQ.rows[0].id;
        } finally {
          client.release();
        }

        // Mock MP verify payment for both calls
        const mpPaymentId = 7770 + iteration;
        nock('https://api.mercadopago.com')
          .get(`/v1/payments/${mpPaymentId}`)
          .times(2)
          .reply(200, {
            id: mpPaymentId,
            status: 'approved',
            external_reference: `${TENANT}:${paymentId}`
          });

        const { ts, v1 } = makeWebhookSignature(mpPaymentId);

        // Fire two webhook calls simultaneously
        const results = await Promise.allSettled([
          request(app)
            .post(`/payment/webhook/${TENANT}?data.id=${mpPaymentId}`)
            .set('x-signature', `ts=${ts},v1=${v1}`)
            .send({ type: 'payment', data: { id: mpPaymentId } }),
          request(app)
            .post(`/payment/webhook/${TENANT}?data.id=${mpPaymentId}`)
            .set('x-signature', `ts=${ts},v1=${v1}`)
            .send({ type: 'payment', data: { id: mpPaymentId } }),
        ]);

        // Both should succeed (200 OK) â€” neither should crash
        for (const result of results) {
          expect(result.status).toBe('fulfilled');
          if (result.status === 'fulfilled') {
            if (result.value.status !== 200) {
              console.error('Webhook failed with 500. Body:', result.value.body, result.value.text);
            }
            expect(result.value.status).toBe(200);
          }
        }

        // INVARIANT: Exactly 1 REMAINING payment
        const verifyClient = await pool.connect();
        try {
          await verifyClient.query(`SET search_path TO "${TENANT}", public`);

          const remainingCheck = await verifyClient.query(
            `SELECT * FROM "Payment" WHERE reservation_id = $1 AND type = 'remaining'`, [resId]
          );
          expect(remainingCheck.rows.length).toBe(1);
          expect(Number(remainingCheck.rows[0].amount)).toBe(3500); // 5000 - 1500

          // INVARIANT: Reservation is CONFIRMED
          const resCheck = await verifyClient.query(
            `SELECT status FROM "Reservation" WHERE id = $1`, [resId]
          );
          expect(resCheck.rows[0].status).toBe('CONFIRMED');

          // INVARIANT: Deposit payment is PAID
          const depositCheck = await verifyClient.query(
            `SELECT status FROM "Payment" WHERE id = $1`, [paymentId]
          );
          expect(depositCheck.rows[0].status).toBe('PAID');
        } finally {
          verifyClient.release();
        }

        // Clean up for next iteration
        const cleanupClient = await pool.connect();
        try {
          await cleanupClient.query(`SET search_path TO "${TENANT}", public`);
          await cleanupClient.query(`DELETE FROM "Payment"`);
          await cleanupClient.query(`DELETE FROM "Reservation"`);
        } finally {
          cleanupClient.release();
        }
      }
    });
  });

  // =========================================================================
  // TEST 2: Webhook + reconcileIfExpired() simultÃ¡neos
  // =========================================================================
  describe('Test 2: Webhook + reconcileIfExpired() simultÃ¡neos', () => {
    it('solo uno debe crear el REMAINING cuando ambos procesan el mismo payment PROCESSING', async () => {
      const ITERATIONS = 3;

      for (let iteration = 0; iteration < ITERATIONS; iteration++) {
        const client = await pool.connect();
        let resId: number;
        let paymentId: number;
        let paymentRecord: any;
        try {
          await client.query(`SET search_path TO "${TENANT}", public`);

          const tomorrow = new Date();
          tomorrow.setDate(tomorrow.getDate() + 3);
          tomorrow.setHours(10 + iteration, 0, 0, 0);
          const end = new Date(tomorrow);
          end.setHours(11 + iteration, 0, 0, 0);

          const resQ = await client.query(
            `INSERT INTO "Reservation" (user_id, field_id, availability_id, start_datetime, end_datetime, final_price, status)
             VALUES ($1, $2, $3, $4, $5, 5000, 'PENDING') RETURNING id`,
            [seedData.userId, seedData.fieldId, seedData.availabilityId, tomorrow.toISOString(), end.toISOString()]
          );
          resId = resQ.rows[0].id;

          // Payment in PROCESSING with EXPIRED TTL (so reconcileIfExpired actually queries MP)
          const payQ = await client.query(
            `INSERT INTO "Payment" (reservation_id, amount, method_id, status, type, processing_started_at, provider_checkout_id, external_reference)
             VALUES ($1, 1500, 2, 'PROCESSING', 'deposit', '2020-01-01T10:00:00Z', 'pref_456', '') RETURNING *`,
            [resId]
          );
          paymentId = payQ.rows[0].id;
          paymentRecord = payQ.rows[0];
        } finally {
          client.release();
        }

        const mpPaymentId = 8880 + iteration;

        // Mock MP for webhook verify + reconcile search â€” both will hit MP
        nock('https://api.mercadopago.com')
          .get(`/v1/payments/${mpPaymentId}`)
          .reply(200, {
            id: mpPaymentId, status: 'approved',
            external_reference: `${TENANT}:${paymentId}`
          });

        nock('https://api.mercadopago.com')
          .get(uri => uri.includes('/v1/payments/search'))
          .reply(200, {
            results: [{
              id: mpPaymentId, status: 'approved',
              external_reference: `${TENANT}:${paymentId}`
            }]
          });

        const { ts, v1 } = makeWebhookSignature(mpPaymentId);

        // Get services for direct reconciliation call
        const directClient = await pool.connect();
        try {
          const services = await createServicesForTenant(directClient);

          // Fire webhook AND reconcileIfExpired simultaneously
          const results = await Promise.allSettled([
            request(app)
              .post(`/payment/webhook/${TENANT}?data.id=${mpPaymentId}`)
              .set('x-signature', `ts=${ts},v1=${v1}`)
              .send({ type: 'payment', data: { id: mpPaymentId } }),
            reconcileIfExpired(paymentRecord, services.paymentService, services.reservationService),
          ]);

          // Neither should throw
          for (const result of results) {
            expect(result.status).toBe('fulfilled');
          }
        } finally {
          directClient.release();
        }

        // INVARIANTS
        const verifyClient = await pool.connect();
        try {
          await verifyClient.query(`SET search_path TO "${TENANT}", public`);

          const depositCheck = await verifyClient.query(
            `SELECT status FROM "Payment" WHERE id = $1`, [paymentId]
          );
          expect(depositCheck.rows[0].status).toBe('PAID');

          const resCheck = await verifyClient.query(
            `SELECT status FROM "Reservation" WHERE id = $1`, [resId]
          );
          expect(resCheck.rows[0].status).toBe('CONFIRMED');

          const remainingCheck = await verifyClient.query(
            `SELECT * FROM "Payment" WHERE reservation_id = $1 AND type = 'remaining'`, [resId]
          );
          expect(remainingCheck.rows.length).toBe(1);
        } finally {
          verifyClient.release();
        }

        // Cleanup
        const cleanupClient = await pool.connect();
        try {
          await cleanupClient.query(`SET search_path TO "${TENANT}", public`);
          await cleanupClient.query(`DELETE FROM "Payment"`);
          await cleanupClient.query(`DELETE FROM "Reservation"`);
        } finally {
          cleanupClient.release();
        }
      }
    });
  });

  // =========================================================================
  // TEST 3: Dos retryPayment() simultÃ¡neos con payment PENDING
  // =========================================================================
  describe('Test 3: Dos retryPayment() simultÃ¡neos (payment PENDING)', () => {
    it('solo una preference debe ser reclamada atÃ³micamente (claimPendingPaymentForProcessing)', async () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 4);
      tomorrow.setHours(10, 0, 0, 0);
      const end = new Date(tomorrow);
      end.setHours(11, 0, 0, 0);

      // Setup
      const client = await pool.connect();
      let resId: number;
      try {
        await client.query(`SET search_path TO "${TENANT}", public`);

        const resQ = await client.query(
          `INSERT INTO "Reservation" (user_id, field_id, availability_id, start_datetime, end_datetime, final_price, status)
           VALUES ($1, $2, $3, $4, $5, 5000, 'PENDING') RETURNING id`,
          [seedData.userId, seedData.fieldId, seedData.availabilityId, tomorrow.toISOString(), end.toISOString()]
        );
        resId = resQ.rows[0].id;

        await client.query(
          `INSERT INTO "Payment" (reservation_id, amount, method_id, status, type)
           VALUES ($1, 1500, 2, 'PENDING', 'deposit')`, [resId]
        );
      } finally {
        client.release();
      }

      // Mock MP preferences â€” allow 2 calls (one might be wasted)
      nock('https://api.mercadopago.com')
        .post(uri => uri.includes('/checkout/preferences'))
        .times(2)
        .reply(200, {
          id: 'pref_race_test',
          init_point: 'https://sandbox.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref_race_test',
        });

      // Fire two retryPayment() calls simultaneously
      const results = await Promise.allSettled([
        request(app)
          .post(`/reservation/${resId}/retry-payment`)
          .set('Cookie', [authToken])
          .set('Origin', `http://${TENANT}.localhost`),
        request(app)
          .post(`/reservation/${resId}/retry-payment`)
          .set('Cookie', [authToken])
          .set('Origin', `http://${TENANT}.localhost`),
      ]);

      // Both should return 200 (one claims, one falls through gracefully)
      for (const result of results) {
        expect(result.status).toBe('fulfilled');
        if (result.status === 'fulfilled') {
          expect(result.value.status).toBe(200);
          expect(result.value.body.checkoutUrl).toBeDefined();
        }
      }

      // INVARIANT: Payment should be in PROCESSING with exactly one provider_checkout_id
      const verifyClient = await pool.connect();
      try {
        await verifyClient.query(`SET search_path TO "${TENANT}", public`);

        const payCheck = await verifyClient.query(
          `SELECT * FROM "Payment" WHERE reservation_id = $1 AND type = 'deposit'`, [resId]
        );
        expect(payCheck.rows.length).toBe(1);
        expect(payCheck.rows[0].status).toBe('PROCESSING');
        expect(payCheck.rows[0].provider_checkout_id).toBe('pref_race_test');
      } finally {
        verifyClient.release();
      }
    });
  });

  // =========================================================================
  // TEST 4: createReservation() paralelo al webhook approved (resurrecciÃ³n)
  // =========================================================================
  describe('Test 4: createReservation() + webhook resurrection simultÃ¡neos', () => {
    it('nunca debe haber dos reservas activas para el mismo slot', async () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 5);
      tomorrow.setHours(10, 0, 0, 0);
      const end = new Date(tomorrow);
      end.setHours(11, 0, 0, 0);

      // Setup: Create a CANCELLED reservation with a PROCESSING deposit for this slot
      const client = await pool.connect();
      let cancelledResId: number;
      let paymentId: number;
      try {
        await client.query(`SET search_path TO "${TENANT}", public`);

        const resQ = await client.query(
          `INSERT INTO "Reservation" (user_id, field_id, availability_id, start_datetime, end_datetime, final_price, status, cancelled_at, cancellation_reason)
           VALUES ($1, $2, $3, $4, $5, 5000, 'CANCELLED', now(), 'PROCESSING_TTL_EXPIRED_NO_PROVIDER_PAYMENT') RETURNING id`,
          [seedData.userId, seedData.fieldId, seedData.availabilityId, tomorrow.toISOString(), end.toISOString()]
        );
        cancelledResId = resQ.rows[0].id;

        const payQ = await client.query(
          `INSERT INTO "Payment" (reservation_id, amount, method_id, status, type, processing_started_at, provider_checkout_id)
           VALUES ($1, 1500, 2, 'PROCESSING', 'deposit', '2020-01-01T10:00:00Z', 'pref_old') RETURNING id`,
          [cancelledResId]
        );
        paymentId = payQ.rows[0].id;
      } finally {
        client.release();
      }

      // Mock MP
      const mpPaymentId = 9990;
      nock('https://api.mercadopago.com')
        .get(`/v1/payments/${mpPaymentId}`)
        .reply(200, {
          id: mpPaymentId, status: 'approved',
          external_reference: `${TENANT}:${paymentId}`
        });

      // Mock for createReservation preference
      nock('https://api.mercadopago.com')
        .post(uri => uri.includes('/checkout/preferences'))
        .reply(200, {
          id: 'pref_new_res',
          init_point: 'https://sandbox.mercadopago.com.ar/checkout/v1/redirect?pref_id=pref_new_res',
        });

      const { ts, v1 } = makeWebhookSignature(mpPaymentId);

      // Fire createReservation (same slot) AND webhook approved (for cancelled reservation) simultaneously
      const results = await Promise.allSettled([
        request(app)
          .post('/reservation')
          .set('Cookie', [authToken])
          .set('Origin', `http://${TENANT}.localhost`)
          .send({
            field_id: seedData.fieldId,
            start_datetime: tomorrow.toISOString(),
            end_datetime: end.toISOString()
          }),
        request(app)
          .post(`/payment/webhook/${TENANT}?data.id=${mpPaymentId}`)
          .set('x-signature', `ts=${ts},v1=${v1}`)
          .send({ type: 'payment', data: { id: mpPaymentId } }),
      ]);

      // Neither should crash
      for (const result of results) {
        expect(result.status).toBe('fulfilled');
      }

      // CRITICAL INVARIANT: At most 1 non-CANCELLED reservation for this slot
      const verifyClient = await pool.connect();
      try {
        await verifyClient.query(`SET search_path TO "${TENANT}", public`);

        const activeRes = await verifyClient.query(
          `SELECT * FROM "Reservation"
           WHERE field_id = $1
             AND status <> 'CANCELLED'
             AND NOT (end_datetime <= $2::timestamptz OR start_datetime >= $3::timestamptz)`,
          [seedData.fieldId, tomorrow.toISOString(), end.toISOString()]
        );

        // MUST be exactly 0 or 1 active reservations â€” never 2
        expect(activeRes.rows.length).toBeLessThanOrEqual(1);

        if (activeRes.rows.length === 1) {
          // Whichever won should be CONFIRMED or PENDING
          expect(['CONFIRMED', 'PENDING']).toContain(activeRes.rows[0].status);
        }
      } finally {
        verifyClient.release();
      }
    });
  });
});
