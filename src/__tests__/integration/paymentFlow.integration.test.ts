import request from 'supertest';
process.env.TENANT_HOST_MAP = 'test_tenant.localhost=test_tenant';
process.env.TENANT_ALLOWED_HOSTS = 'test_tenant.localhost';
process.env.TENANT_ALLOWLIST = 'test_tenant';
import { app } from '../../app';
import { pool, setupTestDb, teardownTestDb } from './setup/testDbSetup';
import nock from 'nock';
import { PaymentStatusEnum, ReservationStatusEnum } from '../../domain/models/models';
import jwt from 'jsonwebtoken';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

jest.setTimeout(30000);

const privateKey = fs.readFileSync(path.join(__dirname, '../../../keys/id_rsa_priv.pem'), 'utf8');
const TENANT = 'test_tenant';

describe('Payment Flow Integration Tests', () => {
  let seedData: any;
  let authToken: string;

  beforeAll(async () => {
    seedData = await setupTestDb();
    
    // Create an auth token for the seeded user
    const token = jwt.sign(
      { sub: seedData.userId, role: 'BASIC', email: 'test@user.com', tenant: TENANT }, 
      privateKey,
      { algorithm: 'RS256', expiresIn: '1h' }
    );
    authToken = `auth_token=${token}`;
  });

  afterEach(async () => {
    nock.cleanAll();
    
    // Clean up created reservations and payments between tests
    // But keep the seed data (user, field, etc.)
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

  describe('1. createReservation', () => {
    it('1.a should create reservation and PENDING payment with MP preference', async () => {
      nock('https://api.mercadopago.com')
        .post(uri => uri.includes('/checkout/preferences'))
        .reply(200, {
          id: 'mock_preference_id_123',
          init_point: 'https://sandbox.mercadopago.com.ar/checkout/v1/redirect?pref_id=mock_preference_id_123',
        });

      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 2);
      tomorrow.setHours(10, 0, 0, 0);
      const end = new Date(tomorrow);
      end.setHours(11, 0, 0, 0);

      const response = await request(app)
        .post('/reservation')
        .set('Cookie', [authToken])
        .set('Origin', `http://${TENANT}.localhost`) // resolveTenant relies on origin
        .send({
          field_id: seedData.fieldId,
          availability_id: seedData.availabilityId,
          start_datetime: tomorrow.toISOString(),
          end_datetime: end.toISOString()
        });

      expect(response.status).toBe(201);
      expect(response.body).toHaveProperty('id');
      expect(response.body.checkoutUrl).toBe('https://sandbox.mercadopago.com.ar/checkout/v1/redirect?pref_id=mock_preference_id_123');

      // Verify DB state
      const client = await pool.connect();
      try {
        await client.query(`SET search_path TO "${TENANT}", public`);
        const resDb = await client.query('SELECT * FROM "Reservation" WHERE id = $1', [response.body.id]);
        expect(resDb.rows[0].status).toBe(ReservationStatusEnum.PENDING);

        const payDb = await client.query('SELECT * FROM "Payment" WHERE reservation_id = $1', [response.body.id]);
        expect(payDb.rows[0].status).toBe(PaymentStatusEnum.PROCESSING);
        expect(payDb.rows[0].provider_checkout_id).toBe('mock_preference_id_123');
      } finally {
        client.release();
      }
    });

    it('1.b should keep reservation and payment PENDING if MP preference creation fails', async () => {
      nock('https://api.mercadopago.com')
        .post(uri => uri.includes('/checkout/preferences'))
        .reply(500, { message: 'MP internal error' });

      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 2);
      tomorrow.setHours(20, 0, 0, 0);
      const end = new Date(tomorrow);
      end.setHours(21, 0, 0, 0);

      const response = await request(app)
        .post('/reservation')
        .set('Cookie', [authToken])
        .set('Origin', `http://${TENANT}.localhost`)
        .send({
          field_id: seedData.fieldId,
          availability_id: seedData.availabilityId,
          start_datetime: tomorrow.toISOString(),
          end_datetime: end.toISOString()
        });

      // createDepositPayment re-throws when MP fails; there's no domain-error mapping
      // for it in createReservation's catch block, so it falls through to next(err) â†’ 500.
      // The reservation + PENDING payment rows, however, were already committed before
      // the MP call â€” so the client sees a hard failure even though the booking exists.
      expect(response.status).toBe(500);

      const client = await pool.connect();
      try {
        await client.query(`SET search_path TO "${TENANT}", public`);
        const resDb = await client.query(
          'SELECT * FROM "Reservation" WHERE field_id = $1 AND start_datetime = $2',
          [seedData.fieldId, tomorrow.toISOString()]
        );
        expect(resDb.rows.length).toBe(1);
        expect(resDb.rows[0].status).toBe(ReservationStatusEnum.PENDING);

        const payDb = await client.query('SELECT * FROM "Payment" WHERE reservation_id = $1', [resDb.rows[0].id]);
        expect(payDb.rows.length).toBe(1);
        expect(payDb.rows[0].status).toBe(PaymentStatusEnum.PENDING);
        expect(payDb.rows[0].provider_checkout_id).toBeNull();
      } finally {
        client.release();
      }
    });
  });

  describe('2. retryPayment', () => {
    let resId: number;

    beforeEach(async () => {
      // Setup a pending reservation and payment manually in DB
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 2);
      tomorrow.setHours(12, 0, 0, 0);
      const end = new Date(tomorrow);
      end.setHours(13, 0, 0, 0);

      const client = await pool.connect();
      try {
        await client.query(`SET search_path TO "${TENANT}", public`);
        const resQuery = await client.query(
          `INSERT INTO "Reservation" (user_id, field_id, availability_id, start_datetime, end_datetime, final_price, status)
           VALUES ($1, $2, $3, $4, $5, 5000, 'PENDING') RETURNING id`,
          [seedData.userId, seedData.fieldId, seedData.availabilityId, tomorrow.toISOString(), end.toISOString()]
        );
        resId = resQuery.rows[0].id;
      } finally {
        client.release();
      }
    });

    it('2.a Si reservation.status != PENDING => ERROR', async () => {
      // Cambiar status a CONFIRMED
      const client = await pool.connect();
      try {
        await client.query(`SET search_path TO "${TENANT}", public`);
        await client.query(`UPDATE "Reservation" SET status = 'CONFIRMED' WHERE id = $1`, [resId]);
      } finally {
        client.release();
      }

      const response = await request(app)
        .post(`/reservation/${resId}/retry-payment`)
        .set('Cookie', [authToken])
        .set('Origin', `http://${TENANT}.localhost`);

      expect(response.status).toBe(410);
      expect(response.body.message).toMatch(/ya no est.* disponible/i);
    });

    it('2.b.1 Si payment.status == PENDING => CREA PREFERENCE', async () => {
      nock('https://api.mercadopago.com')
        .post(uri => uri.includes('/checkout/preferences'))
        .reply(200, {
          id: 'mock_preference_id_123',
          init_point: 'https://sandbox.mercadopago.com.ar/checkout/v1/redirect?pref_id=mock_preference_id_123',
        });

      const client = await pool.connect();
      try {
        await client.query(`SET search_path TO "${TENANT}", public`);
        await client.query(
          `INSERT INTO "Payment" (reservation_id, amount, method_id, status, type)
           VALUES ($1, 1500, 2, 'PENDING', 'deposit')`, [resId]
        );
      } finally {
        client.release();
      }

      const response = await request(app)
        .post(`/reservation/${resId}/retry-payment`)
        .set('Cookie', [authToken])
        .set('Origin', `http://${TENANT}.localhost`);

      expect(response.status).toBe(200);
      expect(response.body.checkoutUrl).toBe('https://sandbox.mercadopago.com.ar/checkout/v1/redirect?pref_id=mock_preference_id_123');
    });

    it('2.b.2.1 Si payment.status == PROCESSING y NO expiro => devuelve el mismo init_point SIN llamar a MP', async () => {
      // Interceptors are set up but must NOT be consumed â€” TTL is still active,
      // so retryPayment should short-circuit and never contact MercadoPago.
      const searchScope = nock('https://api.mercadopago.com')
        .get(uri => uri.includes('/v1/payments/search'))
        .reply(200, { results: [] });
      const prefScope = nock('https://api.mercadopago.com')
        .post(uri => uri.includes('/checkout/preferences'))
        .reply(200, { id: 'unexpected_pref', init_point: 'unexpected_url' });

      const client = await pool.connect();
      try {
        await client.query(`SET search_path TO "${TENANT}", public`);
        await client.query(
          `INSERT INTO "Payment" (reservation_id, amount, method_id, status, type, processing_started_at, provider_checkout_id, provider_checkout_url)
           VALUES ($1, 1500, 2, 'PROCESSING', 'deposit', now(), 'existing_pref', 'existing_url')`, [resId]
        );
      } finally {
        client.release();
      }

      const response = await request(app)
        .post(`/reservation/${resId}/retry-payment`)
        .set('Cookie', [authToken])
        .set('Origin', `http://${TENANT}.localhost`);

      expect(response.status).toBe(200);
      expect(response.body.checkoutUrl).toBe('existing_url');

      // MP must NOT have been contacted while the TTL is still active
      expect(searchScope.isDone()).toBe(false);
      expect(prefScope.isDone()).toBe(false);

      // DB state is untouched
      const verifyClient = await pool.connect();
      try {
        await verifyClient.query(`SET search_path TO "${TENANT}", public`);
        const payCheck = await verifyClient.query(
          `SELECT * FROM "Payment" WHERE reservation_id = $1 AND type = 'deposit'`, [resId]
        );
        expect(payCheck.rows[0].status).toBe('PROCESSING');
        expect(payCheck.rows[0].provider_checkout_id).toBe('existing_pref');
      } finally {
        verifyClient.release();
      }
    });

    it('2.b.2.2 Si payment.status == PROCESSING Y EXPIRO => Reconcilia (approved => PAID)', async () => {
      // Mockear MSW para que get payment devuelva approved
      nock('https://api.mercadopago.com')
        .get(uri => uri.includes('/v1/payments/search'))
        .reply(200, {
          results: [{
            id: 12345,
            status: 'approved',
            status_detail: 'accredited',
            external_reference: `${TENANT}:12345`
          }]
        });
      
      const client = await pool.connect();
      let paymentId: number;
      try {
        await client.query(`SET search_path TO "${TENANT}", public`);
        const pQuery = await client.query(
          `INSERT INTO "Payment" (reservation_id, amount, method_id, status, type, processing_started_at, provider_checkout_id)
           VALUES ($1, 1500, 2, 'PROCESSING', 'deposit', '2020-01-01T10:00:00Z', 'old_pref') RETURNING id`, [resId]
        );
        paymentId = pQuery.rows[0].id;
      } finally {
        client.release();
      }

      const response = await request(app)
        .post(`/reservation/${resId}/retry-payment`)
        .set('Cookie', [authToken])
        .set('Origin', `http://${TENANT}.localhost`);

      // Como reconcilia a PAID, reservation pasa a CONFIRMED
      expect(response.status).toBe(200);
      expect(response.body.message).toMatch(/El pago ya fue completado/i);

      // Verify DB changes
      const client2 = await pool.connect();
      try {
        await client2.query(`SET search_path TO "${TENANT}", public`);
        const rCheck = await client2.query(`SELECT status FROM "Reservation" WHERE id = $1`, [resId]);
        expect(rCheck.rows[0].status).toBe('CONFIRMED');

        const pCheck = await client2.query(`SELECT status FROM "Payment" WHERE id = $1`, [paymentId]);
        expect(pCheck.rows[0].status).toBe('PAID');
      } finally {
        client2.release();
      }
    });
  });

  describe('3 & 4. Webhook', () => {
    let resId: number;
    let paymentId: number;

    beforeEach(async () => {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 2);
      tomorrow.setHours(14, 0, 0, 0);
      const end = new Date(tomorrow);
      end.setHours(15, 0, 0, 0);

      const client = await pool.connect();
      try {
        await client.query(`SET search_path TO "${TENANT}", public`);
        const resQuery = await client.query(
          `INSERT INTO "Reservation" (user_id, field_id, availability_id, start_datetime, end_datetime, final_price, status)
           VALUES ($1, $2, $3, $4, $5, 5000, 'PENDING') RETURNING id`,
          [seedData.userId, seedData.fieldId, seedData.availabilityId, tomorrow.toISOString(), end.toISOString()]
        );
        resId = resQuery.rows[0].id;

        const pQuery = await client.query(
          `INSERT INTO "Payment" (reservation_id, amount, method_id, status, type)
           VALUES ($1, 1500, 2, 'PROCESSING', 'deposit') RETURNING id`, [resId]
        );
        paymentId = pQuery.rows[0].id;
      } finally {
        client.release();
      }
    });

    it('Llega webhook para un payment inexistente â†’ corta limpio 200 OK', async () => {
      // El webhook estÃ¡ expuesto sin auth.
      // EnvÃ­a external_reference inventado.
      // AquÃ­ en webhook no se llama a get payment porque MP envÃ­a el id, pero sÃ­ se llama a verificarPayment!
      nock('https://api.mercadopago.com')
        .get('/v1/payments/999')
        .reply(200, { id: 999, status: 'approved', external_reference: `${TENANT}:99999` });
      
      const ts = '12345';
      const manifest = `id:999;ts:${ts};`;
      const v1 = crypto.createHmac('sha256', 'test_secret').update(manifest).digest('hex');

      const response = await request(app)
        .post(`/payment/webhook/${TENANT}?data.id=999`)
        .set('x-signature', `ts=${ts},v1=${v1}`)
        .send({ type: 'payment', data: { id: 999 } }); // El body de MP tiene data.id

      expect(response.status).toBe(200);
    });

    it('Webhook llega dos veces seguidas con el mismo approved -> valida el fix (no crea REMAINING doble)', async () => {
      nock('https://api.mercadopago.com')
        .get('/v1/payments/888')
        .times(2)
        .reply(200, { id: 888, status: 'approved', external_reference: `${TENANT}:${paymentId}` });

      const ts = '12345';
      const manifest = `id:888;ts:${ts};`;
      const v1 = crypto.createHmac('sha256', 'test_secret').update(manifest).digest('hex');

      // Primera vez
      const response1 = await request(app)
        .post(`/payment/webhook/${TENANT}?data.id=888`)
        .set('x-signature', `ts=${ts},v1=${v1}`)
        .send({ type: 'payment', data: { id: 888 } });

      expect(response1.status).toBe(200);

      // Segunda vez
      const response2 = await request(app)
        .post(`/payment/webhook/${TENANT}?data.id=888`)
        .set('x-signature', `ts=${ts},v1=${v1}`)
        .send({ type: 'payment', data: { id: 888 } });
      
      expect(response2.status).toBe(200);

      // Verify only ONE remaining payment was created
      const client = await pool.connect();
      try {
        await client.query(`SET search_path TO "${TENANT}", public`);
        const rCheck = await client.query(`SELECT status FROM "Reservation" WHERE id = $1`, [resId]);
        expect(rCheck.rows[0].status).toBe('CONFIRMED');

        const remainingCheck = await client.query(`SELECT * FROM "Payment" WHERE reservation_id = $1 AND type = 'remaining'`, [resId]);
        expect(remainingCheck.rows.length).toBe(1);
        expect(Number(remainingCheck.rows[0].amount)).toBe(3500); // 5000 - 1500
      } finally {
        client.release();
      }
    });

    it('Webhook llega con status cancelled -> Payment pasa a CANCELLED y Reservation se cancela', async () => {
      nock('https://api.mercadopago.com')
        .get('/v1/payments/777')
        .reply(200, { id: 777, status: 'cancelled', external_reference: `${TENANT}:${paymentId}` });

      const ts = '12345';
      const manifest = `id:777;ts:${ts};`;
      const v1 = crypto.createHmac('sha256', 'test_secret').update(manifest).digest('hex');

      const response = await request(app)
        .post(`/payment/webhook/${TENANT}?data.id=777`)
        .set('x-signature', `ts=${ts},v1=${v1}`)
        .send({ type: 'payment', data: { id: 777 } });

      expect(response.status).toBe(200);

      const client = await pool.connect();
      try {
        await client.query(`SET search_path TO "${TENANT}", public`);

        const pCheck = await client.query(`SELECT status FROM "Payment" WHERE id = $1`, [paymentId]);
        expect(pCheck.rows[0].status).toBe('CANCELLED');

        const rCheck = await client.query(
          `SELECT status, cancellation_reason, cancelled_by_user_id, cancelled_at FROM "Reservation" WHERE id = $1`,
          [resId],
        );
        expect(rCheck.rows[0].status).toBe('CANCELLED');
        expect(rCheck.rows[0].cancellation_reason).toBe('PAYMENT_CANCELLED');
        expect(rCheck.rows[0].cancelled_by_user_id).toBeNull();
        expect(rCheck.rows[0].cancelled_at).not.toBeNull();
      } finally {
        client.release();
      }
    });
  });
});
