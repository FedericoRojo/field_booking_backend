import request from 'supertest';
process.env.TENANT_HOST_MAP = 'test_tenant.localhost=test_tenant';
process.env.TENANT_ALLOWED_HOSTS = 'test_tenant.localhost';
process.env.TENANT_ALLOWLIST = 'test_tenant';
import { app } from '../../app';
import { pool, setupTestDb } from './setup/testDbSetup';
import nock from 'nock';
import crypto from 'crypto';
import { reconcileIfExpired } from '../../utils/reconciliation';

jest.setTimeout(30000);

const TENANT = 'test_tenant';

function makeWebhookSignature(paymentId: number | string): { ts: string; v1: string } {
  const ts = Math.floor(Date.now() / 1000).toString();
  const manifest = `id:${paymentId};ts:${ts};`;
  const secret = 'test_secret'; // Match testDbSetup.ts
  const v1 = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
  return { ts, v1 };
}

// Helper to instantiate services locally
async function createServicesForTenant(client: any) {
  const { PaymentRepositorySQL } = await import('../../repositories/payment/PaymentRepositorySQL');
  const { ReservationRepositorySQL } = await import('../../repositories/reservation/ReservationRepositorySQL');
  const { reservationServiceFactory } = await import('../../repositories/reservation/reservationServiceFactory');
  const { paymentServiceFactory } = await import('../../repositories/payment/paymentServiceFactory');
  const { MercadoPagoProvider } = await import('../../infrastructure/payment/MercadoPagoProvider');

  const paymentProvider = new MercadoPagoProvider({
    accessToken: 'dummy',
    frontendUrl: 'http://localhost:5173',
    backendUrl: 'http://localhost:3001',
    tenant: TENANT,
  });

  const paymentRepo = new PaymentRepositorySQL(client);
  const reservationRepo = new ReservationRepositorySQL(client);
  const paymentService = paymentServiceFactory(paymentRepo, paymentProvider);
  const reservationService = reservationServiceFactory(reservationRepo);

  return { paymentRepo, reservationRepo, paymentService, reservationService, paymentProvider };
}

describe('Payment State Machine Regression Guards', () => {
  let seedData: any;

  beforeAll(async () => {
    seedData = await setupTestDb();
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

  it('should not create duplicate REMAINING payment when webhook and reconcile process the same PROCESSING payment concurrently', async () => {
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

      // Mock MP for webhook verify + reconcile search — both will hit MP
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

        // INVARIANT: Exactly 1 REMAINING payment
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
    }
  });
});
